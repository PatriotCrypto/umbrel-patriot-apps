'use strict';
/* Patriot Wallet: interface. Every bit of text from the server goes in through textContent. */

// ---------- helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const main = $('#main');
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag.split('.')[0]);
  const cls = tag.split('.').slice(1).join(' ');
  if (cls) el.className = cls;
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'style') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val);
    else if (k === 'html') el.innerHTML = v; // only ever server-built SVG (QR codes) or our own icons
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(9)) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
const ICON = {
  home: '<path d="M3 11 12 4l9 7v9H3z"/><path d="M9 20v-6h6v6"/>',
  send: '<path d="M7 17 17 7M9 7h8v8"/>', receive: '<path d="M17 7 7 17M15 17H7V9"/>',
  devices: '<rect x="7" y="2" width="10" height="20" rx="3"/><path d="M11 18h2"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="m5 12 5 5 9-11"/>', warn: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>',
  file: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6"/>', usb: '<path d="M12 2v14M8 6l4-4 4 4M7 12h2v3M17 10h-2v3"/><circle cx="12" cy="19" r="3"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9M19 14v6H4V5h6"/>', lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
};
const icon = (n, cls = '') => h('span', { html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="${cls}">${ICON[n]}</svg>` }).firstChild;

async function api(method, path, data) {
  const r = await fetch('/api' + path, { method, headers: data !== undefined ? { 'content-type': 'application/json', 'x-pw': '1' } : { 'x-pw': '1' }, body: data !== undefined ? JSON.stringify(data) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  if (!r.ok) throw new Error((j && j.error) || 'Something went wrong. Try again.');
  return j;
}
function toast(msg, bad) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div.toast.glass' + (bad ? '.bad' : ''), { role: bad ? 'alert' : 'status' }, msg);
  document.body.append(t); setTimeout(() => t.remove(), bad ? 6000 : 3000);
}
async function busy(btn, fn) {
  const label = [...btn.childNodes]; btn.disabled = true; btn.replaceChildren(h('span.spin'), ' Working…');
  try { return await fn(); } finally { btn.disabled = false; btn.replaceChildren(...label); }
}
const store = { get(k, d) { try { const v = localStorage.getItem('pw.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
                set(k, v) { try { localStorage.setItem('pw.' + k, JSON.stringify(v)); } catch {} } };
async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { const t = h('textarea', { readonly: true }); t.value = text; document.body.append(t); t.select(); try { document.execCommand('copy'); } catch {} t.remove(); }
  toast('Copied');
}

// ---------- state ----------
const S = { status: null, wallets: [], pending: [], unit: store.get('unit', 'btc'), hide: store.get('hide', false), look: store.get('look', 'aurora') };
document.documentElement.dataset.look = S.look;

// ---------- money ----------
function fmt(sats, unit = S.unit, sign = false) {
  const s = sign && sats > 0 ? '+' : sats < 0 ? '−' : '';
  const a = Math.abs(sats);
  if (unit === 'sats') return [s + a.toLocaleString('en-US'), 'sats'];
  if (unit === 'usd' && S.status && S.status.mempool.usd) return [s + '$' + (a / 1e8 * S.status.mempool.usd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 'USD'];
  return [s + (a / 1e8).toFixed(8), 'BTC'];
}
function money(sats, cls = 'mid', sign = false) {
  const [n, u] = fmt(sats, S.unit, sign);
  return h('div.' + cls, null, h('span.amt', { title: S.hide ? 'Hidden. Click to show.' : null, on: { click: (e) => { if (S.hide) e.currentTarget.parentNode.parentNode.classList.toggle('blur'); } } }, n, ' ', h('span.u', null, u)));
}
const groups = (a) => { const parts = a.match(/.{1,4}/g) || []; return parts.map((p, i) => (i === 0 || i === parts.length - 1) ? h('b', null, p) : p).flatMap((x, i) => i ? [' ', x] : [x]); };
const short = (a) => a.length > 16 ? a.slice(0, 8) + '…' + a.slice(-6) : a;
const ago = (t) => { const s = Date.now() / 1000 - t; if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago'; if (s < 86400) return Math.floor(s / 3600) + ' h ago'; return new Date(t * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: s > 300 * 86400 ? 'numeric' : undefined }); };
const mempoolLink = (txid) => `${location.protocol}//${location.hostname}:${(S.status && S.status.mempoolPort) || 3006}/tx/${txid}`;
const walletById = (id) => S.wallets.find((w) => w.id === id);
const kindLabel = (w) => w.kind === 'single' ? 'Single-sig' : `${w.threshold} of ${w.keys.length}`;

// ---------- data ----------
async function refresh() {
  const [st, ws, pe] = await Promise.allSettled([api('GET', '/status'), api('GET', '/wallets'), api('GET', '/pending')]);
  if (st.status === 'fulfilled') S.status = st.value;
  if (ws.status === 'fulfilled') S.wallets = ws.value;
  if (pe.status === 'fulfilled') S.pending = pe.value;
  chrome();
}
setInterval(async () => { await refresh(); if (['home', 'wallet'].includes(route().view) && !document.querySelector('.veil') && !main.contains(document.activeElement)) render(); }, 20000);

// ---------- frame: sidebar, tab bar, connected apps ----------
function chrome() {
  const r = route();
  const items = [['home', 'Home', '#/'], ['send', 'Send', '#/send'], ['receive', 'Receive', '#/receive'], ['devices', 'Devices', '#/devices'], ['settings', 'Settings', '#/settings']];
  const on = (k) => r.view === k || (k === 'home' && r.view === 'home');
  $('#nav').replaceChildren(...items.map(([k, t, href]) => h('a' + (on(k) ? '.on' : ''), { href, 'aria-current': on(k) ? 'page' : null }, icon(k), t)));
  $('#tabbar').replaceChildren(...items.filter(([k]) => k !== 'receive').map(([k, t, href]) => h('a' + (on(k) ? '.on' : ''), { href, 'aria-current': on(k) ? 'page' : null }, icon(k), t)));
  $('#navWallets').replaceChildren(...S.wallets.map((w) => h('a' + (r.view === 'wallet' && r.id === w.id ? '.on' : ''), { href: '#/wallet/' + w.id }, h('span.dot', { style: { '--c': w.color } }), w.name)),
    h('a', { href: '#/new' }, icon('plus'), 'Add wallet'));
  $('#apps').replaceChildren(...appRows(true));
}
function appRows(compact) {
  const s = S.status; if (!s) return [h('div.small', null, 'Checking your node…')];
  const n = s.node, e = s.electrs, m = s.mempool;
  const rows = [
    ['Bitcoin Node', n.ok, n.ok ? (n.synced ? 'block ' + n.blocks.toLocaleString('en-US') : 'syncing ' + Math.floor(n.progress * 100) + '%') : 'offline', n.error],
    ['Electrs', e.ok, e.ok ? 'indexed' : 'offline', e.error],
    ['Mempool', m.ok, m.ok ? m.fees.standard + ' sat/vB' : 'offline', m.error],
  ];
  return rows.map(([name, ok, val, err]) => h('div.row', { title: err || null }, h('span.lamp' + (ok ? '.ok' : '.bad')), h('span.name', null, name), h('span.val', null, val)))
    .concat(compact ? [h('div.small', null, s.network === 'bitcoin' ? 'Keys stay on your devices.' : 'Network: ' + s.network)] : []);
}

// ---------- router ----------
function route() {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  return { view: p[0] || 'home', id: p[1], extra: p[2] };
}
window.addEventListener('hashchange', () => { render(); main.focus({ preventScroll: true }); window.scrollTo(0, 0); });
const VIEWS = {};
let renderSeq = 0;
async function render() {
  const r = route(); chrome();
  const v = VIEWS[r.view] || VIEWS.home;
  const mine = ++renderSeq;
  try { const out = await v(r); if (out && mine === renderSeq) main.replaceChildren(...[].concat(out)); }
  catch (e) { main.replaceChildren(h('section.card.glass', null, h('h1', null, 'That page didn’t load'), h('p.sub', null, e.message), h('div.btns', null, h('a.btn', { href: '#/' }, 'Go home')))); }
}

// ---------- Home ----------
VIEWS.home = async () => {
  if (!S.wallets.length) return welcome();
  const total = S.wallets.reduce((a, w) => a + w.balance.total, 0);
  const pend = S.wallets.reduce((a, w) => a + w.balance.pending, 0);
  const txs = (await Promise.all(S.wallets.map((w) => api('GET', '/wallets/' + w.id).then((d) => d.transactions.map((t) => ({ ...t, w })))))).flat();
  txs.sort((a, b) => (b.height == null) - (a.height == null) || (b.height || 0) - (a.height || 0) || b.time - a.time);
  const range = store.get('range', '1M');
  const hero = h('section.card.hero.glass' + (S.hide ? '.blur' : ''), null,
    h('div.head', null,
      h('div', null, h('div.k', null, 'Total balance'), money(total, 'big'),
        h('div.sub', null, `${S.wallets.length} wallet${S.wallets.length === 1 ? '' : 's'}`, pend ? ` · ${fmt(pend)[0]} ${fmt(pend)[1]} on its way` : '')),
      h('div.seg', { role: 'group', 'aria-label': 'Time range' }, ...['1W', '1M', '1Y', 'All'].map((k) => h('button' + (k === range ? '.on' : ''), { type: 'button', 'aria-pressed': String(k === range), on: { click: () => { store.set('range', k); render(); } } }, k)))),
    chart(txs, total, range),
    h('div.btns', null, h('a.btn.p', { href: '#/send' }, 'Send'), h('a.btn', { href: '#/receive' }, 'Receive')));
  const tiles = h('section.grid', null, ...S.wallets.map(walletTile), h('a.card.addtile', { href: '#/new' }, h('h3', null, 'Add a wallet'), h('span.small', null, 'One key, or shared between several devices or people.')));
  const pending = S.pending.length ? h('section.card.glass', null, h('h2', null, S.pending.length === 1 ? 'Waiting on a signature' : `Waiting on signatures (${S.pending.length})`), ...S.pending.slice(0, 3).map(pendingCard)) : null;
  const act = h('section.card.glass', null, h('h2', null, 'Recent activity'), txList(txs.slice(0, 6), true));
  return [nodeStrip(), hero, tiles, h('section.row2', null, pending, act)];
};
function nodeStrip() {
  const wrap = h('div.strip', { 'aria-label': 'Connected Umbrel apps' });
  const s = S.status; if (!s) return wrap;
  const items = [['Bitcoin Node', s.node.ok, s.node.ok ? (s.node.synced ? `block ${s.node.blocks.toLocaleString('en-US')} · ${s.node.peers} peers` : `syncing ${Math.floor(s.node.progress * 100)}%`) : 'not reachable', s.node.error],
    ['Electrs', s.electrs.ok, s.electrs.ok ? 'indexed to ' + s.electrs.height.toLocaleString('en-US') : 'not reachable', s.electrs.error],
    ['Mempool', s.mempool.ok, s.mempool.ok ? `next block ${s.mempool.fees.fast} sat/vB` : 'not reachable', s.mempool.error]];
  wrap.append(...items.map(([n, ok, v, err]) => h('span.chip.well', { title: err || null }, h('span.lamp' + (ok ? '.ok' : '.bad')), h('b', null, n), h('span.m', null, v))));
  if (s.mempool.usd) wrap.append(h('span.chip.well', null, h('b', null, '1 BTC'), h('span.m', null, '$' + Math.round(s.mempool.usd).toLocaleString('en-US'))));
  return wrap;
}
function chart(txs, total, range) {
  const now = Date.now() / 1000, span = { '1W': 7, '1M': 30, '1Y': 365 }[range];
  const ordered = [...txs].sort((a, b) => a.time - b.time);
  let bal = total; const pts = [[now, total]];
  for (const t of [...ordered].reverse()) { pts.push([t.time, bal]); bal -= t.amount; pts.push([t.time - 1, bal]); }
  const start = span ? now - span * 86400 : (ordered.length ? ordered[0].time - 86400 : now - 30 * 86400);
  let p = pts.filter(([t]) => t >= start).reverse();
  const before = pts.find(([t]) => t < start); p.unshift([start, before ? before[1] : (ordered.length ? 0 : total)]);
  const max = Math.max(...p.map((x) => x[1]), 1), min = Math.min(...p.map((x) => x[1]));
  const lo = min - (max - min) * .15;
  const X = (t) => ((t - start) / Math.max(1, now - start)) * 800, Y = (v) => 140 - ((v - lo) / Math.max(1, max - lo)) * 125;
  let d = ''; p.forEach(([t, v], i) => { d += (i ? 'L' : 'M') + X(t).toFixed(1) + ' ' + Y(v).toFixed(1); });
  const svg = `<defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-opacity=".45"/><stop offset="1" stop-opacity="0"/></linearGradient></defs><path class="ar" d="${d}L800 150L0 150Z"/><path class="ln" d="${d}"/>`;
  return h('span', { html: `<svg class="chart" viewBox="0 0 800 150" preserveAspectRatio="none" role="img" aria-label="Balance over ${range === 'All' ? 'all time' : 'the last ' + { '1W': 'week', '1M': 'month', '1Y': 'year' }[range]}">${svg}</svg>` }).firstChild;
}
function walletTile(w) {
  return h('a.card.glass.wtile' + (S.hide ? '.blur' : ''), { href: '#/wallet/' + w.id, style: { '--c': w.color } },
    h('div.top', null, h('h3', null, h('span.dot'), w.name), h('span.pill.well', null, kindLabel(w))),
    money(w.balance.total),
    h('div.small', null, w.kind === 'single' ? 'Signs with ' + (w.keys[0].label || 'your device') : w.keys.map((k) => k.label).join(', '),
      w.balance.pending ? ' · ' + fmt(w.balance.pending).join(' ') + ' pending' : ''));
}
function pendingCard(p) {
  const sig = p.signatures;
  const waiting = p.keys.filter((k) => !sig.signedBy.includes(k.fingerprint)).map((k) => k.label);
  return h('a.signer.well', { href: '#/sign/' + p.id, style: { '--c': p.color } },
    h('div.who', null, h('b', null, `${p.walletName} sends ${fmt(p.sending).join(' ')}`),
      h('span.small', null, sig.complete ? 'Fully signed. Ready to send.' : sig.have ? `${sig.have} of ${sig.need} signed. ${p.kind === 'multi' ? 'Any ' + (sig.need - sig.have) + ' more of: ' + waiting.join(', ') : ''}` : 'Not signed yet.')),
    h('div.bars', { role: 'img', 'aria-label': `${sig.have} of ${sig.need} signatures`, style: { 'flex-basis': '100%' } }, ...Array.from({ length: sig.need }, (_, i) => h('i' + (i < sig.have ? '.on' : '')))));
}
function txList(txs, showWallet) {
  if (!txs.length) return h('div.empty', null, 'No transactions yet. Receive some bitcoin to get started.');
  return h('div.list', null, ...txs.map((t) => h('div.li', null,
    h('a.tx', { href: mempoolLink(t.txid), target: '_blank', rel: 'noopener', title: 'Open in Mempool' },
      h('div.t', null, t.label || (t.amount >= 0 ? 'Received' : 'Sent')),
      h('div.small', null, [showWallet && t.w ? t.w.name : null, t.confirmations ? (t.confirmations >= 6 ? 'Confirmed' : `${t.confirmations} of 6 confirmations`) : 'Waiting for a block', ago(t.time)].filter(Boolean).join(' · '))),
    h('div.a' + (t.amount >= 0 ? '.in' : '') + (S.hide ? '.amt' : ''), null, fmt(t.amount, S.unit, true)[0]))));
}
function welcome() {
  const s = S.status; const ready = s && s.node.ok && s.electrs.ok;
  return [h('section.card.hero.glass', null,
    h('div.k', null, 'Welcome'),
    h('h1.big', null, 'Your bitcoin, on your node.'),
    h('p.sub', null, 'Patriot Wallet works with the Bitcoin Node, Electrs and Mempool apps on this Umbrel. Your hardware wallets hold the keys; this app never does. Add a wallet by plugging a device into the Umbrel or loading the file it exports.'),
    h('div.apps.well', null, ...appRows(false)),
    !ready ? h('div.note.well', null, icon('warn'), h('span', null, 'Bitcoin Node and Electrs both need to be running and fully synced before Patriot Wallet can show balances. They can take a few days the first time.')) : null,
    h('div.btns', null, h('a.btn.p', { href: '#/new' }, 'Add your first wallet'), h('a.btn', { href: '#/devices' }, 'Check my devices')))];
}

// ---------- one wallet ----------
VIEWS.wallet = async (r) => {
  const w = await api('GET', '/wallets/' + r.id);
  const tab = r.extra || 'activity';
  const tabs = [['activity', 'Activity'], ['addresses', 'Addresses'], ['keys', 'Keys and devices'], ['manage', 'Manage']];
  const top = h('section.card.hero.glass' + (S.hide ? '.blur' : ''), { style: { '--c': w.color } },
    h('div.head', null,
      h('div', null, h('div.k', null, h('span.dot', { style: { display: 'inline-block', 'margin-right': '8px' } }), kindLabel(w)), h('h1', { style: { 'font-size': '40px', margin: '6px 0' } }, w.name), money(w.balance.total, 'big'),
        h('div.sub', null, w.balance.pending ? fmt(w.balance.pending).join(' ') + ' on its way · ' : '', w.syncError || (w.syncedAt ? 'Checked ' + ago(w.syncedAt) : 'Checking with Electrs…'))),
      h('div.btns', null, h('a.btn.p', { href: '#/send/' + w.id }, 'Send'), h('a.btn', { href: '#/receive/' + w.id }, 'Receive'),
        h('button.btn', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => { await api('POST', `/wallets/${w.id}/sync`, {}); await refresh(); render(); }) } }, 'Refresh'))),
    h('div.seg', { role: 'tablist' }, ...tabs.map(([k, t]) => h('button' + (k === tab ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(k === tab), on: { click: () => { location.hash = `#/wallet/${w.id}/${k}`; } } }, t))));
  let body;
  if (tab === 'activity') body = h('section.card.glass', null, h('h2', null, 'Activity'), txList(w.transactions));
  if (tab === 'addresses') body = h('section.card.glass', null, h('h2', null, 'Receive addresses'), h('p.small', null, 'Addresses Patriot Wallet has given out. A used address has already received bitcoin; give out a fresh one each time.'),
    w.addresses.length ? h('div.list', null, ...w.addresses.map((a) => h('div.li', null, h('div', null, h('div.mono', null, a.address), h('div.small', null, `#${a.index}`, a.used ? ' · used' : ' · not used yet', a.label ? ' · ' + a.label : '')),
      h('button.btn.s', { type: 'button', on: { click: () => copy(a.address) } }, 'Copy')))) : h('div.empty', null, 'No addresses yet. Press Receive to get one.'));
  if (tab === 'keys') body = keysTab(w);
  if (tab === 'manage') body = manageTab(w);
  return [top, body];
};
function keysTab(w) {
  const cc = w.kind === 'multi';
  return h('section.card.glass', null, h('h2', null, cc ? `Any ${w.threshold} of these ${w.keyDetail.length} keys can spend` : 'The key that signs'),
    ...w.keyDetail.map((k) => h('div.signer.well', null, h('div.who', null, h('b', null, k.label || 'Key'), h('span.small', null, `Fingerprint ${k.fingerprint} · ${k.path}`), h('div.mono.small', null, short(k.xpub))))),
    cc ? h('div.note.well', null, icon('lock'), h('div', null, h('b', null, 'Teach each device this shared wallet'), h('p.small', { style: { margin: '6px 0 0' } },
      'Trezor and OneKey need nothing extra. Jade learns it the first time you check an address on it (Receive › Check on device). Coldcard needs this setup file: put it on the microSD card, then on the Coldcard go to Settings › Multisig Wallets › Import from File.'),
      h('div.btns', { style: { 'margin-top': '10px' } }, h('a.btn.s', { href: `/api/wallets/${w.id}/coldcard`, download: '' }, icon('file'), 'Coldcard setup file')))) : null);
}
function manageTab(w) {
  const name = h('input', { type: 'text', value: w.name, maxlength: 40, id: 'wname' });
  const sw = h('div.swatches', { role: 'group', 'aria-label': 'Color' }, ...['#ffb457', '#6cc4ff', '#b79bff', '#5fe0b0', '#ff7a9a', '#ffe066'].map((c) => h('button' + (c === w.color ? '.on' : ''), { type: 'button', 'aria-label': 'Color ' + c, 'aria-pressed': String(c === w.color), style: { '--c': c }, on: { click: async () => { await api('PATCH', '/wallets/' + w.id, { color: c }); await refresh(); render(); } } })));
  return h('section.card.glass', null, h('h2', null, 'Manage'),
    h('label.f', { for: 'wname' }, 'Name', name), h('div.btns', null, h('button.btn.s', { type: 'button', on: { click: async () => { try { await api('PATCH', '/wallets/' + w.id, { name: name.value }); await refresh(); render(); toast('Saved'); } catch (e) { toast(e.message, 1); } } } }, 'Save name')),
    h('div.f', null, h('span.small', null, 'Color'), sw),
    h('div.note.well', null, icon('file'), h('div', null, h('b', null, 'Backup file'), h('p.small', { style: { margin: '6px 0 10px' } }, 'Has no private keys, so it can’t spend. With it and your devices, any wallet that reads descriptors (Sparrow, Specter, Nunchuk) can rebuild this wallet. ' + (w.kind === 'multi' ? 'Keep a copy with every person who holds a key.' : '')),
      h('a.btn.s', { href: `/api/wallets/${w.id}/backup`, download: '' }, 'Download backup file'))),
    h('details', null, h('summary.small', null, 'Wallet descriptor'), h('p.mono', null, w.descriptor), h('button.btn.s', { type: 'button', on: { click: () => copy(w.descriptor) } }, 'Copy descriptor')),
    h('div.btns', null, h('button.btn.danger', { type: 'button', on: { click: () => confirmSheet('Remove ' + w.name + '?', 'This only removes it from Patriot Wallet on this Umbrel. Your bitcoin stays where it is, and you can add the wallet again any time from its backup file or your devices.', 'Remove wallet', async () => { await api('DELETE', '/wallets/' + w.id); await refresh(); location.hash = '#/'; }) } }, 'Remove from Patriot Wallet')));
}

