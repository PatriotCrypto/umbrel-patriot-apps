'use strict';
// Bitcoin treasury helpers: a guard that refuses to store secrets, and a client for the Mempool app on your own Umbrel.
const db = require('./db');
const { bad } = require('./util');

// ---- never store the secrets themselves ----
const STOP = new Set('the and of to in is at on for with a an it that this are was be by or from as not has have will can your you our we they their his her its into than then so but if'.split(' '));
function secretKind(text, { pin = false } = {}) {
  const t = String(text || '');
  if (/[xyztuv]prv[1-9A-HJ-NP-Za-km-z]{40,}/i.test(t)) return 'an extended private key';
  if (/\b[5KL][1-9A-HJ-NP-Za-km-z]{50,51}\b/.test(t)) return 'a private key';
  if (/\b[0-9a-fA-F]{64}\b/.test(t)) return 'a long hexadecimal key';
  const run = /(?:\b[a-z]{3,8}\b[ \t,;\n]+){11,}\b[a-z]{3,8}\b/gi;
  let m;
  while ((m = run.exec(t))) { if (!m[0].toLowerCase().match(/[a-z]+/g).some((w) => STOP.has(w))) return 'a seed phrase (a run of 12 or more plain words)'; }
  if (pin && /\b\d{4,10}\b/.test(t)) return 'a PIN';
  return null;
}
function assertNoSecrets(fields, opts) {
  for (const [label, text] of fields) {
    const k = secretKind(text, opts);
    if (k) throw bad(`${label} looks like it contains ${k}. Minute Book only records where things are kept, never the secrets themselves. Remove it and describe the location instead.`);
  }
}

// ---- local Mempool ----
const ADDRESS_RE = /^(bc1[a-z0-9]{25,90}|[13][1-9A-HJ-NP-Za-km-z]{25,34})$/;
function isPrivateHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h.includes('.') && !h.includes(':')) return true; // container or machine name such as mempool_web_1
  if (/\.(local|lan|home\.arpa|internal)$/.test(h)) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (m) { const [a, b] = [Number(m[1]), Number(m[2])]; return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127); }
  return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h);
}
function cleanUrl(u) {
  let url;
  try { url = new URL(String(u).trim()); } catch { throw bad('Enter the address as a full URL, for example http://10.21.21.26:3006'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw bad('The address must start with http:// or https://');
  if (!isPrivateHost(url.hostname)) throw bad('That address is outside your home network. Minute Book only talks to a server on your own network, so no outside service is ever contacted.');
  return url.origin;
}
function mempoolUrl() {
  const saved = db.getSetting('mempool_url', '');
  const raw = saved || process.env.MEMPOOL_URL || '';
  if (!raw || /\$\{|undefined|null/.test(raw) || /^https?:\/\/:/.test(raw)) return null;
  try { return cleanUrl(raw); } catch { return null; }
}
async function fetchText(base, path) {
  const res = await fetch(base + path, { signal: AbortSignal.timeout(10000), redirect: 'error', headers: { Accept: 'application/json, text/plain' } });
  if (!res.ok) throw new Error(`Mempool answered ${res.status}`);
  const text = await res.text();
  if (text.length > 2_000_000) throw new Error('Unexpected reply size');
  return text;
}
const fetchJson = async (base, path) => JSON.parse(await fetchText(base, path));

async function testConnection(base) {
  const h = Number((await fetchText(base, '/api/blocks/tip/height')).trim());
  if (!Number.isInteger(h) || h < 0) throw new Error('That server did not answer like a Mempool app.');
  return h;
}

async function refreshAll() {
  const base = mempoolUrl();
  if (!base) throw bad('Set the address of your Mempool app first (Bitcoin Treasury, Connection).');
  const tip = await testConnection(base).catch((e) => { throw bad(`Could not reach your Mempool app: ${e.message}`); });
  const rows = db.all('SELECT a.id,a.address FROM tr_addresses a JOIN tr_wallets w ON w.id=a.wallet_id ORDER BY a.id LIMIT 500');
  let ok = 0, failed = 0, i = 0;
  const worker = async () => {
    while (i < rows.length) {
      const r = rows[i++];
      try {
        const a = await fetchJson(base, '/api/address/' + encodeURIComponent(r.address));
        const c = a.chain_stats || {}, m = a.mempool_stats || {};
        db.run('UPDATE tr_addresses SET balance_sat=?, unconfirmed_sat=?, tx_count=?, checked_at=?, error=NULL WHERE id=?',
          (c.funded_txo_sum || 0) - (c.spent_txo_sum || 0), (m.funded_txo_sum || 0) - (m.spent_txo_sum || 0), (c.tx_count || 0) + (m.tx_count || 0), db.nowIso(), r.id);
        ok++;
      } catch (e) { db.run('UPDATE tr_addresses SET error=?, checked_at=? WHERE id=?', String(e.message).slice(0, 200), db.nowIso(), r.id); failed++; }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  let price = null;
  try { const p = await fetchJson(base, '/api/v1/prices'); if (p && Number(p.USD) > 0) price = Math.round(Number(p.USD) * 100); } catch { /* the Mempool app may not have prices; the manual price is used instead */ }
  if (price) db.setSetting('btc_price', { usd_cents: price, at: db.nowIso(), source: 'your Mempool app' });
  db.setSetting('tr_refresh', { at: db.nowIso(), tip, ok, failed });
  return { tip, ok, failed, price_cents: price };
}

module.exports = { secretKind, assertNoSecrets, ADDRESS_RE, cleanUrl, mempoolUrl, testConnection, refreshAll };
