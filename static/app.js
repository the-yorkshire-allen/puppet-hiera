const fileListEl = document.getElementById('fileList');
const editorArea = document.getElementById('editorArea');
const welcomeMessage = document.getElementById('welcomeMessage');
const currentFileTitle = document.getElementById('currentFileTitle');
const fileStatus = document.getElementById('fileStatus');
const searchInput = document.getElementById('searchInput');
const saveBtn = document.getElementById('saveBtn');
const addBtn = document.getElementById('addBtn');
const testCatalogBtn = document.getElementById('testCatalogBtn');
const hieraTreeRoot = document.getElementById('hieraTreeRoot');

let currentFile = null;
let currentData = {};
let hasUnsavedChanges = false;

// Initialization
document.addEventListener('DOMContentLoaded', () => {
    fetchFiles();
    
    saveBtn.addEventListener('click', saveCurrentFile);
    addBtn.addEventListener('click', () => {
        if (!currentFile) return;
        currentData['new_key'] = 'new_value';
        markDirty();
        renderTree();
    });
    
    testCatalogBtn.addEventListener('click', testCatalog);
    searchInput.addEventListener('input', applyFilter);
    
    document.getElementById('loginForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const pw = document.getElementById('adminPassword').value;
        try {
            const res = await fetch('/api/login', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({password: pw})
            });
            if (!res.ok) throw new Error('Invalid Credentials');
            document.getElementById('loginModal').classList.add('hidden');
            document.getElementById('adminPassword').value = '';
            fetchFiles();
        } catch(err) {
            showToast(err.message, 'error');
        }
    });
});

function showToast(msg, type = 'success') {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.className = `toast show ${type}`;
    setTimeout(() => { toast.classList.remove('show'); }, 3000);
}

function markDirty() {
    hasUnsavedChanges = true;
    fileStatus.classList.remove('hidden');
    saveBtn.classList.add('btn-accent');
}

function markClean() {
    hasUnsavedChanges = false;
    fileStatus.classList.add('hidden');
    saveBtn.classList.remove('btn-accent');
}

// Fetch list of files
async function fetchFiles() {
    try {
        const res = await fetch('/api/files');
        if (res.status === 401) {
            document.getElementById('loginModal').classList.remove('hidden');
            return;
        }
        if (!res.ok) throw new Error('Failed to fetch');
        
        const files = await res.json();
        
        fileListEl.innerHTML = '';
        files.forEach(file => {
            const el = document.createElement('div');
            el.className = 'file-item';
            el.textContent = file;
            el.onclick = () => loadFile(file, el);
            fileListEl.appendChild(el);
        });
    } catch (err) {
        showToast('Error loading files', 'error');
    }
}

// Load specific file
async function loadFile(filename, element) {
    if (hasUnsavedChanges && !confirm('You have unsaved changes. Discard?')) return;
    
    document.querySelectorAll('.file-item').forEach(el => el.classList.remove('active'));
    if (element) element.classList.add('active');
    
    try {
        const res = await fetch(`/api/files/${encodeURIComponent(filename)}`);
        if (!res.ok) throw new Error('File failed to load');
        
        currentData = await res.json() || {};
        currentFile = filename;
        
        currentFileTitle.textContent = filename;
        welcomeMessage.classList.add('hidden');
        editorArea.classList.remove('hidden');
        
        searchInput.disabled = false;
        saveBtn.disabled = false;
        addBtn.disabled = false;
        testCatalogBtn.disabled = false;
        
        markClean();
        renderTree();
    } catch (err) {
        showToast(`Failed to load ${filename}`, 'error');
    }
}

// Evaluate data type
function getTypeExp(val) {
    if (val === null) return 'null';
    if (Array.isArray(val)) return 'array';
    if (typeof val === 'object') return 'object';
    if (typeof val === 'boolean') return 'bool';
    if (typeof val === 'number') return 'number';
    return 'string';
}

function autoResize(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = (textarea.scrollHeight) + 'px';
}