// ---------- Receive ----------
VIEWS.receive = async (r) => {
  if (!S.wallets.length) return welcome();
  const w = walletById(r.id) || walletById(store.get('lastWallet')) || S.wallets[0];
  store.set('lastWallet', w.id);
  const a = await api('POST', `/wallets/${w.id}/receive`, {});
  return receiveView(w, a);
};
function receiveView(w, a) {
  const pick = h('div.seg', { role: 'group', 'aria-label': 'Wallet' }, ...S.wallets.map((x) => h('button' + (x.id === w.id ? '.on' : ''), { type: 'button', on: { click: () => { location.hash = '#/receive/' + x.id; } } }, x.name)));
  const label = h('input', { type: 'text', id: 'alabel', maxlength: 80, placeholder: 'Who is this from?' });
  return h('div.wrap', null, h('div.row2', null,
    h('section.card.hero.glass', { style: { 'align-items': 'center', '--c': w.color } }, pick,
      h('div.qr', { html: a.qr, role: 'img', 'aria-label': 'QR code for the address' }),
      h('div.addr', null, ...groups(a.address)),
      h('div.btns', null, h('button.btn', { type: 'button', on: { click: () => copy(a.address) } }, 'Copy'),
        h('button.btn', { type: 'button', on: { click: async (e) => busy(e.currentTarget, async () => { const n = await api('POST', `/wallets/${w.id}/receive`, { fresh: true }); main.replaceChildren(receiveView(w, n)); }) } }, 'New address'))),
    h('section.card.hero.glass', { style: { 'justify-content': 'center' } },
      h('h1', { style: { 'font-size': '32px' } }, 'Receive to ' + w.name),
      h('p.sub', null, 'Each payment gets a fresh address, so payments can’t be linked together. Check the first and last four characters (in bold) with the sender.'),
      h('div.signer.well', null, h('div.who', null, h('b', null, 'Check it on your device'), h('span.small', null, 'Shows this address on your hardware wallet, so you know it really belongs to you.')),
        h('button.btn', { type: 'button', on: { click: () => showOnDevice(w, a) } }, 'Check on device')),
      h('label.f', { for: 'alabel' }, 'Label (only you see it)', label),
      h('div.btns', null, h('button.btn.s', { type: 'button', on: { click: async () => { await api('POST', `/wallets/${w.id}/label`, { what: 'address', key: a.index, text: label.value }); toast('Label saved'); } } }, 'Save label')))));
}
async function showOnDevice(w, a) {
  const dev = await pickDevice(w, 'Which device should show the address?');
  if (!dev) return;
  toast('Look at your device and compare the address.');
  try {
    const r = await api('POST', `/wallets/${w.id}/show-address`, { index: a.index, device: dev });
    if (r.match) toast('The device shows the same address.'); else toast('The device showed a DIFFERENT address. Don’t use this one; check your setup.', 1);
  } catch (e) { toast(e.message, 1); }
}

