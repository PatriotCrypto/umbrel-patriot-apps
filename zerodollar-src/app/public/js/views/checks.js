import { h, icon, modal, guard, toast, todayLocal } from '../ui.js';
import { api } from '../api.js';
import { S, fmt, loadMeta } from '../state.js';
import { parseMoney } from '../money.js';

/* "This paycheck": what to do with each check, one check at a time. */

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const loc = () => S.meta.settings.locale;
const longDate = (d) => new Date(d + 'T00:00:00').toLocaleDateString(loc(), { weekday: 'long', month: 'long', day: 'numeric' });
const short = (d) => new Date(d + 'T00:00:00').toLocaleDateString(loc(), { weekday: 'short', month: 'short', day: 'numeric' });
let picked = null; // key of the check being looked at

export async function renderChecks(root, ctx) {
  const today = todayLocal();
  const p = await api.get(`/paychecks?today=${today}`);
  const incomes = S.meta.categories.filter((c) => c.type === 'income' && !c.archived);
  const scheduled = incomes.filter((c) => c.paySchedule);

  if (p.needsSetup || !p.checks.length) {
    root.append(setupCard(incomes, ctx, true));
    return;
  }
  let i = p.checks.findIndex((c) => c.key === picked);
  if (i < 0) i = 0;
  const c = p.checks[i];
  picked = c.key;

  const strip = h('div', { class: 'ck-strip', role: 'tablist', 'aria-label': 'Paychecks' },
    p.checks.map((x, j) => h('button', { role: 'tab', 'aria-selected': j === i ? 'true' : 'false', class: j === i ? 'on' : '', onclick: () => { picked = x.key; ctx.refresh(); } },
      h('span', null, j === 0 ? 'This check' : j === 1 ? 'Next check' : short(x.date)),
      h('b', { class: 'num' }, fmt(x.amount)),
      x.short ? h('i', { class: 'ck-flag', 'aria-label': 'Short' }, '!') : null)));

  const detail = checkCard(c, p, ctx, i);
  const side = h('aside', { class: 'stack' },
    howCard(),
    h('section', { class: 'card pad stack' },
      h('h3', { style: { fontSize: '15px' } }, 'How you get paid'),
      scheduled.length ? scheduled.map((x) => h('div', null, h('b', null, x.name), h('div', { class: 'muted', style: { fontSize: '13px' } }, describe(x.paySchedule))))
        : h('div', { class: 'muted', style: { fontSize: '13px' } }, 'Using the pay days or paycheck dates you set for each month.'),
      h('div', null, h('button', { class: 'btn sm', onclick: () => openSetup(incomes, ctx) }, icon('edit'), 'Change pay schedule'))),
    p.estimatedMonths?.length ? h('section', { class: 'card pad muted', style: { fontSize: '13px' } },
      `Checks in ${p.estimatedMonths.map((m) => new Date(m + '-01T00:00:00').toLocaleDateString(loc(), { month: 'long' })).join(' and ')} use your latest budget as a guess until you plan ${p.estimatedMonths.length > 1 ? 'those months' : 'that month'}.`) : null);
  root.append(strip, h('div', { class: 'pc' }, detail, side));
}

function describe(s) {
  return `${s.every === 2 ? 'Every other' : 'Every'} ${DAYS[s.weekday]}${s.amount ? `, ${fmt(s.amount)} each` : ''}`;
}

