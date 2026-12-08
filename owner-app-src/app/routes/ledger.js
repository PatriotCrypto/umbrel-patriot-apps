'use strict';
const db = require('../lib/db');
const ledger = require('../lib/ledger');
const pdf = require('../lib/pdf');
const { HttpError, bad, reqDate, optDate, reqText, optText, posInt, optId, cents, toCsv, isDate } = require('../lib/util');

function describe(t, names) {
  const n = (id) => names.get(id) || '(unknown)';
  if (t.type === 'issuance') return `${t.shares.toLocaleString('en-US')} shares issued to ${n(t.to_holder_id)}`;
  if (t.type === 'redemption') return `${t.shares.toLocaleString('en-US')} shares redeemed from ${n(t.from_holder_id)}`;
  if (t.type === 'transfer') return `${t.shares.toLocaleString('en-US')} shares transferred from ${n(t.from_holder_id)} to ${n(t.to_holder_id)}`;
  if (t.type === 'restatement') return 'Restated holdings: ' + JSON.parse(t.lines_json).map((l) => `${n(l.holder_id)} ${l.shares.toLocaleString('en-US')}`).join(', ');
  return `Voided entry #${t.void_of}` + (t.notes ? `: ${t.notes}` : '');
}

function history() {
  const names = new Map(db.all('SELECT id,name FROM holders').map((h) => [h.id, h.name]));
  const docs = new Map(db.all('SELECT id,title,version FROM documents').map((d) => [d.id, d]));
  const txns = ledger.loadTxns();
  const voided = new Map(txns.filter((t) => t.type === 'void').map((t) => [t.void_of, t.id]));
  return txns.map((t) => ({
    ...t, description: describe(t, names), voided: voided.has(t.id), voided_by: voided.get(t.id) || null,
    from_name: names.get(t.from_holder_id) || null, to_name: names.get(t.to_holder_id) || null,
    document_title: t.document_id ? `${docs.get(t.document_id)?.title} (v${docs.get(t.document_id)?.version})` : null
  })).sort((a, b) => (a.txn_date < b.txn_date ? 1 : a.txn_date > b.txn_date ? -1 : b.id - a.id));
}

