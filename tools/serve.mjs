// Small static file server: npm start  (or: node tools/serve.mjs)
// Listens on every network of this computer, so your own devices can open it too
// (over Tailscale, or on the same Wi-Fi if the firewall allows it).
// Settings: PORT=5181 (default), HOST=0.0.0.0 (default; use HOST=127.0.0.1 for this computer only).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 5181;
const HOST = process.env.HOST || '0.0.0.0';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.bin': 'application/octet-stream', '.wasm': 'application/wasm' };
// Only the files the app needs are served. Everything else in the folder (raw downloads, tools, .git,
// editor settings) stays private, even when the server is reachable from other devices.
const ALLOWED = new Set(['index.html', 'src', 'data', 'node_modules']);

function resolveFile(url) {
  let p;
  try { p = decodeURIComponent(new URL(url, 'http://x').pathname); } catch { return null; } // broken %-codes
  if (p.includes('\0')) return null;
  if (p.endsWith('/')) p += 'index.html';
  const file = path.resolve(ROOT, '.' + p);
  const rel = path.relative(ROOT, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null; // outside the project folder
  const parts = rel.split(path.sep);
  if (!ALLOWED.has(parts[0]) || parts.some((s) => s.startsWith('.'))) return null; // not part of the app
  return file;
}

http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
  const file = resolveFile(req.url);
  if (!file) { res.writeHead(404).end('not found'); return; }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
  });
}).listen(PORT, HOST, () => {
  console.log(`TUD Campus 3D is running.`);
  console.log(`  On this computer:    http://localhost:${PORT}`);
  if (HOST === '127.0.0.1' || HOST === 'localhost') { console.log('  (only this computer can open it: HOST is set to localhost)'); return; }
  // Tailscale gives every device an address in 100.64.0.0/10
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) {
    if (a.family !== 'IPv4' || a.internal) continue;
    const [x, y] = a.address.split('.').map(Number);
    if (x === 100 && y >= 64 && y <= 127) console.log(`  On your Tailscale devices: http://${a.address}:${PORT}`);
  }
}).on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Try another one, e.g.: $env:PORT=5182; npm start` : e.message);
  process.exit(1);
});
