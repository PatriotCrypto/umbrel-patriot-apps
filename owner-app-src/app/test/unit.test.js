'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const buyout = require('../lib/buyout');
const comp = require('../lib/compliance');
const auth = require('../lib/auth');
const ledger = require('../lib/ledger');
const { parseCsv, addMonths } = require('../lib/util');

// Obviously fake figures, only for testing the math.
const RULES = { min_price_cents: 100000000, interest_rate_pct: 5, standard_term_years: 10, payment_cap_multiple: 1.5, disability_lump_months: 12,
  cash_floor_cents: 1000000, payroll_need_cents: 1500000, disability_trigger_days: 100, disability_reset_days: 30 };

test('death buyout: greater of pro-rata or minimum price', () => {
  const lo = buyout.estimate({ kind: 'death', fmv_cents: 100000000, pct: 40, salary_cents: 20000000, cash_cents: 0, insurance_cents: 0 }, RULES);
  assert.equal(lo.pro_rata_cents, 40000000); assert.equal(lo.price_cents, 100000000); assert.ok(lo.min_applied);
  const hi = buyout.estimate({ kind: 'death', fmv_cents: 500000000, pct: 40, salary_cents: 20000000, cash_cents: 0, insurance_cents: 0 }, RULES);
  assert.equal(hi.price_cents, 200000000); assert.ok(!hi.min_applied);
});
test('death buyout: insurance plus cash first, then a note that clears to zero', () => {
  const r = buyout.estimate({ kind: 'death', fmv_cents: 500000000, pct: 40, salary_cents: 20000000, cash_cents: 10000000, insurance_cents: 50000000 }, RULES);
  assert.equal(r.down_cents, 60000000); assert.equal(r.note_cents, 140000000);
  assert.equal(r.schedule.at(-1).balance, 0);
  assert.equal(r.schedule.reduce((s, x) => s + x.principal, 0), r.note_cents);
});
test('term extends until annual payments fit under the cap', () => {
  const r = buyout.estimate({ kind: 'death', fmv_cents: 500000000, pct: 40, salary_cents: 10000000, cash_cents: 0, insurance_cents: 0 }, RULES);
  assert.ok(r.term_years > 10); assert.ok(r.annual_payment_cents <= r.cap_cents); assert.ok(r.cap_feasible);
  const shorter = buyout.paymentFor(r.note_cents, 5, r.term_years - 1, 12) * 12;
  assert.ok(shorter > r.cap_cents, 'one year shorter would break the cap');
});
test('an impossible cap is reported instead of looping forever', () => {
  const r = buyout.estimate({ kind: 'death', fmv_cents: 500000000, pct: 40, salary_cents: 5000000 }, RULES);
  assert.equal(r.cap_feasible, false);
});
test('disability buyout: no insurance and an up-front lump sum of at least a year of salary', () => {
  const r = buyout.estimate({ kind: 'disability', fmv_cents: 500000000, pct: 40, salary_cents: 20000000, cash_cents: 0, insurance_cents: 99999999999, lump_cents: 0 }, RULES);
  assert.equal(r.down_cents, 20000000);
  const bigger = buyout.estimate({ kind: 'disability', fmv_cents: 500000000, pct: 40, salary_cents: 20000000, lump_cents: 50000000 }, RULES);
  assert.equal(bigger.down_cents, 50000000);
});
test('calculator refuses to run until terms are entered', () => {
  assert.throws(() => buyout.estimate({ kind: 'death', fmv_cents: 1, pct: 10, salary_cents: 1 }, { ...RULES, interest_rate_pct: null }), /interest rate/);
});

