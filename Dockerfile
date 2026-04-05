# Build Step
FROM golang:1.21-alpine AS builder

WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download

COPY . .
# Statically compile the application
RUN CGO_ENABLED=0 GOOS=linux go build -a -installsuffix cgo -o hiera-editor .

# Final Step
FROM alpine:3.18

WORKDIR /app
COPY --from=builder /app/hiera-editor .

# Expose standard port for HTTP layout
EXPOSE 8443

# The dir will be mounted externally
ENTRYPOINT ["./hiera-editor", "-dir", "/opt/hiera-data"]
