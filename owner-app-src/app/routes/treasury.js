'use strict';
const db = require('../lib/db');
const pdf = require('../lib/pdf');
const tr = require('../lib/treasury');
const { HttpError, bad, reqDate, optDate, reqText, optText, optId } = require('../lib/util');

const ITEM_TYPES = { seed_phrase: 'Seed phrase backup', passphrase: 'Passphrase', pin: 'PIN', descriptor_backup: 'Wallet file / descriptor backup', other: 'Other' };
const WALLET_TYPES = ['single', 'multisig', 'custodial', 'other'];

function walletView(w) {
  const devices = db.all('SELECT * FROM tr_devices WHERE wallet_id=? ORDER BY id', w.id);
  const secrets = db.all('SELECT * FROM tr_secrets WHERE wallet_id=? ORDER BY id', w.id).map((s) => ({ ...s, item_label: ITEM_TYPES[s.item_type] }));
  const addresses = db.all('SELECT * FROM tr_addresses WHERE wallet_id=? ORDER BY id', w.id);
  const drills = db.all('SELECT * FROM tr_drills WHERE wallet_id=? ORDER BY drill_date DESC, id DESC', w.id);
  const sats = addresses.reduce((s, a) => s + (a.balance_sat || 0), 0);
  const pending = addresses.reduce((s, a) => s + (a.unconfirmed_sat || 0), 0);
  return { ...w, devices, secrets, addresses, drills, balance_sat: sats, unconfirmed_sat: pending, last_checked: addresses.map((a) => a.checked_at).filter(Boolean).sort().pop() || null };
}
const priceCents = () => { const p = db.getSetting('btc_price'); const man = db.getSetting('btc_price_manual'); return p ? { cents: p.usd_cents, source: p.source, at: p.at } : man ? { cents: man.usd_cents, source: 'entered by hand', at: man.at } : null; };

function overview() {
  const wallets = db.all("SELECT * FROM tr_wallets ORDER BY status='retired', id").map(walletView);
  const total = wallets.filter((w) => w.status !== 'retired').reduce((s, w) => s + w.balance_sat, 0);
  const price = priceCents();
  const today = db.todayStr();
  const due = [];
  for (const w of wallets) for (const s of w.secrets) if (s.next_check && s.next_check <= today) due.push({ wallet: w.name, what: s.description, next_check: s.next_check });
  return {
    wallets, total_sat: total, price, value_cents: price ? Math.round((total / 1e8) * price.cents) : null, item_types: ITEM_TYPES,
    mempool: { url: tr.mempoolUrl(), saved: db.getSetting('mempool_url', ''), last: db.getSetting('tr_refresh') }, due_checks: due
  };
}
const wOk = (id) => { const w = db.get('SELECT * FROM tr_wallets WHERE id=?', optId(id)); if (!w) throw bad('Choose a wallet.'); return w; };

