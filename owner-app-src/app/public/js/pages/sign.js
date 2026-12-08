// Electronic signatures: a pad to draw on (or a typed name), and a panel showing who has signed a record.
import { get, post } from '../api.js';
import { h, modal, form, fail, toast, badge, dtFmt, clear } from '../ui.js';

export const AGREE = (name) => `I, ${name || 'the signer'}, agree to sign this record electronically. I understand that my electronic signature is intended to have the same effect as my handwritten signature, and that this signature, the date and time, and a fingerprint of the record's contents are stored permanently and cannot be changed.`;

function sigPad() {
  const canvas = h('canvas', { class: 'sigpad', width: 560, height: 180, 'aria-label': 'Draw your signature here' });
  const ctx = canvas.getContext('2d');
  const reset = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.strokeStyle = '#111'; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; };
  reset();
  let drawing = false, last = null, inked = false;
  const pt = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * (canvas.width / r.width), (e.clientY - r.top) * (canvas.height / r.height)]; };
  canvas.addEventListener('pointerdown', (e) => { drawing = true; last = pt(e); canvas.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.arc(last[0], last[1], 1.2, 0, 7); ctx.fillStyle = '#111'; ctx.fill(); inked = true; e.preventDefault(); });
  canvas.addEventListener('pointermove', (e) => { if (!drawing) return; const p = pt(e); ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke(); last = p; e.preventDefault(); });
  const stop = () => { drawing = false; };
  canvas.addEventListener('pointerup', stop); canvas.addEventListener('pointercancel', stop);
  return { el: canvas, clear: () => { reset(); inked = false; }, empty: () => !inked, png: () => canvas.toDataURL('image/png') };
}

// Opens the signing dialog for one owner. Calls onDone(status) after the signature is saved.
export function signDialog(entity, id, signer, onDone) {
  const pad = sigPad();
  let method = 'drawn';
  const typed = h('input', { type: 'text', placeholder: 'Type your full legal name', autocomplete: 'off', maxlength: 120 });
  const preview = h('div', { class: 'sigtyped', hidden: true });
  typed.oninput = () => { preview.hidden = !typed.value.trim(); preview.textContent = typed.value; };
  const drawBox = h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Draw with a finger, stylus or mouse.'), pad.el, h('div', {}, h('button', { class: 'btn sm', type: 'button', onclick: () => pad.clear() }, 'Clear')));
  const typeBox = h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Your typed name below becomes your signature.'), preview);
  const modeBtns = h('div', { class: 'seg' });
  const drawModes = () => { clear(modeBtns); [['drawn', 'Draw it'], ['typed', 'Type it']].forEach(([k, l]) => modeBtns.append(h('button', { class: method === k ? 'on' : '', onclick: () => { method = k; drawBox.hidden = k !== 'drawn'; typeBox.hidden = k !== 'typed'; drawModes(); } }, l))); };
  drawModes(); typeBox.hidden = true;
  const name = h('div', { class: 'field' }, h('label', {}, 'Full legal name *'), typed);
  const agree = h('input', { type: 'checkbox' });
  const body = h('div', { class: 'stack' },
    h('p', {}, h('b', {}, signer.name), ' is signing. The person named here should be the one holding the device.'),
    modeBtns, drawBox, typeBox, name,
    h('div', { class: 'agree' }, AGREE(signer.name)),
    h('label', { class: 'row' }, agree, 'I agree'));
  modal({ title: 'Sign: ' + signer.name, wide: true, body, actions: [{ label: 'Sign', kind: 'primary', run: async (close) => {
    if (!agree.checked) throw new Error('Tick the box to agree before signing.');
    if (!typed.value.trim()) throw new Error('Type your full legal name.');
    if (method === 'drawn' && pad.empty()) throw new Error('Draw your signature first, or switch to Type it.');
    const s = await post(`/api/signatures/${entity}/${id}/sign`, { holder_id: signer.holder_id, method, typed_name: typed.value.trim(), image: method === 'drawn' ? pad.png() : undefined, agree: true });
    close(); toast(s.complete ? 'Signed. Everyone has signed.' : 'Signed'); onDone && onDone(s);
  } }] });
}

// A panel listing every signer and their state. host is re-rendered after each change.
export async function signPanel(entity, id, { onChange, canSign = true } = {}) {
  const host = h('div', { class: 'stack' });
  const draw = async () => {
    const s = await get(`/api/signatures/${entity}/${id}`);
    clear(host);
    if (s.voided) host.append(h('div', { class: 'alert warn' }, h('div', { class: 't' }, 'This record was voided.')));
    host.append(...s.signers.map((x) => h('div', { class: 'sig' }, h('b', {}, x.name),
      x.signed ? h('div', { class: 'sigstate' },
        x.signature.method === 'drawn' ? h('img', { class: 'sigimg', src: x.signature.image_url, alt: 'Signature of ' + x.name }) : h('span', { class: 'sigtyped' }, x.signature.typed_name),
        h('span', { class: 'small muted' }, dtFmt(x.signed_at || x.signature.signed_at)), x.signature.valid === false ? badge('Record changed after signing', 'bad') : badge('Signed', 'ok'))
        : canSign && !s.voided ? h('button', { class: 'btn sm primary', onclick: () => signDialog(entity, id, { holder_id: x.holder_id, name: x.name }, async (r) => { await draw(); onChange && onChange(r); }) }, 'Sign on this screen') : badge('Waiting', 'warn'))));
    if (!s.signers.length) host.append(h('p', { class: 'muted' }, 'No one is listed to sign yet.'));
    if (s.complete) host.append(s.document ? h('div', { class: 'row' }, badge('Signed copy stored', 'ok'), h('a', { href: `/api/documents/${s.document.id}/file`, target: '_blank', rel: 'noopener' }, `${s.document.title}`))
      : h('div', { class: 'row' }, badge('Everyone signed', 'ok'), h('button', { class: 'btn sm', onclick: async () => { try { await post(`/api/signatures/${entity}/${id}/finalize`); toast('Signed copy created'); await draw(); onChange && onChange(); } catch (e) { fail(e); } } }, 'Create the signed copy')));
    else if (s.locked) host.append(h('p', { class: 'small muted' }, 'Because someone has signed, this record can no longer be changed.'));
    return s;
  };
  await draw();
  return host;
}
