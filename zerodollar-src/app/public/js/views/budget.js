import { h, icon, modal, toast, guard, todayLocal, dayLabel, monthLabel, confirmDialog, calendar } from '../ui.js';
import { PALETTE } from '../charts.js';
import { api } from '../api.js';
import { S, fmt, loadMeta, catName, groupColor } from '../state.js';
import { parseMoney } from '../money.js';
import { openTxEditor } from '../txeditor.js';

const ord = (n) => n + (['th', 'st', 'nd', 'rd'][(n % 100 >> 3 ^ 1 && n % 10) || 0] || 'th');
let editMode = false;

export async function render(root, ctx) {
  const month = S.month;
  let b = await api.get(`/budget/${month}?today=${todayLocal()}`);
  const txs = await api.get(`/transactions?month=${month}&limit=80`);
  const due = await api.get(`/due-week?today=${todayLocal()}`);
  const noHistory = S.meta.counts.transactions === 0 && !b.previousMonth;

  if (!b.initialized) {
    root.append(startCard(b, ctx, noHistory));
    return;
  }

  const refs = new Map();
  const heroEl = h('section', { class: 'card hero', 'aria-live': 'polite' });
  let lastLeft = b.totals.leftToBudget;

  function paint() {
    const t = b.totals;
    const left = t.leftToBudget;
    heroEl.className = 'card hero' + (left === 0 && t.plannedIncome > 0 ? ' zero' : left < 0 ? ' over' : '');
    heroEl.replaceChildren(
      h('div', null,
        h('div', { class: 'lbl' }, left === 0 && t.plannedIncome > 0 ? 'Zero-based ✓' : left < 0 ? 'Over-planned by' : 'Left to budget'),
        h('div', { class: 'big num' }, left === 0 && t.plannedIncome > 0 ? fmt(0) : fmt(Math.abs(left))),
        h('div', { class: 'muted', style: { marginTop: '6px', fontSize: '13.5px' } },
          t.plannedIncome === 0 ? 'Start by planning your income below.' : left === 0 ? 'Every dollar has a job this month.' : left > 0 ? 'Give every remaining dollar a job.' : 'Plan less than you earn, or raise your income.')),
      h('div', { class: 'stats' },
        stat('Income planned', fmt(t.plannedIncome)),
        stat('Spending planned', fmt(t.plannedOut)),
        stat('Received', fmt(t.receivedIncome)),
        stat('Spent', fmt(t.spentOut))));
    for (const g of [b.income, ...b.groups]) {
      if (!g) continue;
      const gr = refs.get('g:' + g.id);
      if (gr) gr.textContent = g.kind === 'income' ? `${fmt(g.spent)} of ${fmt(g.planned)}` : `${fmt(g.spent)} of ${fmt(g.planned)}`;
      const pe = refs.get('p:' + g.id);
      if (pe) {
        const share = t.plannedIncome > 0 ? (g.planned / t.plannedIncome) * 100 : null;
        pe.textContent = share == null ? '' : `${share >= 10 || share === 0 ? Math.round(share) : share.toFixed(1)}% of income`;
        pe.style.display = share == null ? 'none' : '';
      }
      for (const c of g.cats) paintCat(c);
    }
    if (left === 0 && lastLeft !== 0 && t.plannedIncome > 0) toast('Zero! Every dollar is planned.');
    lastLeft = left;
  }

  function paintCat(c) {
    const r = refs.get(c.id);
    if (!r) return;
    const income = c.type === 'income';
    if (document.activeElement !== r.input) r.input.value = c.planned ? S.money.plain(c.planned) : '';
    if (income) {
      r.rem.className = 'rem' + (c.spent >= c.planned && c.planned > 0 ? ' done' : '');
      r.rem.replaceChildren(fmt(c.spent), h('small', null, 'received'));
    } else {
      const over = c.remaining < 0;
      r.rem.className = 'rem' + (over ? ' over' : c.planned > 0 && c.remaining === 0 ? ' done' : '');
      r.rem.replaceChildren(fmt(Math.abs(c.remaining)), h('small', null, over ? 'over' : 'left'));
    }
    const pct = c.planned > 0 ? Math.min(100, Math.round((c.spent / c.planned) * 100)) : c.spent > 0 ? 100 : 0;
    r.bar.style.width = pct + '%';
    r.barWrap.classList.toggle('over', !income && c.remaining < 0);
    if (r.sub) {
      r.sub.textContent = c.type === 'fund' ? `Balance ${fmt(c.balance)}${c.target ? ' of ' + fmt(c.target) : ''}` : c.debt ? `Owe ${fmt(c.debt.balance)}` : '';
    }
  }

  async function setPlanned(c, input) {
    const raw = input.value.trim();
    const cents = raw === '' ? 0 : parseMoney(raw);
    if (cents == null || cents < 0) {
      toast('Enter a dollar amount', true);
      input.value = c.planned ? S.money.plain(c.planned) : '';
      return;
    }
    if (cents === c.planned) return input.value = cents ? S.money.plain(cents) : '';
    const res = await guard(() => api.put(`/budget/${month}/planned`, { catId: c.id, amount: cents }));
    if (res) {
      b = { ...b, ...res, bills: b.bills };
      paint();
      input.value = cents ? S.money.plain(cents) : '';
    }
  }

  function catRow(c, list) {
    const income = c.type === 'income';
    const input = h('input', { class: 'plan num', inputMode: 'decimal', 'aria-label': `${c.name} planned`, placeholder: '0.00',
      onfocus: (e) => e.target.select(),
      onchange: () => setPlanned(c, input),
      onkeydown: (e) => { if (e.key === 'Enter') input.blur(); } });
    const bar = h('i');
    const barWrap = h('div', { class: 'bar' }, bar);
    const sub = !income && (c.type === 'fund' || c.debt) ? h('span', { class: 'muted', style: { fontSize: '12px' } }) : null;
    const rem = h('div', { class: 'rem num' });
    refs.set(c.id, { input, bar, barWrap, rem, sub });
    const nameBtn = h('button', { class: 'nm', title: 'Edit this item', onclick: () => editCategory(c, ctx) },
      c.name,
      scheduleLabel(S.catMap.get(c.id) || c) ? h('span', { class: 'pill', title: income ? 'When you get paid' : 'When it is due' }, scheduleLabel(S.catMap.get(c.id) || c)) : null,
      c.type === 'fund' ? h('span', { class: 'pill good' }, 'Fund') : null);
    return h('div', { class: 'cat' },
      h('div', { class: 'name' }, h('div', { class: 'row', style: { gap: '8px' } }, nameBtn, editMode ? mover(c.id, list) : null), income ? null : barWrap, sub),
      input, rem);
  }

  function groupCard(g) {
    const totalEl = h('span', { class: 'tot num' });
    refs.set('g:' + g.id, totalEl);
    const isIncome = g.kind === 'income';
    const pctEl = isIncome ? null : h('span', { class: 'gpct num', title: 'Share of this month’s planned income' });
    if (pctEl) refs.set('p:' + g.id, pctEl);
    const card = h('section', { class: 'card group' + (editMode ? ' editing' : '') },
      h('header', { style: { '--gc': groupColor(g.id) } },
        h('h3', null, g.name),
        pctEl,
        totalEl,
        editMode && !isIncome ? groupMover(g) : null,
        h('button', { class: 'btn ghost sm', 'aria-label': `Edit ${g.name}`, title: 'Edit group', onclick: () => renameGroup(g, ctx) }, icon('edit'))),
      isIncome ? null : h('div', { class: 'cat head' }, h('span', null, 'Category'), h('span', null, 'Planned'), h('span', null, 'Left')),
      isIncome ? h('div', { class: 'cat head' }, h('span', null, 'Income'), h('span', null, 'Expected'), h('span', null, 'Received')) : null,
      g.cats.map((c) => catRow(c, g.cats)),
      !g.cats.length ? h('div', { class: 'muted', style: { padding: '14px 18px' } }, 'No categories yet.') : null,
      addInline(g, ctx));
    return card;
  }

  const mover = (id, list) => {
    const i = list.findIndex((x) => x.id === id);
    const go = async (n) => {
      const ids = list.map((x) => x.id);
      [ids[i], ids[i + n]] = [ids[i + n], ids[i]];
      if (await guard(() => api.put('/categories-order', { ids }))) { await loadMeta(); ctx.refresh(); }
    };
    return h('span', { class: 'reorder' },
      h('button', { disabled: i <= 0, 'aria-label': 'Move up', onclick: () => go(-1) }, icon('up')),
      h('button', { disabled: i >= list.length - 1, 'aria-label': 'Move down', onclick: () => go(1) }, icon('down')));
  };
  const groupMover = (g) => {
    const ids = b.groups.map((x) => x.id);
    const i = ids.indexOf(g.id);
    const go = async (n) => {
      [ids[i], ids[i + n]] = [ids[i + n], ids[i]];
      if (await guard(() => api.put('/groups-order', { ids }))) { await loadMeta(); ctx.refresh(); }
    };
    return h('span', { class: 'reorder' },
      h('button', { disabled: i <= 0, 'aria-label': 'Move group up', onclick: () => go(-1) }, icon('up')),
      h('button', { disabled: i >= ids.length - 1, 'aria-label': 'Move group down', onclick: () => go(1) }, icon('down')));
  };

  const left = h('div', { class: 'stack', style: { gap: '18px' } });
  left.append(heroEl);
  if (noHistory || !b.income.cats.some((c) => c.planned)) {
    left.append(h('div', { class: 'card pad row wrap' }, h('div', { style: { flex: 1, minWidth: '220px' } }, h('b', null, 'Welcome to ZeroDollar'),
      h('div', { class: 'muted' }, 'Type your expected paychecks in the Income box, then plan each category until “Left to budget” reaches zero. Click an item’s name to rename it, set its due date, or remove it.'))));
  }
  left.append(groupCard(b.income), ...b.groups.map(groupCard),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => addGroup(ctx) }, icon('plus'), 'Add group'),
      h('button', { class: 'btn ghost', onclick: () => { editMode = !editMode; ctx.refresh(); } }, icon('edit'), editMode ? 'Done reordering' : 'Reorder'),
      h('button', { class: 'btn ghost', style: { marginLeft: 'auto', color: 'var(--bad)' }, onclick: () => deleteMonthDialog(ctx) }, icon('trash'), `Delete ${monthLabel(S.month, S.meta.settings.locale)}`)));

  // right column: this month's transactions + bills
  const newOnes = txs.transactions.filter((t) => t.type !== 'transfer' && !t.catId && !t.splits?.length);
  const side = h('aside', { class: 'side-panel' });
  side.append(h('section', { class: 'card' },
    h('header', { class: 'row between', style: { padding: '14px 16px 10px' } }, h('h3', { style: { fontSize: '15px' } }, 'Transactions'),
      h('button', { class: 'btn sm primary', onclick: () => openTxEditor({ onSaved: ctx.refresh }) }, icon('plus'), 'Add')),
    newOnes.length ? h('div', { class: 'day', style: { color: 'var(--warn)' } }, `New · ${newOnes.length} to categorize`) : null,
    newOnes.map((t) => miniTx(t, ctx)),
    txs.transactions.length === newOnes.length ? null : h('div', { class: 'day' }, 'Categorized'),
    txs.transactions.filter((t) => !newOnes.includes(t)).slice(0, 25).map((t) => miniTx(t, ctx)),
    !txs.transactions.length ? h('div', { class: 'empty' }, h('h3', null, 'Nothing spent yet'), 'Press + to log your first purchase.') : null));
  side.append(dueWeekCard(due));
  if (b.bills?.length) {
    side.append(h('section', { class: 'card' },
      h('header', { style: { padding: '14px 16px 6px' } }, h('h3', { style: { fontSize: '15px' } }, 'Bills this month')),
      b.bills.map((bill) => h('div', { class: 'txmini', style: { cursor: 'default' } },
        h('div', { class: 'who' }, h('b', null, bill.name), h('span', null, `Due ${ord(+bill.due.slice(8))}`)),
        bill.settled ? h('span', { class: 'pill good' }, 'Paid') : h('span', { class: 'amt num' }, fmt(bill.amount))))));
  }

  root.append(h('div', { class: 'budget' }, left, side));
  paint();
}

