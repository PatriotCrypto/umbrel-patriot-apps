import { get, post, put } from '../api.js';
import { h, pageHead, card, table, statusBadge, badge, modal, form, fail, toast, money, dateFmt, today, disclaimer, clear, alertBox } from '../ui.js';
import { rerender, state } from '../app.js';
import { docPicker } from './shared.js';
import { signPanel } from './sign.js';

export default async function render(root) {
  const rows = await get('/api/motions');
  root.append(pageHead('Votes', 'One vote per owner. A motion can only be marked passed when every owner has voted yes and a signed document is attached.',
    h('button', { class: 'btn primary', onclick: () => createDialog() }, 'New motion')),
  card('', table([
    { label: 'Motion', render: (m) => h('div', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); detail(m.id); } }, h('b', {}, m.title)), m.category ? h('div', { class: 'small muted' }, m.category.name) : null) },
    { label: 'Votes', render: (m) => h('div', {}, m.votes.map((v) => h('div', { class: 'small' }, `${v.name}: `, v.vote ? badge(v.vote, v.vote === 'yes' ? 'ok' : v.vote === 'no' ? 'bad' : 'warn') : h('span', { class: 'faint' }, 'not entered')))) },
    { label: 'Amount', right: true, render: (m) => (m.amount_cents ? money(m.amount_cents) : '') },
    { label: 'Decided', render: (m) => dateFmt(m.decided_date) }, { label: 'Status', render: (m) => statusBadge(m.status) }
  ], rows, { empty: 'No motions yet.' }), [], true), disclaimer());
}

async function createDialog() {
  const docs = [];
  const f = form([{ name: 'title', label: 'Motion', required: true, wide: true, placeholder: 'e.g. Approve the annual owner compensation' },
    { name: 'category_id', label: 'Decision type', type: 'select', options: [['', 'Other'], ...state.settings.categories.map((c) => [c.id, c.name + (c.unanimous ? ' (unanimous)' : '')])] },
    { name: 'amount_cents', label: 'Dollar amount, if any', type: 'money' }, { name: 'description', label: 'Details', type: 'textarea', rows: 3 }]);
  const mt = await get('/api/meetings'); const rs = await get('/api/resolutions');
  const g = form([{ name: 'meeting_id', label: 'Meeting (optional)', type: 'select', options: [['', 'None'], ...mt.filter((m) => m.status !== 'archived').map((m) => [m.id, `${m.title} (${m.meeting_date})`])] },
    { name: 'resolution_id', label: 'Written consent (optional)', type: 'select', options: [['', 'None'], ...rs.map((r) => [r.id, `${r.number} ${r.title}`])] }]);
  modal({ title: 'New motion', wide: true, body: h('div', { class: 'stack' }, f.el, g.el), actions: [{ label: 'Create motion', kind: 'primary', run: async (close) => { const r = await post('/api/motions', { ...f.get(), ...g.get() }); close(); rerender(); detail(r.id); } }] });
}

