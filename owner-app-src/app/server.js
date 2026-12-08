'use strict';
// Minute Book: a private corporate record book. One login, no outside network calls.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const db = require('./lib/db');
const backup = require('./lib/backup');
const auth = require('./lib/auth');
const { HttpError } = require('./lib/util');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const ROUTES = [];
const COOKIE = 'owner_sid';
const OPEN = new Set(['/api/auth/status', '/api/auth/setup', '/api/auth/login']);

function route(method, pattern, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([a-z]+)/g, (_m, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  ROUTES.push({ method, re, keys, handler });
}

const SEC_HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; object-src 'self'; frame-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'",
  'Cache-Control': 'no-store'
};

function sendJson(res, status, data, extra = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { ...SEC_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra });
  res.end(body);
}
function sendFile(res, buf, type, name, inline) {
  res.writeHead(200, {
    ...SEC_HEADERS, 'Content-Type': type, 'Content-Length': buf.length,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`
  });
  res.end(buf);
}

function readBody(req, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new HttpError(413, 'Request too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  return out;
}
const setCookie = (token) => `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${token ? 43200 : 0}`;

async function handleApi(req, res, url) {
  const method = req.method;
  let matched = null, params = {};
  for (const r of ROUTES) {
    if (r.method !== method) continue;
    const m = r.re.exec(url.pathname);
    if (m) { matched = r; r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); }); break; }
  }
  if (!matched) throw new HttpError(404, 'Not found.');
  if (method !== 'GET') {
    // Cross-site request protection: custom header (cannot be sent cross-origin without a preflight we never allow) plus Origin check.
    if (req.headers['x-requested-with'] !== 'owner-app') throw new HttpError(403, 'Blocked.');
    const origin = req.headers.origin;
    if (origin) { try { if (new URL(origin).host !== req.headers.host) throw new Error(); } catch { throw new HttpError(403, 'Blocked.'); } }
  }
  const token = cookies(req)[COOKIE];
  const loggedIn = auth.checkSession(token);
  if (!OPEN.has(url.pathname) && !loggedIn) throw new HttpError(401, 'Please sign in.');
  const ctx = {
    req, res, params, token, query: Object.fromEntries(url.searchParams),
    json: async () => { const b = await readBody(req); if (!b.length) return {}; try { return JSON.parse(b.toString('utf8')); } catch { throw new HttpError(400, 'Invalid request.'); } },
    send: (data, status = 200, headers) => sendJson(res, status, data, headers),
    file: (buf, type, name, inline = false) => sendFile(res, buf, type, name, inline),
    setCookie
  };
  const out = await matched.handler(ctx);
  if (out !== undefined && !res.writableEnded) sendJson(res, 200, out);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const full = path.join(PUBLIC, path.normalize(p));
  if (!full.startsWith(PUBLIC + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) { p = '/index.html'; }
  const file = p === '/index.html' ? path.join(PUBLIC, 'index.html') : full;
  const buf = fs.readFileSync(file);
  res.writeHead(200, { ...SEC_HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Length': buf.length, 'Cache-Control': 'no-cache' });
  res.end(buf);
}

function start() {
  fs.mkdirSync(db.DATA_DIR, { recursive: true });
  if (backup.applyPendingRestore()) console.log('Restored from backup. The previous data was kept in a pre-restore folder.');
  db.open();
  for (const f of ['core', 'ledger', 'vault', 'governance', 'compliance', 'signing', 'loc', 'treasury', 'fund']) require('./routes/' + f)(route, { sendJson });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
      else throw new HttpError(405, 'Not allowed.');
    } catch (e) {
      if (res.headersSent) { res.destroy(); return; }
      if (e instanceof HttpError || e.status) sendJson(res, e.status || 400, { error: e.message, ...(e.extra || {}) });
      else if (/constraint|append-only|never/i.test(String(e.message))) sendJson(res, 400, { error: String(e.message).replace(/^.*?:\s*/, '') });
      else { console.error(e); sendJson(res, 500, { error: 'Something went wrong. Nothing was saved.' }); }
    }
  });
  server.requestTimeout = 0;
  server.listen(PORT, '0.0.0.0', () => console.log(`Minute Book listening on ${PORT}`));
  const stop = () => { server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 5000).unref(); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  return server;
}

if (require.main === module) start();
module.exports = { start, route };
