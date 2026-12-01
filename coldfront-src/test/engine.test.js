'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { Store } = require('../lib/store');
const { Engine } = require('../lib/engine');

// Tue 2026-11-03 07:00 EST (Wake period, 70/76)
const T0 = Date.parse('2026-11-03T12:00:00Z');

class FakeAdapter extends EventEmitter {
  constructor() { super(); this.kind = 'fake'; this.connected = true; this.writes = []; this.th = { nodeId: 2, temp: 68, humidity: 40, mode: 'auto', opState: 'idle', fan: 'auto', heat: 64, cool: 80, lastSeen: T0 }; this.sensors = []; this.fail = false; }
  snapshot() { return { connected: this.connected, kind: 'fake', error: null, thermostat: this.th, sensors: this.sensors }; }
  async setMode(m) { this.modes = (this.modes || []).concat(m); this.th.mode = m; }
  async setSetpoints(p) { if (this.fail) throw new Error('boom'); this.writes.push(p); if (p.heat != null) this.th.heat = p.heat; if (p.cool != null) this.th.cool = p.cool; }
}

function setup(over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coldfront-'));
  const store = new Store(dir).load();
  Object.assign(store.data.settings, { tz: 'America/New_York', plan: 'schedule', keepAuto: false }, over);
  let t = T0;
  const clock = { now: () => t, advance: (ms) => { t += ms; } };
  const engine = new Engine(store, { now: clock.now });
  const adapter = new FakeAdapter();
  engine.setAdapter(adapter, { persist: true });
  return { store, engine, adapter, clock, dir };
}

test('first tick pushes the schedule to a thermostat that disagrees', async () => {
  const { engine, adapter } = setup();
  await engine.tick();
  assert.deepEqual(adapter.writes, [{ heat: 70, cool: 76 }]);
  assert.equal(engine.last.status, 'ok');
});

test('no write when the thermostat already matches', async () => {
  const { engine, adapter } = setup();
  adapter.th.heat = 70; adapter.th.cool = 76;
  await engine.tick();
  assert.equal(adapter.writes.length, 0);
});

test('enforce off only observes', async () => {
  const { engine, adapter } = setup({ enforce: false });
  await engine.tick();
  assert.equal(adapter.writes.length, 0);
  assert.equal(engine.last.status, 'observing');
});

test('a change at the wall becomes a hold until the next period', async () => {
  const { engine, adapter, clock, store } = setup();
  await engine.tick(); // pushes 70/76
  clock.advance(5 * 60000); // 07:05, outside the 3 minute grace window
  adapter.th.heat = 73; // someone turns it up at the wall
  await engine.tick();
  assert.equal(store.data.hold.source, 'wall');
  assert.equal(store.data.hold.heat, 73);
  assert.equal(store.data.hold.until, '2026-11-03T13:30:00.000Z'); // Away at 08:30 EST
  assert.equal(store.data.events.some((e) => e.type === 'external'), true);
  assert.equal(adapter.writes.length, 1, 'Cold Front must not fight the wall change');
});

test('revert policy puts the schedule back', async () => {
  const { engine, adapter, clock, store } = setup({ wallChange: 'revert' });
  await engine.tick();
  clock.advance(5 * 60000);
  adapter.th.heat = 73;
  await engine.tick();
  assert.equal(store.data.hold, null);
  assert.deepEqual(adapter.writes.at(-1), { heat: 70, cool: null });
});

test('changes right at a period start are not treated as wall changes', async () => {
  const { engine, adapter, clock, store } = setup();
  clock.advance(-60 * 60000); // 06:00 exactly, Wake starts
  await engine.tick();
  clock.advance(60000); // 06:01
  adapter.th.heat = 71; // the thermostat's own onboard schedule disagreeing slightly
  await engine.tick();
  assert.equal(store.data.hold, null);
  assert.equal(store.data.events.some((e) => e.type === 'external'), false);
});

test('own writes are not mistaken for external changes while the thermostat catches up', async () => {
  const { engine, adapter, clock, store } = setup();
  await engine.tick();
  adapter.th.heat = 64; // thermostat has not reported our write yet
  clock.advance(30000);
  await engine.tick();
  assert.equal(store.data.hold, null);
});