function dueWeekCard(due) {
  const short = (d) => dayLabel(d, S.meta.settings.locale);
  return h('section', { class: 'card due-week' },
    h('header', { class: 'row between', style: { padding: '14px 16px 6px' } },
      h('h3', { style: { fontSize: '15px' } }, 'Due this week'),
      due.items.length ? h('span', { class: 'muted num', style: { fontSize: '13px' } }, fmt(due.total)) : null),
    due.items.length
      ? due.items.map((i) => h('div', { class: 'txmini', style: { cursor: 'default' } },
          h('div', { class: 'who' }, h('b', null, i.name), h('span', { style: i.overdue ? { color: 'var(--bad)' } : null }, i.overdue ? `Overdue · was due ${short(i.date)}` : short(i.date))),
          h('span', { class: 'amt num' }, fmt(i.amount))))
      : h('div', { class: 'muted', style: { padding: '4px 16px 16px', fontSize: '13.5px' } }, 'Nothing due in the next 7 days. Set due days on your bills (Edit) and they will show up here.'));
}

const stat = (label, value) => h('div', null, h('b', { class: 'num' }, value), h('span', null, label));

function miniTx(t, ctx) {
  const cat = t.splits?.length ? 'Split' : t.type === 'transfer' ? 'Transfer' : catName(t.catId);
  return h('div', { class: 'txmini', tabIndex: 0, role: 'button', onclick: () => openTxEditor({ tx: t, onSaved: ctx.refresh }), onkeydown: (e) => e.key === 'Enter' && openTxEditor({ tx: t, onSaved: ctx.refresh }) },
    h('div', { class: 'who' }, h('b', null, t.payee || (t.type === 'transfer' ? 'Transfer' : 'No payee')), h('span', null, `${dayLabel(t.date, S.meta.settings.locale)} · `, cat || h('span', { style: { color: 'var(--warn)' } }, 'Uncategorized'))),
    h('span', { class: 'amt num' + (t.type === 'income' ? ' in' : '') }, (t.type === 'income' ? '+' : '') + fmt(t.amount)));
}

