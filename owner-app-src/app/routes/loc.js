'use strict';
// Line of credit: facility terms, withdrawals (with purpose, the vote and signatures) and payments.
const db = require('../lib/db');
const ledger = require('../lib/ledger');
const pdf = require('../lib/pdf');
const signing = require('../lib/signing');
const { HttpError, bad, reqDate, optDate, reqText, optText, optId, cents, toCsv } = require('../lib/util');

const FACILITY_KEYS = ['lender', 'credit_limit_cents', 'interest_note', 'opened_date', 'maturity_date', 'notes'];

function totals(facility) {
  const drawn = db.get('SELECT COALESCE(SUM(amount_cents),0) v FROM loc_draws WHERE voided=0').v;
  const p = db.get('SELECT COALESCE(SUM(principal_cents),0) pr, COALESCE(SUM(interest_cents),0) i, COALESCE(SUM(fees_cents),0) f FROM loc_payments WHERE voided=0');
  const balance = drawn - p.pr;
  const limit = facility.credit_limit_cents ?? null;
  return { drawn_cents: drawn, principal_paid_cents: p.pr, interest_paid_cents: p.i, fees_paid_cents: p.f, balance_cents: balance, available_cents: limit === null ? null : Math.max(0, limit - balance) };
}

function drawView(d) {
  const motion = d.motion_id ? db.get('SELECT id,title,status FROM motions WHERE id=?', d.motion_id) : null;
  let sig = null;
  try { const st = signing.status('loc_draw', d.id); sig = { signed: st.signers.filter((x) => x.signed).length, of: st.signers.length, complete: st.complete, document: st.document }; } catch { /* none */ }
  const doc = d.signed_document_id ? db.get('SELECT id,title,version,status FROM documents WHERE id=?', d.signed_document_id) : null;
  return { ...d, electorate: undefined, motion, signatures: sig, signed_document: doc, vote_state: motion ? motion.status : 'none' };
}
const payView = (p) => {
  let sig = null;
  try { const st = signing.status('loc_payment', p.id); sig = { signed: st.signers.filter((x) => x.signed).length, complete: st.complete }; } catch { /* none */ }
  return { ...p, total_cents: p.principal_cents + p.interest_cents + p.fees_cents, signatures: sig };
};

function ledgerRows() {
  const rows = [
    ...db.all('SELECT * FROM loc_draws WHERE voided=0').map((d) => ({ date: d.draw_date, id: d.id, kind: 'draw', what: `Withdrawal: ${d.purpose}`, amount_cents: d.amount_cents, delta: d.amount_cents })),
    ...db.all('SELECT * FROM loc_payments WHERE voided=0').map((p) => ({ date: p.pay_date, id: p.id, kind: 'payment', what: `Payment (principal ${(p.principal_cents / 100).toFixed(2)}, interest ${(p.interest_cents / 100).toFixed(2)}, fees ${(p.fees_cents / 100).toFixed(2)})`, amount_cents: p.principal_cents + p.interest_cents + p.fees_cents, delta: -p.principal_cents }))
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === b.kind ? a.id - b.id : a.kind === 'draw' ? -1 : 1));
  let bal = 0;
  return rows.map((r) => { bal += r.delta; return { ...r, balance_cents: bal }; });
}

const facilityOf = () => ({ lender: null, credit_limit_cents: null, interest_note: null, opened_date: null, maturity_date: null, notes: null, ...db.getSetting('loc', {}) });

