import { monthEnd, uid, isDate, bad } from './util.js';
import { activityByCategory, byId } from './budget.js';

/**
 * Paycheck planning: lay the month's planned income and bills out by date, carry a running
 * balance from a starting buffer, and say how likely you are to run short.
 *
 * Month data (all optional): months[m].buffer (cents), months[m].paychecks [{id,catId,date,amount}],
 * months[m].dueOverride {catId: dayOfMonth}. Income categories may carry payDays [2,16] and then
 * split their planned amount over those days until real paychecks are entered for the month.
 */

const dayIn = (month, day) => `${month}-${String(Math.min(Math.max(1, day), Number(monthEnd(month).slice(8)))).padStart(2, '0')}`;

/** Split cents evenly; any remainder lands on the last paycheck. */
export function splitEvenly(total, n) {
  const base = Math.floor(total / n);
  const out = Array(n).fill(base);
  out[n - 1] += total - base * n;
  return out;
}

/** Dates in a month that match a weekly or every-2-weeks pay schedule. */
export function scheduleDates(month, sch) {
  if (!sch || !Number.isInteger(sch.weekday)) return [];
  const last = Number(monthEnd(month).slice(8));
  const out = [];
  for (let d = 1; d <= last; d++) {
    const date = dayIn(month, d);
    const dt = new Date(date + 'T00:00:00Z');
    if (dt.getUTCDay() !== sch.weekday) continue;
    if (sch.every === 2) {
      if (!isDate(sch.anchor)) continue;
      const weeks = Math.round((dt - new Date(sch.anchor + 'T00:00:00Z')) / 604800000);
      if (((weeks % 2) + 2) % 2) continue;
    }
    out.push(date);
  }
  return out;
}

export function autoPaychecks(month, cat, planned) {
  if (cat.paySchedule) {
    const dates = scheduleDates(month, cat.paySchedule);
    const each = cat.paySchedule.amount || 0;
    if (!dates.length || (!each && !planned)) return [];
    const amounts = each ? dates.map(() => each) : splitEvenly(planned, dates.length);
    return dates.map((d, i) => ({ id: `auto_${cat.id}_${i}`, catId: cat.id, date: d, amount: amounts[i], auto: true }));
  }
  const days = [...new Set((cat.payDays || []).filter((d) => Number.isInteger(d) && d >= 1 && d <= 31))].sort((a, b) => a - b);
  if (!planned || !days.length) return [];
  const amounts = splitEvenly(planned, days.length);
  return days.map((d, i) => ({ id: `auto_${cat.id}_${i}`, catId: cat.id, date: dayIn(month, d), amount: amounts[i], auto: true }));
}

/** Validate a pay schedule sent from the page. null clears it. */
export function cleanSchedule(v) {
  if (v == null) return null;
  const every = v.every === 2 ? 2 : v.every === 1 ? 1 : null;
  if (!every) throw bad('Choose every week or every 2 weeks');
  if (!Number.isInteger(v.weekday) || v.weekday < 0 || v.weekday > 6) throw bad('Choose the day of the week you are paid');
  const out = { every, weekday: v.weekday };
  if (every === 2) {
    if (!isDate(v.anchor)) throw bad('Pick the date of one recent payday');
    if (new Date(v.anchor + 'T00:00:00Z').getUTCDay() !== v.weekday) throw bad('That payday is not on the weekday you picked');
    out.anchor = v.anchor;
  }
  if (v.amount != null && v.amount !== 0) {
    if (!Number.isInteger(v.amount) || v.amount <= 0 || v.amount > 100_000_000_00) throw bad('Enter the amount of one paycheck');
    out.amount = v.amount;
  }
  return out;
}

