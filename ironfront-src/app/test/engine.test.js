'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../lib/engine');
const { BY_ID, SESSIONS, EX } = require('../lib/exercises');
const { DEFAULTS } = require('../lib/store');

const T0 = Date.UTC(2027, 0, 4, 15, 0, 0); // Monday 4 Jan 2027, 10:00 in New York
const DAY = 86400000;
function fresh(over = {}) { const d = DEFAULTS(); Object.assign(d.profile, { bodyweight: 190, level: 'new', setup: true }, over); return d; }
/** Run a session where every set hits `reps(item)` and return the summary. */
function run(d, type, at, reps = (i) => i.target, feel = 'right') {
  d.active = E.buildSession(d, type, at);
  for (const i of d.active.items) { i.feel = feel; for (let k = 0; k < i.sets; k++) i.done.push({ w: i.w, r: reps(i) }); }
  return E.finishSession(d, at + 45 * 60000);
}

test('every exercise id in a session exists, and every exercise has a sane range', () => {
  for (const [k, s] of Object.entries(SESSIONS)) for (const slot of s.slots) for (const id of slot.pick) assert.ok(BY_ID[id], `${k}: ${id}`);
  for (const e of EX) { assert.ok(e.range[0] < e.range[1], e.id); assert.ok(e.kind === 'weight' ? e.start > 0 : e.startReps >= e.range[0], e.id); }
});

test('starting weights scale with body weight and experience and land on weights you own', () => {
  const d = fresh();
  assert.equal(E.suggestStart(d.profile, BY_ID.bench), 95); // 190 x 0.5
  assert.equal(E.suggestStart(d.profile, BY_ID.curl), 15); // 17.1 rounds down to a 15
  d.profile.level = 'exp';
  assert.equal(E.suggestStart(d.profile, BY_ID.bench), 160);
  d.profile.equip.db.list = [8, 12, 20, 35];
  assert.equal(E.suggestStart(d.profile, BY_ID.curl), 20);
  d.profile.level = 'new'; d.profile.bodyweight = 100;
  assert.equal(E.suggestStart(d.profile, BY_ID.bench), 50);
  d.profile.bodyweight = 60;
  assert.equal(E.suggestStart(d.profile, BY_ID.bench), 45); // never below the empty bar
});

test('a session only uses equipment you have and never repeats an exercise', () => {
  const d = fresh();
  d.profile.equip.bench.have = false; d.profile.equip.barbell.have = false;
  const s = E.buildSession(d, 'push', T0);
  assert.equal(s.items[0].ex, 'db_press');
  assert.equal(new Set(s.items.map((i) => i.ex)).size, s.items.length);
  d.profile.equip.db.have = false; d.profile.equip.rower.have = false; d.profile.equip.bag.have = false;
  for (const type of Object.keys(SESSIONS)) {
    const b = E.buildSession(d, type, T0);
    assert.ok(b.items.length >= 2, type);
    for (const i of b.items) assert.equal(BY_ID[i.ex].equip, 'body', `${type}: ${i.ex}`);
  }
});

test('double progression: reps climb, then the weight goes up and reps reset', () => {
  const d = fresh();
  const ex = BY_ID.curl; // 8-12
  const st = E.prescription(d, ex);
  assert.deepEqual([st.w, st.target], [15, 8]);
  const hit = () => E.progress(d.profile, ex, st, { done: Array.from({ length: st.sets }, () => ({ w: st.w, r: st.target })), feel: 'right' });
  for (let i = 0; i < 4; i++) hit();
  assert.deepEqual([st.w, st.target], [15, 12]);
  assert.equal(hit().change, 'weight');
  assert.deepEqual([st.w, st.target], [20, 8]);
});

test('easy sessions move faster, hard ones hold, and a grind does not add reps', () => {
  const d = fresh();
  const ex = BY_ID.curl, st = E.prescription(d, ex);
  const log = (r, feel) => E.progress(d.profile, ex, st, { done: Array.from({ length: st.sets }, () => ({ w: st.w, r })), feel });
  log(8, 'easy'); assert.equal(st.target, 10);
  log(10, 'hard'); assert.equal(st.target, 10);
  log(12, 'easy'); assert.deepEqual([st.w, st.target], [25, 8]); // two jumps
});

