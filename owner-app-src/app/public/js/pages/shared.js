import { get } from '../api.js';
import { h, form } from '../ui.js';
import { uploadDialog } from './documents.js';

export async function docOptions(blank = 'None') {
  const docs = await get('/api/documents?all=1');
  return [['', blank], ...docs.map((d) => [d.id, `${d.title} (v${d.version}, ${d.status})`])];
}
// A picker that lets the user choose an existing document or upload a new one on the spot.
export async function docPicker(label, { status = 'signed', preset = {} } = {}) {
  const types = await get('/api/documents/types');
  const f = form([{ name: 'id', label, type: 'select', options: await docOptions('Choose a document…') }]);
  const sel = f.inputs.id.input;
  const up = h('button', { class: 'btn sm', type: 'button', onclick: () => uploadDialog(types, { status, ...preset }, async (r) => {
    sel.append(h('option', { value: r.id, selected: true }, 'Just uploaded')); sel.value = String(r.id);
  }) }, 'Upload a new document instead');
  return { el: h('div', { class: 'stack' }, f.el, up), value: () => (sel.value ? Number(sel.value) : null) };
}
export const holderName = (hs, id) => (hs.find((x) => x.id === id) || {}).name || '';