export function paycheckPlan(state, month, todayDate = null) {
  const rec = state.months[month];
  if (!rec) return { month, initialized: false };
  const planned = rec.planned || {};
  const cats = byId(state.categories);
  const activity = activityByCategory(state, `${month}-01`, monthEnd(month), cats);
  const events = [];
  const unscheduledIncome = [];
  const warnings = [];

  const groupOf = byId(state.groups);
  for (const c of state.categories) {
    if (c.archived || groupOf.get(c.groupId)?.archived) continue;
    const p = planned[c.id] || 0;
    if (c.type === 'income') {
      if (!p && !c.paySchedule?.amount) continue;
      const stored = (rec.paychecks || []).filter((x) => x.catId === c.id);
      const list = stored.length ? stored : autoPaychecks(month, c, p);
      const sum = list.reduce((n, x) => n + x.amount, 0);
      list.sort((a, b) => a.date.localeCompare(b.date)).forEach((x, i) => {
        events.push({ key: x.id, id: x.id, kind: 'income', catId: c.id, name: c.name, date: x.date, amount: x.amount, n: i + 1, of: list.length, auto: !!x.auto });
      });
      if (sum !== p) unscheduledIncome.push({ catId: c.id, name: c.name, planned: p, scheduled: sum, left: p - sum });
    } else if (p > 0) {
      const kind = c.type === 'fund' ? 'fund' : c.type === 'debt' ? 'debt' : 'bill';
      const spent = activity.get(c.id) || 0;
      if (c.billSchedule && !rec.dueOverride?.[c.id]) {
        // A weekly bill: the month's plan is split over each week's due day, e.g. $500 church
        // giving becomes $100 every Friday in a five-Friday month.
        const dates = scheduleDates(month, c.billSchedule);
        if (!dates.length) continue;
        const parts = splitEvenly(p, dates.length);
        let upTo = 0;
        dates.forEach((d, i) => {
          upTo += parts[i];
          const paid = c.type === 'expense' || c.type === 'debt' ? spent >= upTo : false;
          events.push({ key: `bill_${c.id}_${i}`, kind, catId: c.id, name: c.name, date: d, amount: parts[i], day: Number(d.slice(8)), paid, weekly: true, n: i + 1, of: dates.length });
        });
        continue;
      }
      const day = rec.dueOverride?.[c.id] || c.dueDay;
      if (!day) continue;
      const paid = c.type === 'expense' || c.type === 'debt' ? spent >= p : false;
      events.push({ key: 'bill_' + c.id, kind, catId: c.id, name: c.name, date: dayIn(month, day), amount: p, day, paid, moved: !!rec.dueOverride?.[c.id] });
    }
  }

  const buffer = rec.buffer || 0;
  events.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'income' ? -1 : 0) - (b.kind === 'income' ? -1 : 0) || a.name.localeCompare(b.name));
  let bal = buffer;
  let min = buffer;
  let minDate = null;
  let scheduledOut = 0;
  let scheduledIn = 0;
  for (const e of events) {
    if (e.kind === 'income') {
      bal += e.amount;
      scheduledIn += e.amount;
    } else {
      bal -= e.amount;
      scheduledOut += e.amount;
    }
    e.balance = bal;
    if (bal < min || minDate === null) {
      if (bal < min) {
        min = bal;
        minDate = e.date;
      }
    }
  }

  // Spending with no due date: planned, but not tied to a day.
  let unscheduledOut = 0;
  const missingDue = [];
  for (const c of state.categories) {
    if (c.archived || c.type === 'income' || groupOf.get(c.groupId)?.archived) continue;
    const p = planned[c.id] || 0;
    if (!p) continue;
    if (!(rec.dueOverride?.[c.id] || c.dueDay || c.billSchedule)) {
      unscheduledOut += p;
      if (c.type === 'debt') missingDue.push(c.name);
    }
  }
  if (unscheduledIncome.length) warnings.push('Some planned income is not placed on a date yet, so it is left out of the running balance.');
  if (missingDue.length) warnings.push(`No due day yet for: ${missingDue.slice(0, 4).join(', ')}${missingDue.length > 4 ? ` and ${missingDue.length - 4} more` : ''}.`);

  const endBalance = bal;
  const afterUnscheduled = endBalance - unscheduledOut;
  const needed = Math.max(0, -min);
  let level;
  let message;
  if (!events.length) {
    level = 'none';
    message = 'Add paychecks and due days to see how the month flows.';
  } else if (min < 0) {
    level = 'high';
    message = `Your balance drops below zero on ${minDate}.`;
  } else if (afterUnscheduled < 0) {
    level = 'medium';
    message = 'Your dated bills are covered, but spending without a due date would leave the month short.';
  } else {
    level = 'low';
    message = buffer ? 'Your income and buffer cover everything you have planned.' : 'Your income covers everything you have planned.';
  }

  return {
    month,
    initialized: true,
    buffer,
    events,
    unscheduledIncome,
    totals: { scheduledIn, scheduledOut, unscheduledOut, endBalance, afterUnscheduled },
    risk: { level, message, minBalance: events.length ? min : 0, minDate, neededBuffer: needed },
    warnings,
    today: todayDate
  };
}

/** Validate and normalise a paycheck list for one income category. */
export function cleanPaychecks(state, month, catId, list) {
  const c = state.categories.find((x) => x.id === catId);
  if (!c || c.type !== 'income') throw bad('Paychecks belong to an income item');
  if (!Array.isArray(list) || list.length > 31) throw bad('Too many paychecks');
  return list.map((p) => {
    if (!isDate(p?.date) || p.date.slice(0, 7) !== month) throw bad('Each paycheck needs a date inside this month');
    if (!Number.isInteger(p.amount) || p.amount <= 0) throw bad('Each paycheck needs an amount above zero');
    return { id: uid('p_'), catId, date: p.date, amount: p.amount };
  });
}

