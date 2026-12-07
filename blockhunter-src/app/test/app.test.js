'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createApp } = require('../server');
const { start, makeState, ADDR } = require('./mockpool');
const { oddsFor, closeness } = require('../lib/odds');
const { validateSettings } = require('../lib/store');
const { cleanUrl, isAddress, parseTime } = require('../lib/util');
const { evaluate } = require('../lib/alerts');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bh-'));

test('odds: realistic numbers for a 25 TH/s pool', () => {
  const o = oddsFor(25.02e12, 9.657e20);
  assert.ok(o.expectedYears > 700 && o.expectedYears < 770);
  assert.ok(o.perDay > 0 && o.perDay < 1e-5);
  assert.deepStrictEqual(oddsFor(0, 1e20).expectedDays, null);
  assert.ok(Math.abs(closeness(82.1e9, 145.09e12) - 0.000566) < 1e-6);
});

test('util: urls, addresses and times', () => {
  assert.strictEqual(cleanUrl('pool.example.com/api/'), 'https://pool.example.com');
  assert.strictEqual(cleanUrl('http://10.0.0.5:3334/'), 'http://10.0.0.5:3334');
  assert.strictEqual(cleanUrl('javascript:alert(1)'), null);
  assert.strictEqual(cleanUrl('https://user:pw@evil.com'), null);
  assert.ok(isAddress(ADDR));
  assert.ok(!isAddress('../../etc/passwd') && !isAddress('a b'));
  assert.strictEqual(parseTime('2026-12-07 14:48:29'), Date.parse('2026-12-07T14:48:29Z'));
});

test('settings: validation rejects bad input and keeps good input', () => {
  assert.throws(() => validateSettings({ addresses: [{ address: 'nope!' }] }));
  assert.throws(() => validateSettings({ theme: 'neon' }));
  assert.throws(() => validateSettings({ ntfy: { enabled: true, topic: '' } }));
  assert.throws(() => validateSettings({ ntfy: { topic: 'a/b' } }));
  const ok = validateSettings({ pollSeconds: 5, alerts: { dropPercent: 500 }, addresses: [{ address: ADDR, label: 'Home' }] });
  assert.strictEqual(ok.pollSeconds, 30);
  assert.strictEqual(ok.alerts.dropPercent, 90);
  assert.strictEqual(ok.addresses[0].label, 'Home');
});

test('alerts: first look sets baselines, then block / record / offline / recovery fire once', () => {
  const settings = validateSettings({});
  const state = {};
  const base = { ok: true, pool: { hashrate: 25e12, blocks: [] }, top: { best: 100, agent: 'NerdAxe' }, addresses: [{ address: ADDR, label: 'Home', ok: true, workers: [{ name: 'a', hashRate: 1e12, lastSeenMs: 1000 }] }] };
  let ev = evaluate({ settings, snap: base, state, poolAvg: 0, now: 1000 });
  assert.strictEqual(ev.length, 0, 'baseline only');

  const next = { ...base, pool: { hashrate: 25e12, blocks: [{ height: 1, minerAddress: ADDR, worker: 'a' }] }, top: { best: 500, agent: 'hbminer' } };
  ev = evaluate({ settings, snap: next, state, poolAvg: 0, now: 2000 });
  assert.deepStrictEqual(ev.map((e) => e.kind).sort(), ['block', 'record']);
  assert.strictEqual(ev.find((e) => e.kind === 'block').priority, 5);
  assert.strictEqual(evaluate({ settings, snap: next, state, poolAvg: 0, now: 3000 }).length, 0, 'no repeats');

  const quiet = { ...next, addresses: [{ address: ADDR, label: 'Home', ok: true, workers: [] }] };
  ev = evaluate({ settings, snap: quiet, state, poolAvg: 0, now: 2000 + 11 * 60000 });
  assert.deepStrictEqual(ev.map((e) => e.kind), ['offline']);
  assert.strictEqual(evaluate({ settings, snap: quiet, state, poolAvg: 0, now: 2000 + 12 * 60000 }).length, 0, 'offline only once');

  const back = { ...next, addresses: [{ address: ADDR, label: 'Home', ok: true, workers: [{ name: 'a', hashRate: 1e12, lastSeenMs: 2000 + 13 * 60000 }] }] };
  ev = evaluate({ settings, snap: back, state, poolAvg: 0, now: 2000 + 13 * 60000 });
  assert.deepStrictEqual(ev.map((e) => e.kind), ['recovered']);
});

