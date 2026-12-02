// Local test server (not used on Vercel).
// Serves the files in /public and runs the functions in /api the same way Vercel does.
// Usage:  npm install   then   npm run dev   then open http://localhost:3000
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

// Load DATABASE_URL from .env.local or .env (simple KEY=value lines).
for (const name of ['.env.local', '.env']) {
  const file = path.join(root, name);
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}

// URL -> API file, mirroring Vercel's file-based routing.
const routes = [
  { pattern: /^\/api\/employees$/, file: 'api/employees.js', params: [] },
  { pattern: /^\/api\/items\/([^/]+)$/, file: 'api/items/[id].js', params: ['id'] },
  { pattern: /^\/api\/activities\/start$/, file: 'api/activities/start.js', params: [] },
  { pattern: /^\/api\/activities\/finish$/, file: 'api/activities/finish.js', params: [] },
];

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function addHelpers(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => { res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); return res; };
  return res;
}

const server = http.createServer(async (req, res) => {
  addHelpers(res);
  const url = new URL(req.url, 'http://localhost');
  const route = routes.find((r) => r.pattern.test(url.pathname));
  if (route) {
    const m = url.pathname.match(route.pattern);
    req.query = Object.fromEntries(url.searchParams);
    route.params.forEach((p, i) => { req.query[p] = decodeURIComponent(m[i + 1]); });
    let raw = '';
    for await (const chunk of req) raw += chunk;
    req.body = raw && (req.headers['content-type'] || '').includes('application/json') ? (() => { try { return JSON.parse(raw); } catch { return raw; } })() : raw || undefined;
    try {
      const mod = await import(pathToFileURL(path.join(root, route.file)).href);
      await mod.default(req, res);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.status(500).json({ ok: false, error: { code: 'SERVER_ERROR', message: 'Server error' } });
    }
    return;
  }
  if (url.pathname.startsWith('/api/')) { res.status(404).json({ ok: false, error: { code: 'NOT_FOUND', message: 'Unknown API endpoint.' } }); return; }
  // Static files from /public
  let file = path.normalize(path.join(root, 'public', url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(path.join(root, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.statusCode = 404; res.end('Not found'); return;
  }
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

const port = Number(process.env.PORT || 3000);
server.listen(port, () => console.log(`PPM tracking app running at http://localhost:${port}`));
