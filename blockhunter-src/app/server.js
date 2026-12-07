'use strict';
// Block Hunter: a private dashboard for a Public Pool solo Bitcoin mining pool.
// Zero runtime dependencies. It only reads the pool's public stats; it never holds keys.
const http = require('http');
const fs = require('fs');
const path = require('path');

const { Store, validateSettings, THEMES } = require('./lib/store');
const { Poller } = require('./lib/poller');
const VERSION = require('./package.json').version;

const PUBLIC = path.join(__dirname, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
};
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; " +
  "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function createApp(opts = {}) {
  const dataDir = opts.dataDir || process.env.DATA_DIR || '/data';
  const store = new Store(dataDir);
  const poller = new Poller(store, { fetchFn: opts.fetchFn, now: opts.now });

  const send = (res, status, body, headers = {}) => {
    const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
    res.writeHead(status, {
      'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP, ...headers,
    });
    res.end(isObj ? JSON.stringify(body) : body);
  };

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > 100000) { reject(new HttpError(413, 'Too much data')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (!chunks.length) return resolve({});
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(new HttpError(400, 'That was not valid JSON')); }
      });
      req.on('error', reject);
    });
  }

  const routes = [];
  const route = (method, p, handler) => routes.push({ method, p, handler });

  route('GET', '/api/health', () => ({ ok: true, version: VERSION }));
  route('GET', '/api/state', () => poller.view());
  route('GET', '/api/history', (req, url) => poller.historySeries(url.searchParams.get('range') || '24h'));
  route('POST', '/api/refresh', () => { poller.kick(); return { ok: true }; });
  route('PUT', '/api/settings', async (req) => {
    let next;
    try { next = validateSettings(await readBody(req), store.settings); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, e.message); }
    const poolChanged = next.poolUrl !== store.settings.poolUrl;
    store.saveSettings(next);
    if (poolChanged) { store.history.length = 0; store.state.blocksSeen = undefined; store.state.record = undefined; store.state.known = {}; store.state.offline = {}; store.saveHistory(); store.saveState(); }
    poller.kick();
    return poller.view();
  });
  route('POST', '/api/ntfy/test', async () => {
    const ok = await poller.sendNtfy({ title: 'Block Hunter test', body: 'Notifications are working. You will hear from Block Hunter here.', priority: 3, tags: 'bitcoin' });
    return { ok };
  });

  async function handleApi(req, res, url) {
    const r = routes.find((x) => x.method === req.method && x.p === url.pathname);
    if (!r) return send(res, 404, { error: 'Not found' });
    // Changing anything needs a header a plain web page on another site cannot add.
    if (req.method !== 'GET' && req.headers['x-bh'] !== '1') return send(res, 403, { error: 'Missing header' });
    const out = await r.handler(req, url);
    send(res, 200, out);
  }

  function serveStatic(req, res, url) {
    let p = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.normalize(path.join(PUBLIC, p));
    if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Not found');
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP });
    fs.createReadStream(file).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      return serveStatic(req, res, url);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (!res.headersSent) send(res, status, { error: status === 500 ? 'Something went wrong' : e.message });
      if (status === 500) console.error(e);
    }
  });

  return { server, store, poller, THEMES };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.server.listen(port, '0.0.0.0', () => console.log('Block Hunter ' + VERSION + ' listening on ' + port));
  app.poller.start();
  const bye = () => { app.poller.stop(); app.server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGTERM', bye); process.on('SIGINT', bye);
}

module.exports = { createApp };