function startCard(b, ctx, first) {
  const m = monthLabel(S.month, S.meta.settings.locale);
  const go = (mode) => guard(async () => { await api.post(`/budget/${S.month}/init`, { mode }); ctx.refresh(); });
  return h('div', { class: 'card empty', style: { maxWidth: '620px', margin: '40px auto' } },
    h('h3', { style: { fontSize: '22px' } }, `Plan ${m}`),
    h('p', null, first ? 'Your starter categories are ready. Begin with a blank plan, then enter your income and give every dollar a job.' : 'Every month gets its own plan. Copy last month to save time, or start fresh.'),
    h('div', { class: 'row', style: { justifyContent: 'center' } },
      b.previousMonth ? h('button', { class: 'btn primary', onclick: () => go('previous') }, `Copy ${monthLabel(b.previousMonth, S.meta.settings.locale)}`) : null,
      h('button', { class: b.previousMonth ? 'btn' : 'btn primary', onclick: () => go('blank') }, 'Start from scratch'),
      h('a', { class: 'btn', href: '#/settings' }, icon('upload'), 'Import from EveryDollar')),
    b.monthTxCount ? h('p', { class: 'muted', style: { marginTop: '16px', fontSize: '13px' } }, `${b.monthTxCount} transaction${b.monthTxCount === 1 ? ' is' : 's are'} dated in ${m}. `,
      h('button', { class: 'linkbtn', onclick: () => deleteMonthDialog(ctx) }, 'Delete them')) : null);
}

