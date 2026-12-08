import { get, post, put, download } from '../api.js';
import { h, pageHead, card, table, badge, modal, form, fail, toast, money, dateFmt, today, disclaimer, stat, confirmBox } from '../ui.js';
import { rerender } from '../app.js';
import { signPanel } from './sign.js';

const voteBadge = (d) => (!d.motion ? badge('No vote linked', 'bad') : badge({ passed: 'Vote passed', open: 'Vote open', failed: 'Vote failed', deadlocked: 'Deadlocked', withdrawn: 'Withdrawn' }[d.motion.status] || d.motion.status, d.motion.status === 'passed' ? 'ok' : d.motion.status === 'open' ? 'info' : 'bad'));
const sigBadge = (s) => (!s ? '' : s.complete ? badge('Signed', 'ok') : badge(`${s.signed} of ${s.of} signed`, s.signed ? 'info' : 'warn'));

export default async function render(root) {
  const d = await get('/api/loc'); const t = d.totals; const f = d.facility;
  const live = d.draws.filter((x) => !x.voided);
  const noVote = live.filter((x) => !x.motion || x.motion.status !== 'passed');
  root.append(pageHead('Line of credit', 'Every withdrawal with its purpose, the vote behind it and each owner\'s signature, plus every payment. Voided entries stay visible but stop counting.',
    h('button', { class: 'btn', onclick: () => download('GET', '/api/loc/ledger.csv', undefined, 'line-of-credit.csv').catch(fail) }, 'Export CSV'),
    h('button', { class: 'btn', onclick: () => window.open('/api/loc/statement.pdf', '_blank') }, 'Statement PDF'),
    h('button', { class: 'btn', onclick: () => payDialog(t) }, 'Record a payment'),
    h('button', { class: 'btn primary', onclick: () => drawDialog(t) }, 'Record a withdrawal')));
  if (noVote.length) root.append(h('div', { class: 'alert warn' }, h('div', { class: 't' }, `${noVote.length} withdrawal${noVote.length === 1 ? ' has' : 's have'} no passed vote behind ${noVote.length === 1 ? 'it' : 'them'}. Open ${noVote.length === 1 ? 'it' : 'each one'} to link or start a vote.`)));
  if (f.credit_limit_cents === null) root.append(h('div', { class: 'alert info' }, h('div', { class: 't' }, 'Enter the credit limit under Facility terms below so the app can warn you before a withdrawal goes over it.')));
  root.append(h('div', { class: 'grid g4' },
    stat('Balance owed', money(t.balance_cents), `${money(t.drawn_cents)} drawn, ${money(t.principal_paid_cents)} repaid`),
    stat('Available', t.available_cents === null ? 'Limit not set' : money(t.available_cents), f.credit_limit_cents !== null ? `of ${money(f.credit_limit_cents)} limit` : ''),
    stat('Interest paid', money(t.interest_paid_cents)), stat('Fees paid', money(t.fees_paid_cents))));

  root.append(card('Withdrawals', table([
    { label: 'Date', cls: 'nw', render: (x) => dateFmt(x.draw_date) },
    { label: 'Purpose', render: (x) => h('div', {}, x.voided ? h('s', {}, x.purpose) : x.purpose, x.voided ? h('div', { class: 'small muted' }, 'Voided: ' + (x.void_reason || '')) : null) },
    { label: 'Amount', right: true, render: (x) => money(x.amount_cents) },
    { label: 'Vote', render: (x) => (x.voided ? '' : voteBadge(x)) }, { label: 'Signatures', render: (x) => (x.voided ? '' : sigBadge(x.signatures)) },
    { label: '', render: (x) => h('button', { class: 'btn sm', onclick: () => drawDetail(x) }, 'Open') }
  ], d.draws, { empty: 'No withdrawals recorded.' }), [], true));

  root.append(card('Payments', table([
    { label: 'Date', cls: 'nw', render: (x) => dateFmt(x.pay_date) }, { label: 'Principal', right: true, render: (x) => money(x.principal_cents) },
    { label: 'Interest', right: true, render: (x) => money(x.interest_cents) }, { label: 'Fees', right: true, render: (x) => money(x.fees_cents) },
    { label: 'Total', right: true, render: (x) => money(x.total_cents) },
    { label: 'Note', render: (x) => (x.voided ? 'Voided: ' + (x.void_reason || '') : x.note || '') },
    { label: 'Signed', render: (x) => (x.voided ? '' : x.signatures && x.signatures.complete ? badge('Signed', 'ok') : badge('Not signed', 'warn')) },
    { label: '', render: (x) => h('button', { class: 'btn sm', onclick: () => payDetail(x) }, 'Open') }
  ], d.payments, { empty: 'No payments recorded.' }), [], true));

  root.append(card('Running balance', table([
    { label: 'Date', cls: 'nw', render: (r) => dateFmt(r.date) }, { label: 'Entry', key: 'what' },
    { label: 'Amount', right: true, render: (r) => money(r.amount_cents) }, { label: 'Balance owed', right: true, render: (r) => money(r.balance_cents) }
  ], d.ledger, { empty: 'Nothing yet.' }), [], true));

  const ff = form([{ name: 'lender', label: 'Lender' }, { name: 'credit_limit_cents', label: 'Credit limit', type: 'money' }, { name: 'opened_date', label: 'Opened', type: 'date' }, { name: 'maturity_date', label: 'Matures / renews', type: 'date' },
    { name: 'interest_note', label: 'Rate and fee terms (a note for reference)', wide: true }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 }], f);
  root.append(card('Facility terms', h('div', { class: 'stack' }, ff.el, h('div', {}, h('button', { class: 'btn primary', onclick: async () => { try { await put('/api/loc/facility', ff.get()); toast('Saved'); rerender(); } catch (e) { fail(e); } } }, 'Save terms'))), []));
  root.append(disclaimer('A record of what was borrowed, why, and who approved and signed. It does not replace the loan agreement or your lender\'s statements. Have an attorney confirm that on-screen signatures meet what your agreements and lender require.'));
}