test('holds expire and the schedule resumes', async () => {
  const { engine, adapter, clock, store } = setup();
  adapter.th.heat = 70; adapter.th.cool = 76;
  engine.setHold({ heat: 72, cool: 78, until: 1 });
  await engine.tick();
  assert.deepEqual(adapter.writes.at(-1), { heat: 72, cool: 78 });
  clock.advance(61 * 60000);
  await engine.tick();
  assert.equal(store.data.hold, null);
  assert.deepEqual(adapter.writes.at(-1), { heat: 70, cool: 76 });
});

test('holds are clamped to the safety limits', () => {
  const { engine } = setup();
  const h = engine.setHold({ heat: 95, cool: 60, until: 'next' });
  assert.equal(h.heat, 78);
  assert.equal(h.cool, 81);
});

test('a failed write is reported and retried after the gap', async () => {
  const { engine, adapter, clock } = setup();
  adapter.fail = true;
  await engine.tick();
  assert.equal(engine.last.status, 'write-failed');
  assert.ok(engine.alerts(adapter.snapshot(), clock.now()).some((a) => a.key === 'write'));
  adapter.fail = false;
  clock.advance(61000);
  await engine.tick();
  assert.equal(engine.last.status, 'ok');
});

test('away mode wins over the schedule and ends on time', async () => {
  const { engine, adapter, clock } = setup();
  engine.setAway({ on: true, hours: 2 });
  await engine.tick();
  assert.equal(engine.last.desired.source, 'away');
  clock.advance(3 * 3600000);
  await engine.tick();
  assert.equal(engine.last.desired.source, 'schedule');
});

test('runs and samples are recorded', async () => {
  const { engine, adapter, clock } = setup();
  adapter.th.opState = 'heating';
  await engine.tick();
  clock.advance(10 * 60000);
  adapter.th.opState = 'idle';
  await engine.tick();
  const runs = engine.hist.runs;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].kind, 'heating');
  assert.equal((runs[0].end - runs[0].start) / 60000, 10);
  assert.ok(engine.hist.samples.length >= 1);
});

test('alerts: freeze, no-heat, humidity, battery', async () => {
  const { engine, adapter, clock } = setup();
  adapter.th.temp = 44; adapter.th.heat = 70; adapter.th.cool = 76;
  adapter.sensors = [{ nodeId: 21, name: 'Basement', temp: 50, humidity: 72, battery: 10, lastSeen: clock.now() }];
  await engine.tick();
  clock.advance(46 * 60000);
  adapter.th.lastSeen = clock.now(); adapter.sensors[0].lastSeen = clock.now();
  await engine.tick();
  const keys = engine.alerts(adapter.snapshot(), clock.now()).map((a) => a.key);
  for (const k of ['freeze', 'noheat', 'hum21', 'bat21']) assert.ok(keys.includes(k), `missing ${k}`);
});

test('room-aware raises the heat setpoint when the chosen room is cold, within the cap', async () => {
  const { engine, adapter, clock } = setup({ roomAware: { enabled: true, roomId: '21', maxOffset: 3 } });
  adapter.sensors = [{ nodeId: 21, name: 'Bedroom', temp: 66, humidity: 40, battery: 80, lastSeen: clock.now() }];
  await engine.tick();
  assert.deepEqual(adapter.writes.at(-1), { heat: 73, cool: 76 }); // 70 target, room 66 -> +4 capped at +3
});

test('disconnected adapter is reported, not crashed on', async () => {
  const { engine, adapter } = setup();
  adapter.connected = false;
  await engine.tick();
  assert.equal(engine.last.status, 'disconnected');
});

test('room sensors are recorded in history even before a thermostat is paired', async () => {
  const { engine, adapter, store } = setup();
  adapter.th = null;
  adapter.sensors = [{ nodeId: 2, temp: 74, humidity: 54, battery: 100, lastSeen: T0 }];
  await engine.tick();
  const s = engine.hist.samples.at(-1);
  assert.equal(s.in, null);
  assert.deepEqual(s.rooms[2], { t: 74, h: 54 });
});

test('a hold set from the app is not mistaken for a wall change while the thermostat catches up', async () => {
  const { engine, adapter, clock, store } = setup();
  await engine.tick();
  adapter.th.heat = 70; adapter.th.cool = 76;
  engine.setHold({ heat: 66, cool: 78, until: null });
  adapter.setSetpoints = async (p) => { adapter.writes.push(p); }; // thermostat is slow to report: values stay old
  await engine.tick();
  clock.advance(30000);
  await engine.tick();
  assert.equal(store.data.events.some((e) => e.type === 'external'), false);
  assert.equal(store.data.hold.source, 'app');
  assert.equal(store.data.hold.heat, 66);
});