test('disability day count accumulates and resets after enough days back at work', () => {
  const eps = [{ start_date: '2026-01-01', end_date: '2026-02-09' }, { start_date: '2026-02-20', end_date: null }];
  const s = comp.disabilityStatus(eps, RULES, '2026-03-01');
  assert.equal(s.days, 40 + 10); assert.ok(s.ongoing); assert.equal(s.exceeded, false);
  const reset = comp.disabilityStatus([{ start_date: '2026-01-01', end_date: '2026-02-09' }, { start_date: '2026-04-15', end_date: null }], RULES, '2026-04-20');
  assert.equal(reset.days, 6, 'gap of 64 days >= reset of 30, so the first stretch no longer counts');
  const over = comp.disabilityStatus([{ start_date: '2026-01-01', end_date: null }], RULES, '2026-04-15');
  assert.ok(over.exceeded); assert.equal(over.days, 105);
  const done = comp.disabilityStatus([{ start_date: '2026-01-01', end_date: '2026-01-20' }], RULES, '2026-03-15');
  assert.equal(done.days, 0, 'back at work long enough: count is zero');
});
test('cash alert uses the higher of floor and payroll need', () => {
  assert.equal(comp.cashStatus({ amount_cents: 1200000, as_of_date: 'x' }, RULES).state, 'low');
  assert.equal(comp.cashStatus({ amount_cents: 2000000, as_of_date: 'x' }, RULES).state, 'ok');
  assert.equal(comp.cashStatus({ amount_cents: 5 }, { cash_floor_cents: null, payroll_need_cents: null }).state, 'unset');
});
test('draw notice hours and repayment tracking', () => {
  const rules = { draw_notice_hours: 24, draw_repayment_months: 12 };
  const d = { amount_cents: 120000, draw_at: '2026-03-10T09:00', notice_at: '2026-03-09T08:00' };
  const s = comp.drawStatus(d, [], rules, '2026-03-11');
  assert.ok(s.notice_ok); assert.equal(s.due_date, '2027-03-10'); assert.equal(s.installment_cents, 10000);
  assert.equal(comp.drawStatus({ ...d, notice_at: '2026-03-10T00:00' }, [], rules, '2026-03-11').notice_ok, false);
  assert.equal(comp.drawStatus(d, [{ amount_cents: 120000 }], rules, '2027-06-01').state, 'repaid');
  assert.equal(comp.drawStatus(d, [], rules, '2027-06-01').state, 'overdue');
});
test('cash CSV parser handles dates, dollar signs and bad rows', () => {
  const { good, rejected } = comp.parseCashCsv('Date,Amount,Note\n2026-01-05,"$12,345.67",bank\n1/6/2026,(500),\nnonsense,abc\n');
  assert.equal(good.length, 2); assert.equal(good[0].amount_cents, 1234567); assert.equal(good[1].amount_cents, -50000); assert.equal(rejected.length, 1);
});

test('TOTP matches the RFC 6238 test vector', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
  assert.equal(auth.hotp(secret, Math.floor(59 / 30)), '287082');
  assert.equal(auth.verifyTotp(secret, '287082', 59000), Math.floor(59 / 30));
  assert.equal(auth.verifyTotp(secret, '000000', 59000), null);
});

test('share replay: transfers, redemptions, voids and as-of dates', () => {
  const t = (id, date, type, from, to, shares) => ({ id, txn_date: date, type, from_holder_id: from, to_holder_id: to, shares });
  const txns = [t(1, '2020-01-01', 'issuance', null, 1, 600), t(2, '2020-01-01', 'issuance', null, 2, 400), t(3, '2022-01-01', 'transfer', 1, 2, 100), t(4, '2023-01-01', 'redemption', 2, null, 50)];
  assert.deepEqual(ledger.replay(txns, '2021-06-01').balances.map((b) => b.shares), [600, 400]);
  const now = ledger.replay(txns);
  assert.equal(now.outstanding, 950); assert.deepEqual(now.balances.find((b) => b.holder_id === 2).shares, 450);
  const voided = ledger.replay([...txns, { id: 5, type: 'void', void_of: 3, txn_date: '2023-02-01' }]);
  assert.equal(voided.balances.find((b) => b.holder_id === 1).shares, 600);
  assert.ok(ledger.replay([...txns, t(9, '2021-01-01', 'transfer', 1, 2, 700)]).errors.length > 0, 'cannot transfer more than held');
  assert.ok(ledger.replay([t(1, '2020-01-01', 'issuance', null, 1, 600)], null, 500).errors.length > 0, 'authorized cap enforced');
});
test('CSV helpers', () => {
  assert.deepEqual(parseCsv('a,"b,c"\n1,2\n'), [['a', 'b,c'], ['1', '2']]);
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
});
