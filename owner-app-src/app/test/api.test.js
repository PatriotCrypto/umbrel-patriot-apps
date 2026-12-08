'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ownerapp-'));
process.env.DATA_DIR = dir; process.env.PORT = String(41000 + Math.floor(Math.random() * 2000));
const { start } = require('../server');
const db = require('../lib/db');
const pdf = require('../lib/pdf');

const base = `http://127.0.0.1:${process.env.PORT}`;
let cookie = '';
let server;
async function api(method, url, body, headers = {}) {
  const isRaw = Buffer.isBuffer(body);
  const res = await fetch(base + url, {
    method, redirect: 'manual',
    headers: { 'X-Requested-With': 'owner-app', ...(body && !isRaw ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body ? (isRaw ? body : JSON.stringify(body)) : undefined
  });
  const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  return { status: res.status, data, headers: res.headers };
}
const upload = (name, buf, meta) => api('POST', '/api/documents', buf, { 'X-File-Name': encodeURIComponent(name), 'X-Doc-Meta': Buffer.from(JSON.stringify(meta)).toString('base64') });

test.before(() => { server = start(); });
test.after(() => { server.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('nothing works before sign-in; first-run setup then login', async () => {
  assert.equal((await api('GET', '/api/settings')).status, 401);
  assert.equal((await api('POST', '/api/auth/setup', { password: 'short' })).status, 400);
  assert.equal((await api('POST', '/api/auth/setup', { password: 'correct horse battery', timezone: 'America/New_York' })).status, 200);
  assert.equal((await api('GET', '/api/settings')).status, 200);
  await api('POST', '/api/auth/logout', {});
  cookie = '';
  assert.equal((await api('POST', '/api/auth/login', { password: 'wrong wrong wrong' })).status, 401);
  assert.equal((await api('POST', '/api/auth/login', { password: 'correct horse battery' })).status, 200);
});

test('cross-site style requests are blocked', async () => {
  const r = await fetch(base + '/api/holders', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: '{"name":"x"}' });
  assert.equal(r.status, 403);
  const r2 = await fetch(base + '/api/holders', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Requested-With': 'owner-app', Origin: 'https://evil.example' }, body: '{"name":"x"}' });
  assert.equal(r2.status, 403);
});

let A, B, agreement;
test('share register: issue, transfer, validation, void, as-of view, exports', async () => {
  A = (await api('POST', '/api/holders', { name: 'Owner A' })).data.id;
  B = (await api('POST', '/api/holders', { name: 'Owner B' })).data.id;
  assert.equal((await api('POST', '/api/ledger/txns', { type: 'transfer', txn_date: '2020-01-01', from_holder_id: A, to_holder_id: B, shares: 5 })).status, 400);
  const i1 = await api('POST', '/api/ledger/txns', { type: 'issuance', txn_date: '2020-01-01', to_holder_id: A, shares: 600 });
  assert.equal(i1.status, 200); assert.ok(i1.data.warning);
  await api('POST', '/api/ledger/txns', { type: 'issuance', txn_date: '2020-01-01', to_holder_id: B, shares: 400 });
  const tr = await api('POST', '/api/ledger/txns', { type: 'transfer', txn_date: '2022-06-01', from_holder_id: A, to_holder_id: B, shares: 100 });
  assert.equal((await api('GET', '/api/ledger/cap')).data.rows.find((r) => r.holder_id === B).shares, 500);
  assert.equal((await api('GET', '/api/ledger/cap?asOf=2021-01-01')).data.rows.find((r) => r.holder_id === B).shares, 400);
  assert.equal((await api('POST', `/api/ledger/txns/${tr.data.id}/void`, { reason: 'entered in error' })).status, 200);
  assert.equal((await api('GET', '/api/ledger/cap')).data.rows.find((r) => r.holder_id === B).shares, 400);
  assert.equal((await api('POST', `/api/ledger/txns/${tr.data.id}/void`, { reason: 'again' })).status, 400);
  assert.match((await api('GET', '/api/ledger/export/cap.csv')).data.toString(), /Owner A/);
  assert.equal((await api('GET', '/api/ledger/export/cap.pdf')).data.subarray(0, 4).toString(), '%PDF');
  assert.equal((await api('GET', '/api/ledger/export/txns.pdf')).data.subarray(0, 4).toString(), '%PDF');
});

test('database refuses to change or delete history, even by direct SQL', () => {
  const raw = db.raw();
  assert.throws(() => raw.exec('DELETE FROM share_txns'), /append-only/);
  assert.throws(() => raw.exec('UPDATE share_txns SET shares=1'), /append-only/);
  assert.throws(() => raw.exec('DELETE FROM audit_log'), /append-only/);
  assert.throws(() => raw.exec("UPDATE audit_log SET summary='x'"), /append-only/);
});

test('document vault: upload, versions, search, never overwrite', async () => {
  const mk = (text) => pdf.genericTablePdf('Test Co', 'Agreement', text, [{ key: 'a', label: 'A' }], [{ a: text }]);
  const v1 = await upload('agreement.pdf', await mk('Original wording about the zebra clause'), { title: 'Shareholder agreement', doc_type: 'Shareholder agreement', status: 'draft', effective_date: '2020-01-01' });
  assert.equal(v1.status, 200); assert.equal(v1.data.version, 1); assert.ok(v1.data.text_indexed); agreement = v1.data.id;
  const v2 = await upload('agreement-signed.pdf', await mk('Amended wording about the giraffe clause'), { title: 'Shareholder agreement', doc_type: 'Shareholder agreement', status: 'signed', series_id: v1.data.series_id, supersede_previous: true, change_note: 'Amendment 1' });
  assert.equal(v2.data.version, 2);
  const detail = (await api('GET', `/api/documents/${agreement}`)).data;
  assert.equal(detail.versions.length, 2); assert.equal(detail.status, 'superseded');
  assert.equal((await api('GET', '/api/documents')).data.length, 1);
  assert.equal((await api('GET', '/api/documents?all=1')).data.length, 2);
  const hit = (await api('GET', '/api/documents?q=zebra')).data;
  assert.equal(hit.length, 1); assert.equal(hit[0].id, agreement);
  assert.equal((await api('GET', '/api/documents?q=giraff')).data[0].id, v2.data.id, 'prefix search finds the new version');
  const file = await api('GET', `/api/documents/${agreement}/file`);
  assert.equal(file.data.subarray(0, 4).toString(), '%PDF');
  assert.ok((await api('GET', `/api/documents/${agreement}/verify`)).data.ok);
  assert.equal((await upload('evil.exe', Buffer.from('MZ'), { title: 'x', doc_type: 'Other' })).status, 400);
  assert.throws(() => db.raw().exec('DELETE FROM documents'), /never deleted/);
  assert.throws(() => db.raw().exec("UPDATE documents SET sha256='x'"), /never overwritten/);
  // link a ledger entry to the authorizing document
  const t = await api('POST', '/api/ledger/txns', { type: 'issuance', txn_date: '2024-01-01', to_holder_id: A, shares: 10, document_id: v2.data.id });
  assert.equal(t.status, 200); assert.equal(t.data.warning, null);
  await api('POST', `/api/ledger/txns/${t.data.id}/void`, { reason: 'test cleanup' });
});

test('voting rules: a motion passes only with every yes vote and a signed document', async () => {
  const cats = (await api('GET', '/api/settings')).data.categories;
  const m = (await api('POST', '/api/motions', { title: 'Approve a loan', category_id: cats[0].id })).data.id;
  const tryPass = () => api('POST', `/api/motions/${m}/decide`, { result: 'passed', decided_date: '2026-01-01' });
  assert.equal((await tryPass()).status, 400);
  await api('POST', `/api/motions/${m}/votes`, { holder_id: A, vote: 'yes' });
  assert.equal((await tryPass()).status, 400, 'one vote is not enough');
  await api('POST', `/api/motions/${m}/votes`, { holder_id: B, vote: 'yes' });
  const noDoc = await tryPass(); assert.equal(noDoc.status, 400); assert.match(noDoc.data.error, /signed document/);
  const draft = await upload('consent.pdf', await pdf.genericTablePdf('Test Co', 'Consent', '', [{ key: 'a', label: 'A' }], [{ a: 'consent' }]), { title: 'Consent', doc_type: 'Resolution / written consent', status: 'draft' });
  await api('PUT', `/api/motions/${m}`, { title: 'Approve a loan', category_id: cats[0].id, signed_document_id: draft.data.id });
  const unsigned = await tryPass(); assert.equal(unsigned.status, 400); assert.match(unsigned.data.error, /marked draft/);
  await api('PATCH', `/api/documents/${draft.data.id}`, { status: 'signed' });
  const ok = await tryPass(); assert.equal(ok.status, 200); assert.equal(ok.data.status, 'passed');
  assert.equal((await api('POST', `/api/motions/${m}/votes`, { holder_id: A, vote: 'no' })).status, 400, 'decided motions are locked');
});

test('deadlock steps are created from the template', async () => {
  await api('PUT', '/api/settings', { deadlock_template: [{ title: 'Mediation', days: 14 }, { title: 'Next step', days: 30 }] });
  const m = (await api('POST', '/api/motions', { title: 'Sell the company' })).data.id;
  assert.equal((await api('POST', `/api/motions/${m}/deadlock`, { start_date: '2026-02-01' })).status, 400, 'no votes yet');
  await api('POST', `/api/motions/${m}/votes`, { holder_id: A, vote: 'yes' });
  await api('POST', `/api/motions/${m}/votes`, { holder_id: B, vote: 'no' });
  const d = await api('POST', `/api/motions/${m}/deadlock`, { start_date: '2026-02-01' });
  assert.equal(d.data.status, 'deadlocked'); assert.deepEqual(d.data.steps.map((s) => s.due_date), ['2026-02-15', '2026-03-17']);
  assert.equal((await api('POST', `/api/motions/${m}/decide`, { result: 'passed', decided_date: '2026-03-01' })).status, 400);
});

test('resolutions: draft PDF, signatures and a signed copy', async () => {
  const r = (await api('POST', '/api/resolutions', { title: 'Approve distribution', body: 'RESOLVED, that a distribution is approved.', resolution_date: '2026-03-01' })).data;
  assert.match(r.number, /^R-2026-001$/);
  const p = await api('GET', `/api/resolutions/${r.id}/pdf`); assert.equal(p.data.subarray(0, 4).toString(), '%PDF');
  await api('POST', `/api/resolutions/${r.id}/sign`, { holder_id: A, signed_date: '2026-03-02' });
  assert.equal((await api('GET', `/api/resolutions/${r.id}`)).data.status, 'partially_signed');
  await api('POST', `/api/resolutions/${r.id}/sign`, { holder_id: B, signed_date: '2026-03-02' });
  assert.equal((await api('GET', `/api/resolutions/${r.id}`)).data.status, 'partially_signed', 'needs the signed copy too');
  const doc = await upload('signed.pdf', await pdf.genericTablePdf('Test Co', 'Signed', '', [{ key: 'a', label: 'A' }], [{ a: 'x' }]), { title: 'Signed distribution consent', doc_type: 'Resolution / written consent', status: 'signed' });
  await api('POST', `/api/resolutions/${r.id}/attach`, { document_id: doc.data.id });
  assert.equal((await api('GET', `/api/resolutions/${r.id}`)).data.status, 'signed');
  assert.equal((await api('PUT', `/api/resolutions/${r.id}`, { title: 't', body: 'changed' })).status, 400, 'signed resolutions are locked');
});

test('meetings, amendments, compliance and calculator endpoints', async () => {
  const mt = (await api('POST', '/api/meetings', { meeting_type: 'annual', title: 'Annual meeting', meeting_date: '2026-05-01', agenda: '1. Business' })).data.id;
  assert.equal((await api('GET', `/api/meetings/${mt}/pdf`)).data.subarray(0, 4).toString(), '%PDF');
  assert.equal((await api('PUT', `/api/meetings/${mt}`, { status: 'archived' })).status, 200);
  assert.equal((await api('PUT', `/api/meetings/${mt}`, { title: 'edit' })).status, 400, 'archived minutes are locked');
  assert.equal((await api('POST', '/api/amendments', { instrument: 'bylaws', title: 'Bylaws change', status: 'adopted', old_document_id: agreement })).status, 200);

  await api('PUT', '/api/settings', { rules: { cash_floor_cents: 2000000, draw_notice_hours: 24, draw_repayment_months: 12, min_price_cents: 100000000, interest_rate_pct: 6, standard_term_years: 20, payment_cap_multiple: 1.5, disability_lump_months: 12 } });
  await api('POST', '/api/cash', { as_of_date: '2026-03-01', amount_cents: 1500000 });
  const dash = (await api('GET', '/api/dashboard')).data; assert.equal(dash.cash.state, 'low');
  assert.equal((await api('POST', '/api/cash/import', { csv: 'date,amount\n2026-04-01,50000\n' })).data.imported, 1);
  assert.equal((await api('GET', '/api/cash')).data.status.state, 'ok');
  const dr = await api('POST', '/api/draws', { holder_id: A, draw_at: '2026-03-10T09:00', notice_at: '2026-03-09T08:00', amount_cents: 1200000 });
  assert.equal(dr.data.notice_ok, true);
  assert.equal((await api('POST', `/api/draws/${dr.data.id}/repayments`, { paid_date: '2026-04-10', amount_cents: 100000 })).data.paid_cents, 100000);
  assert.equal((await api('GET', '/api/disability')).status, 404, 'the disability tracker is gone');
  const rem = (await api('GET', '/api/reminders')).data; assert.ok(rem.length >= 4);
  const ann = rem.find((x) => x.builtin_key === 'annual_meeting');
  await api('PUT', `/api/reminders/${ann.id}`, { title: ann.title, due_date: '2026-05-01', recurrence_months: 12 });
  assert.equal((await api('POST', `/api/reminders/${ann.id}/complete`, { completed_at: '2026-05-02' })).data.next_due, '2027-05-01');
  const est = await api('POST', '/api/buyout/estimate', { kind: 'death', fmv_cents: 800000000, pct: 40, salary_cents: 20000000, cash_cents: 10000000, insurance_cents: 200000000, frequency: 'monthly' });
  assert.equal(est.status, 200); assert.equal(est.data.schedule.at(-1).balance, 0);
  assert.equal((await api('POST', '/api/buyout/pdf', { kind: 'death', fmv_cents: 800000000, pct: 40, salary_cents: 20000000 })).data.subarray(0, 4).toString(), '%PDF');
  assert.match((await api('POST', '/api/buyout/csv', { kind: 'disability', fmv_cents: 800000000, pct: 40, salary_cents: 20000000 })).data.toString(), /ESTIMATE ONLY/);
});

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test('electronic signatures: consents, votes and locking', async () => {
  const r = (await api('POST', '/api/resolutions', { title: 'Approve a purchase', body: 'RESOLVED, that the purchase is approved.', resolution_date: '2026-06-01' })).data;
  const sig = (id, extra) => api('POST', `/api/signatures/resolution/${r.id}/sign`, { holder_id: id, ...extra });
  assert.equal((await sig(A, { method: 'typed', typed_name: 'Owner A' })).status, 400, 'must agree first');
  assert.equal((await sig(A, { agree: true, method: 'drawn', typed_name: 'Owner A', image: 'data:image/png;base64,AAAA' })).status, 400, 'bad image refused');
  const s1 = await sig(A, { agree: true, method: 'typed', typed_name: 'Owner A' });
  assert.equal(s1.status, 200); assert.equal(s1.data.complete, false);
  assert.equal((await sig(A, { agree: true, method: 'typed', typed_name: 'Owner A' })).status, 400, 'cannot sign twice');
  assert.equal((await api('PUT', `/api/resolutions/${r.id}`, { title: 'x', body: 'changed' })).status, 400, 'locked after a signature');
  const s2 = await sig(B, { agree: true, method: 'drawn', typed_name: 'Owner B', image: PNG });
  assert.equal(s2.status, 200); assert.equal(s2.data.complete, true); assert.ok(s2.data.document, 'signed PDF stored');
  assert.ok(s2.data.signers.every((x) => x.signature.valid === true));
  const res = (await api('GET', `/api/resolutions/${r.id}`)).data; assert.equal(res.status, 'signed');
  const doc = (await api('GET', `/api/documents/${s2.data.document.id}/file`)); assert.equal(doc.data.subarray(0, 4).toString(), '%PDF');
  assert.equal((await api('GET', `/api/signature-image/${s2.data.signers[1].signature.id}`)).data.subarray(1, 4).toString(), 'PNG');
  assert.throws(() => db.raw().exec('UPDATE signatures SET typed_name=\'x\''), /permanent/);
  assert.throws(() => db.raw().exec('DELETE FROM signatures'), /permanent/);

  // a vote: both owners vote yes and sign; the signed record satisfies the signed-document rule
  const cat = (await api('GET', '/api/settings')).data.categories.find((c) => /Borrowing/.test(c.name));
  const m = (await api('POST', '/api/motions', { title: 'Open a credit facility', category_id: cat.id, amount_cents: 500000 })).data;
  assert.equal((await api('POST', `/api/signatures/motion/${m.id}/sign`, { holder_id: A, agree: true, method: 'typed', typed_name: 'Owner A' })).status, 400, 'vote must be entered first');
  for (const h of [A, B]) await api('POST', `/api/motions/${m.id}/votes`, { holder_id: h, vote: 'yes' });
  assert.equal((await api('POST', `/api/motions/${m.id}/decide`, { result: 'passed', decided_date: '2026-06-02' })).status, 400, 'no signed record yet');
  await api('POST', `/api/signatures/motion/${m.id}/sign`, { holder_id: A, agree: true, method: 'typed', typed_name: 'Owner A' });
  assert.equal((await api('POST', `/api/motions/${m.id}/votes`, { holder_id: A, vote: 'no' })).status, 400, 'a signed vote cannot change');
  await api('POST', `/api/signatures/motion/${m.id}/sign`, { holder_id: B, agree: true, method: 'drawn', typed_name: 'Owner B', image: PNG });
  const done = await api('POST', `/api/motions/${m.id}/decide`, { result: 'passed', decided_date: '2026-06-02' });
  assert.equal(done.status, 200); assert.equal(done.data.status, 'passed');
});

test('line of credit: withdrawals with a vote and signatures, payments, balance and exports', async () => {
  assert.equal((await api('PUT', '/api/loc/facility', { lender: 'Example Bank', credit_limit_cents: 5000000 })).status, 200);
  assert.equal((await api('POST', '/api/loc/draws', { draw_date: '2026-06-10', amount_cents: 6000000, purpose: 'Too much' })).status, 400, 'over the limit');
  assert.equal((await api('POST', '/api/loc/draws', { draw_date: '2026-06-10', amount_cents: 1000000 })).status, 400, 'purpose required');
  const d = await api('POST', '/api/loc/draws', { draw_date: '2026-06-10', amount_cents: 2000000, purpose: 'Cover a slow-paying job', create_vote: true });
  assert.equal(d.status, 200); assert.ok(d.data.motion_id);
  let loc = (await api('GET', '/api/loc')).data;
  assert.equal(loc.totals.balance_cents, 2000000); assert.equal(loc.totals.available_cents, 3000000);
  assert.equal(loc.draws[0].vote_state, 'open');
  assert.equal((await api('POST', '/api/loc/payments', { pay_date: '2026-07-01', principal_cents: 3000000 })).status, 400, 'more than owed');
  assert.equal((await api('POST', '/api/loc/payments', { pay_date: '2026-07-01', principal_cents: 500000, interest_cents: 12000 })).status, 200);
  loc = (await api('GET', '/api/loc')).data;
  assert.equal(loc.totals.balance_cents, 1500000); assert.equal(loc.totals.interest_paid_cents, 12000);
  assert.equal(loc.ledger.at(-1).balance_cents, 1500000);
  for (const h of [A, B]) assert.equal((await api('POST', `/api/signatures/loc_draw/${d.data.id}/sign`, { holder_id: h, agree: true, method: 'typed', typed_name: h === A ? 'Owner A' : 'Owner B' })).status, 200);
  loc = (await api('GET', '/api/loc')).data; assert.ok(loc.draws[0].signed_document, 'signed authorization stored');
  assert.throws(() => db.raw().exec('UPDATE loc_draws SET amount_cents=1'), /cannot be changed/);
  assert.throws(() => db.raw().exec('DELETE FROM loc_payments'), /never deleted/);
  assert.equal((await api('POST', `/api/loc/payments/${loc.payments[0].id}/void`, { reason: 'Entered twice' })).status, 200);
  assert.equal((await api('GET', '/api/loc')).data.totals.balance_cents, 2000000, 'voided payment no longer counts');
  assert.equal((await api('GET', '/api/loc/statement.pdf')).data.subarray(0, 4).toString(), '%PDF');
  assert.match((await api('GET', '/api/loc/ledger.csv')).data.toString(), /Balance owed/);
});

test('bitcoin treasury: records locations only, never secrets, and refreshes from your own Mempool', async () => {
  const http = require('node:http');
  const ADDR = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
  const mock = http.createServer((req, res) => {
    if (req.url === '/api/blocks/tip/height') return res.end('900000');
    if (req.url === '/api/v1/prices') return res.end(JSON.stringify({ USD: 100000 }));
    if (req.url === '/api/address/' + ADDR) return res.end(JSON.stringify({ chain_stats: { funded_txo_sum: 150000000, spent_txo_sum: 50000000, tx_count: 3 }, mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0, tx_count: 0 } }));
    res.statusCode = 404; res.end('no');
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  try {
    const w = (await api('POST', '/api/treasury/wallets', { name: 'Main treasury', wallet_type: 'multisig', threshold: 2, total_keys: 3, script_type: 'Native SegWit', purpose: 'Long-term reserve' })).data;
    assert.ok(w.id);
    assert.equal((await api('POST', '/api/treasury/wallets', { name: 'Bad', wallet_type: 'multisig', threshold: 4, total_keys: 3 })).status, 400);
    assert.equal((await api('POST', `/api/treasury/wallets/${w.id}/devices`, { label: 'Device 1', model: 'Example hardware wallet', fingerprint: '1a2b3c4d', location: 'Safe deposit box' })).status, 200);
    assert.equal((await api('POST', `/api/treasury/wallets/${w.id}/secrets`, { item_type: 'seed_phrase', description: 'Key 1 seed backup', storage_location: 'Fireproof safe at the main office, top shelf' })).status, 200);
    const seed = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
    assert.equal((await api('POST', `/api/treasury/wallets/${w.id}/secrets`, { item_type: 'seed_phrase', description: 'Key 2', storage_location: seed })).status, 400, 'a seed phrase is refused');
    assert.equal((await api('POST', `/api/treasury/wallets/${w.id}/secrets`, { item_type: 'pin', description: 'Device PIN', storage_location: 'PIN is 482910' })).status, 400, 'a PIN is refused');
    assert.equal((await api('POST', `/api/treasury/wallets/${w.id}`, {})).status, 404);
    assert.equal((await api('POST', `/api/treasury/wallets/${w.id}/addresses`, { addresses: 'xpub6CUGRUonZSQ4TWtTMmzXdrXDtypWKiKrhko4egpiMZbpiaQL2jkwSB1icqYh2cfDfVxdx4df189oLKnC5fSwqPfgyP3hooxujYzAu3fDVmz' })).status, 400, 'extended keys refused');
    assert.equal((await api('POST', `/api/treasury/wallets/${w.id}/addresses`, { addresses: ADDR })).data.added, 1);
    assert.equal((await api('PUT', '/api/treasury/connection', { mempool_url: 'https://mempool.space' })).status, 400, 'outside addresses refused');
    assert.equal((await api('POST', '/api/treasury/refresh', {})).status, 400, 'not set up yet');
    assert.equal((await api('PUT', '/api/treasury/connection', { mempool_url: `http://127.0.0.1:${mock.address().port}` })).status, 200);
    const r = await api('POST', '/api/treasury/refresh', {});
    assert.equal(r.status, 200); assert.equal(r.data.ok, 1); assert.equal(r.data.tip, 900000);
    assert.equal(r.data.overview.total_sat, 100000000); assert.equal(r.data.overview.value_cents, 10000000);
    assert.equal((await api('GET', '/api/treasury.pdf')).data.subarray(0, 4).toString(), '%PDF');
    assert.ok(!JSON.stringify((await api('GET', '/api/treasury')).data).includes('abandon'));

    // emergency fund: goal in settings, optional share of the Bitcoin and the line of credit
    assert.equal((await api('PUT', '/api/fund/settings', { monthly_expenses_cents: 1000000, min_months: 3, max_months: 6, bitcoin_enabled: false })).data.state, 'below');
    await api('POST', '/api/fund/balances', { account: 'Savings', as_of_date: '2026-06-30', amount_cents: 2000000 });
    let f = (await api('GET', '/api/fund')).data;
    assert.equal(f.total_cents, 2000000); assert.equal(f.to_min_cents, 1000000); assert.equal(f.state, 'below');
    f = (await api('PUT', '/api/fund/settings', { monthly_expenses_cents: 1000000, min_months: 3, max_months: 6, bitcoin_enabled: true, bitcoin_pct: 50, loc_enabled: true, loc_pct: 100 })).data;
    assert.equal(f.bitcoin.counted_cents, 5000000); assert.ok(f.loc.counted_cents > 0);
    assert.equal(f.total_cents, 2000000 + 5000000 + f.loc.counted_cents); assert.equal(f.state, 'full');
    await api('POST', '/api/fund/balances', { account: 'Savings', as_of_date: '2026-07-31', amount_cents: 2500000 });
    assert.equal((await api('GET', '/api/fund')).data.cash_cents, 2500000, 'latest balance per account counts');
  } finally { mock.close(); }
});

test('audit log is chained and records changes', async () => {
  const v = (await api('GET', '/api/audit/verify')).data;
  assert.ok(v.ok); assert.ok(v.entries > 20);
  const a = (await api('GET', '/api/audit?limit=5')).data; assert.ok(a.rows.length === 5);
  // tamper with the database file behind the triggers' back: verification must notice
  const raw = db.raw(); raw.exec('DROP TRIGGER audit_no_update'); raw.exec("UPDATE audit_log SET summary='changed' WHERE id=2");
  assert.equal((await api('GET', '/api/audit/verify')).data.ok, false);
});

test('two-factor sign-in', async () => {
  const auth = require('../lib/auth');
  const b = (await api('POST', '/api/auth/totp/begin', {})).data; assert.match(b.qr, /<svg/);
  const code = auth.hotp(b.secret, Math.floor(Date.now() / 30000));
  assert.equal((await api('POST', '/api/auth/totp/confirm', { code: '000000' })).status, 400);
  assert.equal((await api('POST', '/api/auth/totp/confirm', { code })).status, 200);
  await api('POST', '/api/auth/logout', {}); cookie = '';
  const noCode = await api('POST', '/api/auth/login', { password: 'correct horse battery' });
  assert.equal(noCode.status, 401); assert.equal(noCode.data.needCode, true);
  const same = await api('POST', '/api/auth/login', { password: 'correct horse battery', code });
  assert.equal(same.status, 401, 'a code cannot be used twice');
  const next = auth.hotp(b.secret, Math.floor(Date.now() / 30000) + 1);
  assert.equal((await api('POST', '/api/auth/login', { password: 'correct horse battery', code: next })).status, 200);
});

test('encrypted backup round trip: wrong passphrase fails, right one verifies', async () => {
  const backup = require('../lib/backup');
  const bk = await api('POST', '/api/backup', { passphrase: 'a long backup passphrase' });
  assert.equal(bk.status, 200); assert.equal(bk.data.subarray(0, 8).toString(), 'OWNBAK01');
  assert.ok(!bk.data.includes(Buffer.from('Owner A')), 'content is encrypted');
  const f = path.join(dir, 'test.ownbak'); fs.writeFileSync(f, bk.data);
  await assert.rejects(backup.stageRestore(f, 'the wrong passphrase!!'), /passphrase is wrong/);
  await backup.stageRestore(f, 'a long backup passphrase');
  assert.ok(fs.existsSync(path.join(backup.STAGE(), 'READY')));
  assert.ok(fs.existsSync(path.join(backup.STAGE(), 'content', 'owner.db')));
  assert.ok(fs.readdirSync(path.join(backup.STAGE(), 'content', 'files')).length >= 1);
  fs.rmSync(backup.STAGE(), { recursive: true, force: true });
  const tampered = Buffer.from(bk.data); tampered[tampered.length - 40] ^= 1; fs.writeFileSync(f, tampered);
  await assert.rejects(backup.stageRestore(f, 'a long backup passphrase'), /damaged/);
});

test('static page is served with a locked-down policy', async () => {
  const r = await fetch(base + '/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
});
