import { get, post, put } from '../api.js';
import { h, pageHead, card, table, badge, seg, modal, form, fail, toast, money, dateFmt, dtFmt, today, disclaimer, clear, alertBox, stat } from '../ui.js';
import { rerender, state } from '../app.js';

let tab = 'rem';
export default async function render(root) {
  const body = h('div', { class: 'stack' });
  const draw = async () => { clear(body); await ({ rem: reminders, cash: cash, draws: draws }[tab])(body); };
  root.append(pageHead('Compliance', 'Deadlines, petty cash and emergency payroll draws. These are reminders and records. The signed agreement controls.'),
    seg([['rem', 'Reminders'], ['cash', 'Petty cash'], ['draws', 'Payroll draws']], tab, (k) => { tab = k; draw().catch(fail); }), body);
  await draw();
}

async function reminders(body) {
  const rows = await get('/api/reminders');
  const open = rows.filter((r) => r.status === 'open'), done = rows.filter((r) => r.status === 'done');
  const dueBadge = (r) => (r.days === null ? badge('No date set', 'warn') : r.days < 0 ? badge(`${-r.days} days overdue`, 'bad') : r.days === 0 ? badge('Today', 'warn') : badge(`In ${r.days} days`, r.days <= 30 ? 'warn' : ''));
  body.append(h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => remDialog() }, 'Add a reminder')),
    card('Open', table([
      { label: 'What', render: (r) => h('div', {}, h('b', {}, r.title), r.notes ? h('div', { class: 'small muted' }, r.notes) : null, r.recurrence_months ? h('div', { class: 'small faint' }, `Repeats every ${r.recurrence_months} months`) : r.builtin_key === 'insurance_review' && state.settings.rules.insurance_review_months ? h('div', { class: 'small faint' }, `Repeats every ${state.settings.rules.insurance_review_months} months`) : null) },
      { label: 'Due', cls: 'nw', render: (r) => dateFmt(r.due_date) || '' }, { label: '', render: dueBadge },
      { label: '', render: (r) => h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => remDialog(r) }, 'Edit date'), h('button', { class: 'btn sm primary', onclick: () => completeDialog(r) }, 'Done')) }
    ], open, { empty: 'Nothing open.' }), [], true),
    done.length ? card('Completed', table([{ label: 'What', key: 'title' }, { label: 'Completed', render: (r) => dateFmt(r.completed_at) }, { label: 'Note', render: (r) => r.completed_note || '' }], done.slice(0, 25)), [], true) : null,
    disclaimer('Set a due date on each item. The annual items repeat automatically each time you mark one done. Set the insurance review interval in Settings.'));
}
function remDialog(r) {
  const f = form([{ name: 'title', label: 'Title', required: true, wide: true }, { name: 'due_date', label: 'Due date', type: 'date' }, { name: 'recurrence_months', label: 'Repeat every (months, optional)', type: 'number', min: 1, step: 1 }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 }], r || {});
  modal({ title: r ? 'Edit reminder' : 'Add a reminder', body: h('div', { class: 'stack' }, f.el, r ? null : h('p', { class: 'small muted' }, 'Use this for loan covenants, filing deadlines, insurance renewals or anything else with a date.')), actions: [{ label: 'Save', kind: 'primary', run: async (c) => { const v = f.get(); await (r ? put('/api/reminders/' + r.id, v) : post('/api/reminders', v)); c(); rerender(); } }] });
}
function completeDialog(r) {
  const f = form([{ name: 'completed_at', label: 'Completed on', type: 'date', value: today() }, { name: 'note', label: 'Note (optional)', type: 'textarea', rows: 2 }]);
  modal({ title: 'Mark done: ' + r.title, body: f.el, actions: [{ label: 'Mark done', kind: 'primary', run: async (c) => { const x = await post(`/api/reminders/${r.id}/complete`, f.get()); c(); toast(x.next_due ? `Done. Next one is due ${dateFmt(x.next_due)}.` : 'Done'); rerender(); } }] });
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

async function draws(body) {
  const rows = await get('/api/draws'); const rules = state.settings.rules;
  const stBadge = (x) => badge({ repaid: 'Repaid', on_track: 'On track', behind: 'Behind schedule', overdue: 'Overdue' }[x.state], { repaid: 'ok', on_track: 'info', behind: 'warn', overdue: 'bad' }[x.state]);
  body.append(h('div', { class: 'row end' }, h('button', { class: 'btn primary', onclick: () => drawDialog() }, 'Log a draw')),
    card('', table([
      { label: 'Drawn', render: (x) => h('div', {}, dateFmt(x.draw_at.slice(0, 10)), h('div', { class: 'small muted' }, x.draw_at.slice(11) + ' by ' + (x.holder_name || ''))) },
      { label: 'Amount', right: true, render: (x) => money(x.amount_cents) },
      { label: 'Notice', render: (x) => (x.notice_hours === null ? badge('No notice logged', 'bad') : x.notice_ok === false ? badge(`${Math.round(x.notice_hours)} h. Not enough`, 'bad') : badge(`${Math.round(x.notice_hours)} h given`, 'ok')) },
      { label: 'Repaid', right: true, render: (x) => money(x.paid_cents) }, { label: 'Owed', right: true, render: (x) => money(x.outstanding_cents) },
      { label: 'Repay by', render: (x) => dateFmt(x.due_date) }, { label: '', render: stBadge },
      { label: '', render: (x) => (x.outstanding_cents ? h('button', { class: 'btn sm', onclick: () => repayDialog(x) }, 'Record repayment') : '') }
    ], rows, { empty: 'No emergency draws logged.' }), [], true),
    disclaimer(rules.draw_notice_hours === null || rules.draw_repayment_months === null ? 'Enter the notice hours and repayment months from the agreement in Settings so each draw can be checked.' : `Each draw needs ${rules.draw_notice_hours} hours' notice to the other owner and is repaid over ${rules.draw_repayment_months} months.`));
}
function drawDialog() {
  const now = new Date(); const pad = (n) => String(n).padStart(2, '0'); const local = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const f = form([{ name: 'holder_id', label: 'Drawn by', type: 'select', options: state.holders.map((x) => [x.id, x.name]) }, { name: 'amount_cents', label: 'Amount', type: 'money', required: true }, { name: 'draw_at', label: 'Draw date and time', type: 'datetime-local', required: true, value: local },
    { name: 'notice_at', label: 'When notice was given to the other owner', type: 'datetime-local', help: 'Leave blank if none was given. It will be flagged.' }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 }]);
  modal({ title: 'Log an emergency payroll draw', body: f.el, actions: [{ label: 'Save', kind: 'primary', run: async (c) => { const x = await post('/api/draws', f.get()); c(); toast(x.notice_ok === false ? 'Logged, but the notice requirement was not met.' : 'Logged', x.notice_ok === false); rerender(); } }] });
}
function repayDialog(x) {
  const f = form([{ name: 'paid_date', label: 'Date paid', type: 'date', value: today(), required: true }, { name: 'amount_cents', label: 'Amount', type: 'money', required: true, value: Math.min(x.outstanding_cents, x.installment_cents || x.outstanding_cents) }, { name: 'notes', label: 'Note' }]);
  modal({ title: 'Record a repayment', body: f.el, actions: [{ label: 'Save', kind: 'primary', run: async (c) => { await post(`/api/draws/${x.id}/repayments`, f.get()); c(); rerender(); } }] });
}