/** Delete the shown month's plan, and optionally its transactions. */
async function deleteMonthDialog(ctx) {
  const month = S.month;
  const label = monthLabel(month, S.meta.settings.locale);
  const p = await api.get(`/budget/${month}/delete`);
  const withTx = h('input', { type: 'checkbox', id: 'del-tx', checked: p.transactions > 0 });
  const typed = h('input', { placeholder: label, 'aria-label': `Type ${label} to confirm`, autocomplete: 'off' });
  const go = h('button', { class: 'btn primary danger', disabled: true }, `Delete ${label}`);
  typed.addEventListener('input', () => { go.disabled = typed.value.trim().toLowerCase() !== label.toLowerCase(); });
  const m = modal({
    title: `Delete ${label}?`,
    body: [
      h('p', { style: { margin: 0 } }, p.hasPlan ? `This removes ${label}’s plan: planned amounts, paycheck dates, one-month due-date changes and the month’s note. Your groups, categories, pay schedules and other months stay as they are.` : `${label} has no plan.`),
      p.transactions ? h('label', { class: 'row', for: 'del-tx', style: { alignItems: 'flex-start', gap: '10px' } }, withTx,
        h('span', null, h('b', null, `Also delete ${p.transactions} transaction${p.transactions === 1 ? '' : 's'} dated in ${label}`),
          h('span', { class: 'muted', style: { display: 'block', fontSize: '13px' } },
            `Account balances will then start from each account’s opening balance, so set those to what the bank showed when you start fresh (Settings, Accounts).${p.reconciled ? ` ${p.reconciled} of these were reconciled.` : ''}${p.statements ? ` ${p.statements} bank statement${p.statements === 1 ? '' : 's'} ending in ${label} will be removed too.` : ''}`))) : null,
      h('p', { class: 'muted', style: { margin: 0, fontSize: '13px' } }, 'This can’t be undone. If you might want it back, download a backup first (Settings, Your data).'),
      h('label', { class: 'f' }, `Type ${label} to confirm`, typed)
    ],
    footer: [h('a', { class: 'btn ghost', href: '/api/export', download: '', style: { marginRight: 'auto' } }, 'Download backup'), h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'), go]
  });
  go.onclick = async () => {
    const r = await guard(() => api.del(`/budget/${month}`, { confirm: month, transactions: withTx.checked }));
    if (!r) return;
    m.close();
    toast(`${label} deleted${r.deletedTransactions ? `, with ${r.deletedTransactions} transaction${r.deletedTransactions === 1 ? '' : 's'}` : ''}`);
    await loadMeta();
    ctx.refresh();
  };
  typed.focus();
}

function addInline(g, ctx) {
  const input = h('input', { placeholder: g.kind === 'income' ? 'Add income source…' : 'Add category…', maxLength: 40, 'aria-label': 'New category name' });
  const add = async () => {
    const name = input.value.trim();
    if (!name) return;
    const r = await guard(() => api.post('/categories', { groupId: g.id, name }));
    if (r) { await loadMeta(); ctx.refresh(); }
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  return h('div', { class: 'add-inline' }, input, h('button', { class: 'btn sm', onclick: add }, icon('plus'), 'Add'));
}

function addGroup(ctx) {
  const name = h('input', { placeholder: 'e.g. Pets', maxLength: 40, autofocus: true });
  const m = modal({ title: 'New group', body: h('label', { class: 'f' }, 'Group name', name), footer: h('button', { class: 'btn primary', onclick: save }, 'Create') });
  name.addEventListener('keydown', (e) => e.key === 'Enter' && save());
  async function save() {
    if (!name.value.trim()) return;
    if (await guard(() => api.post('/groups', { name: name.value }))) { await loadMeta(); m.close(); ctx.refresh(); }
  }
}

function renameGroup(g, ctx) {
  const name = h('input', { value: g.name, maxLength: 40 });
  const full = S.meta.groups.find((x) => x.id === g.id) || g;
  let color = full.color || null;
  const sw = h('div', { class: 'swatches', role: 'group', 'aria-label': 'Group color' });
  const paintSw = () => sw.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.c || '') === (color || '') ? 'true' : 'false'));
  sw.append(h('button', { type: 'button', class: 'none', 'data-c': '', title: 'Automatic', onclick: () => { color = null; paintSw(); } }, 'Auto'),
    ...PALETTE.map((c) => h('button', { type: 'button', 'data-c': c, title: c, 'aria-label': 'Color ' + c, style: { background: c }, onclick: () => { color = c; paintSw(); } })));
  paintSw();
  const m = modal({
    title: 'Edit group', body: [h('label', { class: 'f' }, 'Name', name), h('div', { class: 'f' }, 'Color (also used on the Insights page)', sw)],
    footer: [
      g.kind === 'income' ? null : h('button', { class: 'btn danger', style: { marginRight: 'auto' }, onclick: async () => {
        if (!(await confirmDialog(`Remove the “${g.name}” group? It must be empty.`, { ok: 'Remove', danger: true }))) return;
        if (await guard(() => api.del('/groups/' + g.id))) { await loadMeta(); m.close(); ctx.refresh(); }
      } }, 'Remove group'),
      h('button', { class: 'btn primary', onclick: async () => { if (await guard(() => api.patch('/groups/' + g.id, { name: name.value, color }))) { await loadMeta(); m.close(); ctx.refresh(); } } }, 'Save')]
  });
}

