'use strict';
const { evaluate } = require('./alerts');
const { oddsFor, closeness } = require('./odds');
const { parseTime, num } = require('./util');

const HISTORY_EVERY = 5 * 60 * 1000;
const MAX_BODY = 2000000;
const msg = (e) => String((e && e.message) || e || 'unknown error').slice(0, 200);

function normPool(r) {
  const blocks = Array.isArray(r.blocksFound) ? r.blocksFound : [];
  return {
    hashrate: num(r.totalHashRate), miners: num(r.totalMiners), blockHeight: num(r.blockHeight), fee: num(r.fee),
    blocks: blocks.slice(-50).map((b) => ({ height: num(b && b.height), minerAddress: String((b && b.minerAddress) || ''), worker: String((b && b.worker) || '') })),
  };
}
function normNetwork(r) {
  return { difficulty: num(r.difficulty), hashrate: num(r.networkhashps), blocks: num(r.blocks), weight: num(r.currentblockweight), tx: num(r.currentblocktx), pooledTx: num(r.pooledtx) };
}
function normInfo(r) {
  const agents = Array.isArray(r.userAgents) ? r.userAgents : [];
  const scores = Array.isArray(r.highScores) ? r.highScores : [];
  return {
    agents: agents.slice(0, 60).map((a) => ({ agent: String(a.userAgent || 'unknown').slice(0, 60), count: num(a.count), best: num(a.bestDifficulty), hashrate: num(a.totalHashRate) }))
      .sort((x, y) => y.hashrate - x.hashrate),
    scores: scores.slice(0, 20).map((s) => ({ at: parseTime(s.updatedAt), best: num(s.bestDifficulty), agent: String(s.bestDifficultyUserAgent || '').slice(0, 60) })),
  };
}
function normClient(r) {
  const workers = Array.isArray(r.workers) ? r.workers : [];
  return {
    ok: true, best: num(r.bestDifficulty),
    workers: workers.slice(0, 200).map((w) => ({
      name: String(w.name || 'worker').slice(0, 80), sessionId: String(w.sessionId || '').slice(0, 20),
      hashRate: num(w.hashRate), best: num(parseFloat(w.bestDifficulty)), startMs: parseTime(w.startTime), lastSeenMs: parseTime(w.lastSeen),
    })),
  };
}

class Poller {
  constructor(store, opts = {}) {
    this.store = store;
    this.fetchFn = opts.fetchFn || fetch;
    this.now = opts.now || Date.now;
    this.data = { pool: null, network: null, info: null, clients: {}, chartAt: 0 };
    this.lastOk = null; this.lastError = null; this.lastAttempt = null;
    this.polling = false; this.again = false; this.timer = null; this.stopped = false; this.gen = 0;
  }

