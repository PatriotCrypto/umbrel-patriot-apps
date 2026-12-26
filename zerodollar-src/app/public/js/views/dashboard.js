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
const IN = 'var(--accent)';
const OUT = '#3b82c4';

const pctText = (v) => (v == null ? '' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v) >= 10 ? Math.round(Math.abs(v)) : Math.abs(v).toFixed(1)}%`);
const share = (v) => (v == null ? '—' : `${v >= 10 || v === 0 ? Math.round(v) : v.toFixed(1)}%`);

/** A change chip. good=true means a rise is good news (income, giving); false means a rise is bad news (spending). */
function change(v, { good = true, vs = 'last year' } = {}) {
  if (v == null) return h('span', { class: 'dchg none' }, `Nothing from ${vs} yet`);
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

  const ofInc = (v) => (v == null ? '' : ` · ${share(v)} of income`);
  const longDay = (dt) => new Date(dt + 'T00:00:00').toLocaleDateString(loc, { weekday: 'short', month: 'short', day: 'numeric' });

  /* Number tiles: all the same size, one figure each. */
  const T = {
    net: () => tile(fmt(d.net.ytd), `Kept so far in ${d.year}${ofInc(d.net.margin)}`, change(d.net.change), `${thisMonth}: ${fmt(d.net.month)}`, d.net.ytd < 0),
    giving: () => tile(fmt(d.giving.ytd), `Given in ${d.year}${ofInc(d.giving.ofIncome)}`, change(d.giving.change), `${thisMonth}: ${fmt(d.giving.month)}`),
    savings: () => tile(fmt(d.savings.ytd), `Set aside in ${d.year}${ofInc(d.savings.ofIncome)}`, change(d.savings.change), `${d.savings.funds} fund${d.savings.funds === 1 ? '' : 's'}`),
    budget: () => d.budget
      ? tile(fmt(Math.max(0, d.budget.planned - d.budget.spent)), `Left of ${fmt(d.budget.planned)} to spend in ${thisMonth}`,
        h('div', { class: 'bar' + (d.budget.spent > d.budget.planned ? ' over' : '') }, h('i', { style: { width: (d.budget.planned ? Math.min(100, (d.budget.spent / d.budget.planned) * 100) : 0) + '%' } })),
        `Spent ${fmt(d.budget.spent)}`)
      : tile('—', `${thisMonth} has no plan yet`, null, h('a', { class: 'dlink', href: '#/budget' }, 'Plan the month')),
    payday: () => d.payday
      ? tile(fmt(d.payday.amount), `${d.payday.name} · ${longDay(d.payday.date)}`, null, d.payday.short ? h('span', { class: 'neg' }, `Short by ${fmt(d.payday.short)}`) : `Left over after the plan: ${fmt(d.payday.left)}`)
      : tile('—', 'No paychecks scheduled', null, h('a', { class: 'dlink', href: '#/paycheck' }, 'Set your paydays')),
    debt: () => tile(fmt(d.debt.owed), d.debt.count ? `Owed across ${d.debt.count} debt${d.debt.count === 1 ? '' : 's'}` : 'No debts', null, `Paid down in ${d.year}: ${fmt(d.debt.paidYtd)}`),
    bitcoin: () => d.bitcoin.sats
      ? tile(`${(d.bitcoin.sats / 1e8).toLocaleString(loc, { maximumFractionDigits: 8 })} BTC`, d.bitcoin.hasPrice ? `Worth ${fmt(d.bitcoin.cents)}` : `${d.bitcoin.sats.toLocaleString(loc)} sats`, null, h('a', { class: 'dlink', href: '#/bitcoin' }, 'Open Bitcoin'))
      : tile('—', 'No bitcoin recorded', null, h('a', { class: 'dlink', href: '#/bitcoin' }, 'Add your stack'))
  };

  /* Panels: charts and lists, two to a row. */
  const P = {
    cashflow() {
      const c = d.cashflow;
      const series = matchMedia('(max-width:820px)').matches ? c.series.slice(-6) : c.series;
      const any = series.some((x) => x.in || x.out);
      return [
        h('div', { class: 'dfigs' },
          figure(`In, ${d.year} so far`, fmt(c.ytd.in)),
          figure(`Out, ${d.year} so far`, fmt(c.ytd.out)),
          figure(`In ${thisMonth}`, fmt(c.month.in), c.change.inVsLastMonth == null ? null : change(c.change.inVsLastMonth, { vs: 'last month' })),
          figure(`Out ${thisMonth}`, fmt(c.month.out), c.change.outVsLastMonth == null ? null : change(c.change.outVsLastMonth, { good: false, vs: 'last month' }))),
        any
          ? [barChart(series.map((x) => ({ label: monthName(x.month), values: [x.in, x.out] })), { colors: [IN, OUT], short, label: 'Money in and out by month', ...(matchMedia('(max-width:820px)').matches ? {} : { width: 900, height: 230 }) }),
            h('div', { class: 'dlegend' }, h('span', null, h('i', { style: { background: IN } }), 'Money in'), h('span', null, h('i', { style: { background: OUT } }), 'Money out'))]
          : empty(`No transactions logged in ${d.year} yet. The chart fills in as you add them.`)
      ];
    },
    balance() {
      const b = d.balance;
      const list = (title, total, lines, none) => h('div', { class: 'dsheet-col' },
        h('h4', null, title, h('b', { class: 'num' }, fmt(total))),
        lines.length ? lines.map((x) => row(x.name, fmt(x.amount))) : h('p', { class: 'muted' }, none));
      return [
        h('div', { class: 'dpanel-head' }, h('div', { class: 'dbig num' + (b.net < 0 ? ' neg' : '') }, fmt(b.net)), b.change == null ? null : change(b.change, { vs: 'a year ago' })),
        h('div', { class: 'dsub' }, 'Net worth: what you own minus what you owe'),
        h('div', { class: 'dsheet' }, list('Assets', b.assets, b.assetLines, 'Nothing yet'), list('Liabilities', b.liabilities, b.liabilityLines, 'Nothing owed')),
        h('a', { class: 'dlink', href: '#/networth' }, 'Open net worth')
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
          h('b', { class: 'num' }, x.ofIncome == null ? fmt(x.amount) : share(x.ofIncome))))))];
    },
    bills() {
      if (!d.bills.items.length) return [empty('No bills due in the next two weeks.')];
      return [h('div', { class: 'dlist' }, d.bills.items.slice(0, 7).map((x) => h('div', { class: 'drow' },
        h('span', null, x.name, h('small', { class: x.overdue ? 'late' : '' }, x.overdue ? `Was due ${shortDate(x.date)}` : shortDate(x.date))),
        h('b', { class: 'num' }, fmt(x.amount))))),
      h('div', { class: 'drows' }, row('Total', fmt(d.bills.total)))];
    }
  };

  const on = d.layout.filter((w) => w.on);
  const tiles = on.filter((w) => T[w.id]);
  // The money in vs money out chart always leads, full width; the rest pair up two to a row.
  const panels = on.filter((w) => P[w.id]).sort((a, b) => (b.id === 'cashflow') - (a.id === 'cashflow'));
  const cols = tiles.length <= 4 ? Math.max(tiles.length, 1) : tiles.length === 6 ? 3 : 4;
  const tileRow = tiles.length ? h('div', { class: 'dtiles', style: { '--cols': cols } }, tiles.map((w) =>
    h('section', { class: 'card dtile', 'aria-label': LABELS[w.id] }, h('h3', null, LABELS[w.id]), ...T[w.id]()))) : null;
  // Full-width: the cash-flow chart, and the last panel when it would sit alone.
  const half = panels.filter((w) => w.id !== 'cashflow');
  const lone = half.length % 2 === 1 ? half[half.length - 1].id : null;
  const panelGrid = panels.length ? h('div', { class: 'dpanels' }, panels.map((w) =>
    h('section', { class: 'card dw' + (w.id === 'cashflow' || w.id === lone ? ' full' : ''), 'aria-label': LABELS[w.id] }, h('h3', null, LABELS[w.id]), ...P[w.id]()))) : null;

  const head = h('div', { class: 'dhead' },
    h('p', { class: 'muted', style: { margin: 0 } }, `${S.meta.settings.householdName || 'Your household'}, by the numbers · ${new Date(d.today + 'T00:00:00').toLocaleDateString(loc, { month: 'long', day: 'numeric', year: 'numeric' })}`),
    h('button', { class: 'btn', onclick: () => customize(d.layout, ctx) }, icon('gear'), 'Customize'));

  root.append(h('div', { class: 'page' }, head, tileRow, panelGrid,
    tiles.length || panels.length ? null : h('div', { class: 'card empty' }, h('h3', null, 'Every widget is hidden'), 'Choose Customize to bring some back.')));
}

/** A number tile: big figure, one line of context, an optional change chip, and a footer line. */
function tile(big, sub, chip, foot, neg = false) {
  return [h('div', { class: 'dbig num' + (neg ? ' neg' : '') }, big), h('div', { class: 'dsub' }, sub), h('div', { class: 'dgrow' }), chip || null, foot ? h('div', { class: 'dfoot' }, foot) : null];
}

function row(label, value, bad = false) {
  return h('div', { class: 'drow' }, h('span', null, label), h('b', { class: 'num' + (bad ? ' neg' : '') }, value));
}
const empty = (t) => h('p', { class: 'muted dempty' }, t);

/** Show or hide and reorder widgets. Number tiles always sit in the top row, charts and lists below. */
function customize(layout, ctx) {
  const list = layout.map((w) => ({ ...w }));
  const box = h('div', { class: 'stack', style: { gap: '14px' } });
  const TILE = ['net', 'giving', 'savings', 'budget', 'payday', 'debt', 'bitcoin'];
  const section = (title, ids) => {
    const items = list.filter((w) => ids(w.id));
    return h('div', null, h('h4', { class: 'dc-title' }, title), h('div', { class: 'dcust', role: 'list' }, items.map((w, i) => h('div', { class: 'dcrow' + (w.on ? '' : ' off'), role: 'listitem' },
      h('label', { class: 'row grow' }, h('input', { type: 'checkbox', checked: w.on, onchange: (e) => { w.on = e.target.checked; paint(); } }), LABELS[w.id]),
      h('button', { type: 'button', class: 'btn ghost sm', 'aria-label': `Move ${LABELS[w.id]} up`, disabled: i === 0, onclick: () => move(w, items[i - 1]) }, '↑'),
      h('button', { type: 'button', class: 'btn ghost sm', 'aria-label': `Move ${LABELS[w.id]} down`, disabled: i === items.length - 1, onclick: () => move(w, items[i + 1]) }, '↓')))));
  };
  const move = (a, b) => { const i = list.indexOf(a), j = list.indexOf(b); [list[i], list[j]] = [list[j], list[i]]; paint(); };
  const paint = () => box.replaceChildren(section('Numbers (top row)', (id) => TILE.includes(id)), section('Charts and lists (money in vs money out always comes first)', (id) => !TILE.includes(id)));
  paint();
  const m = modal({
    title: 'Customize dashboard',
    body: [h('p', { class: 'muted', style: { margin: 0, fontSize: '13px' } }, 'Tick what you want to see and put what you check most first.'), box],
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