// Recursive function to build tree DOM representing the YAML
function buildNodeDOM(key, value, pathString, level) {
    const nodeType = getTypeExp(value);
    const isComplex = nodeType === 'object' || nodeType === 'array';
    
    const nodeDiv = document.createElement('div');
    nodeDiv.className = 'tree-node';
    nodeDiv.dataset.path = pathString;
    
    const rowDiv = document.createElement('div');
    rowDiv.className = 'tree-row';
    
    // 1. Key Column
    const keyCol = document.createElement('div');
    keyCol.className = 'node-key-cell';
    
    const indentGuide = document.createElement('div');
    indentGuide.className = 'indent-guide';
    for(let i=0; i<level; i++) {
        const step = document.createElement('div');
        step.className = 'indent-step';
        indentGuide.appendChild(step);
    }
    keyCol.appendChild(indentGuide);
    
    if (isComplex) {
        const toggleBtn = document.createElement('button');
        toggleBtn.innerHTML = '▶';
        toggleBtn.className = 'toggle-btn expanded';
        toggleBtn.onclick = (e) => {
            const childrenContainer = nodeDiv.querySelector('.node-children');
            toggleBtn.classList.toggle('expanded');
            childrenContainer.classList.toggle('collapsed');
        };
        keyCol.appendChild(toggleBtn);
    } else {
        const spacer = document.createElement('div');
        spacer.style.width = '20px';
        keyCol.appendChild(spacer);
    }
    
    const keyInput = document.createElement('input');
    keyInput.type = 'text';
    keyInput.className = 'node-key-input';
    keyInput.value = key;
    keyInput.dataset.original = key;
    keyInput.onchange = (e) => updateKey(pathString, e.target.value);
    keyCol.appendChild(keyInput);
    rowDiv.appendChild(keyCol);
    
    // 2. Value Column
    const valCol = document.createElement('div');
    valCol.className = 'node-value-cell';
    
    if (!isComplex) {
        const valInput = document.createElement('textarea');
        valInput.className = `node-value-input type-${nodeType}`;
        valInput.value = value === null ? 'null' : value;
        valInput.rows = 1;
        
        valInput.oninput = () => autoResize(valInput);
        valInput.onchange = (e) => {
            updateValue(pathString, e.target.value);
            valInput.className = `node-value-input type-${getTypeExp(parseValStr(e.target.value))}`;
        };
        
        valCol.appendChild(valInput);
        // initial resize
        setTimeout(() => autoResize(valInput), 0);
    } else {
        const span = document.createElement('span');
        span.className = 'node-type-label';
        span.textContent = nodeType === 'array' ? 'Array []' : 'Dictionary {}';
        valCol.appendChild(span);
    }
    rowDiv.appendChild(valCol);
    
    // 3. Actions Column
    const actCol = document.createElement('div');
    actCol.className = 'node-actions-cell';
    
    if (isComplex) {
        const addBtn = document.createElement('button');
        addBtn.className = 'btn-icon add-child-btn';
        addBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>';
        addBtn.title = `Add to ${nodeType}`;
        addBtn.onclick = () => addChild(pathString, nodeType);
        actCol.appendChild(addBtn);
    }
    
    const delBtn = document.createElement('button');
    delBtn.className = 'btn-icon';
    delBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';
    delBtn.title = "Remove";
    delBtn.onclick = () => deleteNode(pathString);
    actCol.appendChild(delBtn);
    
    rowDiv.appendChild(actCol);
    nodeDiv.appendChild(rowDiv);
    
    // Recursive Children
    if (isComplex) {
        const childrenDiv = document.createElement('div');
        childrenDiv.className = 'node-children';
        
        if (nodeType === 'object') {
            Object.entries(value).forEach(([k, v]) => {
                childrenDiv.appendChild(buildNodeDOM(k, v, `${pathString}.${k}`, level + 1));
            });
        } else if (nodeType === 'array') {
            value.forEach((v, i) => {
                childrenDiv.appendChild(buildNodeDOM(i.toString(), v, `${pathString}[${i}]`, level + 1));
            });
        }
        nodeDiv.appendChild(childrenDiv);
    }
    
    return nodeDiv;
}

function renderTree(filterText = '') {
    hieraTreeRoot.innerHTML = '';
    Object.entries(currentData).forEach(([k, v]) => {
        hieraTreeRoot.appendChild(buildNodeDOM(k, v, k, 0));
    });
    
    if (filterText) {
        applyFilterVisibility(filterText.toLowerCase());
    }
}

// Data Manipulation Utilities
// This avoids mutating a lot by tracking exact path - simplified by just rendering and saving state
function getValAtPath(path) {
    // Basic lodash.get
    // Handling paths like a.b[0].c
    const segments = path.replace(/\[(\w+)\]/g, '.$1').split('.');
    let cur = currentData;
    for(let s of segments) {
        if(cur === undefined) return cur;
        cur = cur[s];
    }
    return cur;
}