const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const wdShort = (n) => WD[n].slice(0, 3);
const weeksApart = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 604800000);

/** Pill text for an item's schedule, e.g. "Every Fri", "Due 10th", "Paid 1st, 15th". */
export function scheduleLabel(c) {
  if (c.paySchedule) return `Paid ${c.paySchedule.every === 2 ? 'every other' : 'every'} ${wdShort(c.paySchedule.weekday)}`;
  if (c.payDays?.length) return `Paid ${c.payDays.map(ord).join(', ')}`;
  if (c.billSchedule) return `${c.billSchedule.every === 2 ? 'Every other' : 'Every'} ${wdShort(c.billSchedule.weekday)}`;
  if (c.dueDay) return `Due ${ord(c.dueDay)}`;
  return null;
}

/**
 * How often an income arrives or a bill is due, picked on a real calendar.
 * kind 'pay': every week / every 2 weeks / days of the month. kind 'bill': monthly / weekly / every 2 weeks / no date.
 */
function scheduleEditor(kind, full, planned) {
  const pay = kind === 'pay';
  const sch = pay ? full.paySchedule : full.billSchedule;
  let mode = sch ? (sch.every === 2 ? '2week' : 'week') : pay ? (full.payDays?.length ? 'days' : 'week') : full.dueDay ? 'month' : 'none';
  let weekday = sch?.weekday ?? 5;
  let anchor = sch?.anchor || null;
  const days = new Set(full.payDays || []);
  let dueDay = full.dueDay || null;
  const amt = h('input', { inputMode: 'decimal', placeholder: 'Optional', value: pay && full.paySchedule?.amount ? S.money.plain(full.paySchedule.amount) : '' });
  const note = h('div', { class: 'muted', style: { fontSize: '13px' }, 'aria-live': 'polite' });
  const modes = pay ? [['week', 'Every week'], ['2week', 'Every 2 weeks'], ['days', 'Days of the month']]
    : [['month', 'Monthly'], ['week', 'Every week'], ['2week', 'Every 2 weeks'], ['none', 'No due date']];
  const seg = h('div', { class: 'tabs seg-sm', role: 'radiogroup', 'aria-label': pay ? 'How often you are paid' : 'How often it is due' });
  const amtWrap = h('label', { class: 'f' }, 'Amount of each check (take-home)', amt);
  const cal = calendar({
    month: S.month, locale: S.meta.settings.locale, label: pay ? 'Paydays' : 'Due dates',
    isOn: (d) => {
      const day = Number(d.slice(8));
      const wd = new Date(d + 'T00:00:00Z').getUTCDay();
      if (mode === 'days') return days.has(day);
      if (mode === 'month') return day === dueDay || (dueDay > 28 && day === new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate() && dueDay > day);
      if (mode === 'week') return wd === weekday;
      if (mode === '2week') return wd === weekday && anchor && weeksApart(anchor, d) % 2 === 0;
      return false;
    },
    onPick: (d) => {
      const day = Number(d.slice(8));
      if (mode === 'days') days.has(day) ? days.delete(day) : days.add(day);
      else if (mode === 'month') dueDay = dueDay === day ? null : day;
      else if (mode === 'week' || mode === '2week') { weekday = new Date(d + 'T00:00:00Z').getUTCDay(); anchor = d; }
      paint();
    }
  });
  function paint() {
    seg.replaceChildren(...modes.map(([k, l]) => h('button', { type: 'button', role: 'radio', 'aria-checked': k === mode ? 'true' : 'false', class: k === mode ? 'on' : '',
      onclick: () => { mode = k; if (k === '2week' && !anchor) anchor = nextWeekday(weekday); paint(); cal.refresh(); } }, l)));
    cal.el.style.display = mode === 'none' ? 'none' : '';
    amtWrap.style.display = pay && mode !== 'days' ? '' : 'none';
    const n = mode === 'week' || mode === '2week' ? countIn(S.month) : 0;
    let t = '';
    if (mode === 'week') t = `Every ${WD[weekday]}. Tap any day on the calendar to change the weekday.`;
    else if (mode === '2week') t = `Every other ${WD[weekday]}${anchor ? `, including ${new Date(anchor + 'T00:00:00').toLocaleDateString(S.meta.settings.locale, { month: 'short', day: 'numeric' })}` : ''}. Tap a date you ${pay ? 'get paid' : 'pay it'} to set the pattern.`;
    else if (mode === 'days') t = days.size ? `Paid on the ${[...days].sort((a, b) => a - b).map(ord).join(', ')} of each month. Tap days to add or remove them.` : 'Tap each day of the month you get paid.';
    else if (mode === 'month') t = dueDay ? `Due on the ${ord(dueDay)} of every month.` : 'Tap the day it is due.';
    else t = pay ? '' : 'No due date: Paycheck Planning treats it as spending money, split across your checks.';
    if (!pay && n && planned) t += ` ${fmt(planned)} planned this month is ${fmt(Math.floor(planned / n))} each time (${n} this month).`;
    note.textContent = t;
  }
  const countIn = (m) => {
    const [y, mo] = m.split('-').map(Number);
    const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    let n = 0;
    for (let d = 1; d <= last; d++) {
      const date = `${m}-${String(d).padStart(2, '0')}`;
      if (new Date(date + 'T00:00:00Z').getUTCDay() !== weekday) continue;
      if (mode === '2week' && !(anchor && weeksApart(anchor, date) % 2 === 0)) continue;
      n++;
    }
    return n;
  };
  const nextWeekday = (wd) => {
    const d = new Date(todayLocal() + 'T00:00:00Z');
    while (d.getUTCDay() !== wd) d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  };
  paint();
  return {
    el: h('div', { class: 'stack', style: { gap: '10px' } }, h('div', { class: 'f' }, pay ? 'How often you get paid' : 'When it is due', seg), cal.el, note, pay ? amtWrap : null),
    body() {
      if (pay) {
        if (mode === 'days') return { payDays: [...days].sort((a, b) => a - b), paySchedule: null };
        const a = amt.value.trim() ? parseMoney(amt.value) : 0;
        if (a == null || a < 0) throw new Error('Enter the amount of one paycheck, or leave it blank');
        return { paySchedule: { every: mode === '2week' ? 2 : 1, weekday, anchor: mode === '2week' ? anchor : undefined, amount: a || undefined } };
      }
      if (mode === 'month') return { dueDay, billSchedule: null };
      if (mode === 'none') return { dueDay: null, billSchedule: null };
      return { billSchedule: { every: mode === '2week' ? 2 : 1, weekday, anchor: mode === '2week' ? anchor : undefined } };
    }
  };
}