module.exports = function register(route) {
  route('GET', '/api/treasury', () => overview());

  const cleanWallet = (b) => {
    if (!WALLET_TYPES.includes(b.wallet_type)) throw bad('Choose the wallet type.');
    const multi = b.wallet_type === 'multisig';
    const thr = multi ? Number(b.threshold) : null, tot = multi ? Number(b.total_keys) : null;
    if (multi && (!Number.isInteger(thr) || !Number.isInteger(tot) || thr < 1 || tot < thr || tot > 15)) throw bad('For a multisig wallet enter how many signatures are needed and how many keys there are (for example 2 of 3).');
    const w = {
      name: reqText(b.name, 'Name', 120), wallet_type: b.wallet_type, threshold: thr, total_keys: tot, script_type: optText(b.script_type, 60), purpose: optText(b.purpose, 500),
      status: ['planned', 'active', 'retired'].includes(b.status) ? b.status : 'active', software: optText(b.software, 200), descriptor_location: optText(b.descriptor_location, 500), notes: optText(b.notes, 4000)
    };
    tr.assertNoSecrets([['Purpose', w.purpose], ['Notes', w.notes], ['Descriptor location', w.descriptor_location], ['Name', w.name]]);
    return w;
  };
  route('POST', '/api/treasury/wallets', async (c) => {
    const w = cleanWallet(await c.json());
    return db.tx(() => { const r = db.run('INSERT INTO tr_wallets(name,wallet_type,threshold,total_keys,script_type,purpose,status,software,descriptor_location,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', w.name, w.wallet_type, w.threshold, w.total_keys, w.script_type, w.purpose, w.status, w.software, w.descriptor_location, w.notes, db.nowIso(), db.nowIso()); db.audit('create', 'treasury', r.id, `Treasury wallet added: ${w.name}`); return { id: r.id }; });
  });
  route('PUT', '/api/treasury/wallets/:id', async (c) => {
    const id = Number(c.params.id); const cur = wOk(id); const w = cleanWallet(await c.json());
    db.tx(() => { db.run('UPDATE tr_wallets SET name=?,wallet_type=?,threshold=?,total_keys=?,script_type=?,purpose=?,status=?,software=?,descriptor_location=?,notes=?,updated_at=? WHERE id=?', w.name, w.wallet_type, w.threshold, w.total_keys, w.script_type, w.purpose, w.status, w.software, w.descriptor_location, w.notes, db.nowIso(), id); db.audit('update', 'treasury', id, `Treasury wallet changed: ${w.name}`, { before: cur, after: w }); });
    return { ok: true };
  });
  route('DELETE', '/api/treasury/wallets/:id', (c) => {
    const id = Number(c.params.id); const cur = wOk(id);
    if (['tr_devices', 'tr_secrets', 'tr_addresses', 'tr_drills'].some((t) => db.get(`SELECT 1 x FROM ${t} WHERE wallet_id=?`, id))) throw bad('Remove its devices, locations and addresses first, or mark the wallet Retired to keep the history.');
    db.tx(() => { db.run('DELETE FROM tr_wallets WHERE id=?', id); db.audit('delete', 'treasury', id, `Treasury wallet removed: ${cur.name}`); });
    return { ok: true };
  });

  // devices
  const cleanDevice = (b) => {
    const d = { label: reqText(b.label, 'Device name', 120), model: optText(b.model, 120), firmware: optText(b.firmware, 60), fingerprint: optText(b.fingerprint, 16), custodian: optText(b.custodian, 120), location: optText(b.location, 300), purchased_date: optDate(b.purchased_date, 'Purchase date'), status: ['active', 'spare', 'retired'].includes(b.status) ? b.status : 'active', notes: optText(b.notes, 2000) };
    if (d.fingerprint && !/^[0-9a-fA-F]{8}$/.test(d.fingerprint)) throw bad('A key fingerprint is 8 hexadecimal characters (for example 1a2b3c4d), or leave it blank.');
    tr.assertNoSecrets([['Notes', d.notes], ['Location', d.location], ['Model', d.model]]);
    return d;
  };
  route('POST', '/api/treasury/wallets/:id/devices', async (c) => {
    const w = wOk(c.params.id); const d = cleanDevice(await c.json());
    return db.tx(() => { const r = db.run('INSERT INTO tr_devices(wallet_id,label,model,firmware,fingerprint,custodian,location,purchased_date,status,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', w.id, d.label, d.model, d.firmware, d.fingerprint, d.custodian, d.location, d.purchased_date, d.status, d.notes, db.nowIso(), db.nowIso()); db.audit('create', 'treasury', w.id, `Device added to ${w.name}: ${d.label}`); return { id: r.id }; });
  });
  route('PUT', '/api/treasury/devices/:id', async (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM tr_devices WHERE id=?', id); if (!cur) throw new HttpError(404, 'Not found.'); const d = cleanDevice(await c.json());
    db.tx(() => { db.run('UPDATE tr_devices SET label=?,model=?,firmware=?,fingerprint=?,custodian=?,location=?,purchased_date=?,status=?,notes=?,updated_at=? WHERE id=?', d.label, d.model, d.firmware, d.fingerprint, d.custodian, d.location, d.purchased_date, d.status, d.notes, db.nowIso(), id); db.audit('update', 'treasury', cur.wallet_id, `Device changed: ${d.label}`, { before: cur, after: d }); });
    return { ok: true };
  });
  route('DELETE', '/api/treasury/devices/:id', (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM tr_devices WHERE id=?', id); if (!cur) throw new HttpError(404, 'Not found.');
    db.tx(() => { db.run('UPDATE tr_secrets SET device_id=NULL WHERE device_id=?', id); db.run('DELETE FROM tr_devices WHERE id=?', id); db.audit('delete', 'treasury', cur.wallet_id, `Device removed: ${cur.label}`); });
    return { ok: true };
  });

  // where the secrets are kept
  const cleanSecret = (b) => {
    if (!ITEM_TYPES[b.item_type]) throw bad('Choose what kind of item this is.');
    const s = { item_type: b.item_type, device_id: optId(b.device_id), description: reqText(b.description, 'What it is', 300), storage_location: reqText(b.storage_location, 'Where it is kept', 500), custodian: optText(b.custodian, 120), access_notes: optText(b.access_notes, 2000), last_verified: optDate(b.last_verified, 'Last checked'), next_check: optDate(b.next_check, 'Next check') };
    tr.assertNoSecrets([['What it is', s.description], ['Where it is kept', s.storage_location], ['Who can get it', s.custodian], ['How to get to it', s.access_notes]], { pin: s.item_type === 'pin' || s.item_type === 'passphrase' });
    return s;
  };
  route('POST', '/api/treasury/wallets/:id/secrets', async (c) => {
    const w = wOk(c.params.id); const s = cleanSecret(await c.json());
    return db.tx(() => { const r = db.run('INSERT INTO tr_secrets(wallet_id,device_id,item_type,description,storage_location,custodian,access_notes,last_verified,next_check,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', w.id, s.device_id, s.item_type, s.description, s.storage_location, s.custodian, s.access_notes, s.last_verified, s.next_check, db.nowIso(), db.nowIso()); db.audit('create', 'treasury', w.id, `Storage location recorded for ${w.name}: ${ITEM_TYPES[s.item_type]}`); return { id: r.id }; });
  });
  route('PUT', '/api/treasury/secrets/:id', async (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM tr_secrets WHERE id=?', id); if (!cur) throw new HttpError(404, 'Not found.'); const s = cleanSecret(await c.json());
    db.tx(() => { db.run('UPDATE tr_secrets SET device_id=?,item_type=?,description=?,storage_location=?,custodian=?,access_notes=?,last_verified=?,next_check=?,updated_at=? WHERE id=?', s.device_id, s.item_type, s.description, s.storage_location, s.custodian, s.access_notes, s.last_verified, s.next_check, db.nowIso(), id); db.audit('update', 'treasury', cur.wallet_id, `Storage location changed: ${ITEM_TYPES[s.item_type]}`, { before: cur, after: s }); });
    return { ok: true };
  });
  route('DELETE', '/api/treasury/secrets/:id', (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM tr_secrets WHERE id=?', id); if (!cur) throw new HttpError(404, 'Not found.');
    db.tx(() => { db.run('DELETE FROM tr_secrets WHERE id=?', id); db.audit('delete', 'treasury', cur.wallet_id, `Storage location removed: ${ITEM_TYPES[cur.item_type]}`); });
    return { ok: true };
  });
  route('POST', '/api/treasury/secrets/:id/verified', async (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM tr_secrets WHERE id=?', id); if (!cur) throw new HttpError(404, 'Not found.');
    const b = await c.json(); const date = b.date ? reqDate(b.date, 'Date') : db.todayStr();
    db.tx(() => { db.run('UPDATE tr_secrets SET last_verified=?, updated_at=? WHERE id=?', date, db.nowIso(), id); db.audit('update', 'treasury', cur.wallet_id, `Storage location checked in person: ${ITEM_TYPES[cur.item_type]}`, { date }); });
    return { ok: true };
  });

  // recovery drills
  route('POST', '/api/treasury/wallets/:id/drills', async (c) => {
    const w = wOk(c.params.id); const b = await c.json();
    if (!['passed', 'partial', 'failed'].includes(b.result)) throw bad('Choose the result.');
    const d = { date: reqDate(b.drill_date, 'Date'), by: optText(b.performed_by, 120), notes: optText(b.notes, 2000) };
    tr.assertNoSecrets([['Notes', d.notes]]);
    return db.tx(() => { const r = db.run('INSERT INTO tr_drills(wallet_id,drill_date,performed_by,result,notes,created_at) VALUES(?,?,?,?,?,?)', w.id, d.date, d.by, b.result, d.notes, db.nowIso()); db.audit('create', 'treasury', w.id, `Recovery test recorded for ${w.name}: ${b.result}`); return { id: r.id }; });
  });

  // watch addresses (public addresses only)
  route('POST', '/api/treasury/wallets/:id/addresses', async (c) => {
    const w = wOk(c.params.id); const b = await c.json();
    const list = String(b.addresses || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
    if (!list.length) throw bad('Enter at least one address.');
    if (list.length > 100) throw bad('Add up to 100 addresses at a time.');
    for (const a of list) {
      if (/^[xyztuv](pub|prv)/i.test(a)) throw bad('That looks like an extended key. Only individual public addresses can be watched here, and a private key must never be entered anywhere.');
      if (!tr.ADDRESS_RE.test(a)) throw bad(`"${a.slice(0, 20)}…" is not a Bitcoin address.`);
    }
    let added = 0;
    db.tx(() => { for (const a of list) { if (db.get('SELECT 1 x FROM tr_addresses WHERE address=?', a)) continue; db.run('INSERT INTO tr_addresses(wallet_id,address,label,created_at) VALUES(?,?,?,?)', w.id, a, optText(b.label, 100), db.nowIso()); added++; } db.audit('create', 'treasury', w.id, `${added} watch address(es) added to ${w.name}`); });
    return { added, skipped: list.length - added };
  });
  route('DELETE', '/api/treasury/addresses/:id', (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM tr_addresses WHERE id=?', id); if (!cur) throw new HttpError(404, 'Not found.');
    db.tx(() => { db.run('DELETE FROM tr_addresses WHERE id=?', id); db.audit('delete', 'treasury', cur.wallet_id, 'Watch address removed'); });
    return { ok: true };
  });

  // connection to your own Mempool app, and the Refresh button
  route('PUT', '/api/treasury/connection', async (c) => {
    const b = await c.json();
    const url = b.mempool_url ? tr.cleanUrl(b.mempool_url) : '';
    const manual = b.manual_price_usd === '' || b.manual_price_usd == null ? null : Number(b.manual_price_usd);
    if (manual !== null && (!Number.isFinite(manual) || manual <= 0)) throw bad('Enter the Bitcoin price as a positive number.');
    db.tx(() => { db.setSetting('mempool_url', url); if (manual !== null) db.setSetting('btc_price_manual', { usd_cents: Math.round(manual * 100), at: db.nowIso() }); db.audit('update', 'treasury', null, 'Mempool connection settings changed'); });
    return overview().mempool;
  });
  route('POST', '/api/treasury/test', async (c) => {
    const b = await c.json(); const base = b.mempool_url ? tr.cleanUrl(b.mempool_url) : tr.mempoolUrl();
    if (!base) throw bad('Enter the address of your Mempool app first.');
    try { return { ok: true, tip: await tr.testConnection(base) }; } catch (e) { throw bad(`Could not reach it: ${e.message}`); }
  });
  route('POST', '/api/treasury/refresh', async () => {
    const r = await tr.refreshAll();
    db.audit('refresh', 'treasury', null, `Wallet balances refreshed from your Mempool app (${r.ok} checked, ${r.failed} failed)`, r);
    return { ...r, overview: overview() };
  });
  route('GET', '/api/treasury.pdf', async (c) => {
    const o = overview();
    c.file(await pdf.treasuryPdf(db.getSetting('company_name', ''), o.wallets.map((w) => ({ ...w, secrets: w.secrets }))), 'application/pdf', 'bitcoin-treasury-record.pdf', true);
  });
};
module.exports.overview = overview;
module.exports.priceCents = priceCents;
