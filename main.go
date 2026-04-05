package main

import (
	"crypto/rand"
	"crypto/tls"
	"embed"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"gopkg.in/yaml.v3"
)

//go:embed static/*
var staticFiles embed.FS

var (
	dataDir  = flag.String("dir", "./hieradata", "Directory containing Hiera YAML files")
	port     = flag.Int("port", 8443, "HTTPS Server Port")
	certFile = flag.String("cert", "", "Path to x509 Puppet Agent Certificate")
	keyFile  = flag.String("key", "", "Path to x509 Puppet Agent Private Key")

	adminPassword = os.Getenv("ADMIN_PASSWORD")
	sessions      = struct {
		sync.RWMutex
		m map[string]time.Time
	}{m: make(map[string]time.Time)}
)

// generateToken creates a random session token
func generateToken() string {
	b := make([]byte, 32)
	rand.Read(b)
	return base64.URLEncoding.EncodeToString(b)
}

// authMiddleware ensures the user is authenticated if ADMIN_PASSWORD is set
func authMiddleware(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if adminPassword == "" {
			next(w, r)
			return
		}

		cookie, err := r.Cookie("hiera_session")
		if err != nil {
			http.Error(w, "Unauthorized", http.StatusUnauthorized)
			return
		}

		sessions.RLock()
		expires, ok := sessions.m[cookie.Value]
		sessions.RUnlock()

		if !ok || time.Now().After(expires) {
			http.Error(w, "Unauthorized", http.StatusUnauthorized)
			return
		}

		// Extend session
		sessions.Lock()
		sessions.m[cookie.Value] = time.Now().Add(24 * time.Hour)
		sessions.Unlock()

		next(w, r)
	}
}

func handleLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	var req struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Bad request", http.StatusBadRequest)
		return
	}

	if adminPassword != "" && req.Password == adminPassword {
		token := generateToken()
		sessions.Lock()
		sessions.m[token] = time.Now().Add(24 * time.Hour)
		sessions.Unlock()

		http.SetCookie(w, &http.Cookie{
			Name:     "hiera_session",
			Value:    token,
			Path:     "/",
			HttpOnly: true,
			SameSite: http.SameSiteStrictMode,
			MaxAge:   86400,
		})
		json.NewEncoder(w).Encode(map[string]bool{"success": true})
		return
	}

	http.Error(w, "Invalid credentials", http.StatusUnauthorized)
}

func handleLogout(w http.ResponseWriter, r *http.Request) {
	cookie, err := r.Cookie("hiera_session")
	if err == nil {
		sessions.Lock()
		delete(sessions.m, cookie.Value)
		sessions.Unlock()
	}
	http.SetCookie(w, &http.Cookie{
		Name:     "hiera_session",
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		MaxAge:   -1,
	})
	json.NewEncoder(w).Encode(map[string]bool{"success": true})
}

func handleFilesList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	files := []string{}
	err := filepath.Walk(*dataDir, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		if !info.IsDir() && strings.HasSuffix(info.Name(), ".yaml") {
			relPath, _ := filepath.Rel(*dataDir, path)
			files = append(files, strings.ReplaceAll(relPath, "\\", "/"))
		}
		return nil
	})

	if err != nil {
		http.Error(w, "Error reading directory", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(files)
}

func handleFile(w http.ResponseWriter, r *http.Request) {
	filename := strings.TrimPrefix(r.URL.Path, "/api/files/")
	if filename == "" {
		http.Error(w, "Filename required", http.StatusBadRequest)
		return
	}

	cleanPath := filepath.Clean(filepath.Join(*dataDir, filename))
	if !strings.HasPrefix(cleanPath, filepath.Clean(*dataDir)) {
		http.Error(w, "Invalid path", http.StatusBadRequest)
		return
	}

	if r.Method == http.MethodGet {
		content, err := os.ReadFile(cleanPath)
		if err != nil {
			if os.IsNotExist(err) {
				http.Error(w, "File not found", http.StatusNotFound)
			} else {
				http.Error(w, "Error reading file", http.StatusInternalServerError)
			}
			return
		}

		var data map[string]interface{}
		if err := yaml.Unmarshal(content, &data); err != nil {
			http.Error(w, "Error parsing YAML", http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(data)
		return
	}

	if r.Method == http.MethodPut {
		var reqData map[string]interface{}
		body, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, "Error reading request", http.StatusInternalServerError)
			return
		}
		if err := json.Unmarshal(body, &reqData); err != nil {
			http.Error(w, "Invalid JSON body", http.StatusBadRequest)
			return
		}

		yamlContent, err := yaml.Marshal(reqData)
		if err != nil {
			http.Error(w, "Error generating YAML", http.StatusInternalServerError)
			return
		}

		if _, err := os.Stat(cleanPath); err == nil {
			timestamp := time.Now().Format("20060102150405")
			backupPath := fmt.Sprintf("%s.bak_%s", cleanPath, timestamp)
			orig, err := os.ReadFile(cleanPath)
			if err == nil {
				_ = os.WriteFile(backupPath, orig, 0644)
			}
		}

		if err := os.WriteFile(cleanPath, yamlContent, 0644); err != nil {
			http.Error(w, "Error writing file", http.StatusInternalServerError)
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		w.Write([]byte(`{"status": "success"}`))
		return
	}

	http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
}

func handleCatalogDiff(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write([]byte(`{"message": "Catalog compilation test received. Integration pending."}`))
}

func main() {
	flag.Parse()

	if _, err := os.Stat(*dataDir); os.IsNotExist(err) {
		err := os.MkdirAll(*dataDir, 0755)
		if err != nil {
			log.Fatalf("Failed to create data directory %s: %v", *dataDir, err)
		}
	}

	// Auth routes
	http.HandleFunc("/api/login", handleLogin)
	http.HandleFunc("/api/logout", handleLogout)

	// Protected routes
	http.HandleFunc("/api/files", authMiddleware(handleFilesList))
	http.HandleFunc("/api/files/", authMiddleware(handleFile))
	http.HandleFunc("/api/catalog/diff", authMiddleware(handleCatalogDiff))

	var hrv http.Handler
	staticSub, err := fs.Sub(staticFiles, "static")
	if err != nil {
		fmt.Printf("Warning: static dir missing, web UI will not load. Error: %v\n", err)
	} else {
		hrv = http.FileServer(http.FS(staticSub))
	}
	
	http.Handle("/", hrv)

	addr := fmt.Sprintf(":%d", *port)
	fmt.Printf("Managing YAML files in: %s\n", *dataDir)
	if adminPassword != "" {
		fmt.Printf("Authentication: ENABLED (ADMIN_PASSWORD set)\n")
	} else {
		fmt.Printf("Authentication: DISABLED (ADMIN_PASSWORD not set)\n")
	}

	if *certFile != "" && *keyFile != "" {
		fmt.Printf("Using certificates: %s, %s\n", *certFile, *keyFile)
		fmt.Printf("URL: https://localhost%s\n", addr)
		
		cfg := &tls.Config{
			MinVersion: tls.VersionTLS12,
		}
		srv := &http.Server{
			Addr:      addr,
			TLSConfig: cfg,
		}
		log.Fatal(srv.ListenAndServeTLS(*certFile, *keyFile))
	} else {
		fmt.Println("Warning: No certificates provided via -cert and -key flags. Running in HTTP mode.")
		fmt.Printf("URL: http://localhost%s\n", addr)
		log.Fatal(http.ListenAndServe(addr, nil))
	}
}