  async get(path, timeout = 10000) {
    const r = await this.fetchFn(this.store.settings.poolUrl + path, { signal: AbortSignal.timeout(timeout), headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' from ' + path);
    const text = await r.text();
    if (text.length > MAX_BODY) throw new Error('Reply from ' + path + ' was too large');
    try { return JSON.parse(text); } catch (e) { throw new Error('Reply from ' + path + ' was not JSON'); }
  }

  async pollOnce() {
    if (this.polling) { this.again = true; return; }
    this.polling = true;
    const s = this.store.settings;
    const now = this.now();
    this.lastAttempt = now;
    try {
      const [pool, network, info] = await Promise.allSettled([this.get('/api/pool'), this.get('/api/network'), this.get('/api/info')]);
      const ok = pool.status === 'fulfilled';
      if (ok) { this.data.pool = normPool(pool.value); this.lastOk = now; this.lastError = null; }
      else this.lastError = msg(pool.reason);
      if (network.status === 'fulfilled') this.data.network = normNetwork(network.value);
      if (info.status === 'fulfilled') this.data.info = normInfo(info.value);

      if (ok && (this.store.history.length === 0 || now - this.data.chartAt > 30 * 60000)) {
        try { this.seedHistory(await this.get('/api/info/chart')); this.data.chartAt = now; } catch (e) { /* the pool's own chart is optional */ }
      }
      const clients = {};
      if (ok) {
        await Promise.all(s.addresses.map(async (a) => {
          try { clients[a.address] = normClient(await this.get('/api/client/' + encodeURIComponent(a.address))); }
          catch (e) { clients[a.address] = { ok: false, error: msg(e) }; }
        }));
        this.data.clients = clients;
        this.recordHistory(now);
      }
      this.runAlerts(ok, now);
    } finally {
      this.polling = false;
      if (this.again && !this.stopped) { this.again = false; setImmediate(() => this.pollOnce().catch(() => {})); }
    }
  }

  // On a brand new install the pool's own 24 hour chart fills the graph so it is not empty on day one.
  seedHistory(chart) {
    if (this.store.history.length || !Array.isArray(chart)) return;
    for (const p of chart.slice(-300)) {
      const t = parseTime(p && p.label);
      if (t && num(p.data) >= 0) this.store.history.push({ t, h: num(p.data) });
    }
    this.store.history.sort((a, b) => a.t - b.t);
  }

  recordHistory(now) {
    const hist = this.store.history;
    const last = hist[hist.length - 1];
    if (last && now - last.t < HISTORY_EVERY - 5000) return;
    const a = {}, w = {};
    for (const ad of this.store.settings.addresses) {
      const c = this.data.clients[ad.address];
      if (c && c.ok) {
        const live = c.workers.filter((x) => this.isOnline(x, now));
        a[ad.address] = live.reduce((t, x) => t + x.hashRate, 0);
        w[ad.address] = live.length;
      }
    }
    hist.push({ t: now, h: this.data.pool.hashrate, m: this.data.pool.miners, a, w });
    this.store.saveHistory();
  }

  isOnline(w, now) { return w.lastSeenMs == null || now - w.lastSeenMs <= this.store.settings.alerts.offlineMinutes * 60000; }

  poolAverage(now) {
    const pts = this.store.history.filter((p) => p.t >= now - 24 * 3600000 && p.t <= now - 15 * 60000 && p.h > 0);
    return pts.length >= 12 ? pts.reduce((t, p) => t + p.h, 0) / pts.length : 0;
  }

  topShare() {
    const sc = this.data.info && this.data.info.scores;
    if (!sc || !sc.length) return null;
    return sc.reduce((m, s) => (s.best > m.best ? s : m), sc[0]);
  }

  runAlerts(ok, now) {
    const s = this.store.settings;
    const snap = {
      ok, pool: this.data.pool, top: this.topShare(),
      addresses: s.addresses.map((a) => {
        const c = this.data.clients[a.address];
        return { address: a.address, label: a.label, ok: !!(c && c.ok), workers: (c && c.workers) || [] };
      }),
    };
    const events = evaluate({ settings: s, snap, state: this.store.state, poolAvg: this.poolAverage(now), now });
    if (events.length) for (const e of events) { this.store.state.events.push(e); this.sendNtfy(e); }
    this.store.saveState();
  }

  sendNtfy(e) {
    const n = this.store.settings.ntfy;
    if (!n.enabled || !n.topic) return Promise.resolve(false);
    return this.fetchFn(n.server + '/' + encodeURIComponent(n.topic), {
      method: 'POST', body: e.body,
      headers: { Title: e.title.replace(/[^\x20-\x7e]/g, '?'), Priority: String(e.priority), Tags: e.tags },
      signal: AbortSignal.timeout(8000),
    }).then((r) => r.ok).catch(() => false);
  }

  view() {
    const s = this.store.settings;
    const now = this.now();
    const d = this.data;
    const net = d.network;
    const state = this.store.state;
    const addresses = s.addresses.map((a) => {
      const c = d.clients[a.address];
      const out = { address: a.address, label: a.label, ok: !!(c && c.ok), error: c && !c.ok ? c.error : null, hashrate: 0, best: 0, workers: [], onlineCount: 0 };
      if (!c || !c.ok) return out;
      const seen = new Set();
      for (const w of c.workers) {
        const online = this.isOnline(w, now);
        seen.add(w.name);
        out.workers.push({ ...w, online });
        if (online) { out.hashrate += w.hashRate; out.onlineCount++; }
      }
      const known = (state.known && state.known[a.address]) || {};
      for (const name of Object.keys(known)) {
        if (!c.workers.some((w) => w.name === name)) out.workers.push({ name, sessionId: '', hashRate: 0, best: 0, startMs: null, lastSeenMs: known[name].seen, online: false });
      }
      out.workers.sort((x, y) => (y.online - x.online) || (y.hashRate - x.hashRate));
      out.best = c.best;
      out.odds = oddsFor(out.hashrate, net && net.hashrate);
      return out;
    });
    const mine = addresses.reduce((t, a) => t + a.hashrate, 0);
    const top = this.topShare();
    const diff = net ? net.difficulty : 0;
    return {
      version: require('../package.json').version,
      now,
      poolName: s.poolName, poolUrl: s.poolUrl,
      ok: this.lastError == null && this.lastOk != null,
      lastOk: this.lastOk, lastAttempt: this.lastAttempt, error: this.lastError,
      pool: d.pool, network: net,
      agents: d.info ? d.info.agents : [], scores: d.info ? d.info.scores : [],
      odds: oddsFor(d.pool && d.pool.hashrate, net && net.hashrate),
      myOdds: oddsFor(mine, net && net.hashrate),
      closest: top ? { best: top.best, pct: closeness(top.best, diff), agent: top.agent, at: top.at } : null,
      addresses, mineHashrate: mine,
      events: state.events.slice(-20).reverse(),
      settings: s,
    };
  }

  historySeries(range) {
    const span = { '24h': 24, '7d': 168, '30d': 720 }[range] || 24;
    const now = this.now();
    const pts = this.store.history.filter((p) => p.t >= now - span * 3600000);
    const target = 240;
    const bucket = Math.max(1, Math.ceil(pts.length / target));
    const pool = [], miners = [], mine = [];
    for (let i = 0; i < pts.length; i += bucket) {
      const chunk = pts.slice(i, i + bucket);
      const t = chunk[chunk.length - 1].t;
      const avg = (f) => { const v = chunk.map(f).filter((x) => Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
      pool.push([t, avg((p) => p.h)]);
      miners.push([t, avg((p) => p.m)]);
      mine.push([t, avg((p) => (p.a ? Object.values(p.a).reduce((a, b) => a + b, 0) : NaN))]);
    }
    return { range, pool, miners, mine };
  }

  start() {
    clearTimeout(this.timer);
    this.stopped = false;
    const gen = ++this.gen;
    const loop = async () => {
      if (this.stopped || gen !== this.gen) return;
      try { await this.pollOnce(); } catch (e) { this.lastError = msg(e); }
      if (!this.stopped && gen === this.gen) this.timer = setTimeout(loop, this.store.settings.pollSeconds * 1000);
    };
    loop();
  }
  kick() { this.start(); }
  stop() { this.stopped = true; clearTimeout(this.timer); this.store.saveHistory(); this.store.saveState(); }
}

module.exports = { Poller };
