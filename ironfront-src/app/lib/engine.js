'use strict';
const { EX, BY_ID, SESSIONS, ROTATION, MUSCLES } = require('./exercises');

const DAY = 86400000;
const LEVEL_MULT = { new: 1, some: 1.35, exp: 1.7 };
const r1 = (n) => Math.round(n * 10) / 10;

// ---------------------------------------------------------------- dates (in the person's own time zone)
function dayKey(ts, tz) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts)); }
  catch { return new Date(ts).toISOString().slice(0, 10); }
}
/** Monday of the week a day key falls in, as a day key. */
function weekKey(key) {
  const d = new Date(`${key}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - dow * DAY).toISOString().slice(0, 10);
}
const addDays = (key, n) => new Date(new Date(`${key}T12:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);

// ---------------------------------------------------------------- equipment and weights
function has(profile, equip) { return equip === 'body' || !!profile.equip?.[equip]?.have; }
function available(profile, ex) { return has(profile, ex.equip); }

/** Every weight this piece of equipment can be set to, lightest first. */
function weightsFor(profile, ex) {
  const e = profile.equip?.[ex.equip] || {};
  if (ex.equip === 'db' && Array.isArray(e.list) && e.list.length) return [...e.list].sort((a, b) => a - b);
  const min = Number(e.min) > 0 ? Number(e.min) : (ex.equip === 'db' ? 5 : 45);
  const step = Number(e.step) > 0 ? Number(e.step) : 5;
  const max = Number(e.max) >= min ? Number(e.max) : (ex.equip === 'db' ? 50 : 405);
  const out = [];
  for (let w = min; w <= max + 1e-9 && out.length < 400; w += step) out.push(r1(w));
  return out;
}
function roundWeight(profile, ex, w) {
  const list = weightsFor(profile, ex);
  let best = list[0];
  for (const x of list) { if (x <= w + 1e-9) best = x; else break; }
  return best;
}
function stepWeight(profile, ex, w, n) {
  const list = weightsFor(profile, ex);
  let i = list.findIndex((x) => Math.abs(x - w) < 1e-9);
  if (i < 0) i = list.indexOf(roundWeight(profile, ex, w));
  return list[Math.max(0, Math.min(list.length - 1, i + n))];
}
const atMax = (profile, ex, w) => { const l = weightsFor(profile, ex); return w >= l[l.length - 1] - 1e-9; };

/** A sensible first weight: a fraction of body weight scaled by experience, rounded down to what you own. */
function suggestStart(profile, ex) {
  const bw = Number(profile.bodyweight) > 0 ? Number(profile.bodyweight) : 180;
  return roundWeight(profile, ex, bw * ex.start * (LEVEL_MULT[profile.level] || 1));
}

/** The current plan for one exercise: weight, target reps (or seconds, minutes, rounds) and sets. */
function prescription(data, ex) {
  let st = data.lifts[ex.id];
  if (!st) {
    st = { target: ex.kind === 'weight' ? ex.range[0] : ex.startReps, sets: ex.sets || 1, fails: 0, n: 0, best: null };
    if (ex.kind === 'weight') st.w = suggestStart(data.profile, ex);
    if ((ex.kind === 'reps' || ex.kind === 'time') && data.profile.level && data.profile.level !== 'new') st.target = Math.min(ex.range[1], Math.round(st.target * (data.profile.level === 'exp' ? 1.6 : 1.3)));
    data.lifts[ex.id] = st;
  } else if (ex.kind === 'weight') st.w = !st.n && !st.manual ? suggestStart(data.profile, ex) : roundWeight(data.profile, ex, st.w); // untouched lifts follow body weight and experience
  return st;
}

// ---------------------------------------------------------------- building a session
function options(profile, slot) { return slot.pick.map((id) => BY_ID[id]).filter((e) => e && available(profile, e)); }

function buildItem(data, ex) {
  const st = prescription(data, ex);
  const item = { ex: ex.id, name: ex.name, kind: ex.kind, cue: ex.cue, rest: ex.rest || 0, target: st.target, sets: st.sets, done: [], feel: null, first: !st.n };
  if (ex.kind === 'weight') { item.w = st.w; item.each = ex.equip === 'db' && !ex.one; item.step = stepWeight(data.profile, ex, st.w, 1) - st.w || (st.w - stepWeight(data.profile, ex, st.w, -1)) || 5; }
  if (ex.kind === 'cardio') { item.mode = ex.mode; item.work = ex.work || 0; item.pause = ex.pause || 0; item.sets = 1; }
  if (st.best) item.best = st.best;
  return item;
}

function buildSession(data, type, now) {
  const def = SESSIONS[type];
  if (!def) throw new Error('Unknown session type');
  const used = new Set();
  const items = [];
  def.slots.forEach((slot, i) => {
    const opts = options(data.profile, slot).filter((e) => !used.has(e.id));
    if (!opts.length) return;
    let ex = opts[0];
    if (slot.rotate && opts.length > 1) {
      const k = `${type}:${i}`;
      const n = data.rot[k] || 0;
      ex = opts[n % opts.length];
    }
    used.add(ex.id);
    items.push({ ...buildItem(data, ex), slot: i });
  });
  return { id: `s${now}`, type, name: def.name, sub: def.sub, start: now, items };
}

/** Swap one exercise in the active session for the next option in its slot. */
function swapItem(data, session, index) {
  const item = session.items[index];
  const slot = SESSIONS[session.type]?.slots[item?.slot];
  if (!item || !slot || item.done.length) return false;
  const taken = new Set(session.items.map((x) => x.ex));
  // anything that trains the same main muscle and is not already in the session counts as a swap
  const main = BY_ID[item.ex].m[0];
  const pool = [...options(data.profile, slot), ...EX.filter((e) => available(data.profile, e) && e.m[0] === main && e.kind !== 'cardio' === (item.kind !== 'cardio'))]
    .filter((e, i, a) => a.findIndex((x) => x.id === e.id) === i && (e.id === item.ex || !taken.has(e.id)));
  if (pool.length < 2) return false;
  const next = pool[(pool.findIndex((e) => e.id === item.ex) + 1) % pool.length];
  session.items[index] = { ...buildItem(data, next), slot: item.slot };
  return true;
}

// ---------------------------------------------------------------- what to do next
function lastDone(data) {
  const out = {};
  for (const s of data.sessions) out[s.type] = Math.max(out[s.type] || 0, s.end || s.start);
  return out;
}

function recommend(data, now) {
  const tz = data.profile.tz;
  const last = lastDone(data);
  const today = dayKey(now, tz);
  let pick = ROTATION[0], oldest = Infinity;
  for (const t of ROTATION) { const at = last[t] || 0; if (at < oldest) { oldest = at; pick = t; } }
  const days = new Set(data.sessions.map((s) => dayKey(s.end || s.start, tz)));
  let run = 0;
  for (let k = days.has(today) ? today : addDays(today, -1); days.has(k); k = addDays(k, -1)) run += 1;
  const doneToday = days.has(today);
  const ago = oldest ? Math.floor((now - oldest) / DAY) : null;
  let note = oldest ? (ago === 0 ? 'Done earlier today' : `Last done ${ago} day${ago === 1 ? '' : 's'} ago`) : 'Not done yet';
  let rest = false;
  if (doneToday) { rest = true; note = 'You already trained today. This is next when you are ready.'; }
  else if (run >= 3) { rest = true; note = `${run} days in a row. A rest day now builds more muscle than another session.`; }
  return { type: pick, name: SESSIONS[pick].name, sub: SESSIONS[pick].sub, note, rest, last };
}

// ---------------------------------------------------------------- progression
const e1rm = (w, r) => (r > 0 && w > 0 ? r1(w * (1 + Math.min(r, 12) / 30)) : 0);

/**
 * Decide next time's numbers from what was just done. Mutates st, returns a short plain-English note.
 * log: { done: [{w, r}], feel: 'easy' | 'right' | 'hard' }
 */
function progress(profile, ex, st, log) {
  const done = (log.done || []).filter((s) => s && s.r > 0);
  if (!done.length) return { note: 'Skipped. Same plan next time.', change: 'same' };
  const feel = log.feel || 'right';
  const [lo, hi] = ex.range;
  st.n = (st.n || 0) + 1;
  const unit = ex.kind === 'time' ? ' s' : ex.kind === 'cardio' ? (ex.mode === 'steady' ? ' min' : ' rounds') : '';

  if (ex.kind === 'cardio') {
    const got = done[0].r;
    if (got >= st.target) { st.target = Math.min(hi, st.target + (feel === 'easy' ? 2 : feel === 'hard' ? 0 : 1)); st.fails = 0; return { note: feel === 'hard' ? `Tough one. Same again next time: ${st.target}${unit}.` : `Next time: ${st.target}${unit}.`, change: feel === 'hard' ? 'same' : 'up' }; }
    return { note: `Short of ${st.target}${unit}. Same target next time.`, change: 'same' };
  }

  // the working weight is the one most sets used (ties go to the later one)
  let W = st.w;
  if (ex.kind === 'weight') {
    const count = {};
    done.forEach((s) => { count[s.w] = (count[s.w] || 0) + 1; });
    W = done.map((s) => s.w).reduce((a, b) => (count[b] >= count[a] ? b : a));
  }
  const at = ex.kind === 'weight' ? done.filter((s) => s.w === W) : done;
  const all = at.length >= st.sets;
  const min = Math.min(...at.map((s) => s.r));
  const moved = ex.kind === 'weight' && Math.abs(W - st.w) > 1e-9;
  if (moved) { st.w = W; st.fails = 0; }
  const label = () => (ex.kind === 'weight' ? `${st.w} lb x ${st.target}` : `${st.target}${unit}`);
  const bump = ex.kind === 'time' ? 5 : 1;

  if (all && min >= st.target) {
    st.fails = 0;
    if (ex.kind === 'weight' && min >= hi && !atMax(profile, ex, st.w)) {
      st.w = stepWeight(profile, ex, st.w, feel === 'easy' ? 2 : 1);
      st.target = lo;
      return { note: `Top of the range on every set. Weight goes up: ${label()}.`, change: 'weight' };
    }
    const cap = ex.kind === 'weight' ? hi + 8 : hi; // out of heavier weights: keep adding reps, then a set
    if (st.target >= cap) {
      if (st.sets < 6) { st.sets += 1; st.target = ex.kind === 'weight' ? hi : Math.max(lo, Math.round(hi * 0.7)); return { note: `Maxed out the reps, so a set is added: ${st.sets} sets of ${label()}.`, change: 'sets' }; }
      return { note: `Holding at ${st.sets} sets of ${label()}.`, change: 'same' };
    }
    if (feel === 'hard' && !moved) return { note: `Hit it, but it was a grind. Same again: ${label()}.`, change: 'same' };
    st.target = Math.min(cap, st.target + bump * (feel === 'easy' ? 2 : 1));
    return { note: `All sets done. Next time: ${label()}.`, change: 'up' };
  }
  if (moved) { st.target = Math.max(lo, Math.min(hi, min)); return { note: `New working weight. Next time: ${label()}.`, change: 'same' }; }
  if (!all && min >= st.target) return { note: `Fewer sets than planned. Same plan next time: ${label()}.`, change: 'same' };
  st.fails = (st.fails || 0) + 1;
  if (st.fails >= 2) {
    st.fails = 0;
    if (ex.kind === 'weight') { st.w = roundWeight(profile, ex, st.w * 0.9); st.target = lo; return { note: `Missed twice running, so the weight drops to rebuild: ${label()}.`, change: 'down' }; }
    st.target = Math.max(lo, Math.round(st.target * 0.85));
    return { note: `Missed twice running. Target eases back to ${label()}.`, change: 'down' };
  }
  return { note: `Missed the target. Same again next time: ${label()}.`, change: 'same' };
}

function itemVolume(item) {
  if (item.kind !== 'weight') return 0;
  return item.done.reduce((a, s) => a + (s && s.r > 0 ? s.w * s.r * (item.each ? 2 : 1) : 0), 0);
}
function itemMinutes(item) {
  if (item.kind !== 'cardio') return 0;
  const got = item.done[0]?.r || 0;
  return item.mode === 'steady' ? got : (got * (item.work + item.pause)) / 60;
}

/** Close the active session: apply progression, record bests, award XP and achievements. */
function finishSession(data, now) {
  const s = data.active;
  if (!s) throw new Error('No session in progress');
  const before = new Set(Object.keys(data.awards));
  let xp = 0, sets = 0;
  const prs = [], notes = [];
  for (const item of s.items) {
    const ex = BY_ID[item.ex];
    item.done = (item.done || []).filter((x) => x && x.r > 0);
    if (!ex || !item.done.length) { notes.push({ ex: item.ex, name: item.name, note: 'Skipped.', change: 'same' }); continue; }
    const st = prescription(data, ex);
    sets += item.done.length;
    // personal bests
    let top = null;
    for (const d of item.done) {
      const score = ex.kind === 'weight' ? e1rm(d.w, d.r) : d.r;
      if (!top || score > top.score) top = { score, w: d.w, r: d.r };
    }
    if (top && (!st.best || top.score > st.best.score)) {
      if (st.best) prs.push({ ex: ex.id, name: ex.name, kind: ex.kind, w: top.w, r: top.r, score: top.score, was: st.best.score });
      st.best = { ...top, at: now };
    }
    const res = progress(data.profile, ex, st, item);
    st.last = now;
    notes.push({ ex: ex.id, name: ex.name, ...res });
    const slot = SESSIONS[s.type]?.slots[item.slot];
    if (slot?.rotate) data.rot[`${s.type}:${item.slot}`] = (data.rot[`${s.type}:${item.slot}`] || 0) + 1;
  }
  if (!sets) { data.active = null; return { empty: true }; }
  s.end = now;
  s.volume = Math.round(s.items.reduce((a, i) => a + itemVolume(i), 0));
  s.minutes = Math.round(s.items.reduce((a, i) => a + itemMinutes(i), 0));
  s.sets = sets;
  s.prs = prs.length;
  xp = 50 + sets * 10 + prs.length * 100;
  s.xp = xp;
  const levelBefore = level(data.xp).level;
  data.xp += xp;
  data.sessions.push({ id: s.id, type: s.type, name: s.name, start: s.start, end: s.end, volume: s.volume, minutes: s.minutes, sets, prs: prs.length, xp,
    items: s.items.filter((i) => i.done.length).map((i) => ({ ex: i.ex, name: i.name, kind: i.kind, each: i.each || false, mode: i.mode, work: i.work, pause: i.pause, done: i.done, feel: i.feel })) });
  data.active = null;
  checkAwards(data, now);
  const fresh = Object.keys(data.awards).filter((k) => !before.has(k)).map((k) => AWARDS.find((a) => a.id === k)).filter(Boolean).map((a) => ({ id: a.id, name: a.name, text: a.text }));
  const lv = level(data.xp);
  return { name: s.name, minutesTotal: Math.max(1, Math.round((now - s.start) / 60000)), sets, volume: s.volume, cardio: s.minutes, xp, prs, notes, awards: fresh, level: lv, leveledUp: lv.level > levelBefore };
}

// ---------------------------------------------------------------- level, stat bars, streaks
const RANKS = ['Rookie', 'Regular', 'Grinder', 'Contender', 'Heavy Hitter', 'Iron', 'Machine', 'Legend'];
function level(xp) {
  const lvl = Math.floor((Math.sqrt(1 + (8 * xp) / 300) - 1) / 2) + 1;
  const floor = 150 * lvl * (lvl - 1), next = 150 * lvl * (lvl + 1);
  return { level: lvl, rank: RANKS[Math.min(RANKS.length - 1, Math.floor((lvl - 1) / 3))], xp, into: xp - floor, need: next - floor };
}

// "strong" marks as a multiple of body weight (dumbbells: per hand). Reaching one fills that lift's share of the Strength bar.
const STANDARDS = { bench: 1.25, deadlift: 2, db_ohp: 0.4, db_row: 0.55, curl: 0.28, goblet: 0.5, calf: 0.5 };

function muscleSets(data, from, to) {
  const out = Object.fromEntries(MUSCLES.map((m) => [m, 0]));
  for (const s of data.sessions) {
    const at = s.end || s.start;
    if (at < from || at >= to) continue;
    for (const i of s.items) {
      const ex = BY_ID[i.ex];
      if (!ex || ex.kind === 'cardio') continue;
      ex.m.forEach((m, k) => { if (m in out) out[m] += i.done.length * (k === 0 ? 1 : 0.5); });
    }
  }
  return out;
}

function weeks(data, now) {
  const tz = data.profile.tz, goal = Math.max(1, data.profile.weeklyGoal || 4);
  const per = {};
  for (const s of data.sessions) { const w = weekKey(dayKey(s.end || s.start, tz)); per[w] = (per[w] || 0) + 1; }
  const thisWeek = weekKey(dayKey(now, tz));
  let streak = 0;
  for (let w = (per[thisWeek] || 0) >= goal ? thisWeek : addDays(thisWeek, -7); (per[w] || 0) >= goal; w = addDays(w, -7)) streak += 1;
  return { goal, done: per[thisWeek] || 0, streak, per, thisWeek };
}

function stats(data, now) {
  const bw = Number(data.profile.bodyweight) > 0 ? Number(data.profile.bodyweight) : 180;
  const focus = new Set(data.profile.focus || []);
  // strength
  const parts = [];
  for (const [id, ratio] of Object.entries(STANDARDS)) { const b = data.lifts[id]?.best; if (b && BY_ID[id].kind === 'weight') parts.push(Math.min(1, b.score / (bw * ratio))); }
  const strength = parts.length ? Math.round((parts.reduce((a, b) => a + b, 0) / Object.keys(STANDARDS).length) * 100) : 0;
  // muscle: weekly hard sets per muscle over the last four weeks
  const four = muscleSets(data, now - 28 * DAY, now + 1);
  const target = (m) => (focus.has(m) ? 12 : 9);
  const muscle = Math.round((MUSCLES.reduce((a, m) => a + Math.min(1, four[m] / 4 / target(m)), 0) / MUSCLES.length) * 100);
  // stamina: cardio minutes a week over the last four weeks, 60 a week fills the bar
  const mins = data.sessions.filter((s) => (s.end || s.start) >= now - 28 * DAY).reduce((a, s) => a + (s.minutes || 0), 0);
  const stamina = Math.round(Math.min(1, mins / 4 / 60) * 100);
  const wk = weeks(data, now);
  const recent = data.sessions.filter((s) => (s.end || s.start) >= now - 28 * DAY).length;
  const discipline = Math.round(Math.min(1, recent / (wk.goal * 4)) * 100);
  const week = muscleSets(data, now - 7 * DAY, now + 1);
  return {
    level: level(data.xp),
    bars: { strength, muscle, stamina, discipline },
    muscles: MUSCLES.map((m) => ({ id: m, sets: r1(week[m]), target: target(m), focus: focus.has(m) })),
    week: { goal: wk.goal, done: wk.done, streak: wk.streak },
    totals: { sessions: data.sessions.length, volume: data.sessions.reduce((a, s) => a + (s.volume || 0), 0), minutes: data.sessions.reduce((a, s) => a + (s.minutes || 0), 0), prs: data.sessions.reduce((a, s) => a + (s.prs || 0), 0) },
  };
}

// ---------------------------------------------------------------- food and supplements (targets only, no meal plans)
function nutrition(data, now) {
  const p = data.profile;
  const bw = Number(p.bodyweight) > 0 ? Number(p.bodyweight) : null;
  const per = Math.max(0.5, Math.min(1.2, Number(p.proteinPerLb) || 0.8));
  const key = dayKey(now, p.tz);
  const day = data.days[key] || { protein: 0, supps: {} };
  return { day: key, proteinTarget: bw ? Math.round((bw * per) / 5) * 5 : null, protein: day.protein || 0, per, supps: (p.supps || []).filter((s) => s.on).map((s) => ({ id: s.id, name: s.name, dose: s.dose, taken: !!day.supps?.[s.id] })) };
}
function proteinStreak(data, now) {
  const n = nutrition(data, now);
  if (!n.proteinTarget) return 0;
  let run = 0;
  for (let k = (data.days[n.day]?.protein || 0) >= n.proteinTarget ? n.day : addDays(n.day, -1); (data.days[k]?.protein || 0) >= n.proteinTarget; k = addDays(k, -1)) run += 1;
  return run;
}

// ---------------------------------------------------------------- body measurements
const BODY_FIELDS = ['weight', 'waist', 'chest', 'shoulders', 'biceps', 'calves'];
function bodySummary(data) {
  const rows = [...data.body].sort((a, b) => a.date.localeCompare(b.date));
  const out = {};
  for (const f of BODY_FIELDS) {
    const pts = rows.filter((r) => r[f] != null).map((r) => ({ date: r.date, v: r[f] }));
    out[f] = pts.length ? { first: pts[0].v, last: pts[pts.length - 1].v, change: r1(pts[pts.length - 1].v - pts[0].v), n: pts.length, pts } : null;
  }
  return out;
}

// ---------------------------------------------------------------- achievements
const best = (d, id) => d.lifts[id]?.best?.score || 0;
const AWARDS = [
  { id: 'first', name: 'Day one', text: 'Finish your first session', ok: (c) => c.n >= 1 },
  { id: 's10', name: 'Ten down', text: 'Finish 10 sessions', ok: (c) => c.n >= 10 },
  { id: 's25', name: 'Habit formed', text: 'Finish 25 sessions', ok: (c) => c.n >= 25 },
  { id: 's50', name: 'Fifty', text: 'Finish 50 sessions', ok: (c) => c.n >= 50 },
  { id: 's100', name: 'Centurion', text: 'Finish 100 sessions', ok: (c) => c.n >= 100 },
  { id: 'week', name: 'Full week', text: 'Hit your weekly session goal', ok: (c) => c.wk.done >= c.wk.goal },
  { id: 'streak4', name: 'Month strong', text: 'Hit your weekly goal 4 weeks running', ok: (c) => c.wk.streak >= 4 },
  { id: 'streak12', name: 'Quarter master', text: 'Hit your weekly goal 12 weeks running', ok: (c) => c.wk.streak >= 12 },
  { id: 'pr1', name: 'New best', text: 'Beat a personal best', ok: (c) => c.t.prs >= 1 },
  { id: 'pr25', name: 'Record breaker', text: 'Beat 25 personal bests', ok: (c) => c.t.prs >= 25 },
  { id: 'vol10k', name: 'Five tons', text: 'Lift 10,000 lb in one session', ok: (c) => c.d.sessions.some((s) => (s.volume || 0) >= 10000) },
  { id: 'vol250k', name: 'Freight', text: 'Lift 250,000 lb in total', ok: (c) => c.t.volume >= 250000 },
  { id: 'vol1m', name: 'Million pound club', text: 'Lift 1,000,000 lb in total', ok: (c) => c.t.volume >= 1000000 },
  { id: 'benchbw', name: 'Bodyweight bench', text: 'Bench press your body weight (estimated max)', ok: (c) => best(c.d, 'bench') >= c.bw },
  { id: 'dead15', name: 'Pick it up', text: 'Deadlift 1.5 times your body weight (estimated max)', ok: (c) => best(c.d, 'deadlift') >= c.bw * 1.5 },
  { id: 'plank2', name: 'Two-minute plank', text: 'Hold a plank for 120 seconds', ok: (c) => best(c.d, 'plank') >= 120 },
  { id: 'push30', name: 'Thirty straight', text: '30 push-ups in one set', ok: (c) => best(c.d, 'pushup') >= 30 },
  { id: 'cardio300', name: 'Engine', text: '300 minutes of cardio in total', ok: (c) => c.t.minutes >= 300 },
  { id: 'bag50', name: 'Fifty rounds', text: '50 rounds on the heavy bag in total', ok: (c) => c.d.sessions.reduce((a, s) => a + s.items.filter((i) => i.ex === 'bag').reduce((x, i) => x + (i.done[0]?.r || 0), 0), 0) >= 50 },
  { id: 'allfive', name: 'Well rounded', text: 'Do Push, Pull, Legs, Arms and Cardio at least once each', ok: (c) => ['push', 'pull', 'legs', 'arms', 'cardio'].every((t) => c.d.sessions.some((s) => s.type === t)) },
  { id: 'tape', name: 'On the record', text: 'Log your measurements for the first time', ok: (c) => c.d.body.length >= 1 },
  { id: 'tape8', name: 'Eight check-ins', text: 'Log measurements 8 times', ok: (c) => c.d.body.length >= 8 },
  { id: 'waist1', name: 'Belt notch', text: 'Take an inch off your waist', ok: (c) => c.body.waist && c.body.waist.change <= -1 },
  { id: 'arms', name: 'Sleeve stretcher', text: 'Add half an inch to your biceps', ok: (c) => c.body.biceps && c.body.biceps.change >= 0.5 },
  { id: 'calves', name: 'Calves showed up', text: 'Add half an inch to your calves', ok: (c) => c.body.calves && c.body.calves.change >= 0.5 },
  { id: 'protein7', name: 'Fed', text: 'Hit your protein target 7 days running', ok: (c) => c.protein >= 7 },
  { id: 'lvl10', name: 'Double digits', text: 'Reach level 10', ok: (c) => level(c.d.xp).level >= 10 },
  { id: 'cheat', name: 'Nice try', text: 'There are no cheat codes', secret: true, ok: () => false },
];

function checkAwards(data, now) {
  const st = stats(data, now);
  const c = { d: data, n: data.sessions.length, wk: st.week, t: st.totals, bw: Number(data.profile.bodyweight) > 0 ? Number(data.profile.bodyweight) : Infinity, body: bodySummary(data), protein: proteinStreak(data, now) };
  const got = [];
  for (const a of AWARDS) {
    if (data.awards[a.id]) continue;
    let ok = false;
    try { ok = !!a.ok(c); } catch { ok = false; }
    if (ok) { data.awards[a.id] = now; data.xp += 75; got.push(a.id); }
  }
  return got;
}
function awardList(data) {
  return AWARDS.filter((a) => !a.secret || data.awards[a.id]).map((a) => ({ id: a.id, name: a.name, text: a.text, at: data.awards[a.id] || null }));
}

module.exports = { dayKey, weekKey, addDays, has, available, weightsFor, roundWeight, stepWeight, suggestStart, prescription, buildSession, swapItem, recommend, progress, e1rm, finishSession, level, stats, weeks, nutrition, proteinStreak, bodySummary, BODY_FIELDS, checkAwards, awardList, AWARDS, itemVolume };
