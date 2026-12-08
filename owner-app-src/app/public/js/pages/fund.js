import { get, post, put } from '../api.js';
import { h, pageHead, card, table, badge, modal, form, fail, toast, money, dateFmt, today, disclaimer, stat } from '../ui.js';
import { rerender } from '../app.js';

export default async function render(root) {
  const f = await get('/api/fund'); const s = f.settings;
  root.append(pageHead('Emergency fund', 'A cushion of several months of expenses. Counts the savings you record, and if you choose, part of the Bitcoin and part of the unused line of credit.',
    h('button', { class: 'btn', onclick: () => balanceDialog(f) }, 'Record a balance'), h('button', { class: 'btn primary', onclick: () => goalDialog(s) }, 'Set the goal')));
  if (f.state === 'unset') { root.append(h('div', { class: 'alert info' }, h('div', { class: 't' }, 'Set your monthly expenses and the months you want covered to see how close you are.'))); }
  else {
    const msg = { below: ['bad', `Below the minimum. About ${money(f.to_min_cents)} more reaches ${s.min_months} months.`], building: ['warn', `Past the minimum, building toward ${s.max_months} months. About ${money(f.to_max_cents)} to go.`], full: ['ok', `Fully funded for ${s.max_months} months.`] }[f.state];
    root.append(h('div', { class: 'alert ' + msg[0] }, h('div', { class: 't' }, msg[1])));
  }
  const pctOf = (v) => (f.max_target_cents ? Math.min(100, (v / f.max_target_cents) * 100) : 0);
  const seg = (v, cls) => { const i = h('i', { class: cls }); i.style.width = pctOf(v) + '%'; return i; };
  root.append(h('div', { class: 'grid g4' },
    stat('Months covered', f.months_covered === null ? '-' : f.months_covered.toFixed(1), f.state === 'unset' ? 'goal not set' : `goal ${s.min_months} to ${s.max_months}`, f.state === 'below' ? 'bad' : ''),
    stat('Counted toward the fund', money(f.total_cents), 'savings, plus any share chosen below'),
    stat('Minimum target', f.min_target_cents === null ? '-' : money(f.min_target_cents), s.monthly_expenses_cents ? `${s.min_months} × ${money(s.monthly_expenses_cents)}` : ''),
    stat('Full target', f.max_target_cents === null ? '-' : money(f.max_target_cents), s.monthly_expenses_cents ? `${s.max_months} × ${money(s.monthly_expenses_cents)}` : '')));
  if (f.max_target_cents) {
    const bar = h('div', { class: 'bar', role: 'img', 'aria-label': `Fund is ${Math.round(pctOf(f.total_cents))} percent of the full target` }, seg(f.cash_cents, ''), seg(f.bitcoin.counted_cents, 'b2'), seg(f.loc.counted_cents, 'b3'));
    root.append(card('Progress to the full target', h('div', { class: 'stack' }, bar, h('div', { class: 'row small muted' }, h('span', {}, 'Savings ' + money(f.cash_cents)), f.bitcoin.enabled ? h('span', {}, 'Bitcoin ' + money(f.bitcoin.counted_cents)) : null, f.loc.enabled ? h('span', {}, 'Line of credit ' + money(f.loc.counted_cents)) : null))));
  }
  const rows = [['Savings and cash accounts', f.cash_cents, 'The most recent balance recorded for each account']];
  if (f.bitcoin.enabled) rows.push([`Bitcoin (${s.bitcoin_pct}% counted)`, f.bitcoin.counted_cents, f.bitcoin.missing_price ? 'No Bitcoin price yet. Refresh on the Bitcoin treasury page or enter one.' : `Worth ${money(f.bitcoin.value_cents)} in total`]);
  if (f.loc.enabled) rows.push([`Unused line of credit (${s.loc_pct}% counted)`, f.loc.counted_cents, f.loc.missing_limit ? 'Enter the credit limit on the Line of credit page.' : `${money(f.loc.available_cents)} available`]);
  root.append(card('What counts', table([{ label: 'Source', key: 0 }, { label: 'Counted', right: true, render: (r) => money(r[1]) }, { label: '', render: (r) => h('span', { class: 'small muted' }, r[2]) }], rows), [], true));
  root.append(card('Accounts', table([{ label: 'Account', key: 'account' }, { label: 'Balance', right: true, render: (a) => money(a.amount_cents) }, { label: 'As of', render: (a) => dateFmt(a.as_of_date) }, { label: 'Note', render: (a) => a.note || '' }], f.accounts, { empty: 'No balances recorded. Record each savings account with today\'s balance.' }), [], true));
  if (f.history.length > f.accounts.length) root.append(card('History', table([{ label: 'As of', render: (a) => dateFmt(a.as_of_date) }, { label: 'Account', key: 'account' }, { label: 'Balance', right: true, render: (a) => money(a.amount_cents) }], f.history.slice(0, 40)), [], true));
  root.append(disclaimer('A planning aid. A line of credit is borrowed money and Bitcoin can fall in value, so decide for yourself how much of each to count. A common approach is to count little or none of them.'));
}
function goalDialog(s) {
  const fm = form([{ name: 'monthly_expenses_cents', label: 'Monthly expenses to cover', type: 'money', required: true, wide: true }, { name: 'min_months', label: 'Minimum months', type: 'number', step: 'any', min: 0.5 }, { name: 'max_months', label: 'Target months', type: 'number', step: 'any', min: 0.5 },
    { name: 'bitcoin_enabled', label: 'Count part of the Bitcoin treasury', type: 'checkbox' }, { name: 'bitcoin_pct', label: 'Percent of Bitcoin value to count', type: 'number', min: 0, max: 100, step: 1 },
    { name: 'loc_enabled', label: 'Count part of the unused line of credit', type: 'checkbox' }, { name: 'loc_pct', label: 'Percent of available credit to count', type: 'number', min: 0, max: 100, step: 1 }], s);
  modal({ title: 'Emergency fund goal', wide: true, body: fm.el, actions: [{ label: 'Save', kind: 'primary', run: async (c) => { await put('/api/fund/settings', fm.get()); c(); toast('Saved'); rerender(); } }] });
}
function balanceDialog() {
  const fm = form([{ name: 'account', label: 'Account name', required: true, placeholder: 'Reserve savings' }, { name: 'as_of_date', label: 'As of', type: 'date', value: today(), required: true }, { name: 'amount_cents', label: 'Balance', type: 'money', required: true }, { name: 'note', label: 'Note' }]);
  modal({ title: 'Record a balance', body: fm.el, actions: [{ label: 'Save', kind: 'primary', run: async (c) => { await post('/api/fund/balances', fm.get()); c(); rerender(); } }] });
}