// ---------- Devices ----------
async function devices() { try { return await api('GET', '/devices'); } catch (e) { toast(e.message, 1); return []; } }
function devName(d) { return d.name + (d.fingerprint ? ' · ' + d.fingerprint : ''); }
async function pickDevice(w, title) {
  const list = await devices();
  const mine = w ? list.filter((d) => !d.fingerprint || w.keys.some((k) => k.fingerprint === d.fingerprint)) : list;
  if (mine.length === 1 && mine[0].fingerprint) return mine[0];
  return new Promise((res) => {
    const close = sheet(h('h2', null, title),
      mine.length ? h('div.list', null, ...mine.map((d) => h('div.li', null, h('div', null, h('div.t', null, d.name), h('div.small', null, d.fingerprint ? 'Fingerprint ' + d.fingerprint : 'Locked. Unlock it, then refresh.')),
        h('button.btn.s', { type: 'button', disabled: !d.fingerprint, on: { click: () => { close(); res(d); } } }, 'Use')))) :
        h('p.sub', null, 'No hardware wallet found. Plug it into a USB port on your Umbrel, unlock it, then try again.'),
      h('div.btns', null, h('button.btn', { type: 'button', on: { click: () => { close(); res(null); } } }, 'Cancel')));
  });
}
VIEWS.devices = async () => {
  const list = await devices();
  const card = h('section.card.hero.glass', null, h('h1', { style: { 'font-size': '36px' } }, 'Devices'),
    h('p.sub', null, 'Hardware wallets plugged into a USB port on this Umbrel. They keep your keys; Patriot Wallet only asks them to share public keys, show addresses and sign.'),
    list.length ? h('div.grid', null, ...list.map((d) => {
      const ws = S.wallets.filter((w) => w.keys.some((k) => k.fingerprint === d.fingerprint));
      return h('div.card.well', null, h('h3', null, d.name), h('div.small', null, d.fingerprint ? 'Fingerprint ' + d.fingerprint : 'Locked. Unlock it on the device.'),
        h('div.small', null, ws.length ? 'Signs for ' + ws.map((w) => w.name).join(', ') : 'Not part of a wallet here yet.'));
    })) : h('div.note.well', null, icon('usb'), h('span', null, 'Nothing plugged in right now. Plug your device into the Umbrel (the Umbrel Pro’s ports are USB-C, so you may need an adapter), unlock it and press Look again.')),
    h('div.btns', null, h('button.btn.p', { type: 'button', on: { click: () => render() } }, 'Look again')));
  const works = h('section.card.glass', null, h('h2', null, 'Works with'),
    h('div.list', null, ...[['Trezor', 'Model One, Model T, Safe 3, Safe 5', 'USB'], ['OneKey', 'OneKey Classic and other models Trezor-compatible over USB', 'USB'], ['Coldcard', 'Mk4, Q', 'USB or microSD file'], ['Jade', 'Jade, Jade Plus', 'USB or file'],
      ['BitBox02, Ledger, KeepKey', 'Anything the HWI project supports', 'USB'], ['Passport, Keystone, SeedSigner, others', 'Any device that can sign a PSBT file', 'File']].map(([a, b, c]) => h('div.li', null, h('div', null, h('div.t', null, a), h('div.small', null, b)), h('span.pill.well', null, c)))),
    h('p.small', null, 'Air-gapped? Every send has a “Download file” option. Sign the file on your device and load the signed file back.'));
  return [card, works];
};