async function detail(id) {
  let m = await get('/api/motions/' + id);
  const body = h('div', { class: 'stack' });
  let ref;
  const refresh = async () => { m = await get('/api/motions/' + id); draw(); rerender(); };
  const vote = async (holder_id, v) => { try { m = await post(`/api/motions/${id}/votes`, { holder_id, vote: v }); draw(); rerender(); } catch (e) { fail(e); } };
  function draw() {
    clear(body);
    const open = ['open', 'deadlocked'].includes(m.status);
    const sigHost = h('div', {}); signPanel('motion', id, { onChange: refresh }).then((p) => sigHost.append(p)).catch(() => sigHost.append(h('p', { class: 'muted' }, 'Signatures could not be loaded.')));
    body.append(h('div', { class: 'row' }, statusBadge(m.status), m.category ? badge(m.category.name, 'info') : null, m.unanimous_required ? badge('Unanimous vote required', 'warn') : null, m.amount_cents ? badge(money(m.amount_cents)) : null),
      m.description ? h('p', {}, m.description) : null,
      m.unanimous_required ? h('p', { class: 'small muted' }, m.over_threshold ? 'This amount is over the threshold for this decision type, so it needs a unanimous vote regardless of the amount.' : 'This type of decision needs a unanimous vote regardless of the amount.') : null,
      h('h3', {}, 'Votes'),
      h('div', {}, m.votes.map((v) => h('div', { class: 'sig' }, h('b', {}, v.name), open ? h('div', { class: 'vote' }, ['yes', 'no', 'abstain'].map((o) => h('button', { class: o + (v.vote === o ? ' on' : ''), onclick: () => vote(v.holder_id, o) }, o[0].toUpperCase() + o.slice(1)))) : (v.vote ? badge(v.vote, v.vote === 'yes' ? 'ok' : v.vote === 'no' ? 'bad' : 'warn') : badge('none'))))),
      h('h3', {}, 'Signatures'), sigHost,
      h('h3', {}, 'Signed document'),
      m.signed_document ? h('div', { class: 'row' }, h('a', { href: `/api/documents/${m.signed_document.id}/file`, target: '_blank', rel: 'noopener' }, `${m.signed_document.title} (v${m.signed_document.version})`), statusBadge(m.signed_document.status)) : h('p', { class: 'muted' }, 'None attached yet. Once every owner has voted and signed above, the signed copy is stored automatically.'),
      h('div', { class: 'row' }, m.status !== 'withdrawn' ? h('button', { class: 'btn sm', onclick: attach }, m.signed_document ? 'Change document' : 'Attach signed document') : null,
        m.resolution ? h('span', { class: 'small muted' }, `Linked consent: ${m.resolution.number} (${m.resolution.status.replace('_', ' ')})`) : null));
    if (open) {
      body.append(h('h3', {}, 'Can this be marked passed?'),
        m.check.can_pass ? h('div', { class: 'alert ok' }, h('div', { class: 't' }, 'Yes. Every owner voted yes and a signed document is attached.')) : h('div', { class: 'alert warn' }, h('div', { class: 't' }, h('ul', { class: 'stack small' }, m.check.reasons.map((r) => h('li', {}, r))))),
        decideBlock());
    }
    if (m.status === 'passed' || m.status === 'failed' || m.status === 'withdrawn') body.append(h('p', { class: 'muted' }, `Decided ${dateFmt(m.decided_date)}.`));
    if (m.status === 'deadlocked' || m.steps.length) body.append(deadlock());
  }
  const decideBlock = () => {
    const d = h('input', { type: 'date', value: today() });
    const go = (result, label) => h('button', { class: 'btn ' + (result === 'passed' ? 'primary' : ''), disabled: result === 'passed' && !m.check.can_pass, onclick: async () => { try { m = await post(`/api/motions/${id}/decide`, { result, decided_date: d.value }); toast(label); draw(); rerender(); } catch (e) { fail(e); } } }, label);
    const canDeadlock = m.status === 'open' && m.check.all_voted && !m.check.all_yes;
    return h('div', { class: 'stack' }, h('div', { class: 'field' }, h('label', {}, 'Decision date'), d),
      h('div', { class: 'row' }, go('passed', 'Mark passed'), go('failed', 'Mark failed'), go('withdrawn', 'Withdraw'),
        canDeadlock ? h('button', { class: 'btn danger', onclick: async () => { try { m = await post(`/api/motions/${id}/deadlock`, { start_date: d.value }); toast('Deadlock recorded'); draw(); rerender(); } catch (e) { fail(e); } } }, 'Declare deadlock') : null));
  };
  const deadlock = () => {
    const wrap = h('div', { class: 'stack' }, h('h3', {}, 'Deadlock steps'));
    if (!m.steps.length) wrap.append(h('p', { class: 'muted' }, 'No steps yet. Add the steps your agreement requires, or define the standard list in Settings so it fills in automatically.'));
    m.steps.forEach((s) => {
      const due = h('input', { type: 'date', value: s.due_date || '' }), done = h('input', { type: 'date', value: s.completed_date || '' });
      const late = !s.completed_date && s.due_date && s.due_date < today();
      wrap.append(h('div', { class: 'card' }, h('div', { class: 'bd' }, h('div', { class: 'row between' }, h('b', {}, `${s.step_no}. ${s.title}`), s.completed_date ? badge('Done', 'ok') : late ? badge('Overdue', 'bad') : badge('Pending', 'warn')),
        h('div', { class: 'form-grid' }, h('div', { class: 'field' }, h('label', {}, 'Due'), due), h('div', { class: 'field' }, h('label', {}, 'Completed'), done)),
        h('div', {}, h('button', { class: 'btn sm', onclick: async () => { try { m = await put(`/api/steps/${s.id}`, { title: s.title, due_date: due.value, completed_date: done.value, notes: s.notes }); toast('Saved'); draw(); rerender(); } catch (e) { fail(e); } } }, 'Save step')))));
    });
    if (m.status === 'deadlocked') wrap.append(h('div', {}, h('button', { class: 'btn sm', onclick: () => { const t = form([{ name: 'title', label: 'Step', required: true }, { name: 'due_date', label: 'Due', type: 'date' }]); modal({ title: 'Add a deadlock step', body: t.el, actions: [{ label: 'Add', kind: 'primary', run: async (c) => { m = await post(`/api/motions/${id}/steps`, t.get()); c(); draw(); } }] }); } }, 'Add a step')));
    return wrap;
  };
  const attach = async () => {
    const pick = await docPicker('Signed document', { status: 'signed', preset: { title: m.title + ' (signed)', doc_type: 'Resolution / written consent' } });
    modal({ title: 'Attach the signed document', body: h('div', { class: 'stack' }, pick.el, disclaimer('The document must be marked Signed in the vault before the motion can pass.')), actions: [{ label: 'Attach', kind: 'primary', run: async (c) => {
      if (!pick.value()) throw new Error('Choose or upload the document.'); await put('/api/motions/' + id, { ...m, signed_document_id: pick.value() }); c(); await refresh(); } }] });
  };
  draw();
  ref = modal({ title: m.title, wide: true, body });
}
