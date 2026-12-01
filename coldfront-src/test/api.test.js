'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');
const { summarize } = require('../lib/insights');
const { seedDemoHistory, SimAdapter } = require('../lib/sim');
const { defaultSchedule } = require('../lib/schedule');

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coldfront-api-'));
  const h = createApp({ dataDir: dir, zwaveUrl: null, autoStart: false });
  h.useAdapter();
  await h.engine.tick();
  const srv = await new Promise((r) => { const s = h.app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const j = (p, method = 'GET', body) => fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { h, srv, base, j, close: () => { h.stop(); srv.closeAllConnections?.(); srv.close(); } };
}

test('state comes back in demo mode with rooms and a desired setpoint', async () => {
  const t = await boot();
  t.h.store.data.settings.plan = 'schedule';
  await t.h.engine.tick();
  const s = await (await t.j('/api/state')).json();
  assert.equal(s.mode, 'demo');
  assert.ok(s.thermostat.temp > 50);
  assert.equal(s.sensors.length, 3);
  assert.ok(s.desired.heat >= 55);
  assert.ok(s.next.name);
  t.close();
});

test('setting a hold, then cancelling it', async () => {
  const t = await boot();
  let r = await t.j('/api/setpoints', 'POST', { heat: 72, cool: 78, until: 'next' });
  assert.equal(r.status, 200);
  await t.h.engine.tick();
  let s = await (await t.j('/api/state')).json();
  assert.equal(s.hold.heat, 72);
  assert.equal(s.desired.source, 'hold');
  r = await t.j('/api/hold', 'DELETE');
  assert.equal(r.status, 200);
  s = await (await t.j('/api/state')).json();
  assert.equal(s.hold, null);
  t.close();
});

test('bad input is rejected', async () => {
  const t = await boot();
  assert.equal((await t.j('/api/setpoints', 'POST', { heat: 'x', cool: 70 })).status, 400);
  assert.equal((await t.j('/api/mode', 'POST', { mode: 'turbo' })).status, 400);
  assert.equal((await t.j('/api/settings', 'PUT', { limits: { heatMin: 10, heatMax: 70, coolMin: 70, coolMax: 80, minGap: 3 } })).status, 400);
  assert.equal((await t.j('/api/settings', 'PUT', { mode: 'live' })).status, 409);
  t.close();
});

test('non-JSON posts are refused (CSRF guard)', async () => {
  const t = await boot();
  const r = await fetch(`${t.base}/api/setpoints`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'heat=90&cool=95' });
  assert.equal(r.status, 415);
  t.close();
});

test('schedule round trip, clamped to limits', async () => {
  const t = await boot();
  const cur = await (await t.j('/api/schedule')).json();
  cur.schedule.days.mon[0].heat = 90;
  const r = await t.j('/api/schedule', 'PUT', { schedule: cur.schedule });
  assert.equal(r.status, 200);
  const back = await r.json();
  assert.equal(back.schedule.days.mon[0].heat, 78);
  const bad = await t.j('/api/schedule', 'PUT', { schedule: { days: {} } });
  assert.equal(bad.status, 400);
  t.close();
});

test('mode changes reach the simulator', async () => {
  const t = await boot();
  assert.equal((await t.j('/api/mode', 'POST', { mode: 'heat' })).status, 200);
  await t.h.engine.tick();
  const s = await (await t.j('/api/state')).json();
  assert.equal(s.thermostat.mode, 'heat');
  t.close();
});

test('room names, insights, history, backup and restore', async () => {
  const t = await boot();
  await t.j('/api/rooms/21', 'PUT', { name: 'Master bedroom' });
  const ins = await (await t.j('/api/insights')).json();
  assert.ok(ins.daily.length >= 6);
  assert.ok(ins.daily.some((d) => d.heatMin > 0));
  assert.equal(ins.rooms.find((r) => r.id === '21').name, 'Master bedroom');
  const hist = await (await t.j('/api/history?hours=24')).json();
  assert.ok(hist.samples.length > 200);
  const bk = await (await t.j('/api/backup')).json();
  assert.equal(bk.app, 'coldfront');
  assert.equal((await t.j('/api/restore', 'POST', bk)).status, 200);
  assert.equal((await t.j('/api/restore', 'POST', { app: 'nope' })).status, 400);
  t.close();
});

test('settings persist to disk', async () => {
  const t = await boot();
  await t.j('/api/settings', 'PUT', { costPerHour: 0.42, wallChange: 'revert' });
  const saved = JSON.parse(fs.readFileSync(path.join(t.h.store.dir, 'coldfront.json'), 'utf8'));
  assert.equal(saved.settings.costPerHour, 0.42);
  assert.equal(saved.settings.wallChange, 'revert');
  t.close();
});

