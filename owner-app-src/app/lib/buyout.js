'use strict';
// Buyout estimate (reference only). All money is whole cents. Every term comes from the settings the owner enters.
const { addMonths } = require('./util');

const NEED = {
  min_price_cents: 'minimum price', interest_rate_pct: 'interest rate', standard_term_years: 'standard term',
  payment_cap_multiple: 'annual payment cap (multiple of base salary)', disability_lump_months: 'disability lump sum (months of base salary)'
};

function paymentFor(principal, annualPct, years, ppy) {
  const n = Math.round(years * ppy);
  const r = annualPct / 100 / ppy;
  if (principal <= 0 || n <= 0) return 0;
  const pay = r === 0 ? principal / n : (principal * r) / (1 - Math.pow(1 + r, -n));
  return Math.round(pay);
}

function schedule(principal, annualPct, years, ppy, startDate) {
  const n = Math.round(years * ppy);
  const r = annualPct / 100 / ppy;
  const pay = paymentFor(principal, annualPct, years, ppy);
  const rows = [];
  let bal = principal;
  for (let i = 1; i <= n && bal > 0; i++) {
    const interest = Math.round(bal * r);
    let payment = i === n ? bal + interest : pay;
    if (payment > bal + interest) payment = bal + interest;
    const princ = payment - interest;
    bal -= princ;
    rows.push({
      n: i, date: startDate ? addMonths(startDate, ppy === 12 ? i : i * 12) : null,
      payment, interest, principal: princ, balance: bal
    });
  }
  return rows;
}

function annualSummary(rows, ppy) {
  const out = [];
  for (let i = 0; i < rows.length; i += ppy) {
    const chunk = rows.slice(i, i + ppy);
    out.push({
      year: i / ppy + 1, payment: chunk.reduce((s, r) => s + r.payment, 0), interest: chunk.reduce((s, r) => s + r.interest, 0),
      principal: chunk.reduce((s, r) => s + r.principal, 0), balance: chunk[chunk.length - 1].balance
    });
  }
  return out;
}

function estimate(input, rules) {
  const missing = Object.keys(NEED).filter((k) => rules[k] === null || rules[k] === undefined);
  if (missing.length) {
    const e = new Error('Enter these agreement terms in Settings first: ' + missing.map((k) => NEED[k]).join(', ') + '.');
    e.status = 400; throw e;
  }
  const kind = input.kind === 'disability' ? 'disability' : 'death';
  const fmv = Math.round(input.fmv_cents), salary = Math.round(input.salary_cents);
  const cash = Math.max(0, Math.round(input.cash_cents || 0));
  const insurance = kind === 'death' ? Math.max(0, Math.round(input.insurance_cents || 0)) : 0;
  const pct = Number(input.pct);
  if (!(fmv > 0)) { const e = new Error('Enter the fair market value.'); e.status = 400; throw e; }
  if (!(pct > 0 && pct <= 100)) { const e = new Error('Enter an ownership percentage between 0 and 100.'); e.status = 400; throw e; }
  if (!(salary > 0)) { const e = new Error('Enter the annual base salary.'); e.status = 400; throw e; }
  const ppy = input.frequency === 'annual' ? 1 : 12;

  const proRata = Math.round((pct / 100) * fmv);
  const price = Math.max(proRata, rules.min_price_cents);
  const minApplied = rules.min_price_cents > proRata;

  let down, downParts;
  if (kind === 'death') {
    down = Math.min(price, insurance + cash);
    downParts = [{ label: 'Insurance proceeds', cents: Math.min(insurance, price) }, { label: 'Affordable cash from the company', cents: Math.max(0, down - Math.min(insurance, price)) }];
  } else {
    const floor = Math.round((rules.disability_lump_months / 12) * salary);
    const chosen = Math.max(floor, Math.round(input.lump_cents || 0));
    down = Math.min(price, chosen);
    downParts = [{ label: 'Up-front lump sum', cents: down }];
  }
  const note = price - down;
  const cap = Math.round(rules.payment_cap_multiple * salary);
  const stdYears = rules.standard_term_years;

  let years = stdYears, feasible = true, rows = [], payment = 0;
  if (note > 0) {
    payment = paymentFor(note, rules.interest_rate_pct, years, ppy);
    while (payment * ppy > cap && years < 100) { years++; payment = paymentFor(note, rules.interest_rate_pct, years, ppy); }
    if (payment * ppy > cap) { feasible = false; years = stdYears; payment = paymentFor(note, rules.interest_rate_pct, years, ppy); }
    rows = schedule(note, rules.interest_rate_pct, years, ppy, input.start_date || null);
  }
  const totalInterest = rows.reduce((s, r) => s + r.interest, 0);
  return {
    kind, frequency: ppy === 12 ? 'monthly' : 'annual', fmv_cents: fmv, pct, pro_rata_cents: proRata, min_price_cents: rules.min_price_cents,
    min_applied: minApplied, price_cents: price, down_cents: down, down_parts: downParts, note_cents: note,
    rate_pct: rules.interest_rate_pct, standard_years: stdYears, term_years: years, extended_by_years: years - stdYears,
    payment_cents: payment, annual_payment_cents: payment * ppy, cap_cents: cap, cap_feasible: feasible,
    total_interest_cents: totalInterest, total_paid_cents: down + note + totalInterest,
    schedule: rows, annual: annualSummary(rows, ppy)
  };
}

module.exports = { estimate, paymentFor, schedule };
