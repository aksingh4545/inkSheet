import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const OPEN_BROWSER = process.argv.includes('--open');
const APP_WINDOW = process.argv.includes('--app');
const PREFERRED_PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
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

const COMPRESSIBLE_EXTS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.webmanifest',
  '.svg',
  '.ttf',
  '.otf',
]);

const resolvedDist = path.resolve(DIST_DIR);
const indexHtmlPath = path.join(resolvedDist, 'index.html');
const fileCache = new Map();
const activeSockets = new Set();

function loadAsset(filePath) {
  const cached = fileCache.get(filePath);
  if (cached) return Promise.resolve(cached);

  return new Promise((resolve, reject) => {
    fs.readFile(filePath, (err, data) => {
      if (err) return reject(err);
      const ext = path.extname(filePath).toLowerCase();
      const etag = `"${crypto.createHash('sha1').update(data).digest('hex').slice(0, 16)}"`;
      const entry = { raw: data, gzip: null, ext, etag };

      if (COMPRESSIBLE_EXTS.has(ext) && data.length > 1024) {
        zlib.gzip(data, { level: zlib.constants.Z_BEST_SPEED }, (zErr, gz) => {
          if (!zErr && gz.length < data.length) {
            entry.gzip = gz;
          }
          fileCache.set(filePath, entry);
          resolve(entry);
        });
      } else {
        fileCache.set(filePath, entry);
        resolve(entry);
      }
    });
  });
}

async function sendFile(req, res, filePath, urlPath = '') {
  let asset;
  try {
    asset = await loadAsset(filePath);
  } catch {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const isServiceWorker = urlPath === '/sw.js';
  const isImmutable =
    !isServiceWorker &&
    (asset.ext === '.ttf' ||
      asset.ext === '.otf' ||
      asset.ext === '.woff2' ||
      urlPath.startsWith('/assets/') ||
      urlPath.startsWith('/fonts/') ||
      urlPath.startsWith('/icons/'));

  const headers = {
    'Content-Type': MIME_TYPES[asset.ext] || 'application/octet-stream',
    'Cache-Control': isServiceWorker
      ? 'no-cache, no-store, must-revalidate'
      : isImmutable
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
    ETag: asset.etag,
    Vary: 'Accept-Encoding',
  };
  if (isServiceWorker) {
    headers['Service-Worker-Allowed'] = '/';
  }

  if (req.headers['if-none-match'] === asset.etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }

  const acceptEncoding = req.headers['accept-encoding'] || '';
  const useGzip = asset.gzip && /\bgzip\b/i.test(acceptEncoding);
  const body = useGzip ? asset.gzip : asset.raw;

  if (useGzip) {
    headers['Content-Encoding'] = 'gzip';
  }
  headers['Content-Length'] = body.length;

  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405);
    res.end('Method not allowed');
    return;
  }

  let urlPath = '/';
  try {
    urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end('{"ok":true}');
    return;
  }

  const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^[/\\]+/, '');
  const target = path.resolve(resolvedDist, relPath);

  if (target !== resolvedDist && !target.startsWith(resolvedDist + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(target, (err, stat) => {
    if (!err && stat.isFile()) {
      sendFile(req, res, target, urlPath);
    } else if (path.extname(urlPath)) {
      res.writeHead(404);
      res.end('Not found');
    } else {
      sendFile(req, res, indexHtmlPath, '/index.html');
    }
  });
});

server.on('connection', (socket) => {
  activeSockets.add(socket);
  socket.on('close', () => activeSockets.delete(socket));
});

function shutdown() {
  server.closeIdleConnections?.();
  server.closeAllConnections?.();
  for (const socket of activeSockets) {
    socket.destroy();
  }
  activeSockets.clear();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

function openInBrowser(url) {
  if (process.platform === 'win32') {
    if (APP_WINDOW) {
      const edgePaths = [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ];
      const edge = edgePaths.find((p) => fs.existsSync(p));
      if (edge) {
        exec(`"${edge}" --app=${url} --window-size=1280,820`);
        return;
      }
    }
    exec(`start "" "${url}"`);
  } else if (process.platform === 'darwin') {
    exec(`open "${url}"`);
  } else {
    exec(`xdg-open "${url}"`);
  }
}

function listenOn(port) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && port !== 0) {
      listenOn(0);
    } else {
      console.error(err);
      process.exit(1);
    }
  });

  server.listen(port, HOST, () => {
    const addr = server.address();
    const displayHost = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
    const url = `http://${displayHost}:${addr.port}`;
    console.log(`\n  InkSheet website is running at ${url}`);
    console.log(`  Open that URL in your browser. Close this window to stop.\n`);
    if (OPEN_BROWSER) openInBrowser(url);
  });
}

listenOn(PREFERRED_PORT);