// ---------- Send ----------
VIEWS.send = async (r) => {
  if (!S.wallets.length) return welcome();
  const w = walletById(r.id) || walletById(store.get('lastWallet')) || S.wallets[0];
  store.set('lastWallet', w.id);
  const fees = await api('GET', '/fees').catch(() => ({ fast: 10, standard: 5, slow: 2, economy: 1 }));
  let unit = S.unit === 'sats' ? 'sats' : 'btc', feeKey = 'standard', max = false;
  const to = h('input', { type: 'text', id: 'to', autocomplete: 'off', spellcheck: false, placeholder: 'bc1q…' });
  const amt = h('input', { type: 'text', id: 'amt', inputmode: 'decimal', autocomplete: 'off', placeholder: '0.00' });
  const custom = h('input', { type: 'number', min: 1, max: 2000, step: 1, value: fees.standard, id: 'customfee' });
  const note = h('input', { type: 'text', id: 'note', maxlength: 80, placeholder: 'Optional, only you see it' });
  const err = h('div.err', { role: 'alert' });
  const unitSeg = h('div.seg', { role: 'group', 'aria-label': 'Amount unit' });
  const feeRow = h('div.fees', { role: 'group', 'aria-label': 'Network fee' });
  const feeTime = { fast: 'Next block', standard: 'About 30 minutes', slow: 'About 1 hour', custom: 'You choose' };
  function draw() {
    unitSeg.replaceChildren(...[['btc', 'BTC'], ['sats', 'sats']].map(([k, t]) => h('button' + (unit === k ? '.on' : ''), { type: 'button', on: { click: () => { const v = toSats(); unit = k; if (v != null) amt.value = unit === 'sats' ? String(v) : (v / 1e8).toFixed(8).replace(/\.?0+$/, ''); draw(); } } }, t)),
      h('button' + (max ? '.on' : ''), { type: 'button', 'aria-pressed': String(max), on: { click: () => { max = !max; amt.disabled = max; if (max) amt.value = ''; draw(); } } }, 'Send all'));
    feeRow.replaceChildren(...['slow', 'standard', 'fast', 'custom'].map((k) => h('button.choice.well' + (feeKey === k ? '.on' : ''), { type: 'button', 'aria-pressed': String(feeKey === k), on: { click: () => { feeKey = k; draw(); } } },
      h('b', null, k[0].toUpperCase() + k.slice(1)), h('span.small', null, feeTime[k] + (k !== 'custom' ? ` · ${fees[k]} sat/vB` : '')))));
    custom.parentNode && (custom.parentNode.hidden = feeKey !== 'custom');
  }
  function toSats() {
    const v = amt.value.replace(/[, _]/g, '').trim(); if (!v) return null;
    if (unit === 'sats') return /^\d+$/.test(v) ? parseInt(v, 10) : NaN;
    if (!/^\d*\.?\d{0,8}$/.test(v)) return NaN;
    const [a, b = ''] = v.split('.'); return parseInt(a || '0', 10) * 1e8 + parseInt((b + '00000000').slice(0, 8), 10);
  }
  const picker = h('div.seg', { role: 'group', 'aria-label': 'From wallet' }, ...S.wallets.map((x) => h('button' + (x.id === w.id ? '.on' : ''), { type: 'button', on: { click: () => { location.hash = '#/send/' + x.id; } } }, x.name)));
  const review = h('button.btn.p', { type: 'submit' }, 'Review');
  const form = h('form.card.hero.glass', { style: { '--c': w.color }, on: { submit: async (e) => {
    e.preventDefault(); err.textContent = '';
    const sats = toSats();
    if (!to.value.trim()) return (err.textContent = 'Enter the address to send to.');
    if (!max && (sats == null || isNaN(sats) || sats <= 0)) return (err.textContent = 'Enter an amount, like 0.001 BTC or 100000 sats.');
    const rate = feeKey === 'custom' ? Number(custom.value) : fees[feeKey];
    await busy(review, async () => {
      try {
        const p = await api('POST', `/wallets/${w.id}/send`, { recipients: [{ address: to.value.trim(), sats }], feeRate: rate, max, note: note.value });
        await refresh(); location.hash = '#/sign/' + p.id;
      } catch (x) { err.textContent = x.message; }
    });
  } } },
    h('ol.steps.well', { 'aria-label': 'Steps' }, h('li.on', { 'aria-current': 'step' }, 'Details'), h('li', null, 'Review and sign'), h('li', null, 'Sent')),
    h('div.head', null, h('h1', { style: { 'font-size': '36px' } }, 'Send'), picker),
    h('div.small', null, 'Available: ', fmt(w.balance.spendable).join(' ')),
    h('label.f', { for: 'to' }, 'To', to),
    h('div.f', null, h('label.small', { for: 'amt' }, 'Amount'), h('div.amount-in', null, amt), unitSeg),
    h('div.f', null, h('span.small', null, 'Network fee (from your Mempool app)'), feeRow, h('label.f', { for: 'customfee', hidden: true }, 'Custom fee, sats per vbyte', custom)),
    h('label.f', { for: 'note' }, 'Note', note), err,
    h('div.btns', null, h('a.btn', { href: '#/wallet/' + w.id }, 'Cancel'), review));
  draw();
  return h('div.wrap', null, form);
};