export function editCategory(c, ctx) {
  const full = S.catMap.get(c.id) || c;
  const name = h('input', { value: full.name, maxLength: 40 });
  const groups = S.meta.groups.filter((g) => !g.archived && (g.kind === 'income') === (full.type === 'income'));
  const group = h('select', null, groups.map((g) => h('option', { value: g.id }, g.name)));
  group.value = full.groupId;
  const kind = h('select', null, h('option', { value: 'expense' }, 'Regular (resets monthly)'), h('option', { value: 'fund' }, 'Fund (balance carries over)'));
  kind.value = full.type === 'fund' ? 'fund' : 'expense';
  const target = h('input', { inputMode: 'decimal', placeholder: 'Optional goal', value: full.target ? S.money.plain(full.target) : '' });
  const start = h('input', { inputMode: 'decimal', placeholder: '0.00', value: full.fundStart ? S.money.plain(full.fundStart) : '' });
  const fundBox = h('div', { class: 'grid2' }, h('label', { class: 'f' }, 'Goal amount', target), h('label', { class: 'f' }, 'Balance when you started', start));
  const sync = () => (fundBox.style.display = kind.value === 'fund' ? '' : 'none');
  kind.addEventListener('change', sync);
  sync();
  const income = full.type === 'income';
  const debt = full.type === 'debt';
  const locked = income || debt;
  const when = scheduleEditor(income ? 'pay' : 'bill', full, c.planned || 0);
  const m = modal({
    title: income ? 'Edit income' : 'Edit category',
    body: [
      h('label', { class: 'f' }, 'Name', name),
      income ? null : h('label', { class: 'f' }, 'Group', group),
      when.el,
      debt ? h('p', { class: 'muted', style: { margin: 0, fontSize: '13px' } }, h('a', { href: '#/debt', onclick: () => m.close() }, 'Balance, interest rate and minimum payment are on the Debt page.')) : null,
      locked ? null : h('label', { class: 'f' }, 'Type', kind),
      locked ? null : fundBox
    ],
    footer: [
      debt ? null : h('button', { class: 'btn danger', style: { marginRight: 'auto' }, onclick: async () => {
        if (!(await confirmDialog(`Remove “${full.name}”? If it has history it is hidden instead of deleted.`, { ok: 'Remove', danger: true }))) return;
        if (await guard(() => api.del('/categories/' + full.id))) { await loadMeta(); m.close(); ctx.refresh(); }
      } }, 'Remove'),
      h('button', { class: 'btn primary', onclick: async () => {
        let sched;
        try { sched = when.body(); } catch (e) { return toast(e.message, true); }
        const body = { name: name.value, ...sched };
        if (!income) body.groupId = group.value;
        if (!locked) {
          body.type = kind.value;
          if (kind.value === 'fund') {
            body.target = parseMoney(target.value) || 0;
            body.fundStart = parseMoney(start.value) || 0;
          }
        }
        if (await guard(() => api.patch('/categories/' + full.id, body))) { await loadMeta(); m.close(); ctx.refresh(); }
      } }, 'Save')
    ]
  });
}
