// Reusable view pieces: headings, tiles, panels, and a small form dialog.
import { h, svg, modal, btn, n0, n1 } from './ui.js';

export function viewHead(title, ...right) {
  return h('div', { class: 'view-head' }, h('h2', null, title), h('div', { class: 'spacer' }), ...right);
}

export function tabBar(tabs, cur, pick) {
  return h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) =>
    h('button', { class: id === cur ? 'on' : '', role: 'tab', onclick: () => pick(id) }, label)));
}

export function tile(o) {
  return h(o.onclick ? 'button' : 'div', { class: 'tile ' + (o.kind || '') + (o.onclick ? '' : ' static'), onclick: o.onclick, type: o.onclick ? 'button' : null },
    h('div', { class: 't-title' }, o.title),
    h('div', { class: 't-big' }, o.big, o.unit ? h('small', null, o.unit) : null),
    o.sub ? h('div', { class: 't-sub' }, o.sub) : null);
}

export function panel(title, body, ...headExtra) {
  return h('div', { class: 'panel' },
    title ? h('div', { class: 'panel-head' }, h('h3', null, title), h('div', { class: 'spacer' }), ...headExtra) : null,
    body);
}

// A ring gauge: frac 0..1 around the circle, big text in the middle.
export function ring(o) {
  const R = 52; const C = 2 * Math.PI * R;
  const f = Math.max(0, Math.min(1, o.frac || 0));
  const el = h(o.onclick ? 'button' : 'div', { class: 'ringbox ' + (o.kind || '') + (o.onclick ? '' : ' static'), onclick: o.onclick, type: o.onclick ? 'button' : null },
    svg('svg', { viewBox: '0 0 130 130', class: 'ringsvg', role: 'img', 'aria-label': `${o.title}: ${o.big} ${o.unit || ''}` },
      svg('circle', { class: 'track', cx: 65, cy: 65, r: R, fill: 'none', 'stroke-width': 12 }),
      svg('circle', { class: 'arc', cx: 65, cy: 65, r: R, fill: 'none', 'stroke-width': 12, 'stroke-linecap': 'round',
        'stroke-dasharray': `${(C * f).toFixed(1)} ${C.toFixed(1)}`, transform: 'rotate(-90 65 65)' }),
      svg('text', { class: 'r-big', x: 65, y: o.unit ? 66 : 72, 'text-anchor': 'middle' }, String(o.big)),
      o.unit ? svg('text', { class: 'r-unit', x: 65, y: 86, 'text-anchor': 'middle' }, o.unit) : null),
    h('div', { class: 'r-title' }, o.title),
    o.sub ? h('div', { class: 'r-sub' }, o.sub) : null);
  return el;
}

// A water tank: the fill height is how full it is.
export function tank(o) {
  const f = Math.max(0, Math.min(1, o.frac || 0));
  return h(o.onclick ? 'button' : 'div', { class: 'tankcard ' + (o.cls || '') + (o.onclick ? '' : ' static'), onclick: o.onclick, type: o.onclick ? 'button' : null },
    h('div', { class: 'tank', role: 'img', 'aria-label': `${o.title} ${Math.round(f * 100)} percent` },
      h('div', { class: 'fill', style: { height: (f * 100).toFixed(0) + '%' } }),
      h('div', { class: 'pct' }, Math.round(f * 100) + '%')),
    h('div', { class: 'tk-body' },
      h('div', { class: 't-title' }, o.title),
      h('div', { class: 't-big' }, o.big, o.unit ? h('small', null, o.unit) : null),
      o.days != null ? h('div', { class: 'tk-days' }, o.days) : null,
      o.sub ? h('div', { class: 't-sub' }, o.sub) : null));
}

// days as text: very large means rain refill covers the need, so it never runs out
export const dayStr = (d, f) => (d == null ? '-' : d >= 3650 ? '\u221e' : (f || n1)(d));

// bar colour for "days I have" against the goal
export function daysKind(days, target) {
  if (days == null) return 'crit';
  return days < target / 3 ? 'crit' : days < target ? 'warn' : 'good';
}

// What an expiry date means, as a badge kind and short text
export function expText(f) {
  if (f.expStatus === 'none') return { text: '', kind: '' };
  if (f.expStatus === 'expired') return { text: `expired ${-f.expDays}d ago`, kind: 'crit' };
  if (f.expDays < 60) return { text: `${f.expDays}d left`, kind: 'warn' };
  if (f.expDays < 730) return { text: `${Math.round(f.expDays / 30)} mo left`, kind: f.expStatus === 'soon' ? 'warn' : '' };
  return { text: `${Math.round(f.expDays / 365)} yr left`, kind: '' };
}

// A simple dialog with labelled fields.
// fields: [{ key, label, type: text|number|date|select, options, hint, req, step, min, placeholder, value, wide }]
// o: { title, fields, onSave(values) -> true to close, onDelete, preview(values) -> text, note, extra }
export function formModal(o) {
  const inputs = {};
  const body = h('div');
  if (o.note) body.append(h('p', { class: 'hint', style: { marginTop: 0 } }, o.note));
  const form = h('div', { class: 'form' });
  const advForm = h('div', { class: 'form' });
  const details = h('details', { class: 'adv' }, h('summary', null, o.advTitle || 'Adjust the numbers'), advForm);
  const pv = o.preview ? h('div', { class: 'preview' }) : null;

  const read = () => {
    const v = {};
    for (const f of o.fields) v[f.key] = inputs[f.key].value;
    return v;
  };
  const update = () => { if (pv) pv.textContent = o.preview(read()); };

  for (const f of o.fields) {
    let el;
    if (f.type === 'select') {
      el = h('select', { onchange: () => { if (o.onField) o.onField(f.key, el.value, inputs); update(); } },
        f.options.map(([val, label]) => h('option', { value: val, selected: String(val) === String(f.value) }, label)));
    } else {
      el = h('input', {
        type: f.type || 'text', value: f.value == null ? '' : f.value, placeholder: f.placeholder || '',
        step: f.type === 'number' ? (f.step || 'any') : null, min: f.min != null ? f.min : null, inputmode: f.type === 'number' ? 'decimal' : null,
        autocomplete: 'off', oninput: update,
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } },
      });
    }
    inputs[f.key] = el;
    (f.adv ? advForm : form).append(h('div', { class: 'field' + (f.wide ? ' f-long' : '') + (f.hidden ? ' hide' : ''), 'data-key': f.key },
      h('label', { class: 'lbl' }, f.label, f.req ? h('span', { class: 'req' }, ' *') : null), el,
      f.hint ? h('div', { class: 'hint' }, f.hint) : null));
  }
  body.append(form);
  if (o.fields.some((f) => f.adv)) body.append(details);
  if (o.extra) body.append(o.extra);
  if (pv) body.append(pv);

  let m;
  async function save() {
    const r = await o.onSave(read());
    if (r) m.close();
  }
  const buttons = [];
  if (o.onDelete) buttons.push(btn('Delete', async () => { if (await o.onDelete()) m.close(); }, 'danger left'));
  buttons.push(btn('Cancel', () => m.close(), 'ghost'), btn(o.saveText || 'Save', save, 'primary'));
  m = modal({ title: o.title, body, buttons });
  update();
  return { modal: m, inputs, update, root: body, details };
}

export { n0, n1 };