function checkCard(c, p, ctx, i) {
  const t = c.totals;
  const done = new Set(c.done);
  const tick = (item, label) => {
    const box = h('input', { type: 'checkbox', checked: done.has(item), 'aria-label': `Done: ${label}`,
      onchange: async () => {
        const row = box.closest('.ck-row');
        row?.classList.toggle('done', box.checked);
        const r = await guard(() => api.put('/paychecks/done', { check: c.key, item, done: box.checked, today: todayLocal() }));
        if (!r) { box.checked = !box.checked; row?.classList.toggle('done', box.checked); }
      } });
    return box;
  };
  const row = (item, title, sub, amount, extra) => h('label', { class: 'ck-row' + (done.has(item) ? ' done' : '') },
    tick(item, title), h('div', { class: 'nm' }, h('b', null, title), sub ? h('span', null, sub) : null, extra || null), h('div', { class: 'num amt' }, fmt(amount)));

  const until = c.nextDate ? `before your next check on ${short(c.nextDate)}` : 'before your next check';
  const parts = [
    ['pay', 'Pay bills', t.pay], ['save', 'Set aside', t.save], ['spend', 'Spending money', t.spend], ['savings', 'Savings', t.savings], ['left', 'Left over', c.left]
  ].filter((x) => x[2] > 0);

  const sections = [];
  if (c.short) {
    sections.push(h('div', { class: 'ck-alert', role: 'alert' }, icon('warn'),
      h('div', null, h('b', null, `This check is ${fmt(c.short)} short.`),
        h('div', null, 'Bills are covered first, so the shortfall is in spending or savings below, or in a bill marked short. Move a due date, trim spending, or keep a buffer in checking.'))));
  }
  if (c.pay.length) {
    sections.push(h('section', { class: 'ck-sec' }, h('h4', null, h('span', { class: 'ck-num' }, '1'), 'Pay these bills', h('small', null, until)),
      c.pay.map((b) => row(`pay:${b.key}`, b.name,
        `Due ${short(b.due)}`,
        b.amount,
        h('span', { class: 'ck-tags' },
          b.overdue ? h('i', { class: 'pill warn' }, 'Due date passed') : null,
          b.fromSaved ? h('i', { class: 'pill' }, b.fromThis ? `${fmt(b.fromThis)} from this check + ${fmt(b.fromSaved)} you set aside` : `Use the ${fmt(b.fromSaved)} you set aside`) : null,
          b.short ? h('i', { class: 'pill bad' }, `${fmt(b.short)} short`) : null,
          b.estimated ? h('i', { class: 'pill' }, 'Estimate') : null)))));
  }
  if (c.save.length) {
    sections.push(h('section', { class: 'ck-sec' }, h('h4', null, h('span', { class: 'ck-num' }, String(sections.filter((s) => s.classList?.contains('ck-sec')).length + 1)), 'Set this aside', h('small', null, 'toward bills a later check pays')),
      c.save.map((b) => row(`save:${b.key}`, b.name, `Due ${short(b.due)} · ${fmt(b.total)} total`, b.amount, b.estimated ? h('span', { class: 'ck-tags' }, h('i', { class: 'pill' }, 'Estimate')) : null)),
      h('p', { class: 'muted ck-tip' }, 'Leave it in checking, or move it to savings and bring it back when the bill is due.')));
  }
  if (c.spend.length) {
    const n = sections.filter((s) => s.classList?.contains('ck-sec')).length + 1;
    sections.push(h('section', { class: 'ck-sec' }, h('h4', null, h('span', { class: 'ck-num' }, String(n)), 'Spending money', h('small', null, until)),
      c.spend.filter((x) => x.amount).map((x) => row(`spend:${x.catId}`, x.name, x.covered < x.amount ? `${fmt(x.amount - x.covered)} of the ${fmt(x.amount)} plan isn’t covered` : null, x.covered))));
  }
  if (c.savings.length) {
    const n = sections.filter((s) => s.classList?.contains('ck-sec')).length + 1;
    sections.push(h('section', { class: 'ck-sec' }, h('h4', null, h('span', { class: 'ck-num' }, String(n)), 'Move to savings'),
      c.savings.filter((x) => x.amount).map((x) => row(`savings:${x.catId}`, x.name, x.covered < x.amount ? `${fmt(x.amount - x.covered)} of the ${fmt(x.amount)} plan isn’t covered` : null, x.covered))));
  }
  if (c.earlier?.length) {
    sections.push(h('details', { class: 'ck-sec ck-earlier' },
      h('summary', null, h('b', null, `Earlier this month: ${c.earlier.length} bill${c.earlier.length === 1 ? '' : 's'} not marked paid`), h('small', { class: 'muted' }, ' Not counted against this check')),
      h('p', { class: 'muted ck-tip' }, 'If you paid these, tick them off or log the payment under Transactions. If one is still unpaid, pay it from this check before anything else.'),
      c.earlier.map((b) => row(`earlier:${b.key}`, b.name, `Was due ${short(b.due)}`, b.amount))));
  }
  sections.push(h('section', { class: 'ck-left' + (c.left ? '' : ' zero') },
    h('div', null, h('b', null, c.left ? `${fmt(c.left)} left over` : 'Every dollar of this check has a job'),
      h('span', null, c.left ? 'Not planned yet. Give it a job on the Budget page, like extra on a debt or your emergency fund.' : 'Nice. Nothing left to decide.')),
    c.left ? h('a', { class: 'btn sm', href: '#/budget' }, 'Go to Budget') : icon('check')));

  return h('section', { class: 'card ck' },
    h('header', { class: 'ck-head' },
      h('div', null, h('div', { class: 'muted ck-when' }, i === 0 ? 'This paycheck' : 'Coming up', c.estimated ? ' · estimate' : ''), h('h2', null, longDate(c.date)), h('div', { class: 'muted' }, c.parts?.length > 1 ? c.parts.map((x) => `${x.name} ${fmt(x.amount)}`).join(' + ') : c.name)),
      h('div', { class: 'ck-amt num' }, fmt(c.amount))),
    h('div', { class: 'ck-bar', role: 'img', 'aria-label': parts.map(([, l, v]) => `${l} ${fmt(v)}`).join(', ') },
      parts.map(([k, , v]) => { const s = h('i', { class: 'k-' + k }); s.style.flexGrow = String(v); return s; })),
    h('div', { class: 'ck-legend' }, parts.map(([k, l, v]) => h('span', null, h('i', { class: 'k-' + k }), l, h('b', { class: 'num' }, fmt(v))))),
    sections);
}

