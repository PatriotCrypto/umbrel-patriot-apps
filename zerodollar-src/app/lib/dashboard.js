import { addMonths, monthEnd } from './util.js';
import { activityByCategory, byId, computeBudget, debtBalance, partsOf } from './budget.js';
import { monthlyTrend, spendingByCategory } from './reports.js';
import { netWorthNow } from './networth.js';
import { dueThisWeek, checkPlans } from './paycheck.js';

/* Business Mode: a "business at a glance" dashboard for a household. */

export const WIDGETS = {
  cashflow: 'Money in vs money out',
  net: 'Net income',
  balance: 'Balance sheet',
  giving: 'Giving',
  savings: 'Savings',
  spending: 'Top spending',
  split: 'Where your income goes',
  bills: 'Bills coming up',
  budget: 'This month’s budget',
  payday: 'Next paycheck',
  debt: 'Debt',
  bitcoin: 'Bitcoin'
};
export const DEFAULT_LAYOUT = ['cashflow', 'net', 'balance', 'giving', 'savings', 'spending', 'split', 'bills', 'budget', 'payday', 'debt', 'bitcoin']
  .map((id) => ({ id, on: !['debt', 'bitcoin'].includes(id), wide: id === 'cashflow' }));

/** Clean a layout sent from the page: known widgets once each, in the order given. */
export function cleanLayout(list) {
  if (!Array.isArray(list)) return DEFAULT_LAYOUT;
  const seen = new Set();
  const out = [];
  for (const w of list) {
    if (!w || !WIDGETS[w.id] || seen.has(w.id)) continue;
    seen.add(w.id);
    out.push({ id: w.id, on: !!w.on, wide: !!w.wide });
  }
  for (const d of DEFAULT_LAYOUT) if (!seen.has(d.id)) out.push({ id: d.id, on: false });
  return out;
}

const pct = (now, before) => (before ? Math.round(((now - before) / Math.abs(before)) * 1000) / 10 : null);
const share = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const sumRange = (trend, from, to, key) => trend.filter((x) => x.month >= from && x.month <= to).reduce((n, x) => n + x[key], 0);

/** Activity per group between two dates (expense side), plus fund contributions planned. */
function byGroup(state, from, to) {
  const cats = byId(state.categories);
  const act = activityByCategory(state, from, to, cats);
  const out = new Map();
  for (const [id, amt] of act) {
    const c = cats.get(id);
    if (!c || c.type === 'income' || c.type === 'fund' || amt <= 0) continue;
    out.set(c.groupId, (out.get(c.groupId) || 0) + amt);
  }
  return out;
}

/** Money set aside into funds: their planned amount for each month in range (a fund's plan is a deposit). */

/** Money set aside in funds (balances that carry over): what was planned into them, month by month. */
function fundDeposits(state, fromMonth, toMonth) {
  let n = 0;
  const funds = state.categories.filter((c) => c.type === 'fund');
  for (let m = fromMonth; m <= toMonth; m = addMonths(m, 1)) {
    const p = state.months[m]?.planned || {};
    for (const c of funds) n += p[c.id] || 0;
  }
  return n;
}

const isGiving = (g) => /giv|tith|charit|church|donat/i.test(g?.name || '');
const isSaving = (g) => /sav|invest|retire|emergency/i.test(g?.name || '');