test('a thermostat that drops our write is reported, not turned into a hold', async () => {
  const { engine, adapter, clock, store } = setup();
  await engine.tick();
  adapter.th.heat = 60; adapter.th.cool = 80;
  engine.setHold({ heat: 66, cool: 78, until: null });
  adapter.setSetpoints = async (p) => { adapter.writes.push(p); }; // accepted, then ignored
  await engine.tick();
  clock.advance(200000);
  await engine.tick();
  assert.equal(store.data.hold.source, 'app');
  assert.equal(store.data.hold.heat, 66);
});

test('setting a hold while Away is on turns Away off so the hold actually applies', async () => {
  const { engine, adapter, store } = setup();
  await engine.tick();
  engine.setAway({ on: true });
  await engine.tick();
  engine.setHold({ heat: 68, cool: 72, until: null });
  assert.equal(store.data.away, null);
  await engine.tick();
  assert.equal(engine.last.desired.heat, 68);
  assert.equal(engine.last.desired.cool, 72);
});

test('range mode holds the Home low/high all day, ignoring the schedule', async () => {
  const { engine, adapter, clock } = setup({ plan: 'range', comfort: { home: { heat: 68, cool: 72 }, away: { heat: 62, cool: 80 } } });
  await engine.tick();
  assert.deepEqual(adapter.writes, [{ heat: 68, cool: 72 }]);
  assert.equal(engine.last.desired.label, 'Home');
  clock.advance(14 * 3600000); // 9 PM: the schedule would have changed things
  await engine.tick();
  assert.equal(engine.last.desired.heat, 68);
  assert.equal(engine.state().next, null);
});

test('range mode: Away uses the Away range, and turning it off returns to Home', async () => {
  const { engine, adapter, clock } = setup({ plan: 'range', comfort: { home: { heat: 68, cool: 72 }, away: { heat: 62, cool: 80 } } });
  await engine.tick();
  engine.setAway({ on: true });
  clock.advance(2 * 60000);
  await engine.tick();
  assert.deepEqual(adapter.writes.at(-1), { heat: 62, cool: 80 });
  engine.setAway({ on: false });
  clock.advance(2 * 60000);
  await engine.tick();
  assert.deepEqual(adapter.writes.at(-1), { heat: 68, cool: 72 });
});

test('a wall change in range mode holds for 4 hours, not forever', async () => {
  const { engine, adapter, clock, store } = setup({ plan: 'range' });
  await engine.tick();
  clock.advance(5 * 60000);
  adapter.th.heat = 71; adapter.th.cool = 75;
  await engine.tick();
  assert.equal(store.data.hold.source, 'wall');
  assert.equal(new Date(store.data.hold.until).getTime() - clock.now(), 4 * 3600000);
});

test('keep-Auto puts a thermostat that drifted to Heat back to Auto, a few tries then stops', async () => {
  const { engine, adapter, clock } = setup({ keepAuto: true });
  adapter.th.mode = 'heat'; adapter.th.temp = 72; // in range, nothing needed
  adapter.setMode = async function (m) { this.modes = (this.modes || []).concat(m); /* thermostat ignores it */ };
  for (let i = 0; i < 6; i++) { await engine.tick(); clock.advance(11 * 60000); }
  assert.deepEqual(adapter.modes, ['auto', 'auto', 'auto']);
});

test('keep-Auto respects a mode picked in the app, and leaves Off alone', async () => {
  const { engine, adapter, clock } = setup({ keepAuto: true });
  adapter.th.mode = 'heat'; adapter.th.temp = 72;
  engine.noteModeChoice('heat');
  await engine.tick();
  assert.equal(adapter.modes, undefined);
  adapter.th.mode = 'off'; engine.noteModeChoice('auto');
  clock.advance(60000); await engine.tick();
  assert.equal(adapter.modes, undefined);
});

const RANGE = { plan: 'range', keepAuto: true, comfort: { home: { heat: 68, cool: 72 }, away: { heat: 62, cool: 80 }, trim: 0 } };