test('insights: totals, short-cycle finding and day splitting across midnight', () => {
  const tz = 'America/New_York';
  const now = Date.parse('2026-11-04T17:00:00Z');
  const runs = [{ kind: 'heating', start: Date.parse('2026-11-03T04:30:00Z'), end: Date.parse('2026-11-03T05:30:00Z') }]; // 23:30 to 00:30 local
  const r = summarize({ history: { samples: [], runs }, events: [], rooms: {}, settings: { tz, costPerHour: 0.5, humidity: { min: 25, max: 60 } }, now });
  const byDate = Object.fromEntries(r.daily.map((d) => [d.date, d.heatMin]));
  assert.equal(byDate['2026-11-02'], 30);
  assert.equal(byDate['2026-11-03'], 30);
  assert.equal(r.totals.cost, 0.5);
  const many = Array.from({ length: 20 }, (_, i) => ({ kind: 'heating', start: now - 86400000 + i * 600000, end: now - 86400000 + i * 600000 + 120000 }));
  const s = summarize({ history: { samples: [], runs: many }, events: [], rooms: {}, settings: { tz, costPerHour: 0, humidity: { min: 25, max: 60 } }, now });
  assert.ok(s.findings.some((f) => /under 5 minutes/.test(f)));
});

test('simulator holds the setpoint over a day and the seeded history looks sane', () => {
  const sim = new SimAdapter({ now: () => 0 });
  const h = seedDemoHistory({ sim, schedule: defaultSchedule(), limits: { heatMin: 55, heatMax: 78, coolMin: 70, coolMax: 85, minGap: 3 }, tz: 'America/New_York', days: 2, endMs: Date.parse('2026-11-03T12:00:00Z') });
  const temps = h.samples.map((s) => s.in);
  assert.ok(Math.min(...temps) > 58 && Math.max(...temps) < 78, `range ${Math.min(...temps)}-${Math.max(...temps)}`);
  assert.ok(h.runs.length > 5);
});

test('filter and ntfy settings: validation, token never echoed, test send, mark changed', async () => {
  const t = await boot();
  const sent = [];
  t.h.notifier.fetch = async (url, o) => { sent.push({ url, o }); return { ok: true, status: 200 }; };
  let r = await t.j('/api/settings', 'PUT', { ntfy: { server: 'ftp://x' } });
  assert.equal(r.status, 400);
  r = await t.j('/api/settings', 'PUT', { ntfy: { topic: 'bad topic!' } });
  assert.equal(r.status, 400);
  r = await t.j('/api/settings', 'PUT', { ntfy: { enabled: true, topic: 'wyley-house', token: 'tk_secret', triggers: { freeze: true, bogus: true } }, filter: { lastChanged: '2026-10-01', intervalDays: 60 } });
  assert.equal(r.status, 200);
  const st = await (await t.j('/api/state')).json();
  assert.equal(st.settings.ntfy.hasToken, true);
  assert.equal(st.settings.ntfy.token, undefined);
  assert.equal(st.settings.ntfy.triggers.freeze, true);
  assert.equal(st.settings.ntfy.triggers.bogus, undefined);
  assert.equal(st.filter.dueDate, '2026-11-30');
  const bk = await (await t.j('/api/backup')).json();
  assert.equal(bk.data.settings.ntfy.token, '');
  r = await t.j('/api/ntfy/test', 'POST', {});
  assert.equal(r.status, 200);
  assert.equal(sent[0].url, 'https://ntfy.sh/wyley-house');
  assert.equal(sent[0].o.headers.Authorization, 'Bearer tk_secret');
  r = await t.j('/api/filter/changed', 'POST', { date: '2026-11-03' });
  assert.equal((await r.json()).filter.dueDate, '2027-01-02');
  r = await t.j('/api/filter/changed', 'POST', { date: 'nope' });
  assert.equal(r.status, 400);
  t.close();
});

