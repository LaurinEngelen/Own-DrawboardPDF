import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const root = fileURLToPath(new URL('../dist', import.meta.url));
export function serve(port = 0) {
  const s = createServer(async (q, r) => {
    const p = normalize(join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)));
    if (p !== root && !p.startsWith(root + sep)) { r.writeHead(403).end(); return; }
    const file = p.endsWith(sep) || p === root ? join(root, 'index.html') : p;
    try { const b = await readFile(file); r.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(b); } catch { r.writeHead(404).end(); }
  });
  return new Promise((ok) => s.listen(port, '127.0.0.1', () => ok(s)));
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) { await serve(5173); console.log('http://127.0.0.1:5173'); }
