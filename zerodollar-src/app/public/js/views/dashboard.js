import { h, icon, modal, guard, toast, todayLocal, shortDate } from '../ui.js';
import { api } from '../api.js';
import { S, fmt, loadMeta, groupColor } from '../state.js';
import { barChart, pieChart } from '../charts.js';

/* Business Mode: the household run like a small business. Every widget reads from /api/dashboard. */

const LABELS = {
  cashflow: 'Money in vs money out', net: 'Net income', balance: 'Balance sheet', giving: 'Giving', savings: 'Savings',
  spending: 'Top spending', split: 'Where your income goes', bills: 'Bills coming up', budget: 'This month’s budget',
  payday: 'Next paycheck', debt: 'Debt', bitcoin: 'Bitcoin'
};
const WIDE_BY_DEFAULT = new Set(['cashflow']);
const IN = 'var(--accent)';
const OUT = '#3b82c4';

const pctText = (v) => (v == null ? '' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v) >= 10 ? Math.round(Math.abs(v)) : Math.abs(v).toFixed(1)}%`);
const share = (v) => (v == null ? '—' : `${v >= 10 || v === 0 ? Math.round(v) : v.toFixed(1)}%`);

/** A change chip. good=true means a rise is good news (income, giving); false means a rise is bad news (spending). */
function change(v, { good = true, vs = 'last year' } = {}) {
  if (v == null) return h('span', { class: 'dchg none' }, `Nothing from ${vs} to compare yet`);
  if (v === 0) return h('span', { class: 'dchg' }, `Same as ${vs}`);
  const up = v > 0;
  const tone = v === 0 ? '' : up === good ? ' up' : ' down';
  return h('span', { class: 'dchg' + tone, title: `Compared with ${vs}` }, `${pctText(v)} vs ${vs}`);
}

const figure = (label, value, extra) => h('div', { class: 'dfig' }, h('span', null, label), h('b', { class: 'num' }, value), extra || null);

export async function render(root, ctx) {
  const d = await api.get(`/dashboard?today=${todayLocal()}`);
  const loc = S.meta.settings.locale;
  const short = S.money.short;
  const monthName = (m) => new Date(m + '-01T00:00:00').toLocaleDateString(loc, { month: 'short' });
  const thisMonth = new Date(d.today + 'T00:00:00').toLocaleDateString(loc, { month: 'long' });

  const W = {
    cashflow() {
      const c = d.cashflow;
      return [
        h('div', { class: 'dfigs' },
          figure(`In, ${d.year} so far`, fmt(c.ytd.in)),
          figure(`Out, ${d.year} so far`, fmt(c.ytd.out)),
          figure(`In ${thisMonth}`, fmt(c.month.in), change(c.change.inVsLastMonth, { vs: 'last month' })),
          figure(`Out ${thisMonth}`, fmt(c.month.out), change(c.change.outVsLastMonth, { good: false, vs: 'last month' }))),
        barChart((matchMedia('(max-width:820px)').matches ? c.series.slice(-6) : c.series).map((x) => ({ label: monthName(x.month), values: [x.in, x.out] })), { colors: [IN, OUT], short, label: 'Money in and out by month' }),
        h('div', { class: 'dlegend' }, h('span', null, h('i', { style: { background: IN } }), 'Money in'), h('span', null, h('i', { style: { background: OUT } }), 'Money out'))
      ];
    },
    net() {
      const n = d.net;
      return [
        h('div', { class: 'dbig num' + (n.ytd < 0 ? ' neg' : '') }, fmt(n.ytd)),
        h('div', { class: 'dsub' }, `Kept so far in ${d.year}`, n.margin != null ? ` · ${share(n.margin)} of what came in` : ''),
        change(n.change),
        h('div', { class: 'drows' },
          row(thisMonth, fmt(n.month), n.month < 0),
          row('Last month', fmt(n.lastMonth), n.lastMonth < 0))
      ];
    },
    balance() {
      const b = d.balance;
      return [
        h('div', { class: 'dbig num' + (b.net < 0 ? ' neg' : '') }, fmt(b.net)),
        h('div', { class: 'dsub' }, 'Net worth: what you own minus what you owe'),
        change(b.change, { vs: 'a year ago' }),
        h('div', { class: 'dsheet' },
          h('div', null, h('h4', null, 'Assets', h('b', { class: 'num' }, fmt(b.assets))), b.assetLines.length ? b.assetLines.map((x) => row(x.name, fmt(x.amount))) : h('p', { class: 'muted' }, 'Nothing yet')),
          h('div', null, h('h4', null, 'Liabilities', h('b', { class: 'num' }, fmt(b.liabilities))), b.liabilityLines.length ? b.liabilityLines.map((x) => row(x.name, fmt(x.amount))) : h('p', { class: 'muted' }, 'Nothing owed'))),
        h('a', { class: 'dlink', href: '#/networth' }, 'Open net worth')
      ];
    },
    giving() {
      const g = d.giving;
      return [
        h('div', { class: 'dbig num' }, fmt(g.ytd)),
        h('div', { class: 'dsub' }, `Given in ${d.year} · ${share(g.ofIncome)} of income`),
        change(g.change),
        h('div', { class: 'drows' }, row(thisMonth, fmt(g.month)))
      ];
    },
    savings() {
      const s = d.savings;
      return [
        h('div', { class: 'dbig num' }, fmt(s.ytd)),
        h('div', { class: 'dsub' }, `Saved in ${d.year} · ${share(s.ofIncome)} of income`),
        change(s.change),
        h('div', { class: 'drows' }, row('Set aside in funds', fmt(s.intoFunds)), row('Funds you keep', String(s.funds)))
      ];
    },
    spending() {
      if (!d.spending.length) return [empty(`No spending logged in ${thisMonth} yet.`)];
      const max = Math.max(...d.spending.map((x) => x.amount));
      return [h('div', { class: 'dlist' }, d.spending.map((x) => h('div', { class: 'dbarrow' },
        h('div', { class: 'dtop' }, h('span', null, x.name, h('small', null, x.group)), h('b', { class: 'num' }, fmt(x.amount))),
        h('div', { class: 'bar' }, h('i', { style: { width: `${(x.amount / max) * 100}%`, background: OUT } })),
        x.change == null ? null : h('small', { class: 'dchg' + (x.change > 0 ? ' down' : x.change < 0 ? ' up' : '') }, x.change === 0 ? 'Same as last month' : `${pctText(x.change)} vs last month`)))),
      h('a', { class: 'dlink', href: '#/insights' }, 'Open Insights')];
    },
    split() {
      if (!d.split.length) return [empty('Nothing spent yet this year.')];
      const col = (x, i) => (x.id.startsWith('_') ? (x.id === '_funds' ? 'var(--accent)' : 'var(--muted)') : groupColor(x.id) || `hsl(${i * 47},55%,52%)`);
      return [h('div', { class: 'dsplit' },
        pieChart(d.split.map((x, i) => ({ label: x.name, value: x.amount, color: col(x, i) })), { fmt, label: 'Where your income goes' }),
        h('div', { class: 'dlist' }, d.split.slice(0, 8).map((x, i) => h('div', { class: 'drow' },
          h('span', null, h('i', { class: 'dot', style: { background: col(x, i) } }), x.name),
          h('b', { class: 'num' }, share(x.ofIncome))))))];
    },
    bills() {
      if (!d.bills.items.length) return [empty('No bills due in the next two weeks.')];
      return [h('div', { class: 'dlist' }, d.bills.items.slice(0, 7).map((x) => h('div', { class: 'drow' },
        h('span', null, x.name, h('small', { class: x.overdue ? 'late' : '' }, x.overdue ? `Was due ${shortDate(x.date)}` : shortDate(x.date))),
        h('b', { class: 'num' }, fmt(x.amount))))),
      h('div', { class: 'drows' }, row('Total', fmt(d.bills.total)))];
    },
    budget() {
      const b = d.budget;
      if (!b) return [empty(`${thisMonth} has no plan yet.`), h('a', { class: 'dlink', href: '#/budget' }, 'Plan the month')];
      const pct = b.planned ? Math.min(100, (b.spent / b.planned) * 100) : 0;
      return [
        h('div', { class: 'dbig num' }, fmt(Math.max(0, b.planned - b.spent))),
        h('div', { class: 'dsub' }, `Left of ${fmt(b.planned)} planned to spend`),
        h('div', { class: 'bar' + (b.spent > b.planned ? ' over' : ''), style: { height: '10px', margin: '10px 0 4px' } }, h('i', { style: { width: pct + '%' } })),
        h('div', { class: 'drows' },
          row('Spent', fmt(b.spent)),
          row('Income received', `${fmt(b.received)} of ${fmt(b.plannedIncome)}`),
          b.left ? row('Not yet given a job', fmt(b.left), b.left < 0) : null)
      ];
    },
    payday() {
      const p = d.payday;
      if (!p) return [empty('No paychecks scheduled.'), h('a', { class: 'dlink', href: '#/paycheck' }, 'Set your paydays')];
      return [
        h('div', { class: 'dbig num' }, fmt(p.amount)),
        h('div', { class: 'dsub' }, `${p.name} · ${new Date(p.date + 'T00:00:00').toLocaleDateString(loc, { weekday: 'long', month: 'short', day: 'numeric' })}`),
        h('div', { class: 'drows' },
          row('Bills to pay', fmt(p.pay)),
          row('Spending money', fmt(p.spend)),
          row('Savings', fmt(p.save)),
          p.short ? row('Short by', fmt(p.short), true) : row('Left over', fmt(p.left))),
        h('a', { class: 'dlink', href: '#/paycheck' }, 'See the plan for this check')
      ];
    },
    debt() {
      const x = d.debt;
      if (!x.count && !x.paidYtd) return [empty('No debts. Keep it that way.')];
      return [
        h('div', { class: 'dbig num' }, fmt(x.owed)),
        h('div', { class: 'dsub' }, `Owed across ${x.count} debt${x.count === 1 ? '' : 's'}`),
        h('div', { class: 'drows' }, row(`Paid down in ${d.year}`, fmt(x.paidYtd))),
        h('a', { class: 'dlink', href: '#/debt' }, 'Open Debt')
      ];
    },
    bitcoin() {
      const b = d.bitcoin;
      if (!b.sats) return [empty('No bitcoin recorded.'), h('a', { class: 'dlink', href: '#/bitcoin' }, 'Add your stack')];
      return [
        h('div', { class: 'dbig num' }, `${(b.sats / 1e8).toLocaleString(loc, { maximumFractionDigits: 8 })} BTC`),
        h('div', { class: 'dsub' }, `${b.sats.toLocaleString(loc)} sats`),
        h('div', { class: 'drows' }, row('Worth now', b.hasPrice ? fmt(b.cents) : 'No price yet')),
        h('a', { class: 'dlink', href: '#/bitcoin' }, 'Open Bitcoin')
      ];
    }
  };

  const shown = d.layout.filter((w) => w.on && W[w.id]);
  const grid = h('div', { class: 'dgrid' }, shown.map((w) => h('section', { class: 'card dw' + ((w.wide ?? WIDE_BY_DEFAULT.has(w.id)) ? ' wide' : ''), 'aria-label': LABELS[w.id] },
    h('h3', null, LABELS[w.id]), ...W[w.id]())));

  const head = h('div', { class: 'dhead' },
    h('div', null,
      h('p', { class: 'muted', style: { margin: 0 } }, `${S.meta.settings.householdName || 'Your household'}, by the numbers · ${new Date(d.today + 'T00:00:00').toLocaleDateString(loc, { month: 'long', day: 'numeric', year: 'numeric' })}`)),
    h('button', { class: 'btn', onclick: () => customize(d.layout, ctx) }, icon('gear'), 'Customize'));

  root.append(h('div', { class: 'page' }, head, shown.length ? grid : h('div', { class: 'card empty' }, h('h3', null, 'Every widget is hidden'), 'Choose Customize to bring some back.')));
}

function row(label, value, bad = false) {
  return h('div', { class: 'drow' }, h('span', null, label), h('b', { class: 'num' + (bad ? ' neg' : '') }, value));
}
const empty = (t) => h('p', { class: 'muted dempty' }, t);

/** Show or hide, reorder and resize widgets. Saved to settings. */
function customize(layout, ctx) {
  const list = layout.map((w) => ({ ...w, wide: w.wide ?? WIDE_BY_DEFAULT.has(w.id) }));
  const box = h('div', { class: 'dcust', role: 'list' });
  const paint = () => box.replaceChildren(...list.map((w, i) => h('div', { class: 'dcrow' + (w.on ? '' : ' off'), role: 'listitem' },
    h('label', { class: 'row grow' }, h('input', { type: 'checkbox', checked: w.on, onchange: (e) => { w.on = e.target.checked; paint(); } }), LABELS[w.id]),
    h('button', { type: 'button', class: 'btn ghost sm', 'aria-pressed': w.wide ? 'true' : 'false', title: 'Wide widgets take two columns', onclick: () => { w.wide = !w.wide; paint(); } }, w.wide ? 'Wide' : 'Normal'),
    h('button', { type: 'button', class: 'btn ghost sm', 'aria-label': `Move ${LABELS[w.id]} up`, disabled: i === 0, onclick: () => { list.splice(i - 1, 0, list.splice(i, 1)[0]); paint(); } }, '↑'),
    h('button', { type: 'button', class: 'btn ghost sm', 'aria-label': `Move ${LABELS[w.id]} down`, disabled: i === list.length - 1, onclick: () => { list.splice(i + 1, 0, list.splice(i, 1)[0]); paint(); } }, '↓'))));
  paint();
  const m = modal({
    title: 'Customize dashboard',
    body: [h('p', { class: 'muted', style: { margin: 0, fontSize: '13px' } }, 'Tick the widgets you want, and put the ones you check most at the top.'), box],
    footer: [
      h('button', { class: 'btn ghost', style: { marginRight: 'auto' }, onclick: async () => {
        if (await guard(() => api.put('/settings', { dashboard: null }))) { await loadMeta(); m.close(); toast('Dashboard reset'); ctx.refresh(); }
      } }, 'Reset'),
      h('button', { class: 'btn primary', onclick: async () => {
        if (await guard(() => api.put('/settings', { dashboard: list }))) { await loadMeta(); m.close(); toast('Dashboard saved'); ctx.refresh(); }
      } }, 'Save')
    ]
  });
}
