'use strict';
const path = require('node:path');
const express = require('express');
const { Store } = require('./lib/store');
const E = require('./lib/engine');
const { EX, BY_ID, SESSIONS, MUSCLES } = require('./lib/exercises');

const THEMES = ['vice', 'chalk', 'iron', 'night'];
const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function createApp({ dataDir, now = () => Date.now() } = {}) {
  const store = new Store(dataDir).load();
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));
  const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
  const d = () => store.data;

  function state() {
    const data = d(), t = now();
    return {
      now: t,
      profile: data.profile,
      themes: THEMES,
      next: E.recommend(data, t),
      sessionTypes: Object.entries(SESSIONS).map(([id, s]) => ({ id, name: s.name, sub: s.sub, last: data.sessions.filter((x) => x.type === id).reduce((a, x) => Math.max(a, x.end || x.start), 0) || null })),
      active: data.active,
      stats: E.stats(data, t),
      food: E.nutrition(data, t),
      body: E.bodySummary(data),
      bodyRows: [...data.body].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60),
      awards: E.awardList(data),
      recent: data.sessions.slice(-12).reverse().map((s) => ({ id: s.id, type: s.type, name: s.name, end: s.end, sets: s.sets, volume: s.volume, minutes: s.minutes, prs: s.prs, took: Math.max(1, Math.round((s.end - s.start) / 60000)) })),
    };
  }

  app.get('/healthz', (req, res) => res.json({ ok: true }));
  app.get('/api/state', (req, res) => res.json(state()));

  // ---- profile and equipment
  function applyProfile(p, b) {
    if (b.name !== undefined) p.name = String(b.name).trim().slice(0, 40);
    if (b.bodyweight !== undefined) { const w = num(b.bodyweight); if (w != null && (w < 60 || w > 600)) throw new Error('Body weight should be between 60 and 600 lb'); p.bodyweight = w; }
    if (b.level !== undefined) { if (!['new', 'some', 'exp'].includes(b.level)) throw new Error('Unknown experience level'); p.level = b.level; }
    if (b.tz !== undefined && typeof b.tz === 'string' && b.tz.length < 60) { try { new Intl.DateTimeFormat('en-CA', { timeZone: b.tz }); p.tz = b.tz; } catch { /* keep the old one */ } }
    if (b.weeklyGoal !== undefined) p.weeklyGoal = clamp(Math.round(num(b.weeklyGoal) || 4), 1, 7);
    if (b.theme !== undefined) { if (!THEMES.includes(b.theme)) throw new Error('Unknown theme'); p.theme = b.theme; }
    if (b.restSound !== undefined) p.restSound = !!b.restSound;
    if (b.proteinPerLb !== undefined) p.proteinPerLb = clamp(num(b.proteinPerLb) || 0.8, 0.5, 1.2);
    if (Array.isArray(b.focus)) p.focus = b.focus.filter((m) => MUSCLES.includes(m));
    if (b.equip && typeof b.equip === 'object') {
      for (const k of Object.keys(p.equip)) {
        const e = b.equip[k];
        if (!e || typeof e !== 'object') continue;
        if (e.have !== undefined) p.equip[k].have = !!e.have;
        if (k === 'bench' || k === 'barbell' || k === 'db') {
          const min = num(e.min), step = num(e.step), max = num(e.max);
          if (min != null) { if (min <= 0 || min > 500) throw new Error('Lightest weight is out of range'); p.equip[k].min = min; }
          if (step != null) { if (step < 0.5 || step > 50) throw new Error('Weight jump should be between 0.5 and 50 lb'); p.equip[k].step = step; }
          if (max != null) { if (max < p.equip[k].min || max > 1000) throw new Error('Heaviest weight is out of range'); p.equip[k].max = max; }
        }
        if (k === 'db' && e.list !== undefined) {
          const list = Array.isArray(e.list) ? e.list : String(e.list || '').split(/[\s,]+/);
          const nums = [...new Set(list.map(Number).filter((n) => n > 0 && n <= 300))].sort((a, c) => a - c);
          p.equip.db.list = nums.length ? nums : null;
        }
      }
    }
    if (Array.isArray(b.supps)) {
      p.supps = b.supps.slice(0, 12).map((s, i) => ({ id: String(s.id || `s${i}${Date.now() % 100000}`).slice(0, 24), name: String(s.name || '').trim().slice(0, 30), dose: String(s.dose || '').trim().slice(0, 20), on: s.on !== false })).filter((s) => s.name);
    }
  }
  app.put('/api/profile', (req, res) => {
    const b = req.body || {};
    try { applyProfile(d().profile, b); } catch (e) { return bad(res, e.message); }
    if (b.setup === true) d().profile.setup = true;
    store.touch();
    res.json(state());
  });

  // ---- starting weights: what the app would begin each lift at, and a way to correct any of them
  app.get('/api/lifts', (req, res) => {
    const data = d();
    res.json({ lifts: EX.filter((e) => E.available(data.profile, e)).map((e) => {
      const st = E.prescription(data, e);
      return { id: e.id, name: e.name, kind: e.kind, mode: e.mode, each: e.equip === 'db' && !e.one, m: e.m, w: st.w, target: st.target, sets: st.sets, best: st.best, n: st.n || 0, range: e.range };
    }) });
    store.touch();
  });
  app.put('/api/lifts/:id', (req, res) => {
    const ex = BY_ID[req.params.id];
    if (!ex || !E.available(d().profile, ex)) return bad(res, 'Unknown exercise', 404);
    const st = E.prescription(d(), ex), b = req.body || {};
    if (b.nudge !== undefined && ex.kind === 'weight') { st.w = E.stepWeight(d().profile, ex, st.w, Number(b.nudge) > 0 ? 1 : -1); st.fails = 0; st.manual = true; }
    if (b.w !== undefined && ex.kind === 'weight') { const w = num(b.w); if (w == null || w <= 0) return bad(res, 'Weight must be a number'); st.w = E.roundWeight(d().profile, ex, w); st.fails = 0; st.manual = true; }
    if (b.target !== undefined) { const t = num(b.target); if (t == null || t < 1) return bad(res, 'Target must be a number'); st.target = clamp(Math.round(t), 1, 600); }
    if (b.sets !== undefined && ex.kind !== 'cardio') st.sets = clamp(Math.round(num(b.sets) || st.sets), 1, 6);
    store.touch();
    res.json({ ok: true, w: st.w, target: st.target, sets: st.sets });
  });
  app.get('/api/lifts/:id/history', (req, res) => {
    const ex = BY_ID[req.params.id];
    if (!ex) return bad(res, 'Unknown exercise', 404);
    const rows = [];
    for (const s of d().sessions) for (const i of s.items) if (i.ex === ex.id) rows.push({ at: s.end, done: i.done, top: Math.max(...i.done.map((x) => (ex.kind === 'weight' ? E.e1rm(x.w, x.r) : x.r))) });
    res.json({ id: ex.id, name: ex.name, kind: ex.kind, rows: rows.slice(-60) });
  });

  // ---- sessions
  app.post('/api/session/start', (req, res) => {
    const data = d(), type = String(req.body?.type || '');
    if (!SESSIONS[type]) return bad(res, 'Unknown session type');
    if (data.active && !req.body?.replace) return bad(res, 'A session is already in progress', 409);
    const s = E.buildSession(data, type, now());
    if (!s.items.length) return bad(res, 'None of your equipment fits this session. Check Settings.');
    data.active = s;
    store.touch();
    res.json(state());
  });
  // The phone is the source of truth while a session is running: it sends back what has been logged so far.
  app.put('/api/session', (req, res) => {
    const data = d(), s = data.active, b = req.body || {};
    if (!s || b.id !== s.id) return bad(res, 'That session is no longer in progress', 409);
    if (!Array.isArray(b.items) || b.items.length !== s.items.length) return bad(res, 'Session does not match');
    b.items.forEach((bi, i) => {
      const it = s.items[i];
      if (!bi || bi.ex !== it.ex) return;
      it.done = (Array.isArray(bi.done) ? bi.done : []).slice(0, 12).map((x) => ({ w: it.kind === 'weight' ? clamp(num(x?.w) || 0, 0, 2000) : undefined, r: clamp(Math.round(num(x?.r) || 0), 0, 5000) })).filter((x) => x.r > 0);
      if (it.kind === 'weight' && num(bi.w) > 0) it.w = num(bi.w);
      it.feel = ['easy', 'right', 'hard'].includes(bi.feel) ? bi.feel : null;
    });
    store.touch();
    res.json({ ok: true });
  });
  app.post('/api/session/swap', (req, res) => {
    const data = d();
    if (!data.active) return bad(res, 'No session in progress', 409);
    if (!E.swapItem(data, data.active, Number(req.body?.index))) return bad(res, 'Nothing to swap this for with your equipment');
    store.touch();
    res.json(state());
  });
  app.post('/api/session/finish', (req, res) => {
    if (!d().active) return bad(res, 'No session in progress', 409);
    const summary = E.finishSession(d(), now());
    store.flush();
    res.json({ summary, state: state() });
  });
  app.post('/api/session/cancel', (req, res) => { d().active = null; store.touch(); res.json(state()); });
  app.delete('/api/sessions/:id', (req, res) => {
    const data = d(), i = data.sessions.findIndex((s) => s.id === req.params.id);
    if (i < 0) return bad(res, 'Not found', 404);
    data.xp = Math.max(0, data.xp - (data.sessions[i].xp || 0));
    data.sessions.splice(i, 1);
    store.touch();
    res.json(state());
  });

  // ---- body measurements
  app.post('/api/body', (req, res) => {
    const b = req.body || {}, data = d();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : E.dayKey(now(), data.profile.tz);
    const row = { date };
    for (const f of E.BODY_FIELDS) { const v = num(b[f]); if (v != null) { if (v <= 0 || v > 700) return bad(res, `${f} looks wrong`); row[f] = Math.round(v * 100) / 100; } }
    if (Object.keys(row).length < 2) return bad(res, 'Enter one or more measurements');
    const i = data.body.findIndex((r) => r.date === date);
    if (i >= 0) data.body[i] = { ...data.body[i], ...row }; else { data.body.push(row); data.xp += 20; }
    if (row.weight) data.profile.bodyweight = row.weight; // protein target and starting weights follow the scale
    E.checkAwards(data, now());
    store.touch();
    res.json(state());
  });
  app.delete('/api/body/:date', (req, res) => { const data = d(); data.body = data.body.filter((r) => r.date !== req.params.date); store.touch(); res.json(state()); });

  // ---- protein and supplements for today
  app.post('/api/day', (req, res) => {
    const data = d(), b = req.body || {}, key = E.dayKey(now(), data.profile.tz);
    const day = (data.days[key] ||= { protein: 0, supps: {} });
    if (b.add !== undefined) day.protein = clamp(Math.round((day.protein || 0) + (num(b.add) || 0)), 0, 1000);
    if (b.protein !== undefined) day.protein = clamp(Math.round(num(b.protein) || 0), 0, 1000);
    if (b.supp) { day.supps ||= {}; day.supps[String(b.supp)] = b.taken !== false; }
    const keys = Object.keys(data.days).sort();
    while (keys.length > 400) delete data.days[keys.shift()];
    E.checkAwards(data, now());
    store.touch();
    res.json(state());
  });

  // ---- the hidden one
  app.post('/api/cheat', (req, res) => { const data = d(); if (!data.awards.cheat) { data.awards.cheat = now(); store.touch(); } res.json(state()); });

  // ---- backup
  app.get('/api/backup', (req, res) => {
    res.setHeader('Content-Disposition', `attachment; filename="ironfront-backup-${E.dayKey(now(), d().profile.tz)}.json"`);
    res.json({ app: 'ironfront', version: 1, exported: now(), data: d() });
  });
  app.post('/api/restore', (req, res) => {
    const b = req.body || {};
    if (b.app !== 'ironfront' || !b.data || typeof b.data !== 'object' || !Array.isArray(b.data.sessions)) return bad(res, 'That is not an Iron Front backup file');
    store.replace(b.data);
    res.json(state());
  });

  // ---- Umbrel home-screen widget
  app.get('/api/widget/status', (req, res) => {
    const s = state();
    res.json({ type: 'four-stats', refresh: '5m', link: '', items: [
      { title: 'Level', text: String(s.stats.level.level), subtext: s.stats.level.rank },
      { title: 'This week', text: `${s.stats.week.done}/${s.stats.week.goal}`, subtext: 'sessions' },
      { title: 'Streak', text: String(s.stats.week.streak), subtext: s.stats.week.streak === 1 ? 'week' : 'weeks' },
      { title: 'Next up', text: s.next.name.split(' ')[0], subtext: s.next.rest ? 'after rest' : 'ready' },
    ] });
  });

  app.use(express.static(path.join(__dirname, 'public'), { maxAge: 0 }));
  app.use('/api', (req, res) => bad(res, 'Not found', 404));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    if (err.type === 'entity.parse.failed') return bad(res, 'Bad JSON');
    if (err.type === 'entity.too.large') return bad(res, 'That file is too large', 413);
    console.error(err);
    res.status(500).json({ error: 'Internal error' });
  });

  return { app, store, stop: () => store.flush() };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3989;
  const h = createApp({ dataDir: process.env.DATA_DIR || path.join(__dirname, 'data') });
  const srv = h.app.listen(port, '0.0.0.0', () => console.log(`Iron Front listening on ${port}`));
  const bye = () => { h.stop(); srv.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGTERM', bye);
  process.on('SIGINT', bye);
  process.on('uncaughtException', (e) => console.error('uncaught:', e));
  process.on('unhandledRejection', (e) => console.error('unhandled:', e));
}

module.exports = { createApp };