test('two misses in a row drop the weight about ten percent; one miss does not', () => {
  const d = fresh();
  const ex = BY_ID.bench, st = E.prescription(d, ex);
  st.w = 150; st.target = 8; st.n = 3;
  const miss = () => E.progress(d.profile, ex, st, { done: [{ w: 150, r: 8 }, { w: 150, r: 6 }, { w: 150, r: 5 }, { w: 150, r: 5 }] });
  assert.equal(miss().change, 'same'); assert.equal(st.w, 150);
  assert.equal(miss().change, 'down'); assert.deepEqual([st.w, st.target], [135, 6]);
});

test('changing the weight mid-session becomes the new working weight', () => {
  const d = fresh();
  const ex = BY_ID.db_ohp, st = E.prescription(d, ex);
  assert.equal(st.w, 20);
  E.progress(d.profile, ex, st, { done: [{ w: 20, r: 12 }, { w: 30, r: 9 }, { w: 30, r: 9 }, { w: 30, r: 8 }] });
  assert.deepEqual([st.w, st.target], [30, 8]);
});

test('at the heaviest dumbbell the plan keeps growing: more reps, then another set', () => {
  const d = fresh();
  d.profile.equip.db.max = 20;
  const ex = BY_ID.curl, st = E.prescription(d, ex);
  st.w = 20; st.target = 12; st.n = 5;
  const hit = () => E.progress(d.profile, ex, st, { done: Array.from({ length: st.sets }, () => ({ w: 20, r: st.target })) });
  hit(); assert.deepEqual([st.w, st.target], [20, 13]);
  st.target = 20; const r = hit();
  assert.equal(r.change, 'sets'); assert.equal(st.sets, 5);
});

test('bodyweight, timed and cardio work progress in their own units', () => {
  const d = fresh();
  const pu = E.prescription(d, BY_ID.pushup);
  E.progress(d.profile, BY_ID.pushup, pu, { done: [{ r: 8 }, { r: 8 }, { r: 8 }] });
  assert.equal(pu.target, 9);
  const pl = E.prescription(d, BY_ID.plank);
  E.progress(d.profile, BY_ID.plank, pl, { done: [{ r: 30 }, { r: 31 }, { r: 30 }] });
  assert.equal(pl.target, 35);
  const row = E.prescription(d, BY_ID.row_steady);
  assert.match(E.progress(d.profile, BY_ID.row_steady, row, { done: [{ r: 10 }] }).note, /11 min/);
  assert.match(E.progress(d.profile, BY_ID.row_steady, row, { done: [{ r: 7 }] }).note, /Short of 11/);
  const bag = E.prescription(d, BY_ID.bag);
  E.progress(d.profile, BY_ID.bag, bag, { done: [{ r: 3 }], feel: 'easy' });
  assert.equal(bag.target, 5);
});

test('finishing a session records it, awards XP and the first achievement, and sets next time', () => {
  const d = fresh();
  const sum = run(d, 'push', T0);
  assert.equal(d.active, null);
  assert.equal(d.sessions.length, 1);
  assert.ok(sum.xp >= 50 && sum.volume > 0);
  assert.ok(sum.awards.some((a) => a.id === 'first'));
  assert.equal(d.lifts.bench.target, 7);
  assert.equal(sum.prs.length, 0); // a first effort sets the baseline, it does not count as beating one
  const again = run(d, 'push', T0 + 3 * DAY);
  assert.ok(again.prs.some((p) => p.ex === 'bench'));
  assert.ok(d.awards.pr1);
});

test('an empty session is thrown away, not recorded', () => {
  const d = fresh();
  d.active = E.buildSession(d, 'legs', T0);
  assert.equal(E.finishSession(d, T0 + 60000).empty, true);
  assert.equal(d.sessions.length, 0);
});

