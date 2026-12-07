'use strict';
const fs = require('fs');
const path = require('path');
const { atomicWrite, readJson, isAddress, cleanUrl } = require('./util');

const THEMES = ['liberty', 'satoshi', 'terminal', 'daylight'];
const HISTORY_LIMIT = 8640;          // 30 days at one point every five minutes

const DEFAULTS = {
  poolUrl: 'https://pool.patriotcrypto.us',
  poolName: 'Patriot Crypto Pool',
  addresses: [],                      // [{ address, label }]
  pollSeconds: 60,
  theme: 'liberty',
  ntfy: { enabled: false, server: 'https://ntfy.sh', topic: '' },
  alerts: {
    block: true,
    record: true,
    offline: true, offlineMinutes: 10,
    drop: true, dropPercent: 40,
    unreachable: true, unreachableMinutes: 10,
  },
};

function clampInt(v, lo, hi, d) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
}
function bool(v, d) { return typeof v === 'boolean' ? v : d; }

// Turns whatever the browser sent into a complete, safe settings object. Throws a readable error.
function validateSettings(input, base = DEFAULTS) {
  const i = input && typeof input === 'object' ? input : {};
  const out = JSON.parse(JSON.stringify(base));

  if (i.poolUrl !== undefined) {
    const u = cleanUrl(i.poolUrl);
    if (!u) throw new Error('That pool address does not look right. Use something like https://pool.example.com');
    out.poolUrl = u;
  }
  if (i.poolName !== undefined) out.poolName = String(i.poolName).trim().slice(0, 60) || base.poolName;
  if (i.addresses !== undefined) {
    if (!Array.isArray(i.addresses) || i.addresses.length > 20) throw new Error('Add up to 20 addresses.');
    const seen = new Set();
    out.addresses = i.addresses.map((a) => {
      const address = String((a && a.address) || '').trim();
      if (!isAddress(address)) throw new Error('"' + address.slice(0, 20) + '" is not a Bitcoin address.');
      if (seen.has(address)) throw new Error('The same address is listed twice.');
      seen.add(address);
      return { address, label: String((a && a.label) || '').trim().slice(0, 40) };
    });
  }
  if (i.pollSeconds !== undefined) out.pollSeconds = clampInt(i.pollSeconds, 30, 3600, base.pollSeconds);
  if (i.theme !== undefined) {
    if (!THEMES.includes(i.theme)) throw new Error('Unknown theme.');
    out.theme = i.theme;
  }
  if (i.ntfy && typeof i.ntfy === 'object') {
    const n = i.ntfy;
    if (n.server !== undefined) {
      const s = cleanUrl(n.server);
      if (!s) throw new Error('The ntfy server address does not look right.');
      out.ntfy.server = s;
    }
    if (n.topic !== undefined) {
      const t = String(n.topic).trim();
      if (t && !/^[A-Za-z0-9_-]{1,64}$/.test(t)) throw new Error('The ntfy topic can only use letters, numbers, dash and underscore.');
      out.ntfy.topic = t;
    }
    out.ntfy.enabled = bool(n.enabled, out.ntfy.enabled);
    if (out.ntfy.enabled && !out.ntfy.topic) throw new Error('Pick a ntfy topic before turning notifications on.');
  }
  if (i.alerts && typeof i.alerts === 'object') {
    const a = i.alerts;
    for (const k of ['block', 'record', 'offline', 'drop', 'unreachable']) out.alerts[k] = bool(a[k], out.alerts[k]);
    out.alerts.offlineMinutes = clampInt(a.offlineMinutes, 2, 1440, out.alerts.offlineMinutes);
    out.alerts.dropPercent = clampInt(a.dropPercent, 10, 90, out.alerts.dropPercent);
    out.alerts.unreachableMinutes = clampInt(a.unreachableMinutes, 2, 1440, out.alerts.unreachableMinutes);
  }
  return out;
}

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.files = {
      settings: path.join(dir, 'settings.json'),
      history: path.join(dir, 'history.json'),
      state: path.join(dir, 'state.json'),
    };
    let saved = readJson(this.files.settings, {});
    try { this.settings = validateSettings(saved); } catch (e) { this.settings = validateSettings({}); }
    const h = readJson(this.files.history, []);
    this.history = Array.isArray(h) ? h.filter((p) => p && Number.isFinite(p.t)) : [];
    this.state = readJson(this.files.state, null) || {};
    this.state.events = Array.isArray(this.state.events) ? this.state.events : [];
  }
  saveSettings(next) {
    this.settings = next;
    atomicWrite(this.files.settings, JSON.stringify(next, null, 2));
  }
  saveHistory() {
    if (this.history.length > HISTORY_LIMIT) this.history.splice(0, this.history.length - HISTORY_LIMIT);
    atomicWrite(this.files.history, JSON.stringify(this.history));
  }
  saveState() {
    if (this.state.events.length > 60) this.state.events.splice(0, this.state.events.length - 60);
    atomicWrite(this.files.state, JSON.stringify(this.state));
  }
}

module.exports = { Store, validateSettings, DEFAULTS, THEMES, HISTORY_LIMIT };
