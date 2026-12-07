'use strict';
// Decides when something is worth a notification. Pure logic: it reads a snapshot and the saved
// alert state and returns events. The first snapshot only sets baselines, so installing the app
// (or adding an address) never fires a pile of old news.
const { fmtDiff, fmtHash } = require('./format');

const FORGET_MS = 14 * 24 * 3600 * 1000;

function evaluate({ settings, snap, state, poolAvg, now }) {
  const a = settings.alerts;
  const events = [];
  const push = (kind, title, body, priority, tags) =>
    events.push({ id: now + ':' + kind + ':' + events.length, t: now, kind, title, body, priority: priority || 3, tags: tags || 'bitcoin' });

  // ---- is the pool reachable
  if (!snap.ok) {
    if (!state.unreachableSince) state.unreachableSince = now;
    if (!state.unreachableAlerted && now - state.unreachableSince >= a.unreachableMinutes * 60000) {
      state.unreachableAlerted = true;
      if (a.unreachable) push('unreachable', 'Pool not answering', 'Block Hunter cannot reach ' + settings.poolUrl + ' for ' + a.unreachableMinutes + ' minutes.', 4, 'warning');
    }
    return events;
  }
  if (state.unreachableSince) {
    if (state.unreachableAlerted && a.unreachable) push('recovered', 'Pool is back', settings.poolName + ' is answering again.', 3, 'white_check_mark');
    state.unreachableSince = null; state.unreachableAlerted = false;
  }

  // ---- a block was found
  if (snap.pool) {
    const keys = snap.pool.blocks.map((b) => b.height + ':' + b.minerAddress);
    if (!Array.isArray(state.blocksSeen)) state.blocksSeen = keys;
    else {
      for (const b of snap.pool.blocks) {
        if (!state.blocksSeen.includes(b.height + ':' + b.minerAddress)) {
          if (a.block) push('block', 'BLOCK FOUND!', 'Block ' + b.height + ' was found' + (b.worker ? ' by ' + b.worker : '') + '. Check your wallet.', 5, 'tada,moneybag');
        }
      }
      state.blocksSeen = keys;
    }
  }

  // ---- a new best share for the whole pool
  if (snap.top) {
    if (!(state.record > 0)) state.record = snap.top.best;
    else if (snap.top.best > state.record * 1.000001) {
      state.record = snap.top.best;
      if (a.record) push('record', 'New best share', fmtDiff(snap.top.best) + (snap.top.agent ? ' from a ' + snap.top.agent : '') + '. The pool just set a record.', 3, 'trophy');
    }
  }

  // ---- workers going quiet (and coming back)
  const offlineMs = a.offlineMinutes * 60000;
  state.known = state.known || {};
  state.offline = state.offline || {};
  for (const ad of snap.addresses) {
    if (!ad.ok) continue;                    // could not read this address this time: say nothing
    const first = !state.known[ad.address];
    const known = (state.known[ad.address] = state.known[ad.address] || {});
    const live = new Set();
    for (const w of ad.workers) {
      const fresh = w.lastSeenMs == null || now - w.lastSeenMs <= offlineMs;
      if (fresh) { live.add(w.name); known[w.name] = { seen: now, hr: w.hashRate }; }
    }
    if (first) continue;
    const label = ad.label || ad.address.slice(0, 8);
    for (const name of Object.keys(known)) {
      const key = ad.address + '|' + name;
      if (live.has(name)) {
        if (state.offline[key]) {
          delete state.offline[key];
          if (a.offline) push('recovered', name + ' is back', name + ' (' + label + ') is hashing again.', 3, 'white_check_mark');
        }
      } else if (!state.offline[key] && now - known[name].seen >= offlineMs) {
        state.offline[key] = now;
        if (a.offline) push('offline', name + ' went quiet', name + ' (' + label + ') has not sent a share for ' + a.offlineMinutes + ' minutes. Last speed ' + fmtHash(known[name].hr) + '.', 4, 'warning');
      }
      if (now - known[name].seen > FORGET_MS) { delete known[name]; delete state.offline[key]; }
    }
  }

  // ---- pool hashrate fell well below its own 24 hour average
  if (snap.pool && poolAvg > 0) {
    const floor = poolAvg * (1 - a.dropPercent / 100);
    if (snap.pool.hashrate < floor) {
      state.dropCount = (state.dropCount || 0) + 1;
      if (state.dropCount >= 3 && !state.dropActive) {
        state.dropActive = true;
        if (a.drop) push('drop', 'Hashrate dropped', 'The pool is at ' + fmtHash(snap.pool.hashrate) + ', down from about ' + fmtHash(poolAvg) + ' over the last day.', 4, 'chart_with_downwards_trend');
      }
    } else {
      state.dropCount = 0;
      if (state.dropActive && snap.pool.hashrate >= poolAvg * (1 - (a.dropPercent / 200))) {
        state.dropActive = false;
        if (a.drop) push('recovered', 'Hashrate recovered', 'The pool is back to ' + fmtHash(snap.pool.hashrate) + '.', 3, 'white_check_mark');
      }
    }
  }
  return events;
}

module.exports = { evaluate };
