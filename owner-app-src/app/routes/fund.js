'use strict';
// Emergency fund: a goal of a few months of expenses, counted from savings plus (if chosen) part of the Bitcoin and the line of credit.
const db = require('../lib/db');
const loc = require('./loc');
const treasury = require('./treasury');
const { bad, reqDate, reqText, optText, cents } = require('../lib/util');

const DEFAULTS = { monthly_expenses_cents: null, min_months: 3, max_months: 6, bitcoin_enabled: false, bitcoin_pct: 50, loc_enabled: false, loc_pct: 50 };
const settingsOf = () => ({ ...DEFAULTS, ...db.getSetting('ef', {}) });

function summary() {
  const s = settingsOf();
  const accounts = db.all(`SELECT * FROM ef_balances e WHERE id=(SELECT id FROM ef_balances WHERE account=e.account ORDER BY as_of_date DESC, id DESC LIMIT 1) ORDER BY account`);
  const cash = accounts.reduce((t, a) => t + a.amount_cents, 0);
  const walletsSat = db.get("SELECT COALESCE(SUM(a.balance_sat),0) v FROM tr_addresses a JOIN tr_wallets w ON w.id=a.wallet_id WHERE w.status<>'retired'").v;
  const price = treasury.priceCents();
  const btcValue = price ? Math.round((walletsSat / 1e8) * price.cents) : null;
  const btcCounted = s.bitcoin_enabled && btcValue !== null ? Math.round(btcValue * (s.bitcoin_pct / 100)) : 0;
  const t = loc.totals(loc.facilityOf());
  const locCounted = s.loc_enabled && t.available_cents !== null ? Math.round(t.available_cents * (s.loc_pct / 100)) : 0;
  const total = cash + btcCounted + locCounted;
  const m = s.monthly_expenses_cents;
  const minT = m ? m * s.min_months : null, maxT = m ? m * s.max_months : null;
  return {
    settings: s, accounts, history: db.all('SELECT * FROM ef_balances ORDER BY as_of_date DESC, id DESC LIMIT 100'),
    cash_cents: cash, bitcoin: { enabled: s.bitcoin_enabled, sats: walletsSat, value_cents: btcValue, counted_cents: btcCounted, price, missing_price: s.bitcoin_enabled && btcValue === null },
    loc: { enabled: s.loc_enabled, available_cents: t.available_cents, counted_cents: locCounted, missing_limit: s.loc_enabled && t.available_cents === null },
    total_cents: total, months_covered: m ? total / m : null, min_target_cents: minT, max_target_cents: maxT,
    state: !m ? 'unset' : total < minT ? 'below' : total < maxT ? 'building' : 'full',
    to_min_cents: minT !== null ? Math.max(0, minT - total) : null, to_max_cents: maxT !== null ? Math.max(0, maxT - total) : null
  };
}

module.exports = function register(route) {
  route('GET', '/api/fund', () => summary());
  route('PUT', '/api/fund/settings', async (c) => {
    const b = await c.json();
    const num = (v, label, min, max) => { const n = Number(v); if (!Number.isFinite(n) || n < min || n > max) throw bad(`Check ${label}.`); return n; };
    const s = {
      monthly_expenses_cents: b.monthly_expenses_cents === '' || b.monthly_expenses_cents == null ? null : cents(b.monthly_expenses_cents, 'Monthly expenses'),
      min_months: num(b.min_months ?? 3, 'the minimum months', 0.5, 60), max_months: num(b.max_months ?? 6, 'the maximum months', 0.5, 120),
      bitcoin_enabled: !!b.bitcoin_enabled, bitcoin_pct: num(b.bitcoin_pct ?? 50, 'the Bitcoin percentage', 0, 100), loc_enabled: !!b.loc_enabled, loc_pct: num(b.loc_pct ?? 50, 'the line of credit percentage', 0, 100)
    };
    if (s.monthly_expenses_cents !== null && s.monthly_expenses_cents <= 0) throw bad('Monthly expenses must be more than zero.');
    if (s.max_months < s.min_months) throw bad('The maximum cannot be lower than the minimum.');
    db.tx(() => { const before = settingsOf(); db.setSetting('ef', s); db.audit('update', 'fund', null, 'Emergency fund goal changed', { before, after: s }); });
    return summary();
  });
  route('POST', '/api/fund/balances', async (c) => {
    const b = await c.json();
    const account = reqText(b.account, 'Account name', 100), date = reqDate(b.as_of_date, 'Date'), amount = cents(b.amount_cents, 'Balance');
    if (amount < 0) throw bad('A balance cannot be negative.');
    db.tx(() => { const r = db.run('INSERT INTO ef_balances(account,as_of_date,amount_cents,note,created_at) VALUES(?,?,?,?,?)', account, date, amount, optText(b.note, 300), db.nowIso()); db.audit('create', 'fund', r.id, `Emergency fund balance recorded: ${account} on ${date}`, { amount_cents: amount }); });
    return summary();
  });
};
module.exports.summary = summary;