function setValAtPath(path, val) {
    const segments = path.replace(/\[(\w+)\]/g, '.$1').split('.');
    const last = segments.pop();
    let cur = currentData;
    for(let s of segments) {
        cur = cur[s];
    }
    cur[last] = val;
}

function deleteValAtPath(path) {
    const segments = path.replace(/\[(\w+)\]/g, '.$1').split('.');
    const last = segments.pop();
    let cur = currentData;
    for(let s of segments) {
        cur = cur[s];
    }
    if (Array.isArray(cur)) {
        cur.splice(parseInt(last), 1);
    } else {
        delete cur[last];
    }
}

function parseValStr(str) {
    if (str === 'true') return true;
    if (str === 'false') return false;
    if (str === 'null') return null;
    if (!isNaN(str) && str.trim() !== '') return Number(str);
    try {
        if (str.startsWith('{') || str.startsWith('[')) {
            return JSON.parse(str);
        }
    } catch(e) {}
    return str;
}

// Actions
function updateKey(oldPath, newKeyText) {
    const segments = oldPath.replace(/\[(\w+)\]/g, '.$1').split('.');
    const oldKey = segments.pop();
    let cur = currentData;
    for(let s of segments) { cur = cur[s]; }
    
    if (Array.isArray(cur)) return; // Can't change array keys
    
    if (oldKey !== newKeyText) {
        cur[newKeyText] = cur[oldKey];
        delete cur[oldKey];
        markDirty();
        renderTree(searchInput.value);
    }
}

function updateValue(path, valStr) {
    const parsed = parseValStr(valStr);
    setValAtPath(path, parsed);
    markDirty();
}

function deleteNode(path) {
    deleteValAtPath(path);
    markDirty();
    renderTree(searchInput.value);
}

function addChild(path, type) {
    const obj = getValAtPath(path);
    if (type === 'object') {
        let i = 1;
        while(obj[`new_key_${i}`] !== undefined) i++;
        obj[`new_key_${i}`] = 'new_value';
    } else if (type === 'array') {
        obj.push('new_item');
    }
    markDirty();
    renderTree(searchInput.value);
}

// Save to Backend
async function saveCurrentFile() {
    if (!currentFile) return;
    
    saveBtn.innerHTML = '<span class="loading-spinner"></span> Saving...';
    try {
        const res = await fetch(`/api/files/${encodeURIComponent(currentFile)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(currentData)
        });
        
        if (!res.ok) throw new Error('Save failed');
        
        showToast('File saved successfully');
        markClean();
        
        // Reload to get properly typed strings via YAML roundtrip
        await loadFile(currentFile);
    } catch(e) {
        showToast(e.message, 'error');
    } finally {
        saveBtn.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg> Save YAML';
    }
}

// Test Catalog Diff
async function testCatalog() {
    testCatalogBtn.disabled = true;
    try {
        const res = await fetch('/api/catalog/diff', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(currentData)
        });
        const data = await res.json();
        alert(data.message || 'Catalog diff submitted.');
    } catch(e) {
        showToast('Catalog compilation failed', 'error');
    } finally {
        testCatalogBtn.disabled = false;
    }
}

// Global filter
function applyFilter() {
    const text = searchInput.value.toLowerCase();
    applyFilterVisibility(text);
}

function applyFilterVisibility(text) {
    if (!text) {
        document.querySelectorAll('.tree-node').forEach(n => n.classList.remove('hidden'));
        return;
    }
    
    const nodes = document.querySelectorAll('.tree-node');
    // Hide all first
    nodes.forEach(n => n.classList.add('hidden'));
    
    // Unhide matching and their parents
    nodes.forEach(n => {
        const keyInput = n.querySelector('.node-key-input');
        const valInput = n.querySelector('.node-value-input');
        
        const keyMatch = keyInput && keyInput.value.toLowerCase().includes(text);
        const valMatch = valInput && valInput.value.toLowerCase().includes(text);
        
        if (keyMatch || valMatch) {
            let current = n;
            // unhide self and parents
            while(current && current.classList.contains('tree-node')) {
                current.classList.remove('hidden');
                current = current.parentElement.closest('.tree-node');
            }
        }
    });
}