// ---------- Review and sign ----------
VIEWS.sign = async (r) => {
  const p = await api('GET', '/pending/' + r.id);
  const w = walletById(p.wallet);
  const sig = p.signatures;
  const outs = p.outputs.filter((o) => !o.change);
  const file = h('input', { type: 'file', accept: '.psbt,.txt,.json,application/octet-stream', hidden: true, on: { change: async () => {
    const f = file.files[0]; if (!f) return;
    const buf = new Uint8Array(await f.arrayBuffer()); let bin = ''; buf.forEach((b) => { bin += String.fromCharCode(b); });
    try { await api('POST', `/pending/${p.id}/upload`, { data: btoa(bin), encoding: 'base64' }); toast('Signature added'); render(); } catch (e) { toast(e.message, 1); }
    file.value = '';
  } } });
  const signers = p.keys.map((k) => {
    const done = sig.signedBy.includes(k.fingerprint);
    return h('div.signer.well', null, h('div.who', null, h('b', null, k.label), h('span.small', null, 'Fingerprint ' + k.fingerprint)),
      done ? h('span.ok-mark', null, icon('check'), 'Signed') : sig.complete ? h('span.small', null, 'Not needed') :
        h('div.btns', null, h('button.btn.s', { type: 'button', on: { click: async (e) => {
          const dev = await pickDevice(w, 'Sign with which device?'); if (!dev) return;
          if (dev.fingerprint && dev.fingerprint !== k.fingerprint && p.keys.some((x) => x.fingerprint === dev.fingerprint)) toast('That’s ' + p.keys.find((x) => x.fingerprint === dev.fingerprint).label + '’s device. Signing with it instead.');
          toast('Check the details on your device, then confirm there.');
          await busy(e.target.closest('button'), async () => { try { await api('POST', `/pending/${p.id}/sign-device`, { device: dev }); toast('Signed'); render(); } catch (x) { toast(x.message, 1); } });
        } } }, icon('usb'), 'Sign on device'),
          h('a.btn.s', { href: `/api/pending/${p.id}/psbt`, download: '' }, icon('file'), 'Download file'),
          h('button.btn.s', { type: 'button', on: { click: () => file.click() } }, 'Load signed file')));
  });
  const send = h('button.btn.p', { type: 'button', disabled: !sig.complete, on: { click: (e) => busy(e.currentTarget, async () => {
    try { const t = await api('POST', `/pending/${p.id}/broadcast`, {}); await refresh(); main.replaceChildren(sentView(p, t.txid)); } catch (x) { toast(x.message, 1); }
  }) } }, sig.complete ? 'Send now' : `Needs ${sig.need - sig.have} more signature${sig.need - sig.have === 1 ? '' : 's'}`);
  return h('div.wrap', null,
    h('ol.steps.glass', { 'aria-label': 'Steps' }, h('li.done', null, 'Details'), h('li.on', { 'aria-current': 'step' }, 'Review and sign'), h('li', null, 'Sent')),
    h('div.row2', null,
      h('section.card.hero.glass', { style: { '--c': p.color } },
        h('div.k', null, h('span.dot', { style: { display: 'inline-block', 'margin-right': '8px' } }), 'From ' + p.walletName),
        money(p.sending, 'big'),
        ...outs.map((o) => h('div.signer.well', null, h('div.who', null, h('span.small', null, 'To'), h('div.mono', null, o.address)), h('b', null, fmt(o.sats).join(' ')))),
        h('div.li', null, h('span.sub', null, 'Network fee'), h('b', null, fmt(p.fee).join(' '), ' ', h('span.small', null, `(${p.feeRate} sat/vB)`))),
        h('div.li', null, h('span.sub', null, 'Total leaving ' + p.walletName), h('b', null, fmt(p.sending + p.fee).join(' '))),
        p.note ? h('div.small', null, 'Note: ' + p.note) : null),
      h('section.card.hero.glass', null,
        h('h2', null, sig.complete ? 'Ready to send' : p.kind === 'multi' ? `Signatures: ${sig.have} of ${sig.need}` : 'Sign on your device'),
        h('div.bars', { role: 'img', 'aria-label': `${sig.have} of ${sig.need} signatures` }, ...Array.from({ length: sig.need }, (_, i) => h('i' + (i < sig.have ? '.on' : '')))),
        h('p.small', null, sig.complete ? 'Every signature is in. Press Send now to hand it to your Bitcoin Node.' : 'Check that the address and amount on the device match this screen before you confirm. Your keys never leave the device.'),
        ...signers, file,
        h('div.btns', null, h('button.btn', { type: 'button', on: { click: () => confirmSheet('Cancel this transaction?', 'Nothing has been sent. Any signatures collected so far are thrown away.', 'Cancel transaction', async () => { await api('DELETE', '/pending/' + p.id); await refresh(); location.hash = '#/'; }) } }, 'Cancel'), send))));
};
function sentView(p, txid) {
  return h('div.wrap', null,
    h('ol.steps.glass', { 'aria-label': 'Steps' }, h('li.done', null, 'Details'), h('li.done', null, 'Review and sign'), h('li.on', { 'aria-current': 'step' }, 'Sent')),
    h('section.card.hero.glass', { style: { 'align-items': 'center', 'text-align': 'center' } },
      h('div', { style: { color: 'var(--good)' } }, icon('check')),
      h('h1', { style: { 'font-size': '36px' } }, 'Sent'),
      h('p.sub', null, `${fmt(p.sending).join(' ')} left ${p.walletName}. It confirms when a miner puts it in a block.`),
      h('p.mono', null, txid),
      h('div.btns', null, h('a.btn.p', { href: mempoolLink(txid), target: '_blank', rel: 'noopener' }, icon('ext'), 'Watch it in Mempool'), h('a.btn', { href: '#/' }, 'Done'))));
}

