// Zero-dependency static server for the web/ folder.
// CLI: bun scripts/serve.mjs [--port 4173]   (or PORT=4173)
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = resolve(import.meta.dir, '..', 'web');

const SEC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), accelerometer=(), gyroscope=()',
  'cross-origin-opener-policy': 'same-origin',
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.wgsl': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

export function createStaticServer({ root = DEFAULT_ROOT } = {}) {
  const base = resolve(root);
  return createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { ...SEC_HEADERS, allow: 'GET, HEAD', 'content-type': 'text/plain' }).end('method not allowed');
        return;
      }
      const url = new URL(req.url, 'http://localhost');
      let p = decodeURIComponent(url.pathname);
      if (p === '/') p = '/index.html';
      const file = normalize(join(base, p));
      if (file !== base && !file.startsWith(base + sep)) {
        res.writeHead(403, { ...SEC_HEADERS, 'content-type': 'text/plain' }).end('forbidden');
        return;
      }
      const s = await stat(file);
      if (s.isDirectory()) { res.writeHead(404, { ...SEC_HEADERS, 'content-type': 'text/plain' }).end('not found'); return; }
      const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
      const headers = {
        ...SEC_HEADERS,
        'content-type': type,
        'content-length': s.size,
        'cache-control': 'no-store',
      };
      if (req.method === 'HEAD') { res.writeHead(200, headers).end(); return; }
      const body = await readFile(file);
      res.writeHead(200, headers).end(body);
    } catch {
      res.writeHead(404, { ...SEC_HEADERS, 'content-type': 'text/plain' }).end('not found');
    }
  });
}

export function listen(server, { port = 4173, host = '127.0.0.1', tries = 10 } = {}) {
  return new Promise((resolveListen, reject) => {
    let attempt = 0;
    const tryPort = (p) => {
      const onError = (err) => {
        server.off('listening', onListening);
        if (err.code === 'EADDRINUSE' && attempt < tries) { attempt++; tryPort(p + 1); return; }
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        const addr = server.address();
        resolveListen({ port: addr.port, host, url: `http://${host}:${addr.port}` });
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(p, host);
    };
    tryPort(port);
  });
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argPort = process.argv.indexOf('--port');
  const port = Number(argPort > -1 ? process.argv[argPort + 1] : process.env.PORT ?? 4173);
  const server = createStaticServer();
  const info = await listen(server, { port: Number.isFinite(port) ? port : 4173 });
  console.log(`Elemental Sandbox 3D: ${info.url}`);
}