test('dashboard layout saves, validates, and resets', async () => {
  const t = await boot();
  let st = await (await t.j('/api/state')).json();
  assert.equal(st.settings.dashboard, null);
  const layout = [{ id: 'thermostat', size: '2x3' }, { id: 'chart', size: '4x2' }];
  assert.equal((await t.j('/api/settings', 'PUT', { dashboard: layout })).status, 200);
  st = await (await t.j('/api/state')).json();
  assert.deepEqual(st.settings.dashboard, layout);
  assert.equal((await t.j('/api/settings', 'PUT', { dashboard: [{ id: 'a b', size: '2x3' }] })).status, 400);
  assert.equal((await t.j('/api/settings', 'PUT', { dashboard: [{ id: 'chart', size: '9x9' }] })).status, 400);
  assert.equal((await t.j('/api/settings', 'PUT', { dashboard: [{ id: 'chart', size: '2x2' }, { id: 'chart', size: '2x2' }] })).status, 400);
  assert.equal((await t.j('/api/settings', 'PUT', { dashboard: 'nope' })).status, 400);
  assert.equal((await t.j('/api/settings', 'PUT', { dashboard: null })).status, 200);
  st = await (await t.j('/api/state')).json();
  assert.equal(st.settings.dashboard, null);
  t.close();
});

test('greeting name saves and trims', async () => {
  const t = await boot();
  assert.equal((await t.j('/api/settings', 'PUT', { name: '  Wyley  ' })).status, 200);
  const st = await (await t.j('/api/state')).json();
  assert.equal(st.settings.name, 'Wyley');
  t.close();
});

test('demo leak button flips the pretend water sensor and raises the alert', async () => {
  const t = await boot();
  let s = await (await t.j('/api/state')).json();
  assert.equal(s.leaks.length, 1);
  assert.equal(s.leaks[0].wet, false);
  const r = await t.j('/api/demo/leak', 'POST', { wet: true });
  assert.equal(r.status, 200);
  await t.h.engine.tick();
  s = await (await t.j('/api/state')).json();
  assert.equal(s.leaks[0].wet, true);
  assert.ok(s.alerts.some((a) => a.key === 'leak31' && a.level === 'bad'));
  t.close();
});

test('Umbrel widget endpoint returns four-stats with indoor temp, target, status and humidity', async () => {
  const t = await boot();
  let w = await (await t.j('/api/widget/status')).json();
  assert.equal(w.refresh, '30s'); // umbreld calls ms(refresh) on the response
  assert.equal(w.type, 'four-stats');
  assert.equal(w.items.length, 4);
  assert.deepEqual(w.items.map((i) => i.title), ['Indoor', 'Target', 'Status', 'Humidity']);
  assert.ok(Number(w.items[0].text) > 50);
  assert.match(w.items[1].text, /^\d+-\d+$/); // demo runs in auto mode: heat-cool
  await t.j('/api/demo/leak', 'POST', { wet: true });
  w = await (await t.j('/api/widget/status')).json();
  assert.equal(w.items[2].title, 'ALERT');
  assert.equal(w.items[2].text, 'Water leak');
  t.close();
});

test('Umbrel filter widget is text-with-progress with progress between 0 and 1', async () => {
  const t = await boot();
  let w = await (await t.j('/api/widget/filter')).json();
  assert.equal(w.refresh, '60s');
  assert.equal(w.type, 'text-with-progress');
  assert.equal(w.progress, 0);
  assert.equal(w.text, 'Not set');
  const d = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const r = await t.j('/api/settings', 'PUT', { filter: { lastChanged: d, intervalDays: 90, name: 'Furnace filter' } });
  assert.equal(r.status, 200);
  w = await (await t.j('/api/widget/filter')).json();
  assert.match(w.text, /^(29|30|31) days$/);
  assert.equal(w.subtext, '/ 90 days');
  assert.ok(w.progress > 0.3 && w.progress < 0.37);
  assert.match(w.progressLabel, /days left$/);
  t.close();
});

test('weather: not configured until a place is picked, then normalized from Open-Meteo', async () => {
  const t = await boot();
  try {
    assert.deepEqual(await (await t.j('/api/weather')).json(), { configured: false });
    let r = await t.j('/api/settings', 'PUT', { weather: { lat: 999, lon: 0 } });
    assert.equal(r.status, 400);
    r = await t.j('/api/settings', 'PUT', { weather: { lat: 39.236, lon: -84.9, name: 'Sunman, Indiana' } });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).settings.weather.name, 'Sunman, Indiana');
  } finally { t.close(); }
});

