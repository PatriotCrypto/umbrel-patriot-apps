'use strict';
// Rally Point: a simple food and water tracker for your group, for Umbrel.
// Express is the only dependency. Data lives in /data as one JSON file.

const fs = require('fs');
const path = require('path');
const express = require('express');

const { Store } = require('./lib/store');
const D = require('./lib/data');
const calc = require('./lib/calc');
const crops = require('./lib/crops');
const climate = require('./lib/climate');
const animals = require('./lib/animals');
const info = require('./lib/info');
const widgets = require('./lib/widgets');
const { todayIn, mmddToDate } = require('./lib/dates');

const pkg = require('./package.json');

function createApp(opts) {
  opts = opts || {};
  const dataDir = opts.dataDir || process.env.DATA_DIR || '/data';
  fs.mkdirSync(dataDir, { recursive: true });
  const store = new Store(dataDir);
  const nowFn = opts.now || (() => new Date());
  const fetchFn = opts.fetch || (typeof fetch === 'function' ? fetch : null);

  const app = express();
  app.disable('x-powered-by');

  const today = () => todayIn(process.env.TZ || '', nowFn());
  const summary = () => calc.summarize(store.data, today());

  function buildState() {
    const d = store.data;
    const s = d.settings;
    const sum = summary();
    const year = +today().slice(0, 4);
    return {
      version: pkg.version,
      today: today(),
      fresh: store.fresh,
      migrated: store.migrated,
      settings: s,
      members: sum.needs.people,
      food: sum.food,
      water: sum.water,
      animals: sum.animals,
      plots: sum.plots,
      feedItems: sum.feedItems,
      fuel: sum.fuel,
      supplies: sum.supplies,
      needs: { kcal: sum.needs.kcal, water: sum.needs.water, waterDrink: sum.needs.waterDrink, waterCook: sum.needs.waterCook, waterOther: sum.needs.waterOther, count: sum.needs.count },
      totals: sum.totals,
      calendar: crops.calendar(s.frost, year),
      frostDates: { last: mmddToDate(s.frost.last, year), first: mmddToDate(s.frost.first, year) },
    };
  }

  // ---------------------------------------------------------------- middleware
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'",
    });
    next();
  });

  // state-changing requests must carry our header (blocks cross-site form posts)
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    if (req.get('x-rp') !== '1') return res.status(403).json({ error: 'Missing X-RP header' });
    next();
  });

  app.use('/api/restore', express.json({ limit: '10mb' }));
  app.use((req, res, next) => (req.path === '/api/restore' ? next() : express.json({ limit: '256kb' })(req, res, next)));

  const ok = (res, extra) => res.json(Object.assign({ ok: true }, extra || {}));
  const bad = (res, msg, code) => res.status(code || 400).json({ error: msg });

  // ---------------------------------------------------------------- reads
  app.get('/healthz', (req, res) => res.json({ ok: true, version: pkg.version }));
  app.get('/api/state', (req, res) => res.json(buildState()));
  app.get('/api/meta', (req, res) => res.json({ kinds: animals.KINDS, water: info.WATER, radio: info.RADIO, plotTypes: D.PLOT_TYPES, feedGroups: animals.FEED_GROUPS, fuelKinds: D.FUEL_KINDS, supplyKinds: D.SUPPLY_KINDS }));

  // ---------------------------------------------------------------- settings and location
  app.put('/api/settings', (req, res) => {
    store.data.settings = D.cleanSettings(store.data.settings, req.body || {});
    store.save();
    ok(res, { settings: store.data.settings });
  });

  // step 1: look up a place (nothing is saved)
  app.post('/api/location/search', async (req, res) => {
    if (!fetchFn) return bad(res, 'This server cannot look up places.', 501);
    try { ok(res, { results: await climate.geocode(req.body && req.body.query, fetchFn) }); } catch (e) { bad(res, e.message, 502); }
  });

  // step 2: save the chosen place and work out its frost dates
  app.post('/api/location/save', async (req, res) => {
    const b = req.body || {};
    const lat = +b.lat; const lon = +b.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return bad(res, 'That place has no coordinates.');
    let frost = null; let warning = '';
    if (fetchFn) {
      try { frost = await climate.frostDates(lat, lon, fetchFn, nowFn()); } catch (e) { warning = e.message; }
    }
    const patch = { location: { label: b.label, lat, lon } };
    if (frost) patch.frost = { last: frost.last, first: frost.first, auto: true };
    if (frost && frost.rain) patch.rain = frost.rain;
    store.data.settings = D.cleanSettings(store.data.settings, patch);
    store.save();
    ok(res, { settings: store.data.settings, frost, warning });
  });

  // look up average rainfall for the saved place (cautious monthly figures for rain-fed water)
  app.post('/api/rain/refresh', async (req, res) => {
    const loc = store.data.settings.location;
    if (loc.lat == null) return bad(res, 'Save your location under Homestead first.');
    if (!fetchFn) return bad(res, 'This server cannot look up weather.', 501);
    try {
      const r = await climate.frostDates(loc.lat, loc.lon, fetchFn, nowFn());
      if (!r.rain) return bad(res, 'The weather service had no rainfall data for that place.', 502);
      store.data.settings = D.cleanSettings(store.data.settings, { rain: r.rain });
      store.save();
      ok(res, { rain: store.data.settings.rain });
    } catch (e) { bad(res, e.message, 502); }
  });

  app.delete('/api/location', (req, res) => {
    store.data.settings = D.cleanSettings(store.data.settings, { location: { label: '', lat: null, lon: null }, rain: null, frost: { last: store.data.settings.frost.last, first: store.data.settings.frost.first, auto: false } });
    store.save();
    ok(res);
  });

  // ---------------------------------------------------------------- collections
  const collOf = (req, res) => {
    const c = D.COLL[req.params.coll];
    if (!c) { bad(res, 'Unknown list', 404); return null; }
    return c;
  };

  app.post('/api/c/:coll', (req, res) => {
    const c = collOf(req, res); if (!c) return;
    if (store.data[req.params.coll].length >= c.max) return bad(res, `Limit of ${c.max} reached`);
    let doc;
    try { doc = c.clean(req.body || {}); } catch (e) { return bad(res, e.message); }
    ok(res, { rec: store.add(req.params.coll, doc) });
  });

  app.put('/api/c/:coll/:id', (req, res) => {
    const c = collOf(req, res); if (!c) return;
    if (!store.find(req.params.coll, req.params.id)) return bad(res, 'Not found', 404);
    let doc;
    try { doc = c.clean(req.body || {}); } catch (e) { return bad(res, e.message); }
    ok(res, { rec: store.update(req.params.coll, req.params.id, doc) });
  });

  app.delete('/api/c/:coll/:id', (req, res) => {
    const c = collOf(req, res); if (!c) return;
    if (!store.remove(req.params.coll, req.params.id)) return bad(res, 'Not found', 404);
    ok(res);
  });

  // +/- buttons on food and water rows
  app.post('/api/c/:coll/:id/adjust', (req, res) => {
    if (req.params.coll !== 'food' && req.params.coll !== 'water' && req.params.coll !== 'feed' && req.params.coll !== 'supplies') return bad(res, 'Not adjustable', 404);
    const rec = store.find(req.params.coll, req.params.id);
    if (!rec) return bad(res, 'Not found', 404);
    const delta = parseFloat(req.body && req.body.delta);
    if (!Number.isFinite(delta) || delta === 0) return bad(res, 'delta must be a non-zero number');
    rec.qty = Math.max(0, Math.round((rec.qty + delta) * 1000) / 1000);
    rec.updated = new Date().toISOString();
    store.save();
    ok(res, { qty: rec.qty });
  });

  // ---------------------------------------------------------------- backup and restore
  app.get('/api/backup', (req, res) => {
    res.set('Content-Disposition', `attachment; filename="rally-point-backup-${today()}.json"`);
    res.json({ app: 'rally-point', v: 2, exported: new Date().toISOString(), data: store.data });
  });

  app.post('/api/restore', (req, res) => {
    const b = req.body;
    if (!b || b.app !== 'rally-point' || !b.data || typeof b.data !== 'object') return bad(res, 'That file is not a Rally Point backup');
    store.flush();
    try { fs.copyFileSync(store.file, path.join(store.backupDir, 'before-restore.json')); } catch (e) { /* first run */ }
    try { store.replaceAll(b.data); } catch (e) { return bad(res, e.message); }
    ok(res);
  });

  // ---------------------------------------------------------------- widgets (umbrelOS home screen)
  app.get('/widgets/readiness', (req, res) => res.json(widgets.readinessWidget(summary(), store.data.settings)));
  app.get('/widgets/supplies', (req, res) => res.json(widgets.suppliesWidget(summary())));
  app.get('/widgets/water', (req, res) => res.json(widgets.waterWidget(summary())));
  app.get('/widgets/fuel', (req, res) => res.json(widgets.fuelWidget(summary(), store.data.settings)));
  app.get('/widgets/feed', (req, res) => res.json(widgets.feedWidget(summary())));
  app.get('/widgets/homestead', (req, res) => res.json(widgets.homesteadWidget(summary(), store.data.settings)));

  // ---------------------------------------------------------------- static files and errors
  app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0, etag: true, index: 'index.html' }));

  app.use('/api', (req, res) => bad(res, 'Not found', 404));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.too.large') return bad(res, 'That is too large', 413);
    if (err && err.type === 'entity.parse.failed') return bad(res, 'Could not read that request', 400);
    console.error(err);
    bad(res, 'Something went wrong', 500);
  });

  return { app, store };
}

if (require.main === module) {
  const { app, store } = createApp();
  const port = parseInt(process.env.PORT || '3967', 10);
  const server = app.listen(port, '0.0.0.0', () => console.log(`Rally Point ${pkg.version} listening on ${port}`));
  const timer = setInterval(() => { store.dailyBackup(todayIn(process.env.TZ || '', new Date())); }, 60 * 60 * 1000);
  setTimeout(() => store.dailyBackup(todayIn(process.env.TZ || '', new Date())), 5000);
  const bye = () => { clearInterval(timer); store.flush(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGTERM', bye);
  process.on('SIGINT', bye);
  process.on('unhandledRejection', (e) => console.error('unhandled rejection:', e));
  process.on('uncaughtException', (e) => console.error('uncaught exception:', e));
}

module.exports = { createApp };
