'use strict';
const db = require('../lib/db');
const comp = require('../lib/compliance');
const buyout = require('../lib/buyout');
const pdf = require('../lib/pdf');
const ledger = require('../lib/ledger');
const { HttpError, bad, reqDate, optDate, isDateTime, reqText, optText, optId, cents, daysBetween, addMonths, toCsv, money } = require('../lib/util');

const holderOk = (id) => { const h = db.get('SELECT id,name FROM holders WHERE id=?', optId(id)); if (!h) throw bad('Choose an owner.'); return h; };

function drawView(d, today, rules) {
  const reps = db.all('SELECT * FROM draw_repayments WHERE draw_id=? ORDER BY paid_date,id', d.id);
  return { ...d, holder_name: d.holder_id ? db.get('SELECT name FROM holders WHERE id=?', d.holder_id)?.name : null, repayments: reps, ...comp.drawStatus(d, reps, rules, today) };
}

module.exports = function register(route) {
  // ===== reminders =====
  route('GET', '/api/reminders', () => {
    const today = db.todayStr();
    return db.all("SELECT * FROM reminders ORDER BY status='done', due_date IS NULL, due_date, id").map((r) => ({ ...r, days: r.due_date ? daysBetween(today, r.due_date) : null }));
  });
  const cleanReminder = (b, cur) => ({
    title: reqText(b.title ?? cur?.title, 'Title', 200), due_date: optDate(b.due_date, 'Due date'),
    recurrence_months: b.recurrence_months === '' || b.recurrence_months == null ? null : Math.max(1, Math.min(240, parseInt(b.recurrence_months, 10) || 0)) || null,
    notes: optText(b.notes, 2000)
  });
  route('POST', '/api/reminders', async (c) => {
    const m = cleanReminder(await c.json());
    return db.tx(() => { const r = db.run('INSERT INTO reminders(title,kind,due_date,recurrence_months,notes,created_at) VALUES(?,?,?,?,?,?)', m.title, 'custom', m.due_date, m.recurrence_months, m.notes, db.nowIso()); db.audit('create', 'reminder', r.id, `Reminder added: ${m.title}`, m); return { id: r.id }; });
  });
  route('PUT', '/api/reminders/:id', async (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM reminders WHERE id=?', id); if (!cur) throw new HttpError(404, 'Not found.');
    const m = cleanReminder(await c.json(), cur);
    db.tx(() => { db.run('UPDATE reminders SET title=?, due_date=?, recurrence_months=?, notes=? WHERE id=?', m.title, m.due_date, m.recurrence_months, m.notes, id); db.audit('update', 'reminder', id, `Reminder changed: ${m.title}`, { before: cur, after: m }); });
    return { ok: true };
  });
  route('POST', '/api/reminders/:id/complete', async (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM reminders WHERE id=?', id);
    if (!cur || cur.status !== 'open') throw new HttpError(404, 'Not found.');
    const b = await c.json(); const done = b.completed_at ? reqDate(b.completed_at, 'Completed date') : db.todayStr();
    const rules = db.getRules();
    const months = cur.recurrence_months || (cur.builtin_key === 'insurance_review' ? rules.insurance_review_months : null);
    return db.tx(() => {
      db.run("UPDATE reminders SET status='done', completed_at=?, completed_note=? WHERE id=?", done, optText(b.note, 1000), id);
      let next = null;
      if (months) {
        next = addMonths(cur.due_date || done, months);
        if (next <= done) next = addMonths(done, months);
        db.run('INSERT INTO reminders(title,kind,builtin_key,due_date,recurrence_months,notes,created_at) VALUES(?,?,?,?,?,?,?)', cur.title, cur.kind, cur.builtin_key, next, cur.recurrence_months, cur.notes, db.nowIso());
      }
      db.audit('complete', 'reminder', id, `Reminder completed: ${cur.title}` + (next ? `; next due ${next}` : ''), { completed_at: done });
      return { next_due: next };
    });
  });

  // ===== cash =====
  route('GET', '/api/cash', () => {
    const rules = db.getRules();
    const entries = db.all('SELECT * FROM cash_entries ORDER BY as_of_date DESC, id DESC LIMIT 200');
    return { entries, status: comp.cashStatus(entries[0], rules) };
  });
  route('POST', '/api/cash', async (c) => {
    const b = await c.json(); const date = reqDate(b.as_of_date, 'Date'); const amount = cents(b.amount_cents, 'Cash on hand');
    return db.tx(() => { const r = db.run("INSERT INTO cash_entries(as_of_date,amount_cents,note,source,created_at) VALUES(?,?,?,'manual',?)", date, amount, optText(b.note, 200), db.nowIso()); db.audit('create', 'cash', r.id, `Cash on hand recorded for ${date}`, { amount_cents: amount }); return { id: r.id }; });
  });
  route('POST', '/api/cash/import', async (c) => {
    const b = await c.json();
    if (typeof b.csv !== 'string' || b.csv.length > 1_000_000) throw bad('Choose a CSV file.');
    const { good, rejected } = comp.parseCashCsv(b.csv);
    if (!good.length) throw bad('No readable rows found. Use columns: date, amount, note (optional).');
    db.tx(() => {
      for (const g of good) db.run("INSERT INTO cash_entries(as_of_date,amount_cents,note,source,created_at) VALUES(?,?,?,'csv',?)", g.as_of_date, g.amount_cents, g.note, db.nowIso());
      db.audit('import', 'cash', null, `Cash CSV imported: ${good.length} row(s)`, { rejected: rejected.length });
    });
    return { imported: good.length, rejected };
  });

  // ===== emergency payroll draws =====
  route('GET', '/api/draws', () => { const today = db.todayStr(), rules = db.getRules(); return db.all('SELECT * FROM payroll_draws ORDER BY draw_at DESC, id DESC').map((d) => drawView(d, today, rules)); });
  route('POST', '/api/draws', async (c) => {
    const b = await c.json(); const h = holderOk(b.holder_id);
    if (!isDateTime(b.draw_at)) throw bad('Enter the date and time of the draw.');
    if (b.notice_at && !isDateTime(b.notice_at)) throw bad('Enter the date and time notice was given.');
    const amount = cents(b.amount_cents, 'Amount', { allowZero: false });
    if (amount <= 0) throw bad('Amount must be more than zero.');
    const rules = db.getRules(), today = db.todayStr();
    const id = db.tx(() => {
      const r = db.run('INSERT INTO payroll_draws(draw_at,amount_cents,holder_id,notice_at,notes,created_at) VALUES(?,?,?,?,?,?)', b.draw_at, amount, h.id, b.notice_at || null, optText(b.notes, 1000), db.nowIso());
      db.audit('create', 'draw', r.id, `Emergency payroll draw logged by ${h.name}`, { draw_at: b.draw_at, amount_cents: amount, notice_at: b.notice_at || null });
      return r.id;
    });
    return drawView(db.get('SELECT * FROM payroll_draws WHERE id=?', id), today, rules);
  });
  route('POST', '/api/draws/:id/repayments', async (c) => {
    const id = Number(c.params.id); const d = db.get('SELECT * FROM payroll_draws WHERE id=?', id); if (!d) throw new HttpError(404, 'Not found.');
    const b = await c.json(); const amount = cents(b.amount_cents, 'Amount', { allowZero: false }); const date = reqDate(b.paid_date, 'Date');
    if (amount <= 0) throw bad('Amount must be more than zero.');
    db.tx(() => { const r = db.run('INSERT INTO draw_repayments(draw_id,paid_date,amount_cents,notes,created_at) VALUES(?,?,?,?,?)', id, date, amount, optText(b.notes, 500), db.nowIso()); db.audit('create', 'repayment', r.id, `Draw repayment recorded for ${date}`, { draw_id: id, amount_cents: amount }); });
    return drawView(d, db.todayStr(), db.getRules());
  });

  // ===== disability =====
  const dView = () => {
    const today = db.todayStr(), rules = db.getRules();
    return db.all('SELECT * FROM holders ORDER BY id').map((h) => {
      const eps = db.all('SELECT * FROM disability_episodes WHERE holder_id=? ORDER BY start_date', h.id);
      return { holder_id: h.id, name: h.name, episodes: eps, ...comp.disabilityStatus(eps, rules, today) };
    });
  };
  route('GET', '/api/disability', () => ({ today: db.todayStr(), owners: dView() }));
  const checkOverlap = (hid, start, end, ignoreId) => {
    for (const e of db.all('SELECT * FROM disability_episodes WHERE holder_id=? AND id<>?', hid, ignoreId || 0)) {
      const eEnd = e.end_date || '9999-12-31', nEnd = end || '9999-12-31';
      if (start <= eEnd && e.start_date <= nEnd) throw bad('That period overlaps one already recorded.');
    }
  };
  route('POST', '/api/disability', async (c) => {
    const b = await c.json(); const h = holderOk(b.holder_id); const start = reqDate(b.start_date, 'First day of disability'); const end = optDate(b.end_date, 'Last day of disability');
    if (end && end < start) throw bad('The last day is before the first day.');
    checkOverlap(h.id, start, end);
    db.tx(() => { const r = db.run('INSERT INTO disability_episodes(holder_id,start_date,end_date,notes,created_at) VALUES(?,?,?,?,?)', h.id, start, end, optText(b.notes, 1000), db.nowIso()); db.audit('create', 'disability', r.id, `Disability period started for ${h.name} on ${start}`, { end }); });
    return { owners: dView() };
  });
  route('PUT', '/api/disability/:id', async (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM disability_episodes WHERE id=?', id); if (!cur) throw new HttpError(404, 'Not found.');
    const b = await c.json(); const start = reqDate(b.start_date ?? cur.start_date, 'First day'); const end = optDate(b.end_date, 'Last day');
    if (end && end < start) throw bad('The last day is before the first day.');
    checkOverlap(cur.holder_id, start, end, id);
    db.tx(() => { db.run('UPDATE disability_episodes SET start_date=?, end_date=?, notes=? WHERE id=?', start, end, optText(b.notes, 1000), id); db.audit('update', 'disability', id, end ? `Disability period ended ${end}` : 'Disability period reopened', { before: cur, after: { start, end } }); });
    return { owners: dView() };
  });

  // ===== buyout calculator =====
  const calcFrom = (b) => buyout.estimate({
    kind: b.kind, fmv_cents: cents(b.fmv_cents, 'Fair market value'), pct: Number(b.pct), salary_cents: cents(b.salary_cents, 'Annual base salary'),
    cash_cents: cents(b.cash_cents ?? 0, 'Cash'), insurance_cents: cents(b.insurance_cents ?? 0, 'Insurance'), lump_cents: cents(b.lump_cents ?? 0, 'Lump sum'),
    frequency: b.frequency, start_date: optDate(b.start_date, 'Start date')
  }, db.getRules());
  route('POST', '/api/buyout/estimate', async (c) => calcFrom(await c.json()));
  route('POST', '/api/buyout/pdf', async (c) => { const r = calcFrom(await c.json()); c.file(await pdf.buyoutPdf(db.getSetting('company_name', ''), r), 'application/pdf', 'buyout-estimate.pdf', true); });
  route('POST', '/api/buyout/csv', async (c) => {
    const r = calcFrom(await c.json());
    c.file(Buffer.from('ESTIMATE ONLY. Not legal advice.\r\n' + toCsv([
      { label: 'Payment #', key: 'n' }, { label: 'Date', key: 'date' }, { label: 'Payment', get: (x) => (x.payment / 100).toFixed(2) },
      { label: 'Interest', get: (x) => (x.interest / 100).toFixed(2) }, { label: 'Principal', get: (x) => (x.principal / 100).toFixed(2) }, { label: 'Balance', get: (x) => (x.balance / 100).toFixed(2) }
    ], r.schedule)), 'text/csv; charset=utf-8', 'buyout-schedule.csv');
  });
  route('GET', '/api/buyout/defaults', () => ({ rules: db.getRules(), cap: ledger.capTable(), holders: db.all('SELECT id,name FROM holders ORDER BY id') }));
};