function howCard() {
  return h('section', { class: 'card pad stack', style: { fontSize: '13.5px' } },
    h('h3', { style: { fontSize: '15px' } }, 'How this works'),
    h('div', { class: 'muted' }, 'Each bill is paid from the last paycheck before it’s due. When one check can’t cover a big bill, the checks before it set money aside for it.'),
    h('div', { class: 'muted' }, 'Bills come first. Spending without a due date, like groceries and gas, is then split evenly across the month’s checks, and savings after that.'),
    h('div', { class: 'muted' }, 'Tick items off as you go. Bills you’ve already paid this month drop off by themselves.'));
}

function setupCard(incomes, ctx, first) {
  const form = scheduleForm(incomes);
  return h('section', { class: 'card pad stack', style: { maxWidth: '620px', margin: first ? '24px auto' : '0' } },
    h('h3', { style: { fontSize: '20px' } }, 'How do you get paid?'),
    h('p', { class: 'muted', style: { margin: 0 } }, 'Tell ZeroDollar your payday and it will show what to do with each check: which bills to pay, what to set aside, and your spending money until the next one. Bills need a due day on the Budget page to be placed.'),
    form.el,
    h('div', null, h('button', { class: 'btn primary', onclick: async () => { if (await form.save()) ctx.refresh(); } }, 'Save pay schedule')));
}

function openSetup(incomes, ctx) {
  const form = scheduleForm(incomes);
  const m = modal({ title: 'Pay schedule', body: [form.el], footer: [
    h('button', { class: 'btn ghost', style: { marginRight: 'auto' }, onclick: async () => { if (await form.clear()) { m.close(); ctx.refresh(); } } }, 'Remove schedule'),
    h('button', { class: 'btn primary', onclick: async () => { if (await form.save()) { m.close(); ctx.refresh(); } } }, 'Save')] });
}

function scheduleForm(incomes) {
  const pick = h('select', { 'aria-label': 'Income' }, incomes.map((c) => h('option', { value: c.id }, c.name)));
  const first = incomes.find((c) => c.paySchedule) || incomes[0];
  if (first) pick.value = first.id;
  const every = h('select', null, h('option', { value: '1' }, 'Every week'), h('option', { value: '2' }, 'Every 2 weeks'));
  const wd = h('select', null, DAYS.map((d, i) => h('option', { value: String(i) }, d)));
  const anchor = h('input', { type: 'date' });
  const amt = h('input', { inputMode: 'decimal', placeholder: '0.00' });
  const anchorWrap = h('label', { class: 'f' }, 'One recent payday', anchor);
  const fill = () => {
    const c = incomes.find((x) => x.id === pick.value);
    const s = c?.paySchedule;
    every.value = String(s?.every || 1);
    wd.value = String(s?.weekday ?? 5);
    anchor.value = s?.anchor || '';
    amt.value = s?.amount ? S.money.plain(s.amount) : '';
    anchorWrap.style.display = every.value === '2' ? '' : 'none';
  };
  pick.onchange = fill;
  every.onchange = () => { anchorWrap.style.display = every.value === '2' ? '' : 'none'; };
  fill();
  const el = h('div', { class: 'stack' },
    incomes.length > 1 ? h('label', { class: 'f' }, 'Which income', pick) : null,
    h('div', { class: 'grid2' }, h('label', { class: 'f' }, 'How often', every), h('label', { class: 'f' }, 'Payday', wd)),
    anchorWrap,
    h('label', { class: 'f' }, 'Amount of each check (take-home)', amt),
    h('div', { class: 'muted', style: { fontSize: '12.5px' } }, 'Leave the amount blank to split the month’s planned income evenly across its paydays.'));
  return {
    el,
    async save() {
      const a = amt.value.trim() ? parseMoney(amt.value) : 0;
      if (a == null || a < 0) { toast('Enter the amount of one paycheck', true); return false; }
      const schedule = { every: Number(every.value), weekday: Number(wd.value), amount: a || undefined, anchor: every.value === '2' ? anchor.value : undefined };
      const ok = await guard(() => api.put('/paychecks/schedule', { catId: pick.value, schedule }));
      if (ok) await loadMeta();
      return !!ok;
    },
    async clear() {
      const ok = await guard(() => api.put('/paychecks/schedule', { catId: pick.value, schedule: null }));
      if (ok) await loadMeta();
      return !!ok;
    }
  };
}