function drawDialog(t) {
  const f = form([{ name: 'draw_date', label: 'Date', type: 'date', value: today(), required: true }, { name: 'amount_cents', label: 'Amount', type: 'money', required: true, help: t.available_cents !== null ? `Available: ${money(t.available_cents)}` : '' },
    { name: 'purpose', label: 'Purpose of the withdrawal', type: 'textarea', rows: 3, required: true, wide: true }, { name: 'create_vote', label: 'Start a vote for this withdrawal now', type: 'checkbox', value: true }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 }]);
  modal({ title: 'Record a withdrawal', wide: true, body: h('div', { class: 'stack' }, f.el, h('p', { class: 'small muted' }, 'The vote uses your Borrowing decision type. Each owner then votes and signs on the withdrawal\'s page. You can link an existing vote instead from there.')),
    actions: [{ label: 'Save', kind: 'primary', run: async (c) => { const r = await post('/api/loc/draws', f.get()); c(); toast('Recorded'); rerender(); const x = (await get('/api/loc')).draws.find((q) => q.id === r.id); if (x) drawDetail(x); } }] });
}
function payDialog(t) {
  const f = form([{ name: 'pay_date', label: 'Date paid', type: 'date', value: today(), required: true }, { name: 'principal_cents', label: 'Principal', type: 'money', help: `Balance owed: ${money(t.balance_cents)}` }, { name: 'interest_cents', label: 'Interest', type: 'money' }, { name: 'fees_cents', label: 'Fees', type: 'money' }, { name: 'note', label: 'Note', wide: true }]);
  modal({ title: 'Record a payment', body: f.el, actions: [{ label: 'Save', kind: 'primary', run: async (c) => { const v = f.get(); for (const k of ['principal_cents', 'interest_cents', 'fees_cents']) v[k] = v[k] || 0; const r = await post('/api/loc/payments', v); c(); toast('Recorded'); rerender(); const x = (await get('/api/loc')).payments.find((q) => q.id === r.id); if (x) payDetail(x); } }] });
}

async function drawDetail(x) {
  const panel = await signPanel('loc_draw', x.id, { onChange: () => rerender() });
  const body = h('div', { class: 'stack' },
    h('div', { class: 'row' }, h('b', {}, money(x.amount_cents)), h('span', { class: 'muted' }, dateFmt(x.draw_date)), x.voided ? badge('Voided', 'bad') : voteBadge(x)),
    h('div', {}, h('div', { class: 'small muted' }, 'Purpose'), x.purpose), x.notes ? h('div', {}, h('div', { class: 'small muted' }, 'Notes'), x.notes) : null,
    h('h3', {}, 'Vote'),
    x.motion ? h('div', { class: 'row' }, h('a', { href: '#/votes' }, x.motion.title), voteBadge(x)) : h('p', { class: 'muted' }, 'No vote is linked yet.'),
    !x.motion && !x.voided ? h('div', {}, h('button', { class: 'btn sm', onclick: () => linkVote(x) }, 'Link an existing vote')) : null,
    h('h3', {}, 'Signatures'), x.voided ? h('p', { class: 'muted' }, 'Voided. Signatures are kept for the record.') : null, panel);
  const m = modal({ title: 'Withdrawal', wide: true, body, actions: x.voided ? [] : [{ label: 'Void this withdrawal', kind: 'danger', run: async (c) => { c(); voidDialog('/api/loc/draws/' + x.id + '/void', 'withdrawal'); } }] });
  return m;
}
async function payDetail(x) {
  const panel = await signPanel('loc_payment', x.id, { onChange: () => rerender() });
  modal({ title: 'Payment', wide: true, body: h('div', { class: 'stack' },
    h('div', { class: 'row' }, h('b', {}, money(x.total_cents)), h('span', { class: 'muted' }, dateFmt(x.pay_date)), x.voided ? badge('Voided', 'bad') : null),
    h('p', { class: 'small muted' }, `Principal ${money(x.principal_cents)}, interest ${money(x.interest_cents)}, fees ${money(x.fees_cents)}. ${x.note || ''}`),
    h('h3', {}, 'Signature'), h('p', { class: 'small muted' }, 'One owner signs to confirm the payment was made.'), panel),
  actions: x.voided ? [] : [{ label: 'Void this payment', kind: 'danger', run: async (c) => { c(); voidDialog('/api/loc/payments/' + x.id + '/void', 'payment'); } }] });
}
async function linkVote(x) {
  const ms = await get('/api/motions');
  const f = form([{ name: 'motion_id', label: 'Vote', type: 'select', options: [['', 'Choose…'], ...ms.map((m) => [m.id, `${m.title} (${m.status})`])] }]);
  modal({ title: 'Link a vote', body: f.el, actions: [{ label: 'Link', kind: 'primary', run: async (c) => { const v = f.get(); if (!v.motion_id) throw new Error('Choose a vote.'); await post(`/api/loc/draws/${x.id}/link-vote`, { motion_id: Number(v.motion_id) }); c(); rerender(); } }] });
}
function voidDialog(url, what) {
  const f = form([{ name: 'reason', label: 'Reason (kept in the record)', required: true, wide: true }]);
  modal({ title: `Void this ${what}`, body: h('div', { class: 'stack' }, h('p', {}, 'The entry stays in the history but no longer counts toward the balance.'), f.el), actions: [{ label: 'Void', kind: 'danger', run: async (c) => { await post(url, f.get()); c(); toast('Voided'); rerender(); } }] });
}