test('the next-up suggestion rotates through the plan and calls for rest sensibly', () => {
  const d = fresh();
  assert.equal(E.recommend(d, T0).type, 'push');
  run(d, 'push', T0);
  let r = E.recommend(d, T0 + 2 * 3600000);
  assert.equal(r.type, 'pull'); assert.equal(r.rest, true); // already trained today
  r = E.recommend(d, T0 + DAY);
  assert.equal(r.rest, false);
  run(d, 'pull', T0 + DAY); run(d, 'legs', T0 + 2 * DAY);
  r = E.recommend(d, T0 + 3 * DAY);
  assert.equal(r.type, 'cardio'); assert.equal(r.rest, true); assert.match(r.note, /3 days in a row/);
  run(d, 'cardio', T0 + 4 * DAY); run(d, 'arms', T0 + 5 * DAY);
  assert.equal(E.recommend(d, T0 + 7 * DAY).type, 'push');
});

test('rotating slots change exercise from one session to the next', () => {
  const d = fresh();
  const a = E.buildSession(d, 'cardio', T0).items[0].ex;
  run(d, 'cardio', T0);
  const b = E.buildSession(d, 'cardio', T0 + DAY).items[0].ex;
  assert.notEqual(a, b);
});

test('swap offers another exercise for the same muscle, only before any set is logged', () => {
  const d = fresh();
  d.active = E.buildSession(d, 'pull', T0);
  const i = d.active.items.findIndex((x) => x.ex === 'curl');
  assert.ok(E.swapItem(d, d.active, i));
  assert.notEqual(d.active.items[i].ex, 'curl');
  assert.equal(BY_ID[d.active.items[i].ex].m[0], 'biceps');
  d.active.items[0].done.push({ w: 100, r: 5 });
  assert.equal(E.swapItem(d, d.active, 0), false);
});

test('weekly goal, streak and stat bars', () => {
  const d = fresh({ weeklyGoal: 3 });
  for (let w = 0; w < 3; w++) for (const [k, t] of [['push', 0], ['pull', 2], ['legs', 4]]) run(d, k, T0 + (w * 7 + t) * DAY);
  const s = E.stats(d, T0 + 18.5 * DAY);
  assert.deepEqual(s.week, { goal: 3, done: 3, streak: 3 });
  assert.ok(s.bars.strength > 0 && s.bars.muscle > 0);
  assert.equal(s.bars.stamina, 0);
  assert.equal(E.stats(d, T0 + 21 * DAY).week.streak, 3); // a new week has not broken it yet
  assert.equal(E.stats(d, T0 + 28 * DAY).week.streak, 0); // a missed week does
  assert.ok(d.awards.week);
});

test('levels rise with XP', () => {
  assert.equal(E.level(0).level, 1);
  assert.equal(E.level(299).level, 1);
  assert.equal(E.level(300).level, 2);
  assert.equal(E.level(900).level, 3);
  assert.equal(E.level(900).into, 0);
});

test('protein target follows body weight; measurements summarise change', () => {
  const d = fresh();
  assert.equal(E.nutrition(d, T0).proteinTarget, 150);
  d.body.push({ date: '2027-01-04', weight: 190, waist: 38, biceps: 14 }, { date: '2027-02-04', weight: 186, waist: 36.5, biceps: 14.5 });
  const b = E.bodySummary(d);
  assert.equal(b.waist.change, -1.5); assert.equal(b.biceps.change, 0.5); assert.equal(b.calves, null);
  E.checkAwards(d, T0);
  assert.ok(d.awards.waist1 && d.awards.arms && d.awards.tape);
});

test('day keys use the home time zone, weeks start on Monday', () => {
  assert.equal(E.dayKey(Date.UTC(2027, 0, 5, 3, 0, 0), 'America/New_York'), '2027-01-04');
  assert.equal(E.weekKey('2027-01-10'), '2027-01-04');
  assert.equal(E.weekKey('2027-01-11'), '2027-01-11');
});
