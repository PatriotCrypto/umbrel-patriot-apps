'use strict';
// Compliance math: petty cash alert, payroll draws and repayment.
const { daysBetween, addDays, addMonths, minutesNum, parseCsv, isDate } = require('./util');

function cashStatus(latest, rules) {
  const floor = rules.cash_floor_cents, payroll = rules.payroll_need_cents;
  if (!latest) return { state: 'none', floor, payroll, reasons: [] };
  const reasons = [];
  if (floor !== null && latest.amount_cents < floor) reasons.push('below the petty cash minimum');
  if (payroll !== null && latest.amount_cents < payroll) reasons.push('below one week of payroll');
  const unset = floor === null && payroll === null;
  return { state: unset ? 'unset' : reasons.length ? 'low' : 'ok', amount_cents: latest.amount_cents, as_of: latest.as_of_date, floor, payroll, reasons };
}

function drawStatus(d, repayments, rules, today) {
  const paid = repayments.reduce((s, r) => s + r.amount_cents, 0);
  const outstanding = Math.max(0, d.amount_cents - paid);
  const months = rules.draw_repayment_months;
  const drawDate = d.draw_at.slice(0, 10);
  const due = months ? addMonths(drawDate, months) : null;
  const hours = rules.draw_notice_hours;
  let noticeHours = null, noticeOk = null;
  if (d.notice_at) {
    noticeHours = (minutesNum(d.draw_at) - minutesNum(d.notice_at)) / 60;
    noticeOk = hours === null ? null : noticeHours >= hours;
  } else if (hours !== null) noticeOk = false;
  let expected = null;
  if (months) {
    let k = 0;
    for (let i = 1; i <= months; i++) if (addMonths(drawDate, i) <= today) k = i;
    expected = Math.min(d.amount_cents, Math.round((d.amount_cents * k) / months));
  }
  return {
    paid_cents: paid, outstanding_cents: outstanding, due_date: due, notice_hours: noticeHours, notice_ok: noticeOk,
    installment_cents: months ? Math.ceil(d.amount_cents / months) : null, expected_paid_cents: expected,
    state: outstanding === 0 ? 'repaid' : due && today > due ? 'overdue' : expected !== null && paid < expected ? 'behind' : 'on_track'
  };
}

function parseCashCsv(text) {
  const rows = parseCsv(text);
  const good = [], rejected = [];
  rows.forEach((r, i) => {
    const raw = (r[0] || '').trim();
    let date = raw;
    const m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) date = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
    const amtRaw = (r[1] || '').trim();
    if (i === 0 && !isDate(date) && /[a-z]/i.test(raw)) return; // header row
    const neg = /^\(.*\)$/.test(amtRaw) || amtRaw.startsWith('-');
    const num = Number(amtRaw.replace(/[()$,\s-]/g, ''));
    if (!isDate(date) || !amtRaw || !Number.isFinite(num)) { rejected.push(`Line ${i + 1}: could not read "${r.join(',').slice(0, 60)}"`); return; }
    good.push({ as_of_date: date, amount_cents: Math.round(num * 100) * (neg ? -1 : 1), note: (r[2] || '').trim().slice(0, 200) || null });
  });
  return { good, rejected };
}

module.exports = { cashStatus, drawStatus, parseCashCsv };
