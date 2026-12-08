import { get, post, patch, uploadDoc } from '../api.js';
import { h, pageHead, card, table, statusBadge, badge, modal, form, fail, toast, bytes, dateFmt, dtFmt, disclaimer, clear, alertBox } from '../ui.js';
import { rerender } from '../app.js';

const filters = { q: '', type: '', status: '' };
const STATUS = [['draft', 'Draft'], ['signed', 'Signed'], ['superseded', 'Superseded']];

function highlight(snip) {
  if (!snip) return null;
  const out = h('div', { class: 'small muted' });
  snip.split(/(\u0001[^\u0002]*\u0002)/).forEach((p) => out.append(p.startsWith('\u0001') ? h('mark', {}, p.slice(1, -1)) : document.createTextNode(p)));
  return out;
}

export default async function render(root) {
  const types = await get('/api/documents/types');
  const list = h('div', {});
  const load = async () => {
    const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    const docs = await get('/api/documents' + (qs ? '?' + qs : ''));
    clear(list);
    list.append(card('', table([
      { label: 'Document', render: (d) => h('div', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); detail(d.id); } }, h('b', {}, d.title)), h('div', { class: 'small muted' }, d.filename), highlight(d.snippet)) },
      { label: 'Type', key: 'doc_type' }, { label: 'Effective', render: (d) => dateFmt(d.effective_date) || h('span', { class: 'faint' }, '-') },
      { label: 'Status', render: (d) => statusBadge(d.status) }, { label: 'Version', render: (d) => `v${d.version}` + (d.versions > 1 ? ` of ${d.versions}` : '') },
      { label: 'Size', render: (d) => bytes(d.size) }
    ], docs, { empty: filters.q ? 'No documents match that search.' : 'No documents yet. Upload the first one.' }), [], true));
  };
  const q = h('input', { type: 'search', placeholder: 'Search titles, notes and the text inside documents', value: filters.q });
  let t; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { filters.q = q.value; load().catch(fail); }, 250); });
  const sel = (key, label, opts) => { const s = h('select', {}, h('option', { value: '' }, label), opts.map(([v, l]) => h('option', { value: v, selected: filters[key] === v }, l))); s.onchange = () => { filters[key] = s.value; load().catch(fail); }; return s; };
  root.append(pageHead('Document vault', 'Signed agreements, amendments, closing documents, loan and insurance papers. Every version is kept and nothing is ever overwritten.',
    h('button', { class: 'btn primary', onclick: () => uploadDialog(types) }, 'Upload a document')),
  h('div', { class: 'row' }, h('div', { class: 'field grow' }, q), h('div', { class: 'field fit' }, sel('type', 'All types', types.map((x) => [x, x]))), h('div', { class: 'field fit' }, sel('status', 'Any status', STATUS))), list,
  disclaimer('Searching reads the text of PDF, Word and text files. A scanned page with no text layer is stored but cannot be searched.'));
  await load();
}

