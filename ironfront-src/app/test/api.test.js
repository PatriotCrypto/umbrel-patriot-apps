'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server');

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ironfront-'));
  let t = Date.UTC(2027, 0, 4, 15, 0, 0);
  const h = createApp({ dataDir: dir, now: () => t });
  const srv = h.app.listen(0);
  await new Promise((r) => srv.once('listening', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const j = (p, method = 'GET', body) => fetch(base + p, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { h, j, dir, tick: (ms) => { t += ms; }, close: () => { h.stop(); srv.close(); } };
}

test('setup, then a whole session through the API', async () => {
  const t = await boot();
  let s = await (await t.j('/api/state')).json();
  assert.equal(s.profile.setup, false);
  assert.equal((await t.j('/api/profile', 'PUT', { bodyweight: 20 })).status, 400);
  s = await (await t.j('/api/profile', 'PUT', { bodyweight: 190, level: 'some', setup: true, tz: 'America/New_York', equip: { pullup: { have: true }, db: { max: 60 } } })).json();
  assert.equal(s.profile.setup, true);
  assert.equal(s.profile.equip.db.max, 60);
  assert.equal(s.food.proteinTarget, 150);
  assert.equal(s.next.type, 'push');

  s = await (await t.j('/api/session/start', 'POST', { type: 'push' })).json();
  assert.ok(s.active.items.length >= 5);
  assert.equal((await t.j('/api/session/start', 'POST', { type: 'pull' })).status, 409);
  const a = s.active;
  a.items.forEach((i) => { for (let k = 0; k < i.sets; k++) i.done.push({ w: i.w, r: i.target }); i.feel = 'right'; });
  assert.equal((await t.j('/api/session', 'PUT', a)).status, 200);
  assert.equal((await t.j('/api/session', 'PUT', { ...a, id: 'nope' })).status, 409);
  t.tick(40 * 60000);
  const fin = await (await t.j('/api/session/finish', 'POST', {})).json();
  assert.equal(fin.summary.minutesTotal, 40);
  assert.ok(fin.summary.notes.length >= 5);
  assert.equal(fin.state.active, null);
  assert.equal(fin.state.recent.length, 1);
  assert.equal(fin.state.stats.week.done, 1);
  assert.equal((await t.j('/api/session/finish', 'POST', {})).status, 409);
  const w = await (await t.j('/api/widget/status')).json();
  assert.equal(w.type, 'four-stats'); assert.ok(w.refresh); assert.equal(w.items.length, 4);
  t.close();
});

test('starting weights can be corrected and snap to weights you own', async () => {
  const t = await boot();
  await t.j('/api/profile', 'PUT', { bodyweight: 200, setup: true });
  const l = (await (await t.j('/api/lifts')).json()).lifts;
  assert.equal(l.find((x) => x.id === 'bench').w, 100);
  assert.ok(!l.some((x) => x.id === 'pullup')); // no pull-up bar by default
  const r = await (await t.j('/api/lifts/bench', 'PUT', { w: 137 })).json();
  assert.equal(r.w, 135);
  await t.j('/api/profile', 'PUT', { bodyweight: 240 }); // a corrected weight is not overwritten by the suggestion
  assert.equal((await (await t.j('/api/lifts')).json()).lifts.find((x) => x.id === 'bench').w, 135);
  assert.equal((await t.j('/api/lifts/pullup', 'PUT', { target: 5 })).status, 404);
  t.close();
});

test('measurements, protein and supplements', async () => {
  const t = await boot();
  await t.j('/api/profile', 'PUT', { bodyweight: 190, setup: true });
  assert.equal((await t.j('/api/body', 'POST', {})).status, 400);
  let s = await (await t.j('/api/body', 'POST', { weight: 188.4, waist: 37.5, biceps: 14 })).json();
  assert.equal(s.bodyRows.length, 1);
  assert.equal(s.profile.bodyweight, 188.4);
  assert.ok(s.awards.find((a) => a.id === 'tape').at);
  s = await (await t.j('/api/day', 'POST', { add: 40 })).json();
  s = await (await t.j('/api/day', 'POST', { add: 25, supp: 'creatine' })).json();
  assert.equal(s.food.protein, 65);
  assert.equal(s.food.supps[0].taken, true);
  s = await (await t.j(`/api/body/${s.bodyRows[0].date}`, 'DELETE')).json();
  assert.equal(s.bodyRows.length, 0);
  t.close();
});

test('backup and restore round-trip; junk is refused; the secret award stays hidden until earned', async () => {
  const t = await boot();
  await t.j('/api/profile', 'PUT', { bodyweight: 190, name: 'W', setup: true });
  let s = await (await t.j('/api/state')).json();
  assert.ok(!s.awards.some((a) => a.id === 'cheat'));
  s = await (await t.j('/api/cheat', 'POST', {})).json();
  assert.ok(s.awards.some((a) => a.id === 'cheat'));
  const bk = await (await t.j('/api/backup')).json();
  assert.equal((await t.j('/api/restore', 'POST', { hello: 1 })).status, 400);
  await t.j('/api/profile', 'PUT', { name: 'Changed' });
  s = await (await t.j('/api/restore', 'POST', bk)).json();
  assert.equal(s.profile.name, 'W');
  t.h.stop();
  assert.ok(fs.existsSync(path.join(t.dir, 'ironfront.json')));
  t.close();
});