const shiftDay = (date, n) => {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Bills that are actually due in the next `days` days (today included), plus unpaid ones
 * from earlier this month marked overdue. Paid bills and income are left out.
 */
export function dueThisWeek(state, today, days = 7) {
  const end = shiftDay(today, days - 1);
  const months = [...new Set([today.slice(0, 7), end.slice(0, 7)])];
  const out = [];
  for (const m of months) {
    const plan = paycheckPlan(state, m, today);
    if (!plan.initialized) continue;
    for (const e of plan.events) {
      if (e.kind === 'income' || e.paid) continue;
      if (e.date >= today && e.date <= end) out.push({ catId: e.catId, name: e.name, date: e.date, amount: e.amount, kind: e.kind, overdue: false });
      else if (m === today.slice(0, 7) && e.date < today && e.kind !== 'fund') out.push({ catId: e.catId, name: e.name, date: e.date, amount: e.amount, kind: e.kind, overdue: true });
    }
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return { from: today, to: end, items: out, total: out.reduce((n, x) => n + x.amount, 0) };
}

/* ------------------------------------------------------------------ one paycheck at a time */

/**
 * What to do with each paycheck. Looks at this month and the next two (a month that isn't
 * planned yet borrows the latest planned month's amounts, marked as an estimate).
 *
 * Rules, in this order, for every check:
 *  1. Bills: each bill is paid from the last check that arrives on or before its due day. If
 *     that check can't cover it, the checks before it set money aside for it, newest first.
 *  2. Spending money: planned spending with no due date (groceries, gas...) is split evenly over
 *     the month's checks, from what the bills leave. Then undated savings, the same way.
 *  3. Whatever is left is left over.
 * Paid bills (spent at least the plan this month) drop out. Unpaid bills from earlier this month
 * show as overdue on the current check.
 */
export function checkPlans(state, today, opts = {}) {
  const horizon = opts.months || 3;
  const cur = today.slice(0, 7);
  const months = Array.from({ length: horizon }, (_, i) => addMonth(cur, i));
  const latestPlanned = Object.keys(state.months).filter((m) => m <= cur && state.months[m]?.planned).sort().pop()
    || Object.keys(state.months).filter((m) => state.months[m]?.planned).sort()[0];
  const checks = [];
  const bills = [];
  const spendByMonth = new Map();
  const estimated = new Set();
  const cats = byId(state.categories);
  const groupOf = byId(state.groups);
  for (const m of months) {
    let view = state;
    if (!state.months[m]) {
      if (!latestPlanned) continue;
      estimated.add(m);
      view = { ...state, months: { ...state.months, [m]: { planned: { ...state.months[latestPlanned].planned } } } };
    }
    const plan = paycheckPlan(view, m, today);
    if (!plan.initialized) continue;
    for (const e of plan.events) {
      if (e.kind === 'income') checks.push({ key: `${e.catId}|${e.date}`, catId: e.catId, name: e.name, date: e.date, amount: e.amount, month: m, estimated: estimated.has(m) });
      else if (!e.paid) bills.push({ key: `${e.catId}|${e.date}`, catId: e.catId, name: e.name, date: e.date, amount: e.amount, kind: e.kind, month: m, estimated: estimated.has(m) });
    }
    const planned = view.months[m].planned || {};
    const spend = [];
    const save = [];
    for (const c of state.categories) {
      if (c.archived || c.type === 'income' || groupOf.get(c.groupId)?.archived) continue;
      const p = planned[c.id] || 0;
      if (!p || view.months[m].dueOverride?.[c.id] || c.dueDay || c.billSchedule) continue;
      (c.type === 'fund' ? save : spend).push({ catId: c.id, name: c.name, amount: p });
    }
    spendByMonth.set(m, { spend, save });
  }
  checks.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  // Paychecks landing on the same day count as one check with the combined amount.
  for (let i = checks.length - 1; i > 0; i--) {
    const a = checks[i - 1], b = checks[i];
    if (a.date !== b.date) continue;
    a.parts = [...(a.parts || [{ catId: a.catId, name: a.name, amount: a.amount }]), ...(b.parts || [{ catId: b.catId, name: b.name, amount: b.amount }])];
    a.amount += b.amount;
    a.name = a.parts.map((x) => x.name).join(' + ');
    a.key = `day|${a.date}`;
    a.estimated = a.estimated || b.estimated;
    checks.splice(i, 1);
  }
  if (!checks.length) return { today, checks: [], current: -1, needsSetup: true, estimatedMonths: [...estimated] };

  // The current check is the latest one on or before today; earlier checks are history.
  let start = checks.findIndex((c) => c.date > today);
  start = start === -1 ? checks.length - 1 : Math.max(0, start - 1);
  if (checks[start].date > today) start = 0;
  const win = checks.slice(start);
  const done = state.checkDone || {};
  const out = win.map((c, i) => ({ ...c, index: i, nextDate: win[i + 1]?.date || null, cap: c.amount, pay: [], save: [], spend: [], savings: [], short: 0, done: done[c.key] || [] }));

  // 1. Bills come first: paid by the last check before the due day; earlier checks set money aside.
  const first = out[0];
  // Bills from earlier in the month that aren't logged as paid are listed, not paid for again:
  // usually they were paid and the transaction just isn't entered yet.
  const earlier = bills.filter((b) => b.date < first.date && b.month === cur && b.kind !== 'fund')
    .sort((a, b) => a.date.localeCompare(b.date)).map((b) => ({ key: b.key, catId: b.catId, name: b.name, due: b.date, amount: b.amount }));
  const due = bills.filter((b) => b.date >= first.date).sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
  for (const b of due) {
    const overdue = b.date < today;
    const cands = out.filter((c) => c.date <= b.date);
    if (!cands.length) continue;
    const payer = cands[cands.length - 1];
    let need = b.amount;
    const portions = [];
    for (let i = cands.length - 1; i >= 0 && need > 0; i--) {
      const c = cands[i];
      const take = Math.min(c.cap, need);
      if (!take) continue;
      c.cap -= take;
      need -= take;
      portions.push({ c, take });
    }
    const fromThis = portions.find((x) => x.c === payer)?.take || 0;
    const saved = portions.filter((x) => x.c !== payer).reduce((n, x) => n + x.take, 0);
    payer.pay.push({ key: b.key, catId: b.catId, name: b.name, due: b.date, amount: b.amount, fromThis, fromSaved: saved, short: need, overdue, kind: b.kind, estimated: b.estimated });
    payer.short += need;
    for (const x of portions) {
      if (x.c === payer) continue;
      x.c.save.push({ key: b.key, catId: b.catId, name: b.name, due: b.date, amount: x.take, total: b.amount, estimated: b.estimated });
    }
  }

  // 2. Spending money, then undated savings, shared across the month's checks, from what the bills leave.
  for (const field of ['spend', 'savings']) for (const [m, { spend, save }] of spendByMonth) {
    const inMonth = checks.filter((c) => c.month === m);
    if (!inMonth.length) continue;
    for (const list of [field === 'spend' ? spend : save]) {
      for (const item of list) {
        const parts = splitEvenly(item.amount, inMonth.length);
        inMonth.forEach((c, i) => {
          const o = out.find((x) => x.key === c.key);
          if (!o) return;
          const take = Math.min(o.cap, parts[i]);
          o.cap -= take;
          o[field].push({ catId: item.catId, name: item.name, amount: parts[i], covered: take });
          if (take < parts[i]) o.short += parts[i] - take;
        });
      }
    }
  }

  for (const c of out) {
    c.left = c.cap;
    c.totals = {
      pay: c.pay.reduce((n, x) => n + x.fromThis, 0),
      save: c.save.reduce((n, x) => n + x.amount, 0),
      spend: c.spend.reduce((n, x) => n + x.covered, 0),
      savings: c.savings.reduce((n, x) => n + x.covered, 0)
    };
    c.save.sort((a, b) => a.due.localeCompare(b.due));
    c.pay.sort((a, b) => a.due.localeCompare(b.due));
    delete c.cap;
  }
  out[0].earlier = earlier;
  return { today, checks: out.slice(0, opts.limit || 8), current: 0, needsSetup: false, estimatedMonths: [...estimated] };
}

const addMonth = (m, n) => {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

/** Keys of the things the person ticked off on each check. Old checks are dropped. */
export function setDone(state, checkKey, item, isDone, today) {
  if (!/^[\w-]{1,40}\|\d{4}-\d{2}-\d{2}$/.test(String(checkKey || ''))) throw bad('Unknown paycheck');
  if (!/^(pay|save|spend|savings|left|earlier):[\w|-]{0,60}$/.test(String(item || ''))) throw bad('Unknown item');
  const all = state.checkDone || {};
  const cutoff = new Date(Date.parse(today + 'T00:00:00Z') - 120 * 86400000).toISOString().slice(0, 10);
  for (const k of Object.keys(all)) if (k.split('|')[1] < cutoff) delete all[k];
  const list = new Set(all[checkKey] || []);
  if (isDone) list.add(item); else list.delete(item);
  if (list.size) all[checkKey] = [...list].slice(0, 200); else delete all[checkKey];
  state.checkDone = all;
  return all[checkKey] || [];
}