test('alerts: unreachable and hashrate drop need to persist before firing', () => {
  const settings = validateSettings({});
  const state = {};
  const down = { ok: false, pool: null, top: null, addresses: [] };
  const T = 1000000;
  assert.strictEqual(evaluate({ settings, snap: down, state, poolAvg: 0, now: T }).length, 0);
  assert.deepStrictEqual(evaluate({ settings, snap: down, state, poolAvg: 0, now: T + 11 * 60000 }).map((e) => e.kind), ['unreachable']);
  const up = { ok: true, pool: { hashrate: 5e12, blocks: [] }, top: null, addresses: [] };
  const rec = evaluate({ settings, snap: up, state, poolAvg: 25e12, now: T + 12 * 60000 });
  assert.deepStrictEqual(rec.map((e) => e.kind), ['recovered']);
  // the recovery poll above was low reading number one; the third in a row fires, once
  assert.strictEqual(evaluate({ settings, snap: up, state, poolAvg: 25e12, now: T + 13 * 60000 }).length, 0);
  const drop = evaluate({ settings, snap: up, state, poolAvg: 25e12, now: T + 14 * 60000 });
  assert.deepStrictEqual(drop.map((e) => e.kind), ['drop']);
  assert.strictEqual(evaluate({ settings, snap: up, state, poolAvg: 25e12, now: T + 15 * 60000 }).length, 0, 'only once');
  const healed = { ...up, pool: { hashrate: 24e12, blocks: [] } };
  assert.deepStrictEqual(evaluate({ settings, snap: healed, state, poolAvg: 25e12, now: T + 16 * 60000 }).map((e) => e.kind), ['recovered']);
});

test('server: polls the pool, shows my workers, serves history, saves settings', async () => {
  const mock = await start(makeState());
  const app = createApp({ dataDir: tmp() });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const call = async (p, o = {}) => { const r = await fetch(base + p, { ...o, headers: { 'content-type': 'application/json', 'x-bh': '1', ...(o.headers || {}) } }); return { status: r.status, body: await r.json() }; };
  const settle = async () => { while (app.poller.polling || app.poller.again) await new Promise((r) => setTimeout(r, 20)); };
  const poll = async () => { await settle(); await app.poller.pollOnce(); await settle(); };
  try {
    let s = await call('/api/settings', { method: 'PUT', body: JSON.stringify({ poolUrl: mock.url, addresses: [{ address: ADDR, label: 'Home' }] }) });
    assert.strictEqual(s.status, 200);
    await poll();
    s = await call('/api/state');
    assert.strictEqual(s.body.ok, true);
    assert.strictEqual(s.body.pool.miners, 13);
    assert.strictEqual(s.body.addresses[0].onlineCount, 3);
    assert.ok(s.body.addresses[0].hashrate > 13e12);
    assert.ok(s.body.myOdds.expectedYears > s.body.odds.expectedYears, 'my share of the pool is smaller');
    assert.strictEqual(s.body.agents[0].agent, 'hbminer');
    const h = await call('/api/history?range=24h');
    assert.ok(h.body.pool.length > 100, 'history seeded from the pool chart');

    // a block turns up
    mock.state.pool.blocksFound = [{ height: 979172, minerAddress: ADDR, worker: 'office-hb', sessionId: 'x' }];
    await poll();
    s = await call('/api/state');
    assert.strictEqual(s.body.events[0].kind, 'block');

    // pool goes down
    mock.state.down = true;
    await poll();
    s = await call('/api/state');
    assert.strictEqual(s.body.ok, false);
    assert.ok(s.body.pool, 'last known numbers stay on screen');
  } finally { app.poller.stop(); app.server.close(); mock.server.close(); }
});

test('server: refuses changes without the header, bad input, and path tricks', async () => {
  const app = createApp({ dataDir: tmp() });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  try {
    assert.strictEqual((await fetch(base + '/api/settings', { method: 'PUT', body: '{}' })).status, 403);
    const bad = await fetch(base + '/api/settings', { method: 'PUT', headers: { 'x-bh': '1' }, body: JSON.stringify({ addresses: [{ address: '../x' }] }) });
    assert.strictEqual(bad.status, 400);
    assert.strictEqual((await fetch(base + '/..%2f..%2fetc%2fpasswd')).status, 404);
    const idx = await fetch(base + '/');
    assert.ok(idx.headers.get('content-security-policy').includes("script-src 'self'"));
  } finally { app.poller.stop(); app.server.close(); }
});