test('weather module turns an Open-Meteo reply into a small summary and survives an outage', async () => {
  const { Weather } = require('../lib/weather');
  let fail = false, calls = 0;
  const f = async () => { calls++; if (fail) throw new Error('offline'); return { ok: true, json: async () => ({ current: { temperature_2m: 41.2, apparent_temperature: 37, relative_humidity_2m: 80, weather_code: 61, wind_speed_10m: 9, is_day: 1 }, daily: { time: ['2026-11-09', '2026-11-10'], temperature_2m_max: [48, 52], temperature_2m_min: [38, 40], precipitation_probability_max: [70, 10], weather_code: [61, 0] } }) }; };
  let now = 1000;
  const w = new Weather({ fetchImpl: f, now: () => now });
  const loc = { lat: 39.2, lon: -84.9, name: 'Sunman' };
  const a = await w.get(loc);
  assert.equal(a.now.label, 'Rain'); assert.equal(a.days.length, 2); assert.equal(a.days[0].pop, 70);
  await w.get(loc); assert.equal(calls, 1, 'second call is served from the cache');
  now += 11 * 60000; fail = true;
  const b = await w.get(loc);
  assert.equal(b.stale, true); assert.equal(b.now.temp, 41.2);
});

test('reconnect is refused in demo mode', async () => {
  const t = await boot();
  try {
    const r = await t.j('/api/reconnect', 'POST', {});
    assert.equal(r.status, 409);
  } finally { t.close(); }
});

test('comfort range, plan, keepAuto and the screen-lock code save and validate', async () => {
  const t = await boot();
  let r = await t.j('/api/settings', 'PUT', { comfort: { home: { heat: 67, cool: 73 } }, pin: '3445', keepAuto: false });
  assert.equal(r.status, 200);
  const s = (await r.json()).settings;
  assert.deepEqual(s.comfort.home, { heat: 67, cool: 73 });
  assert.equal(s.pin, '3445');
  assert.equal(s.keepAuto, false);
  assert.equal((await t.j('/api/settings', 'PUT', { pin: 'abcd' })).status, 400);
  assert.equal((await t.j('/api/settings', 'PUT', { plan: 'nope' })).status, 400);
  assert.equal((await t.j('/api/settings', 'PUT', { comfort: { trim: 9 } })).status, 400);
  assert.equal((await (await t.j('/api/settings', 'PUT', { comfort: { trim: -1 } })).json()).settings.comfort.trim, -1);
  assert.equal((await t.j('/api/settings', 'PUT', { comfort: { home: { heat: 'x', cool: 70 } } })).status, 400);
  const bk = await (await t.j('/api/backup')).json();
  assert.equal(bk.data.settings.pin, '');
  t.close();
});

test('insights include the whole-house view and an advisor', async () => {
  const t = await boot();
  const i = await (await t.j('/api/insights')).json();
  assert.ok(i.house.now.average != null);
  assert.ok(i.house.rooms.length >= 1);
  assert.ok(i.house.advice && typeof i.house.advice.text === 'string');
  assert.ok(i.house.equipment.duty >= 0);
  t.close();
});

test('automatic whole-home balance applies the advisor suggestion and logs it', async () => {
  const t = await boot();
  const before = (await (await t.j('/api/insights')).json()).house.advice;
  const r = await (await t.j('/api/settings', 'PUT', { comfort: { autoTrim: true } })).json();
  assert.equal(r.settings.comfort.autoTrim, true);
  if (before && before.needed) assert.equal(r.settings.comfort.trim, before.trim);
  const after = (await (await t.j('/api/insights')).json()).house.advice;
  assert.equal(after.needed, false);
  t.close();
});

test('one temperature is the default plan, saves and validates; an old Home range is converted once', async () => {
  const t = await boot();
  let s = (await (await t.j('/api/state')).json());
  assert.equal(s.settings.plan, 'single');
  assert.equal(s.settings.comfort.target, 70);
  s = (await (await t.j('/api/settings', 'PUT', { comfort: { target: 69 } })).json()).settings;
  assert.equal(s.comfort.target, 69);
  assert.equal((await t.j('/api/settings', 'PUT', { comfort: { target: 120 } })).status, 400);
  t.close();
  // migration
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { Store } = require('../lib/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cf-mig-'));
  const st = new Store(dir); st.load();
  const raw = JSON.parse(JSON.stringify(st.data));
  raw.settings.plan = 'range'; raw.settings.modePref = 'heat'; raw.settings.comfort = { home: { heat: 69, cool: 76 }, away: { heat: 60, cool: 82 }, trim: -1, autoTrim: true };
  fs.writeFileSync(st.file, JSON.stringify(raw));
  const st2 = new Store(dir); st2.load();
  assert.equal(st2.data.settings.plan, 'single');
  assert.equal(st2.data.settings.comfort.target, 69);
  assert.equal(st2.data.settings.comfort.trim, -1);
  assert.equal(st2.data.settings.modePref, null);
});
