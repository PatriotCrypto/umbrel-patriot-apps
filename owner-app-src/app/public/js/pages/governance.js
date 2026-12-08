import { get, post, put } from '../api.js';
import { h, pageHead, card, table, statusBadge, badge, seg, modal, form, fail, toast, dateFmt, today, disclaimer, clear, alertBox } from '../ui.js';
import { rerender, state } from '../app.js';
import { signPanel } from './sign.js';
import { docOptions, docPicker } from './shared.js';

let tab = 'res';
const INSTR = [['shareholder_agreement', 'Shareholder agreement'], ['articles', 'Articles of Incorporation'], ['bylaws', 'Bylaws'], ['other', 'Other']];
const TEMPLATES = {
  blank: ['', 'RESOLVED, that [describe the action approved].\n\nFURTHER RESOLVED, that the owners are authorized to take the steps needed to carry out this resolution.'],
  comp: ['Annual owner compensation', 'RESOLVED, that the annual compensation of each owner for the coming year is approved as follows: [describe amounts and effective date].'],
  tax: ['Annual tax distribution', 'RESOLVED, that the company will make a distribution to its owners in proportion to their ownership to cover income taxes on the company\'s pass-through income, in the amount and on the date described here: [amount and date].'],
  borrow: ['Approval to borrow or guarantee debt', 'RESOLVED, that the company is authorized to borrow or guarantee [amount] from or for [lender] on the terms described in [attached term sheet], and that [authorized signer] may sign the related documents.'],
  capital: ['Capital purchase', 'RESOLVED, that the company is authorized to purchase [asset] for a price not to exceed [amount], to be paid as follows: [payment terms].'],
  amend: ['Amendment of an agreement or governing document', 'RESOLVED, that [the shareholder agreement / the articles / the bylaws] is amended as described in the attached amendment, effective [date].']
};

export default async function render(root) {
  const body = h('div', { class: 'stack' });
  const draw = async () => { clear(body); await (tab === 'res' ? resolutions(body) : amendments(body)); };
  root.append(pageHead('Amendments and consents', 'Log changes to the governing documents and keep the written consents that both owners sign.',
    h('button', { class: 'btn primary', onclick: () => (tab === 'res' ? resolutionDialog() : amendDialog()) }, tab === 'res' ? 'Draft a consent' : 'Log an amendment')),
  seg([['res', 'Written consents'], ['amend', 'Amendments']], tab, (k) => { tab = k; rerender(); }), body);
  await draw();
}

async function resolutions(body) {
  const rows = await get('/api/resolutions');
  body.append(card('', table([
    { label: 'Number', render: (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); resolutionDetail(r.id); } }, r.number) },
    { label: 'Title', key: 'title' }, { label: 'Date', render: (r) => dateFmt(r.resolution_date) },
    { label: 'Signatures', render: (r) => `${r.signatures.filter((s) => s.signed_date || s.signed_at).length} of ${r.signatures.length}` },
    { label: 'Status', render: (r) => statusBadge(r.status) }
  ], rows, { empty: 'No written consents yet. Draft one, then have each owner sign it on this screen.' }), [], true),
  disclaimer('Written consents are templates. Have an attorney review them before they are signed.'));
}

function resolutionDialog() {
  const tsel = form([{ name: 't', label: 'Start from', type: 'select', options: Object.entries(TEMPLATES).map(([k, v]) => [k, v[0] || 'Blank']) }]);
  const f = form([{ name: 'title', label: 'Title', required: true }, { name: 'resolution_date', label: 'Date', type: 'date', value: today() }, { name: 'category', label: 'Decision type', type: 'select', options: [['', 'None'], ...state.settings.categories.map((c) => [c.name, c.name])] },
    { name: 'body', label: 'Resolution text', type: 'textarea', rows: 9, required: true, value: TEMPLATES.blank[1] }]);
  tsel.inputs.t.input.addEventListener('change', () => { const t = TEMPLATES[tsel.get().t]; f.inputs.body.input.value = t[1]; if (t[0] && !f.inputs.title.input.value) f.inputs.title.input.value = t[0]; });
  modal({ title: 'Draft a written consent', wide: true, body: h('div', { class: 'stack' }, tsel.el, f.el, disclaimer('Template language only. Have an attorney review before signing.')), actions: [{ label: 'Create draft', kind: 'primary', run: async (close) => { const r = await post('/api/resolutions', f.get()); close(); toast(`Created ${r.number}`); rerender(); resolutionDetail(r.id); } }] });
}