export function dashboard(state, today) {
  const cur = today.slice(0, 7);
  const year = cur.slice(0, 4);
  const jan = `${year}-01`;
  const prevMonth = addMonths(cur, -1);
  const lastYearCur = addMonths(cur, -12);
  const trend = monthlyTrend(state, cur, 24);
  const groups = byId(state.groups);

  // Money in / out
  const monthRow = trend.find((x) => x.month === cur) || { income: 0, spending: 0 };
  const prevRow = trend.find((x) => x.month === prevMonth) || { income: 0, spending: 0 };
  const ytdIn = sumRange(trend, jan, cur, 'income');
  const ytdOut = sumRange(trend, jan, cur, 'spending');
  const lyFrom = addMonths(jan, -12);
  const lyIn = sumRange(trend, lyFrom, lastYearCur, 'income');
  const lyOut = sumRange(trend, lyFrom, lastYearCur, 'spending');
  const cashflow = {
    month: { in: monthRow.income, out: monthRow.spending },
    ytd: { in: ytdIn, out: ytdOut },
    series: trend.slice(-12).map((x) => ({ month: x.month, in: x.income, out: x.spending })),
    change: { inVsLastMonth: pct(monthRow.income, prevRow.income), outVsLastMonth: pct(monthRow.spending, prevRow.spending) }
  };
  const net = {
    month: monthRow.income - monthRow.spending,
    lastMonth: prevRow.income - prevRow.spending,
    ytd: ytdIn - ytdOut,
    lastYtd: lyIn - lyOut,
    margin: share(ytdIn - ytdOut, ytdIn),
    change: pct(ytdIn - ytdOut, lyIn - lyOut)
  };

  // Giving and savings, by group name and fund deposits
  const ytdFrom = `${jan}-01`;
  const gYtd = byGroup(state, ytdFrom, today);
  const gLy = byGroup(state, `${lyFrom}-01`, `${lastYearCur}-${today.slice(8)}`);
  const gMonth = byGroup(state, `${cur}-01`, today);
  const sumIf = (map, test) => [...map].filter(([gid]) => test(groups.get(gid))).reduce((n, [, v]) => n + v, 0);
  const givingYtd = sumIf(gYtd, isGiving);
  const givingLy = sumIf(gLy, isGiving);
  const giving = { ytd: givingYtd, lastYtd: givingLy, month: sumIf(gMonth, isGiving), ofIncome: share(givingYtd, ytdIn), change: pct(givingYtd, givingLy) };
  const fundYtd = fundDeposits(state, jan, cur);
  const savingsYtd = sumIf(gYtd, isSaving) + fundYtd;
  const savingsLy = sumIf(gLy, isSaving) + fundDeposits(state, lyFrom, lastYearCur);
  const funds = state.categories.filter((c) => c.type === 'fund' && !c.archived);
  const savings = { ytd: savingsYtd, lastYtd: savingsLy, ofIncome: share(savingsYtd, ytdIn), change: pct(savingsYtd, savingsLy), intoFunds: fundYtd, funds: funds.length };

  // Where income goes (YTD, by group)
  const split = [...gYtd].map(([gid, v]) => ({ id: gid, name: groups.get(gid)?.name || 'Other', amount: v, ofIncome: share(v, ytdIn) }))
    .sort((a, b) => b.amount - a.amount);
  if (fundYtd) split.push({ id: '_funds', name: 'Funds (set aside)', amount: fundYtd, ofIncome: share(fundYtd, ytdIn) });
  const uncategorized = state.transactions.filter((t) => t.date >= ytdFrom && t.date <= today && t.type === 'expense' && !partsOf(t).length).reduce((n, t) => n + t.amount, 0);
  if (uncategorized) split.push({ id: '_unc', name: 'Uncategorized', amount: uncategorized, ofIncome: share(uncategorized, ytdIn) });

  // Top spending this month, vs last month
  const top = spendingByCategory(state, `${cur}-01`, today).slice(0, 6);
  const lastTop = new Map(spendingByCategory(state, `${prevMonth}-01`, monthEnd(prevMonth)).map((r) => [r.catId, r.amount]));
  const spending = top.map((r) => ({ ...r, change: pct(r.amount, lastTop.get(r.catId) || 0) }));

  // Balance sheet
  const nw = netWorthNow(state);
  const hist = (state.networth.history || []).slice().sort((a, b) => a.month.localeCompare(b.month));
  const yearAgo = hist.find((x) => x.month === lastYearCur) || hist.find((x) => x.month >= lastYearCur && x.month < cur);
  const groupSum = (list, key) => {
    const rows = list.map((x) => ({ name: x.name, amount: x[key] || 0 })).filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount);
    if (rows.length <= 6) return rows;
    return [...rows.slice(0, 5), { name: 'Everything else', amount: rows.slice(5).reduce((n, x) => n + x.amount, 0) }];
  };
  const balance = {
    assets: nw.totals.assets, liabilities: nw.totals.liabilities, net: nw.totals.net,
    assetLines: groupSum(nw.assets, 'value'), liabilityLines: groupSum(nw.liabilities, 'owed'),
    yearAgo: yearAgo ? yearAgo.assets - yearAgo.liabilities : null,
    change: yearAgo ? pct(nw.totals.net, yearAgo.assets - yearAgo.liabilities) : null
  };

  // Debt
  const debts = state.debts.map((d) => ({ name: d.name, owed: debtBalance(state, d), start: debtBalance(state, d, `${Number(year) - 1}-12-31`) }));
  const debt = { owed: debts.reduce((n, d) => n + d.owed, 0), paidYtd: debts.reduce((n, d) => n + Math.max(0, d.start - d.owed), 0), count: debts.filter((d) => d.owed > 0).length };

  // This month's budget
  let budget = null;
  if (state.months[cur]) {
    const b = computeBudget(state, cur, today);
    budget = { planned: b.totals.plannedOut, spent: b.totals.spentOut, plannedIncome: b.totals.plannedIncome, received: b.totals.receivedIncome, left: b.totals.leftToBudget };
  }

  const bills = dueThisWeek(state, today, 14);
  const plans = checkPlans(state, today);
  const next = plans.checks.find((c) => c.date > today) || null;
  const payday = next ? { date: next.date, name: next.name, amount: next.amount, pay: next.totals.pay, save: next.totals.save, spend: next.totals.spend, left: next.left, short: next.short } : null;

  return {
    today, year, cashflow, net, giving, savings, split, spending, balance, debt, budget,
    bills: { items: bills.items.slice(0, 8), total: bills.total },
    payday, bitcoin: nw.btc,
    layout: cleanLayout(state.settings.dashboard)
  };
}