// ---------- Add a wallet ----------
VIEWS.new = async () => {
  const st = { step: 'type', kind: 'single', threshold: 2, total: 3, name: '', keys: [], color: null };
  const box = h('div.wrap');
  const stepNames = { type: 'Type', keys: 'Add keys', backup: 'Back up', verify: 'Check' };
  function steps() { const order = ['type', 'keys', 'backup', 'verify']; const i = order.indexOf(st.step); return h('ol.steps.glass', { 'aria-label': 'Steps' }, ...order.map((k, j) => h('li' + (j === i ? '.on' : j < i ? '.done' : ''), { 'aria-current': j === i ? 'step' : null }, stepNames[k]))); }
  function draw() { box.replaceChildren(steps(), ({ type, keys, backup, verify })[st.step]()); }
  function type() {
    const name = h('input', { type: 'text', id: 'nname', maxlength: 40, value: st.name, placeholder: 'Everyday, Savings, Treasury…' });
    const desc = h('textarea', { id: 'desc', placeholder: 'wsh(sortedmulti(2,[73c5da0a/48h/0h/0h/2h]xpub…', spellcheck: false });
    const err = h('div.err', { role: 'alert' });
    const choice = (k, t, d) => h('button.choice.well' + (st.kind === k ? '.on' : ''), { type: 'button', 'aria-pressed': String(st.kind === k), on: { click: () => { st.kind = k; st.name = name.value; draw(); } } }, h('h3', null, t), h('span.small', null, d));
    const counts = st.kind === 'multi' ? h('div.counts', null, h('span.sub', null, 'Signatures needed'),
      h('div.seg', null, ...[1, 2, 3, 4, 5].filter((n) => n <= st.total).map((n) => h('button' + (n === st.threshold ? '.on' : ''), { type: 'button', on: { click: () => { st.threshold = n; st.name = name.value; draw(); } } }, String(n)))),
      h('span.sub', null, 'of'),
      h('div.seg', null, ...[2, 3, 4, 5].map((n) => h('button' + (n === st.total ? '.on' : ''), { type: 'button', on: { click: () => { st.total = n; st.threshold = Math.min(st.threshold, n); st.name = name.value; draw(); } } }, String(n)))),
      h('span.sub', null, 'keys')) : null;
    return h('section.card.hero.glass', null, h('h1', { style: { 'font-size': '36px' } }, 'Add a wallet'),
      h('div.grid', null, choice('single', 'One key', 'One hardware wallet signs. Good for everyday spending and simple savings.'),
        choice('multi', 'Shared (multisig)', 'Several keys, and some of them must sign. Good for big savings, a business treasury or family money.'),
        choice('import', 'Import', 'Already set up in Sparrow, Specter or Nunchuk? Paste its descriptor.')),
      h('label.f', { for: 'nname' }, 'Name', name), counts,
      st.kind === 'multi' ? h('p.small', null, `Any ${st.threshold} of the ${st.total} keys can spend. ${st.threshold === 1 ? 'With 1, any single key can spend everything.' : `If one key is lost, the other ${st.total - 1} still work.`}`) : null,
      st.kind === 'import' ? h('label.f', { for: 'desc' }, 'Descriptor (public, no private keys)', desc) : null, err,
      h('div.btns', null, h('a.btn', { href: '#/' }, 'Cancel'), h('button.btn.p', { type: 'button', on: { click: async (e) => {
        st.name = name.value.trim(); if (!st.name) return (err.textContent = 'Give the wallet a name.');
        if (st.kind === 'import') {
          return busy(e.currentTarget, async () => { try { const w = await api('POST', '/wallets', { name: st.name, descriptor: desc.value }); st.wallet = w; await refresh(); st.step = 'backup'; draw(); } catch (x) { err.textContent = x.message; } });
        }
        st.keys = Array.from({ length: st.kind === 'single' ? 1 : st.total }, (_, i) => st.keys[i] || null); st.step = 'keys'; draw();
      } } }, 'Continue')));
  }
  function keys() {
    const err = h('div.err', { role: 'alert' });
    const cards = st.keys.map((k, i) => {
      if (k) return h('div.card.well', null, h('div.head', null, h('h3', null, k.label || ('Key ' + (i + 1))), h('span.ok-mark', null, icon('check'), 'Added')),
        h('div.small', null, `Fingerprint ${k.fingerprint} · m/${k.path}`), h('button.btn.s', { type: 'button', on: { click: () => { st.keys[i] = null; draw(); } } }, 'Remove'));
      const label = h('input', { type: 'text', maxlength: 30, placeholder: st.kind === 'single' ? 'Trezor' : ['You', 'Partner', 'Backup key', 'Key 4', 'Key 5'][i], id: 'kl' + i });
      const paste = h('textarea', { id: 'kp' + i, placeholder: '[73c5da0a/' + (st.kind === 'single' ? '84h/0h/0h' : '48h/0h/0h/2h') + ']xpub6…', spellcheck: false, hidden: true });
      const file = h('input', { type: 'file', accept: '.json,.txt', hidden: true, on: { change: async () => { const f = file.files[0]; if (f) { paste.value = await f.text(); paste.hidden = false; add(); } } } });
      async function add() {
        try { const r = await api('POST', '/keys/parse', { text: paste.value, kind: st.kind }); st.keys[i] = { ...r, label: label.value.trim() || label.placeholder, text: paste.value }; draw(); }
        catch (x) { err.textContent = (st.kind === 'multi' ? `Key ${i + 1}: ` : '') + x.message; }
      }
      return h('div.card.well', null, h('h3', null, st.kind === 'single' ? 'Your key' : 'Key ' + (i + 1)),
        h('label.f', { for: 'kl' + i }, 'Whose key is this?', label),
        h('div.btns', null,
          h('button.btn.s.p', { type: 'button', on: { click: async (e) => {
            const dev = await pickDevice(null, 'Which device holds this key?'); if (!dev) return;
            await busy(e.target.closest('button'), async () => {
              try { const r = await api('POST', '/devices/xpub', { device: dev, kind: st.kind }); st.keys[i] = { ...r, label: label.value.trim() || dev.name, device: dev.type }; draw(); }
              catch (x) { err.textContent = x.message; }
            });
          } } }, icon('usb'), 'From a plugged-in device'),
          h('button.btn.s', { type: 'button', on: { click: () => file.click() } }, icon('file'), 'Load export file'),
          h('button.btn.s', { type: 'button', on: { click: () => { paste.hidden = !paste.hidden; } } }, 'Paste')),
        paste, file, h('button.btn.s', { type: 'button', hidden: true, on: { click: add } }, 'Add key'));
    });
    cards.forEach((c) => { const ta = c.querySelector('textarea'); if (ta) ta.addEventListener('input', () => { c.lastChild.hidden = !ta.value.trim(); }); });
    const ready = st.keys.every(Boolean);
    return h('section.card.hero.glass', null, h('h1', { style: { 'font-size': '36px' } }, st.name),
      h('p.sub', null, st.kind === 'single' ? 'Add the public key from your hardware wallet.' : `Add all ${st.total} keys. Use a different device for each one, ideally kept in different places.`),
      h('p.small', null, 'Coldcard: Advanced › Export Wallet › Generic JSON (or Settings › Multisig Wallets › Export XPUB). Jade, Passport and others: export the wallet or xpub file. Only public keys go in; nothing here can spend.'),
      h('div.grid', null, ...cards), err,
      h('div.btns', null, h('button.btn', { type: 'button', on: { click: () => { st.step = 'type'; draw(); } } }, 'Back'),
        h('button.btn.p', { type: 'button', disabled: !ready, on: { click: (e) => busy(e.currentTarget, async () => {
          try {
            const w = await api('POST', '/wallets', { name: st.name, kind: st.kind, threshold: st.threshold, keys: st.keys.map((k) => ({ fingerprint: k.fingerprint, path: k.path, xpub: k.xpub, label: k.label, device: k.device })) });
            st.wallet = w; await refresh(); st.step = 'backup'; draw();
          } catch (x) { err.textContent = x.message; }
        }) } }, 'Create wallet')));
  }
  function backup() {
    const w = st.wallet; let saved = false;
    const next = h('button.btn.p', { type: 'button', disabled: true, on: { click: () => { st.step = 'verify'; draw(); } } }, 'Continue');
    const coldcard = w.kind === 'multi' ? h('div.note.well', null, icon('lock'), h('div', null, h('b', null, 'Using a Coldcard?'), h('p.small', { style: { margin: '6px 0 10px' } }, 'Load this file on it once: Settings › Multisig Wallets › Import from File. Jade learns the wallet on the next step. Trezor and OneKey need nothing.'), h('a.btn.s', { href: `/api/wallets/${w.id}/coldcard`, download: '' }, 'Coldcard setup file'))) : null;
    return h('section.card.hero.glass', null, h('h1', { style: { 'font-size': '36px' } }, 'Save the backup file'),
      h('div.note.well', null, icon('warn'), h('span', null, w.kind === 'multi' ? `Your recovery words alone are NOT enough for a shared wallet. To recover it you need ${w.threshold} of the keys AND this file. Give every person who holds a key a copy. It has no private keys, so it can’t spend by itself.` : 'This file lets any wallet app watch this wallet again. Your device’s recovery words are still what protects the money.')),
      h('div.btns', null, h('a.btn', { href: `/api/wallets/${w.id}/backup`, download: '', on: { click: () => { saved = true; next.disabled = false; } } }, icon('file'), 'Download backup file')), coldcard,
      h('div.btns', null, h('a.btn', { href: '#/wallet/' + w.id }, 'Skip for now'), next));
  }
  function verify() {
    const w = st.wallet;
    const box2 = h('div');
    api('POST', `/wallets/${w.id}/receive`, {}).then((a) => box2.replaceChildren(
      h('div.qr', { html: a.qr, style: { 'align-self': 'center' } }), h('div.addr', null, ...groups(a.address)),
      h('p.small', null, 'Check this first address on your devices. On a Jade this also teaches it the shared wallet.'),
      h('div.btns', null, h('button.btn', { type: 'button', on: { click: () => showOnDevice(w, a) } }, icon('usb'), 'Check on device'), h('a.btn.p', { href: '#/wallet/' + w.id }, 'Done'))));
    return h('section.card.hero.glass', { style: { 'align-items': 'center' } }, h('h1', { style: { 'font-size': '36px' } }, w.name + ' is ready'), box2);
  }
  draw();
  return box;
};