async function resolutionDetail(id) {
  const r = await get('/api/resolutions/' + id);
  const body = h('div', { class: 'stack' });
  const panel = await signPanel('resolution', id, { onChange: () => { rerender(); } });
  const locked = r.status === 'signed' || r.signatures.some((s) => s.signed_date || s.signed_at);
  body.append(h('div', { class: 'row' }, statusBadge(r.status), h('span', { class: 'muted' }, `${r.number} · ${dateFmt(r.resolution_date)}`)),
    h('div', { class: 'card' }, h('div', { class: 'bd' }, h('b', {}, r.title), h('p', { style: '' }, r.body))),
    h('div', { class: 'row' }, h('a', { class: 'btn', href: `/api/resolutions/${id}/pdf`, target: '_blank', rel: 'noopener' }, 'Open draft PDF'), !locked ? h('button', { class: 'btn', onclick: () => { modalRef.close(); editResolution(r); } }, 'Edit text') : null),
    h('h3', {}, 'Signatures'), panel,
    h('h3', {}, 'Signed copy'),
    r.signed_document ? h('div', { class: 'row' }, badge('Attached', 'ok'), h('a', { href: `/api/documents/${r.signed_document.id}/file`, target: '_blank', rel: 'noopener' }, `${r.signed_document.title} (v${r.signed_document.version})`), r.signed_document.status !== 'signed' ? badge('Document still marked ' + r.signed_document.status, 'warn') : null) : h('p', { class: 'muted' }, 'Once every owner has signed above, the signed copy is created and stored for you. You can still attach a scan of a paper-signed copy if you have one.'));
  const modalRef = modal({ title: r.title, wide: true, body, actions: [{ label: r.signed_document ? 'Replace signed copy' : 'Attach signed copy', run: async () => {
    const pick = await docPicker('Signed copy', { status: 'signed', preset: { title: `${r.number} signed consent`, doc_type: 'Resolution / written consent' } });
    modal({ title: 'Attach the signed copy', body: pick.el, actions: [{ label: 'Attach', kind: 'primary', run: async (c2) => { if (!pick.value()) throw new Error('Choose or upload the signed document.'); await post(`/api/resolutions/${id}/attach`, { document_id: pick.value() }); c2(); modalRef.close(); toast('Attached'); rerender(); resolutionDetail(id); } }] });
  } }] });
}
function editResolution(r) {
  const f = form([{ name: 'title', label: 'Title', required: true }, { name: 'resolution_date', label: 'Date', type: 'date' }, { name: 'body', label: 'Resolution text', type: 'textarea', rows: 9, required: true }], r);
  modal({ title: 'Edit ' + r.number, wide: true, body: f.el, actions: [{ label: 'Save', kind: 'primary', run: async (close) => { await put('/api/resolutions/' + r.id, f.get()); close(); rerender(); resolutionDetail(r.id); } }] });
}

async function amendments(body) {
  const rows = await get('/api/amendments');
  const link = (d) => (d ? h('a', { href: `/api/documents/${d.id}/file`, target: '_blank', rel: 'noopener' }, `${d.title} v${d.version}`) : h('span', { class: 'faint' }, '-'));
  body.append(card('', table([
    { label: 'Effective', render: (a) => dateFmt(a.effective_date) || h('span', { class: 'faint' }, 'not set') }, { label: 'Instrument', render: (a) => INSTR.find((i) => i[0] === a.instrument)[1] },
    { label: 'Amendment', render: (a) => h('div', {}, h('b', {}, a.title), a.summary ? h('div', { class: 'small muted' }, a.summary) : null) },
    { label: 'Old version', render: (a) => link(a.old_document) }, { label: 'New version', render: (a) => link(a.new_document) }, { label: 'Status', render: (a) => statusBadge(a.status) },
    { label: '', render: (a) => h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => amendSign(a) }, 'Signatures'), h('button', { class: 'btn sm', onclick: () => amendDialog(a) }, 'Edit')) }
  ], rows, { empty: 'No amendments logged yet.' }), [], true));
}

async function amendDialog(a) {
  const opts = await docOptions('None linked');
  const f = form([{ name: 'instrument', label: 'What is amended', type: 'select', options: INSTR }, { name: 'title', label: 'Title', required: true }, { name: 'effective_date', label: 'Effective date', type: 'date' },
    { name: 'status', label: 'Status', type: 'select', options: [['proposed', 'Proposed'], ['adopted', 'Adopted']] },
    { name: 'summary', label: 'Summary of the change', type: 'textarea', rows: 4 }, { name: 'old_document_id', label: 'Old version', type: 'select', options: opts }, { name: 'new_document_id', label: 'New version', type: 'select', options: opts },
    { name: 'supersede_old', label: 'When adopted, mark the old version Superseded', type: 'checkbox', value: !a }], a || {});
  modal({ title: a ? 'Edit amendment' : 'Log an amendment', wide: true, body: h('div', { class: 'stack' }, f.el, disclaimer('Upload the old and new documents in the Document vault first so you can link them here.')), actions: [{ label: 'Save', kind: 'primary', run: async (close) => { const v = f.get(); await (a ? put('/api/amendments/' + a.id, v) : post('/api/amendments', v)); close(); toast('Saved'); rerender(); } }] });
}

async function amendSign(a) {
  const panel = await signPanel('amendment', a.id, { onChange: () => rerender() });
  modal({ title: 'Sign: ' + a.title, wide: true, body: h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Every owner signs to confirm the amendment. Once anyone signs, the amendment record is locked.'), panel) });
}