export function uploadDialog(types, preset = {}, after) {
  const file = h('input', { type: 'file', accept: '.pdf,.doc,.docx,.odt,.rtf,.txt,.md,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.tif,.tiff' });
  const f = form([
    { name: 'title', label: 'Title', required: true, value: preset.title }, { name: 'doc_type', label: 'Type', type: 'select', options: types, value: preset.doc_type },
    { name: 'effective_date', label: 'Effective date', type: 'date', value: preset.effective_date }, { name: 'status', label: 'Status', type: 'select', options: STATUS, value: preset.status || 'draft' },
    { name: 'notes', label: 'Notes', type: 'textarea', rows: 2, value: preset.notes },
    ...(preset.series_id ? [{ name: 'change_note', label: 'What changed in this version?', type: 'textarea', rows: 2 }, { name: 'supersede_previous', label: 'Mark the previous version Superseded', type: 'checkbox', value: true }] : [])
  ]);
  const prog = h('div', { class: 'bar', hidden: true }, h('i'));
  file.addEventListener('change', () => { if (file.files[0] && !f.inputs.title.input.value) f.inputs.title.input.value = file.files[0].name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '); });
  modal({ title: preset.series_id ? `New version of ${preset.title}` : 'Upload a document', body: h('div', { class: 'stack' }, h('div', { class: 'field' }, h('label', {}, 'File *'), file), f.el, prog), actions: [{ label: 'Store document', kind: 'primary', run: async (close) => {
    if (!file.files[0]) throw new Error('Choose a file.');
    const meta = { ...f.get(), series_id: preset.series_id };
    prog.hidden = false;
    const r = await uploadDoc(file.files[0], meta, (p) => { prog.firstChild.style.width = Math.round(p * 100) + '%'; });
    close(); toast(r.duplicate_of ? `Stored. Note: the same file is already in the vault as "${r.duplicate_of.title}".` : r.text_indexed ? 'Stored and indexed for search.' : 'Stored. No searchable text was found in it.');
    if (after) after(r); else rerender();
  } }] });
}

async function detail(id) {
  const d = await get('/api/documents/' + id);
  const body = h('div', { class: 'stack' });
  const draw = () => {
    clear(body);
    body.append(h('dl', { class: 'kv' }, h('dt', {}, 'Type'), h('dd', {}, d.doc_type), h('dt', {}, 'Effective'), h('dd', {}, dateFmt(d.effective_date) || '-'), h('dt', {}, 'Status'), h('dd', {}, statusBadge(d.status)),
      h('dt', {}, 'File'), h('dd', {}, `${d.filename} · ${bytes(d.size)}`), h('dt', {}, 'Checksum'), h('dd', { class: 'mono' }, d.sha256.slice(0, 24) + '…'), h('dt', {}, 'Notes'), h('dd', {}, d.notes || '-'),
      d.used_in_ledger.length ? [h('dt', {}, 'Authorizes'), h('dd', {}, `${d.used_in_ledger.length} share transaction(s)`)] : null),
    h('div', { class: 'row' },
      h('a', { class: 'btn', href: `/api/documents/${d.id}/file`, target: '_blank', rel: 'noopener' }, 'Open'),
      h('a', { class: 'btn', href: `/api/documents/${d.id}/file?download=1` }, 'Download'),
      h('button', { class: 'btn', onclick: async () => { const r = await get(`/api/documents/${d.id}/verify`); toast(r.ok ? 'The stored file matches its checksum.' : 'WARNING: the stored file does not match its checksum.', !r.ok); } }, 'Check integrity'),
      h('button', { class: 'btn', onclick: () => edit() }, 'Edit details')),
    h('h3', {}, 'Versions'),
    table([{ label: 'Version', render: (v) => `v${v.version}` }, { label: 'Added', render: (v) => dtFmt(v.created_at) }, { label: 'Status', render: (v) => statusBadge(v.status) }, { label: 'Change', render: (v) => v.change_note || '' },
      { label: '', render: (v) => h('a', { href: `/api/documents/${v.id}/file`, target: '_blank', rel: 'noopener' }, 'Open') }], d.versions));
  };
  const edit = () => {
    const f = form([{ name: 'title', label: 'Title', required: true }, { name: 'doc_type', label: 'Type', type: 'select', options: [...new Set([d.doc_type])].concat([]) }, { name: 'effective_date', label: 'Effective date', type: 'date' }, { name: 'status', label: 'Status', type: 'select', options: STATUS }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 3 }], d);
    get('/api/documents/types').then((ts) => { const s = f.inputs.doc_type.input; clear(s); [...new Set([d.doc_type, ...ts])].forEach((t) => s.append(h('option', { value: t, selected: t === d.doc_type }, t))); });
    modal({ title: 'Edit details', body: h('div', { class: 'stack' }, h('p', { class: 'muted small' }, 'The file itself never changes. To replace it, upload a new version.'), f.el), actions: [{ label: 'Save', kind: 'primary', run: async (close) => { await patch('/api/documents/' + d.id, f.get()); close(); toast('Saved'); rerender(); } }] });
  };
  draw();
  const m = modal({ title: d.title, wide: true, body, actions: [{ label: 'Upload a new version', run: async (close) => { close(); const types = await get('/api/documents/types'); uploadDialog(types, { title: d.title, doc_type: d.doc_type, effective_date: d.effective_date, series_id: d.series_id, status: 'draft' }); } }] });
  return m;
}
