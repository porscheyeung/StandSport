// Quiet static HTTP server for local dev & Playwright tests (gracefully handles aborted connections without BrokenPipeError spam)
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const port = Number(process.argv[2] || 4192);
const root = resolve(process.argv[3] || '.');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

createServer((req, res) => {
  const cleanPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let filePath = resolve(root, '.' + (cleanPath.endsWith('/') ? cleanPath + 'index.html' : cleanPath));
  if (!filePath.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const st = statSync(filePath);
    if (st.isDirectory()) filePath = join(filePath, 'index.html');
    const finalStat = statSync(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[extname(filePath)] || 'application/octet-stream',
      'Content-Length': finalStat.size,
    });
    const stream = createReadStream(filePath);
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  } catch {
    res.writeHead(404).end('Not Found');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`StandSport static server ready at http://127.0.0.1:${port}/`);
});