test('changeover assist: Auto that will not cool a hot house gets switched to Cool, and stays there once it worked', async () => {
  const { engine, adapter, clock } = setup(RANGE);
  adapter.th.mode = 'auto'; adapter.th.temp = 75;
  await engine.tick();
  assert.equal(adapter.modes, undefined); // give Auto ten minutes first
  assert.match(engine.state().why.text, /Auto but not cooling/);
  clock.advance(11 * 60000); await engine.tick();
  assert.deepEqual(adapter.modes, ['cool']);
  assert.equal(engine.state().assist, 'cool');
  adapter.th.opState = 'cooling'; adapter.th.temp = 71; // AC ran, house back in range
  clock.advance(11 * 60000); await engine.tick();
  clock.advance(11 * 60000); await engine.tick();
  assert.deepEqual(adapter.modes, ['cool', 'auto']); // do not rest in Cool: back to Auto, which is safe if the Umbrel goes offline
  adapter.th.opState = 'idle'; adapter.th.temp = 66; // night gets cold and Auto does nothing again
  clock.advance(11 * 60000); await engine.tick();
  clock.advance(4 * 60000); await engine.tick();
  assert.deepEqual(adapter.modes, ['cool', 'auto', 'heat']);
  adapter.th.opState = 'heating'; adapter.th.temp = 70;
  clock.advance(11 * 60000); await engine.tick();
  clock.advance(11 * 60000); await engine.tick();
  assert.deepEqual(adapter.modes, ['cool', 'auto', 'heat']); // Heat is a safe place to rest
});

test('changeover assist: a thermostat stuck in Heat (no Auto support) is switched to Cool within minutes when the house is hot', async () => {
  const { engine, adapter, clock } = setup(RANGE);
  adapter.th.mode = 'heat'; adapter.th.modes = ['off', 'heat', 'cool']; adapter.th.temp = 75;
  await engine.tick();
  clock.advance(3 * 60000); await engine.tick();
  assert.deepEqual(adapter.modes, ['cool']);
});

test('no assist while the thermostat is already cooling or waiting on its compressor timer', async () => {
  const { engine, adapter, clock } = setup(RANGE);
  adapter.th.mode = 'auto'; adapter.th.temp = 75; adapter.th.opDetail = 'pending-cool';
  await engine.tick(); clock.advance(15 * 60000); await engine.tick();
  assert.equal(adapter.modes, undefined);
  assert.match(engine.state().why.text, /waiting a few minutes/);
});

test('balance trim shifts what is sent to the thermostat, not the range you chose', async () => {
  const { engine, adapter } = setup({ ...RANGE, comfort: { ...RANGE.comfort, trim: 1 } });
  adapter.th.temp = 70;
  await engine.tick();
  assert.deepEqual(adapter.writes, [{ heat: 69, cool: 73 }]);
});

test('out-of-range alert appears after 30 minutes well past a limit', async () => {
  const { engine, adapter, clock } = setup({ ...RANGE, keepAuto: false });
  adapter.th.temp = 75;
  await engine.tick();
  assert.ok(!engine.alerts(adapter.snapshot(), clock.now()).some((a) => a.key === 'range'));
  clock.advance(31 * 60000); await engine.tick();
  assert.ok(engine.alerts(adapter.snapshot(), clock.now()).some((a) => a.key === 'range'));
});

test('a bedroom sensor that sleeps for a few hours is not flagged, a day of silence is', () => {
  const { engine, clock } = setup();
  const snap = { connected: true, kind: 'fake', thermostat: { ...new FakeAdapter().th, lastSeen: clock.now() }, sensors: [{ nodeId: 7, name: 'Bedroom', temp: 70, humidity: 40, battery: 80, lastSeen: clock.now() - 6 * 3600000 }], leaks: [] };
  assert.ok(!engine.alerts(snap, clock.now()).some((a) => a.key === 'off7'));
  snap.sensors[0].lastSeen = clock.now() - 20 * 3600000;
  assert.ok(engine.alerts(snap, clock.now()).some((a) => a.key === 'off7'));
});

test('room-aware "avg" nudges toward the whole-house average', async () => {
  const { engine, adapter, clock } = setup({ roomAware: { enabled: true, roomId: 'avg', maxOffset: 3 }, plan: 'range', comfort: { home: { heat: 68, cool: 72 }, away: { heat: 62, cool: 80 } } });
  adapter.th.temp = 68;
  adapter.sensors = [{ nodeId: 7, name: 'A', temp: 64, humidity: 40, battery: 90, lastSeen: clock.now() }, { nodeId: 8, name: 'B', temp: 66, humidity: 40, battery: 90, lastSeen: clock.now() }];
  await engine.tick();
  assert.ok(engine.last.desired.heat > 68);
});

