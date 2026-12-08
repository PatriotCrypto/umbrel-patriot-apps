import { get, post, put } from '../api.js';
import { h, pageHead, card, table, statusBadge, badge, modal, form, fail, toast, dateFmt, today, disclaimer, clear } from '../ui.js';
import { rerender, state } from '../app.js';
import { docPicker } from './shared.js';
import { signPanel } from './sign.js';

const AGENDA = {
  annual: '1. Call to order and confirmation that both owners are present\n2. Approval of the previous minutes\n3. Review of financial statements and cash position\n4. Owner compensation review and vote\n5. Annual tax distribution\n6. Insurance and loan covenant review\n7. Other business\n8. Adjournment',
  special: '1. Call to order and confirmation that both owners are present\n2. Purpose of the meeting\n3. Discussion and motions\n4. Adjournment'
};

export default async function render(root) {
  const rows = await get('/api/meetings');
  root.append(pageHead('Meeting minutes', 'Annual and special meetings: who attended, what was discussed, which motions were voted on and what needs to happen next.',
    h('button', { class: 'btn primary', onclick: () => createDialog() }, 'New meeting')),
  card('', table([
    { label: 'Date', render: (m) => dateFmt(m.meeting_date) }, { label: 'Meeting', render: (m) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); detail(m.id); } }, h('b', {}, m.title)) },
    { label: 'Type', render: (m) => (m.meeting_type === 'annual' ? 'Annual' : 'Special') }, { label: 'Attended', render: (m) => `${m.attendees.filter((a) => a.present).length} of ${m.attendees.length}` },
    { label: 'Signed minutes', render: (m) => (m.minutes_document_id ? badge('Attached', 'ok') : badge('Not yet', 'warn')) }, { label: 'Status', render: (m) => statusBadge(m.status) }
  ], rows, { empty: 'No meetings yet.' }), [], true), disclaimer('Minutes templates are for record keeping. Have an attorney review them.'));
}

function createDialog() {
  const f = form([{ name: 'meeting_type', label: 'Type', type: 'select', options: [['annual', 'Annual meeting'], ['special', 'Special meeting']] }, { name: 'title', label: 'Title', required: true, value: `Annual meeting ${new Date().getFullYear()}` },
    { name: 'meeting_date', label: 'Date', type: 'date', required: true, value: today() }, { name: 'meeting_time', label: 'Time', type: 'time' }, { name: 'location', label: 'Location' }]);
  const t = f.inputs.meeting_type.input;
  t.addEventListener('change', () => { const ti = f.inputs.title.input; if (/^(Annual|Special) meeting/.test(ti.value)) ti.value = (t.value === 'annual' ? 'Annual meeting ' + new Date().getFullYear() : 'Special meeting'); });
  modal({ title: 'New meeting', body: f.el, actions: [{ label: 'Create', kind: 'primary', run: async (close) => { const v = f.get(); v.agenda = AGENDA[v.meeting_type]; const r = await post('/api/meetings', v); close(); rerender(); detail(r.id); } }] });
}