module.exports = function register(route) {
  route('GET', '/api/ledger/cap', (c) => {
    const asOf = c.query.asOf ? reqDate(c.query.asOf, 'As-of date') : null;
    return ledger.capTable(asOf);
  });
  route('GET', '/api/ledger/txns', () => history());

  route('POST', '/api/ledger/txns', async (c) => {
    const b = await c.json();
    const type = b.type;
    if (!['issuance', 'transfer', 'redemption', 'restatement'].includes(type)) throw bad('Choose a transaction type.');
    const txn_date = reqDate(b.txn_date, 'Date');
    const holder = (id, label) => { const h = db.get('SELECT id FROM holders WHERE id=?', optId(id)); if (!h) throw bad(`Choose the ${label}.`); return h.id; };
    const row = { type, txn_date, from_holder_id: null, to_holder_id: null, shares: null, lines_json: null };
    if (type === 'issuance') { row.to_holder_id = holder(b.to_holder_id, 'holder receiving shares'); row.shares = posInt(b.shares, 'Shares'); }
    if (type === 'redemption') { row.from_holder_id = holder(b.from_holder_id, 'holder giving up shares'); row.shares = posInt(b.shares, 'Shares'); }
    if (type === 'transfer') {
      row.from_holder_id = holder(b.from_holder_id, 'holder transferring'); row.to_holder_id = holder(b.to_holder_id, 'holder receiving');
      if (row.from_holder_id === row.to_holder_id) throw bad('A transfer needs two different holders.');
      row.shares = posInt(b.shares, 'Shares');
    }
    if (type === 'restatement') {
      if (!Array.isArray(b.lines) || !b.lines.length) throw bad('List each holder and their shares.');
      const seen = new Set();
      const lines = b.lines.map((l) => {
        const id = holder(l.holder_id, 'holder'); if (seen.has(id)) throw bad('A holder is listed twice.'); seen.add(id);
        const s = Number(l.shares); if (!Number.isInteger(s) || s < 0) throw bad('Shares must be whole numbers.');
        return { holder_id: id, shares: s };
      }).filter((l) => l.shares > 0);
      row.lines_json = JSON.stringify(lines);
    }
    const extra = {
      certificate_no: optText(b.certificate_no, 60), price_cents: b.price_cents === '' || b.price_cents == null ? null : cents(b.price_cents, 'Price'),
      document_id: optId(b.document_id), notes: optText(b.notes, 2000)
    };
    if (extra.document_id && !db.get('SELECT id FROM documents WHERE id=?', extra.document_id)) throw bad('That document does not exist.');
    return db.tx(() => {
      ledger.assertValid({ ...row, ...extra });
      const r = db.run(`INSERT INTO share_txns(txn_date,type,from_holder_id,to_holder_id,shares,lines_json,certificate_no,price_cents,document_id,notes,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`, row.txn_date, type, row.from_holder_id, row.to_holder_id, row.shares, row.lines_json, extra.certificate_no, extra.price_cents, extra.document_id, extra.notes, db.nowIso());
      db.audit('create', 'ledger', r.id, `Share ${type} recorded for ${txn_date}`, { ...row, ...extra });
      return { id: r.id, warning: extra.document_id ? null : 'No authorizing document is linked yet. Attach the signed agreement when you have it.' };
    });
  });

  route('POST', '/api/ledger/txns/:id/void', async (c) => {
    const b = await c.json(); const id = Number(c.params.id);
    const t = db.get('SELECT * FROM share_txns WHERE id=?', id);
    if (!t || t.type === 'void') throw new HttpError(404, 'Not found.');
    if (db.get("SELECT id FROM share_txns WHERE type='void' AND void_of=?", id)) throw bad('That entry is already voided.');
    const reason = reqText(b.reason, 'Reason', 1000);
    const date = b.txn_date ? reqDate(b.txn_date, 'Date') : db.todayStr();
    return db.tx(() => {
      ledger.assertValid({ id: Number.MAX_SAFE_INTEGER - 1, type: 'void', void_of: id, txn_date: date });
      const r = db.run("INSERT INTO share_txns(txn_date,type,void_of,notes,created_at) VALUES(?,?,?,?,?)", date, 'void', id, reason, db.nowIso());
      db.audit('void', 'ledger', id, `Share transaction #${id} voided: ${reason}`, { void_entry: r.id });
      return { id: r.id };
    });
  });

  const asOfParam = (c) => (c.query.asOf ? reqDate(c.query.asOf, 'As-of date') : null);
  route('GET', '/api/ledger/export/cap.csv', (c) => {
    const cap = ledger.capTable(asOfParam(c));
    c.file(Buffer.from(toCsv([{ label: 'Holder', key: 'name' }, { label: 'Shares', key: 'shares' }, { label: 'Percent', get: (r) => r.pct.toFixed(4) }, { label: 'As of', get: () => cap.asOf }], cap.rows)), 'text/csv; charset=utf-8', `cap-table-${cap.asOf}.csv`);
  });
  route('GET', '/api/ledger/export/cap.pdf', async (c) => {
    const cap = ledger.capTable(asOfParam(c));
    c.file(await pdf.capTablePdf(db.getSetting('company_name', ''), cap), 'application/pdf', `cap-table-${cap.asOf}.pdf`);
  });
  route('GET', '/api/ledger/export/txns.csv', (c) => {
    c.file(Buffer.from(toCsv([
      { label: 'ID', key: 'id' }, { label: 'Date', key: 'txn_date' }, { label: 'Type', key: 'type' }, { label: 'Details', key: 'description' }, { label: 'From', key: 'from_name' },
      { label: 'To', key: 'to_name' }, { label: 'Shares', key: 'shares' }, { label: 'Certificate', key: 'certificate_no' }, { label: 'Price per share (cents)', key: 'price_cents' },
      { label: 'Authorizing document', key: 'document_title' }, { label: 'Voided', get: (r) => (r.voided ? 'yes' : '') }, { label: 'Notes', key: 'notes' }
    ], history().reverse())), 'text/csv; charset=utf-8', 'share-transactions.csv');
  });
  route('GET', '/api/ledger/export/txns.pdf', async (c) => {
    c.file(await pdf.ledgerPdf(db.getSetting('company_name', ''), history().reverse()), 'application/pdf', 'share-transactions.pdf');
  });
};