// ---------- Settings ----------
VIEWS.settings = async () => {
  const looks = [['aurora', 'Aurora', 'Glass over evening light'], ['daylight', 'Daylight', 'Bright frosted glass'], ['umbrel', 'Umbrel', 'Soft violet, at home on your Umbrel'], ['cold', 'Cold Storage', 'Ice and brushed steel']];
  const seg = (opts, val, set) => h('div.seg', null, ...opts.map(([k, t]) => h('button' + (k === val ? '.on' : ''), { type: 'button', 'aria-pressed': String(k === val), on: { click: () => { set(k); render(); } } }, t)));
  const s = S.status;
  return h('div.wrap', null, h('section.card.hero.glass', null, h('h1', { style: { 'font-size': '36px' } }, 'Settings'),
    h('h2', null, 'Look'),
    h('div.looks', null, ...looks.map(([k, t, d]) => h('button.look' + (S.look === k ? '.on' : ''), { type: 'button', 'aria-pressed': String(S.look === k), on: { click: () => { S.look = k; store.set('look', k); document.documentElement.dataset.look = k; render(); } } },
      h('div.pv.' + k, { 'aria-hidden': 'true' }, h('i.a'), h('i.b'), h('i.c'), h('i.d')), h('div', null, h('b', null, t), h('div.small', null, d))))),
    h('div.grid', null,
      h('div.card.well', null, h('b', null, 'Show amounts in'), seg([['btc', 'BTC'], ['sats', 'sats'], ['usd', 'USD']], S.unit, (k) => { S.unit = k; store.set('unit', k); }),
        S.unit === 'usd' && !(s && s.mempool.usd) ? h('span.small', null, 'USD needs the Mempool app’s price feed.') : null),
      h('div.card.well', null, h('b', null, 'Hide balances'), h('span.small', null, 'Blur amounts until you click them. Handy when sharing your screen.'), seg([['off', 'Off'], ['on', 'On']], S.hide ? 'on' : 'off', (k) => { S.hide = k === 'on'; store.set('hide', S.hide); })),
      h('div.card.well', null, h('b', null, 'Connected Umbrel apps'), h('div.apps', null, ...appRows(false)),
        h('span.small', null, s ? `Network: ${s.network}. Transactions go out through your Bitcoin Node. History comes from Electrs, fees and prices from Mempool.` : '')),
      h('div.card.well', null, h('b', null, 'About'), h('span.small', null, `Patriot Wallet ${s ? s.version : ''}. Open source, MIT license. Watch-only: no private keys are ever stored or seen.`)))));
};