async function detail(id) {
  const m = await get('/api/meetings/' + id);
  const locked = m.status === 'archived';
  const f = form([{ name: 'title', label: 'Title', required: true }, { name: 'meeting_date', label: 'Date', type: 'date', required: true }, { name: 'meeting_time', label: 'Time', type: 'time' }, { name: 'location', label: 'Location' },
    { name: 'agenda', label: 'Agenda', type: 'textarea', rows: 7 }, { name: 'discussion', label: 'Discussion and notes', type: 'textarea', rows: 7 }], m);
  if (locked) Object.values(f.inputs).forEach(({ input }) => { input.disabled = true; });
  const att = m.attendees.map((a) => ({ ...a, box: h('input', { type: 'checkbox', checked: a.present, disabled: locked }) }));
  const acts = m.action_items.map((a) => ({ ...a }));
  const actBox = h('div', { class: 'stack' });
  const drawActs = () => { clear(actBox); acts.forEach((a, i) => { const t = h('input', { value: a.task, placeholder: 'Task', disabled: locked }), o = h('input', { value: a.owner || '', placeholder: 'Owner', disabled: locked }), d = h('input', { type: 'date', value: a.due || '', disabled: locked });
    t.oninput = () => { a.task = t.value; }; o.oninput = () => { a.owner = o.value; }; d.oninput = () => { a.due = d.value; };
    actBox.append(h('div', { class: 'row' }, h('div', { class: 'field' }, t), h('div', { class: 'field' }, o), d, locked ? null : h('button', { class: 'btn sm danger', onclick: () => { acts.splice(i, 1); drawActs(); } }, 'Remove'))); }); };
  drawActs();
  const motions = m.motions.length ? table([{ label: 'Motion', key: 'title' }, { label: 'Votes', render: (x) => x.votes.map((v) => `${v.name}: ${v.vote || '-'}`).join(' · ') }, { label: 'Result', render: (x) => statusBadge(x.status) }], m.motions) : h('p', { class: 'muted' }, 'No motions tied to this meeting yet.');
  const save = async (status) => {
    const v = f.get(); v.attendees = att.map((a) => ({ holder_id: a.holder_id, name: a.name, present: a.box.checked })); v.action_items = acts.filter((a) => a.task.trim()); v.meeting_type = m.meeting_type; v.status = status || m.status;
    await put('/api/meetings/' + id, v);
  };
  const sigHost = h('div', {}); if (m.status !== 'scheduled') signPanel('meeting', id, { onChange: () => rerender() }).then((p) => sigHost.append(p)).catch(() => {});
  const body = h('div', { class: 'stack' },
    h('div', { class: 'row' }, statusBadge(m.status), h('span', { class: 'muted' }, m.meeting_type === 'annual' ? 'Annual meeting' : 'Special meeting'), locked ? badge('Locked', 'info') : null),
    f.el, h('h3', {}, 'Attendees'), h('div', { class: 'row' }, att.map((a) => h('label', { class: 'row' }, a.box, a.name))),
    h('h3', {}, 'Motions and votes'), motions, h('div', {}, locked ? null : h('a', { class: 'btn sm', href: '#/votes' }, 'Go to Votes to add a motion for this meeting')),
    h('h3', {}, 'Action items'), actBox, locked ? null : h('div', {}, h('button', { class: 'btn sm', onclick: () => { acts.push({ task: '', owner: '', due: '' }); drawActs(); } }, 'Add action item')),
    h('h3', {}, 'Signatures'), m.status === 'scheduled' ? h('p', { class: 'muted' }, 'Mark the meeting held, then each attendee can sign the minutes here.') : sigHost,
    h('h3', {}, 'Signed minutes'), m.minutes_document_id ? h('a', { href: `/api/documents/${m.minutes_document_id}/file`, target: '_blank', rel: 'noopener' }, 'Open the attached signed minutes') : h('p', { class: 'muted' }, 'Once the attendees sign above, the signed minutes are stored for you. You can still attach a scan.'));
  const actions = [];
  if (!locked) actions.push({ label: 'Save', run: async () => { await save(); toast('Saved'); rerender(); } });
  if (!locked && m.status === 'scheduled') actions.push({ label: 'Save and mark held', run: async (c) => { await save('held'); c(); toast('Marked held'); rerender(); } });
  if (!locked) actions.push({ label: 'Save and archive', kind: 'primary', run: async (c) => { await save('archived'); c(); toast('Archived. The minutes are now locked.'); rerender(); } });
  actions.unshift({ label: 'Minutes PDF', run: async () => { if (!locked) await save(); window.open(`/api/meetings/${id}/pdf`, '_blank'); } });
  actions.push({ label: m.minutes_document_id ? 'Replace signed minutes' : 'Attach signed minutes', run: async () => {
    const pick = await docPicker('Signed minutes', { status: 'signed', preset: { title: `${m.title} signed minutes`, doc_type: 'Meeting minutes' } });
    modal({ title: 'Attach signed minutes', body: pick.el, actions: [{ label: 'Attach', kind: 'primary', run: async (c2) => { if (!pick.value()) throw new Error('Choose or upload the document.'); await put('/api/meetings/' + id, locked ? { minutes_document_id: pick.value() } : { ...(await collect()), minutes_document_id: pick.value() }); c2(); toast('Attached'); rerender(); } }] });
  } });
  const collect = async () => { const v = f.get(); v.attendees = att.map((a) => ({ holder_id: a.holder_id, name: a.name, present: a.box.checked })); v.action_items = acts.filter((a) => a.task.trim()); v.meeting_type = m.meeting_type; v.status = m.status; return v; };
  modal({ title: m.title, wide: true, body, actions });
}