test('Heat picked in the app is single-temperature mode: it stays put and is not switched to Cool or Auto', async () => {
  const { engine, adapter, clock, store } = setup(RANGE);
  adapter.th.mode = 'heat'; adapter.th.temp = 76;
  engine.noteModeChoice('heat');
  for (let i = 0; i < 4; i++) { await engine.tick(); clock.advance(11 * 60000); }
  assert.equal(adapter.modes, undefined);
  assert.equal(store.data.settings.modePref, 'heat');
  assert.equal(engine.state().single, 'heat');
  assert.equal(engine.state().why, null);
  engine.noteModeChoice('auto');
  assert.equal(engine.state().single, null);
});

test('whole-home average covers the thermostat and included rooms, temperature and humidity', () => {
  const { engine, adapter, clock, store } = setup();
  adapter.th.temp = 74; adapter.th.humidity = 37;
  adapter.sensors = [
    { nodeId: 2, name: 'A', temp: 76, humidity: 43, battery: 100, lastSeen: clock.now() },
    { nodeId: 3, name: 'B', temp: 78, humidity: 46, battery: 100, lastSeen: clock.now() },
    { nodeId: 4, name: 'Skipped', temp: 90, humidity: 90, battery: 100, lastSeen: clock.now() },
    { nodeId: 5, name: 'Silent', temp: 50, humidity: 10, battery: 100, lastSeen: clock.now() - 9 * 3600000 },
  ];
  store.data.rooms[4] = { include: false };
  assert.deepEqual(engine.houseStats(adapter.snapshot(), clock.now()), { temp: 76, humidity: 42, count: 3, humCount: 3 });
});

const ONE = { plan: 'single', keepAuto: false, comfort: { target: 70, home: { heat: 68, cool: 72 }, away: { heat: 62, cool: 80 }, trim: 0 } };

test('one temperature: your number is the heating setpoint, with cooling standing guard a gap above', async () => {
  const { engine, adapter } = setup(ONE);
  adapter.th.temp = 69;
  await engine.tick();
  assert.deepEqual(adapter.writes, [{ heat: 70, cool: 73 }]);
  assert.equal(engine.state().side, 'heat');
});

test('one temperature: a warm house flips it to cooling to your number, and a cold one flips it back', async () => {
  const { engine, adapter, clock, store } = setup(ONE);
  adapter.th.temp = 69; await engine.tick();
  adapter.th.temp = 71.5; clock.advance(5 * 60000); await engine.tick();
  assert.equal(store.data.side, 'heat'); // a degree and a half over is not enough
  adapter.th.temp = 72.2; clock.advance(5 * 60000); await engine.tick();
  assert.equal(store.data.side, 'cool');
  assert.deepEqual(adapter.writes.at(-1), { heat: 67, cool: 70 });
  adapter.th.temp = 68.5; clock.advance(5 * 60000); await engine.tick();
  assert.equal(store.data.side, 'cool');
  adapter.th.temp = 67.9; clock.advance(5 * 60000); await engine.tick();
  assert.equal(store.data.side, 'heat');
  assert.deepEqual(adapter.writes.at(-1), { heat: 70, cool: 73 });
});

test('one temperature: no cooling on a cold day even if the sun warms the house, and always cooling in a heat wave', async () => {
  const { engine, adapter, clock, store } = setup(ONE);
  adapter.th.temp = 69; await engine.tick();
  engine.outdoor = { temp: 38, at: clock.now() };
  adapter.th.temp = 72.5; clock.advance(5 * 60000); await engine.tick();
  assert.equal(store.data.side, 'heat');
  engine.outdoor = { temp: 91, at: clock.now() };
  adapter.th.temp = 70; clock.advance(5 * 60000); await engine.tick();
  assert.equal(store.data.side, 'cool');
});

test('one temperature: balance trim and Away still apply in the background', async () => {
  const { engine, adapter, clock } = setup({ ...ONE, comfort: { ...ONE.comfort, trim: -1 } });
  adapter.th.temp = 68; await engine.tick();
  assert.deepEqual(adapter.writes.at(-1), { heat: 69, cool: 72 });
  engine.setAway({ on: true }); clock.advance(2 * 60000); await engine.tick();
  assert.deepEqual(adapter.writes.at(-1), { heat: 62, cool: 80 });
});