module.exports = function register(route) {
  route('GET', '/api/loc', () => {
    const facility = facilityOf();
    return {
      facility, totals: totals(facility), draws: db.all('SELECT * FROM loc_draws ORDER BY draw_date DESC, id DESC').map(drawView),
      payments: db.all('SELECT * FROM loc_payments ORDER BY pay_date DESC, id DESC').map(payView), ledger: ledgerRows()
    };
  });

  route('PUT', '/api/loc/facility', async (c) => {
    const b = await c.json();
    const f = {
      lender: optText(b.lender, 200), credit_limit_cents: b.credit_limit_cents === '' || b.credit_limit_cents == null ? null : cents(b.credit_limit_cents, 'Credit limit'),
      interest_note: optText(b.interest_note, 500), opened_date: optDate(b.opened_date, 'Opened date'), maturity_date: optDate(b.maturity_date, 'Maturity date'), notes: optText(b.notes, 4000)
    };
    if (f.credit_limit_cents !== null && f.credit_limit_cents < 0) throw bad('The credit limit cannot be negative.');
    db.tx(() => { const before = facilityOf(); db.setSetting('loc', f); db.audit('update', 'loc', null, 'Line of credit terms updated', { before, after: f }); });
    return { facility: f };
  });

  route('POST', '/api/loc/draws', async (c) => {
    const b = await c.json();
    const date = reqDate(b.draw_date, 'Date'); const amount = cents(b.amount_cents, 'Amount', { allowZero: false });
    if (amount <= 0) throw bad('Amount must be more than zero.');
    const purpose = reqText(b.purpose, 'Purpose of the withdrawal', 500);
    const facility = facilityOf(); const t = totals(facility);
    if (facility.credit_limit_cents != null && t.balance_cents + amount > facility.credit_limit_cents) throw bad('That would go over the credit limit. Available: ' + (t.available_cents / 100).toFixed(2) + '.');
    const electorate = ledger.holdersWithShares();
    if (!electorate.length) throw bad('Record share holdings first so the app knows who signs and votes.');
    let motionId = optId(b.motion_id);
    if (motionId && !db.get('SELECT 1 x FROM motions WHERE id=?', motionId)) throw bad('That vote does not exist.');
    return db.tx(() => {
      if (!motionId && b.create_vote) {
        const cat = db.get("SELECT id FROM motion_categories WHERE name LIKE 'Borrowing%' ORDER BY id LIMIT 1");
        const m = db.run(`INSERT INTO motions(title,description,category_id,amount_cents,electorate_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`,
          `Line of credit withdrawal: ${purpose}`.slice(0, 300), `Withdraw ${(amount / 100).toFixed(2)} on ${date}. Purpose: ${purpose}`, cat ? cat.id : null, amount, JSON.stringify(electorate), db.nowIso(), db.nowIso());
        db.audit('create', 'motion', m.id, `Motion created for a line of credit withdrawal`);
        motionId = m.id;
      }
      const r = db.run('INSERT INTO loc_draws(draw_date,amount_cents,purpose,motion_id,electorate_json,notes,created_at) VALUES(?,?,?,?,?,?,?)', date, amount, purpose, motionId, JSON.stringify(electorate), optText(b.notes, 2000), db.nowIso());
      db.audit('create', 'loc_draw', r.id, `Line of credit withdrawal recorded: ${(amount / 100).toFixed(2)} on ${date}`, { purpose, motion_id: motionId });
      return { id: r.id, motion_id: motionId };
    });
  });

  route('POST', '/api/loc/draws/:id/link-vote', async (c) => {
    const id = Number(c.params.id); const d = db.get('SELECT * FROM loc_draws WHERE id=?', id); if (!d) throw new HttpError(404, 'Not found.');
    const mid = optId((await c.json()).motion_id); if (!mid || !db.get('SELECT 1 x FROM motions WHERE id=?', mid)) throw bad('Choose a vote.');
    db.tx(() => { db.run('UPDATE loc_draws SET motion_id=? WHERE id=?', mid, id); db.audit('update', 'loc_draw', id, 'Vote linked to a line of credit withdrawal', { motion_id: mid }); });
    return drawView(db.get('SELECT * FROM loc_draws WHERE id=?', id));
  });

  const voidIt = (table, entity, label) => async (c) => {
    const id = Number(c.params.id); const r = db.get(`SELECT * FROM ${table} WHERE id=?`, id); if (!r) throw new HttpError(404, 'Not found.');
    if (r.voided) throw bad('Already voided.');
    const reason = reqText((await c.json()).reason, 'Reason', 300);
    db.tx(() => { db.run(`UPDATE ${table} SET voided=1, void_reason=? WHERE id=?`, reason, id); db.audit('void', entity, id, `${label} #${id} voided: ${reason}`); });
    return { ok: true };
  };
  route('POST', '/api/loc/draws/:id/void', voidIt('loc_draws', 'loc_draw', 'Line of credit withdrawal'));
  route('POST', '/api/loc/payments/:id/void', voidIt('loc_payments', 'loc_payment', 'Line of credit payment'));

  route('POST', '/api/loc/payments', async (c) => {
    const b = await c.json();
    const date = reqDate(b.pay_date, 'Date');
    const principal = cents(b.principal_cents ?? 0, 'Principal'), interest = cents(b.interest_cents ?? 0, 'Interest'), fees = cents(b.fees_cents ?? 0, 'Fees');
    if (principal < 0 || interest < 0 || fees < 0) throw bad('Amounts cannot be negative.');
    if (principal + interest + fees <= 0) throw bad('Enter the amount paid.');
    const t = totals(facilityOf());
    if (principal > t.balance_cents) throw bad('The principal paid is more than the balance owed (' + (t.balance_cents / 100).toFixed(2) + ').');
    return db.tx(() => {
      const r = db.run('INSERT INTO loc_payments(pay_date,principal_cents,interest_cents,fees_cents,note,created_at) VALUES(?,?,?,?,?,?)', date, principal, interest, fees, optText(b.note, 500), db.nowIso());
      db.audit('create', 'loc_payment', r.id, `Line of credit payment recorded: ${((principal + interest + fees) / 100).toFixed(2)} on ${date}`, { principal, interest, fees });
      return { id: r.id };
    });
  });

  route('GET', '/api/loc/statement.pdf', async (c) => {
    const f = facilityOf();
    c.file(await pdf.locStatementPdf(db.getSetting('company_name', ''), f, ledgerRows().map((r) => ({ ...r })), totals(f)), 'application/pdf', 'line-of-credit-statement.pdf', true);
  });
  route('GET', '/api/loc/ledger.csv', (c) => {
    c.file(Buffer.from(toCsv([{ label: 'Date', key: 'date' }, { label: 'Entry', key: 'what' }, { label: 'Amount', get: (r) => (r.amount_cents / 100).toFixed(2) }, { label: 'Balance owed', get: (r) => (r.balance_cents / 100).toFixed(2) }], ledgerRows())), 'text/csv; charset=utf-8', 'line-of-credit-ledger.csv');
  });
};
module.exports.totals = totals;
module.exports.facilityOf = facilityOf;
