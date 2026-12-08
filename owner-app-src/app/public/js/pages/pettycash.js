import { get, post } from '../api.js';
import { h, pageHead, card, table, badge, modal, form, fail, toast, money, dateFmt, today, stat, disclaimer } from '../ui.js';
import { rerender } from '../app.js';

export default async function render(root) {
  root.append(pageHead('Petty cash', 'The cash kept on hand. The goal is at least one week of payroll and never less than the minimum set in Settings.'));
  const body = h('div', { class: 'stack' });
  root.append(body);
  await cash(body);
  root.append(disclaimer('A record of the balance you enter. It does not replace your bank and cash-count records.'));
}

async function cash(body) {
  const d = await get('/api/cash'); const s = d.status;
  const msg = { low: ['bad', `Petty cash is ${money(s.amount_cents)}, ${s.reasons.join(' and ')}.`], ok: ['ok', 'Petty cash is above the minimum and a full week of payroll.'], none: ['info', 'No petty cash balance recorded yet.'], unset: ['info', 'Enter the petty cash minimum and one week of payroll in Settings to turn on the alert.'] }[s.state];
  const file = h('input', { type: 'file', accept: '.csv,text/csv' });
  body.append(h('div', { class: 'alert ' + msg[0] }, h('div', { class: 't' }, msg[1])),
    h('div', { class: 'grid g3' }, stat('Latest balance', s.amount_cents !== undefined ? money(s.amount_cents) : '-', s.as_of ? 'as of ' + dateFmt(s.as_of) : '', s.state === 'low' ? 'bad' : ''), stat('Petty cash minimum', s.floor !== null ? money(s.floor) : 'Not set'), stat('One week of payroll', s.payroll !== null ? money(s.payroll) : 'Not set')),
    h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => cashDialog() }, 'Record petty cash')),
    card('Import from a CSV', h('div', { class: 'row' }, file, h('button', { class: 'btn', onclick: async () => {
      if (!file.files[0]) return fail(new Error('Choose a CSV file first.'));
      try { const r = await post('/api/cash/import', { csv: await file.files[0].text() }); toast(`Imported ${r.imported} row(s)` + (r.rejected.length ? `, skipped ${r.rejected.length}` : '')); if (r.rejected.length) modal({ title: 'Rows that were skipped', body: h('ul', {}, r.rejected.map((x) => h('li', {}, x))) }); rerender(); } catch (e) { fail(e); } } }, 'Import')), [], false),
    h('p', { class: 'small muted' }, 'CSV columns: date (2026-03-31 or 3/31/2026), amount, note (optional). A header row is fine.'),
    card('History', table([{ label: 'As of', render: (e) => dateFmt(e.as_of_date) }, { label: 'Petty cash', right: true, render: (e) => money(e.amount_cents) }, { label: 'Note', render: (e) => e.note || '' }, { label: 'Source', render: (e) => badge(e.source) }], d.entries.slice(0, 40), { empty: 'No entries.' }), [], true));
}
function cashDialog() {
  const f = form([{ name: 'as_of_date', label: 'As of', type: 'date', value: today(), required: true }, { name: 'amount_cents', label: 'Petty cash on hand', type: 'money', required: true }, { name: 'note', label: 'Note (optional)' }]);
  modal({ title: 'Record petty cash', body: f.el, actions: [{ label: 'Save', kind: 'primary', run: async (c) => { await post('/api/cash', f.get()); c(); rerender(); } }] });
}