// ---------- sheets ----------
function sheet(...kids) {
  const prev = document.activeElement;
  const v = h('div.veil', { on: { click: (e) => { if (e.target === v) close(); } } }, h('div.sheet.glass', { role: 'dialog', 'aria-modal': 'true' }, ...kids));
  const key = (e) => { if (e.key === 'Escape') close(); };
  function close() { v.remove(); document.removeEventListener('keydown', key); prev && prev.focus && prev.focus(); }
  document.addEventListener('keydown', key);
  document.body.append(v); const f = v.querySelector('button, a, input'); f && f.focus();
  return close;
}
function confirmSheet(title, text, action, fn) {
  const close = sheet(h('h2', null, title), h('p.sub', null, text), h('div.btns', null, h('button.btn', { type: 'button', on: { click: () => close() } }, 'Keep it'),
    h('button.btn.p', { type: 'button', on: { click: async (e) => busy(e.currentTarget, async () => { try { await fn(); close(); } catch (x) { toast(x.message, 1); } }) } }, action)));
}

// ---------- the genesis block (tap the logo 21 times) ----------
(() => {
  let taps = 0, timer;
  $('#logo').addEventListener('click', () => {
    taps++; clearTimeout(timer); timer = setTimeout(() => { taps = 0; }, 1600);
    if (taps < 21) { if (taps === 1) location.hash = '#/'; return; }
    taps = 0;
    const words = 'The Times 03/Jan/2009 Chancellor on brink of second bailout for banks'.split(' ');
    const height = S.status && S.status.node.ok ? S.status.node.blocks.toLocaleString('en-US') : null;
    const p = h('p');
    words.forEach((w, i) => { p.append(h('span', { style: { 'animation-delay': (0.9 + i * 0.18) + 's' } }, w), ' '); });
    const g = h('div.genesis', { role: 'dialog', 'aria-label': 'The message in Bitcoin’s first block', tabindex: '-1', on: { click: () => g.remove() } },
      h('div.etch', null, p, h('small', null, 'Block 0 · January 3, 2009', height ? ` · Your node is at block ${height}` : '', ' · Tap to close')));
    document.body.append(g); g.focus();
    document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { g.remove(); document.removeEventListener('keydown', esc); } });
  });
})();

// ---------- go ----------
refresh().then(render);
