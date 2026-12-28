const { app, BrowserWindow, dialog, shell } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
};

let server = null;
const activeSockets = new Set();
const fileCache = new Map();
let mainWindow = null;

function stopStaticServer() {
  if (!server) return;
  const srv = server;
  server = null;
  try {
    srv.closeIdleConnections?.();
    srv.closeAllConnections?.();
    for (const socket of activeSockets) {
      socket.destroy();
    }
    activeSockets.clear();
    srv.close();
  } catch {
    // Ignore errors during shutdown
  }
}

function readCachedFile(filePath, callback) {
  const cached = fileCache.get(filePath);
  if (cached) {
    callback(null, cached);
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (!err) {
      fileCache.set(filePath, data);
    }
    callback(err, data);
  });
}

function startStaticServer(distDir) {
  const resolvedDist = path.resolve(distDir);
  const indexHtmlPath = path.join(resolvedDist, 'index.html');

  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      let urlPath = '/';
      try {
        urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      } catch {
        res.writeHead(400);
        res.end('Bad request');
        return;
      }

      const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^[/\\]+/, '');
      const target = path.resolve(resolvedDist, relPath);

      if (target !== resolvedDist && !target.startsWith(resolvedDist + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      readCachedFile(target, (err, data) => {
        if (err) {
          readCachedFile(indexHtmlPath, (err2, html) => {
            if (err2) {
              res.writeHead(404);
              res.end('Not found');
              return;
            }
            res.writeHead(200, {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-cache',
            });
            res.end(html);
          });
          return;
        }
        const ext = path.extname(target).toLowerCase();
        const isImmutable =
          ext === '.ttf' ||
          ext === '.otf' ||
          ext === '.woff2' ||
          urlPath.startsWith('/assets/') ||
          urlPath.startsWith('/fonts/');
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': isImmutable
            ? 'public, max-age=31536000, immutable'
            : 'no-cache',
        });
        res.end(data);
      });
    });

    srv.on('connection', (socket) => {
      activeSockets.add(socket);
      socket.on('close', () => activeSockets.delete(socket));
    });

    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      resolve({ server: srv, url: `http://127.0.0.1:${srv.address().port}` });
    });
  });
}

async function createWindow() {
  const distDir = path.join(__dirname, '..', 'dist');
  const started = await startStaticServer(distDir);
  server = started.server;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'InkSheet',
    backgroundColor: '#000000',
    show: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.removeMenu();

  // Show cleanly once the first frame is ready (with safety fallback)
  let shown = false;
  const showWindow = () => {
    if (shown || !mainWindow || mainWindow.isDestroyed()) return;
    shown = true;
    mainWindow.show();
  };
  mainWindow.once('ready-to-show', showWindow);
  const showTimer = setTimeout(showWindow, 1500);

  // Electron silently blocks closing when renderer calls beforeunload preventDefault().
  // Show a native confirmation dialog so the user can always close cleanly.
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(mainWindow, {
      type: 'question',
      buttons: ['Close without saving', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: 'Unsaved changes',
      message: 'You have unsaved edits on this PDF.',
      detail: 'Close InkSheet anyway and lose your unsaved changes?',
    });
    if (choice === 0) {
      event.preventDefault();
    }
  });

  // Open external links in system browser instead of navigating inside the editor
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    clearTimeout(showTimer);
    mainWindow = null;
    stopStaticServer();
  });

  await mainWindow.loadURL(started.url);
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(createWindow);
}

app.on('before-quit', () => {
  stopStaticServer();
});

app.on('window-all-closed', () => {
  stopStaticServer();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
