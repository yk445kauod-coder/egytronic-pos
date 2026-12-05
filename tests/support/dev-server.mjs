// Static server for the browser check and local preview. It serves public/ under /egytronic-pos/,
// the same path GitHub Pages uses, and answers 404 for everything else. There is no API.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MOUNT = '/egytronic-pos';
const ROOT = resolve(fileURLToPath(new URL('../../public/', import.meta.url)));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

// Maps a request path under the mount to a file inside public/. Returns null when nothing matches.
async function fileFor(pathname) {
  if (pathname !== MOUNT && !pathname.startsWith(`${MOUNT}/`)) return null;
  let rel = decodeURIComponent(pathname.slice(MOUNT.length)) || '/';
  if (rel.endsWith('/')) rel += 'index.html';
  const file = normalize(join(ROOT, rel));
  if (!file.startsWith(ROOT)) return null;
  try {
    const st = await stat(file);
    return st.isDirectory() ? join(file, 'index.html') : file;
  } catch {
    return null;
  }
}

// Starts the server on a free port (0 by default). Returns the app URL and a close function.
export async function start({ port = 0 } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      const file = req.method === 'GET' || req.method === 'HEAD' ? await fileFor(pathname) : null;
      if (!file) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not found');
        return;
      }
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('Server error');
    }
  });
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  const addr = server.address();
  return {
    url: `http://127.0.0.1:${addr.port}${MOUNT}/`,
    close: () => new Promise((ok) => server.close(() => ok())),
  };
}

// npm run dev: serve on port 8787 until stopped.
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 8787);
  const s = await start({ port });
  console.log(`Egytronic POS at ${s.url}`);
}
