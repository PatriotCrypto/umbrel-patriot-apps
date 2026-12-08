// DOM helpers and shared widgets. Nothing here uses innerHTML with data, so stored text can never run as code.
// Make append() ignore null/false (conditional children) and accept nested arrays everywhere.
const nativeAppend = Element.prototype.append;
Element.prototype.append = function (...kids) { nativeAppend.apply(this, kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false)); };
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k in el && k !== 'list' && k !== 'form') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids.flat(Infinity)) { if (k === null || k === undefined || k === false) continue; el.append(k instanceof Node ? k : document.createTextNode(String(k))); }
}
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
export const svg = (path) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', path); s.append(p); return s; };

// ----- formatting -----
export const money = (c) => (c === null || c === undefined ? '' : (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
export const money0 = (c) => (c === null || c === undefined ? '' : (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }));
export const num = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString('en-US'));
export const pct = (n) => `${(Math.round(n * 100) / 100).toFixed(2)}%`;
export const bytes = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(0) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
export function dateFmt(s) { if (!s) return ''; const [y, m, d] = s.slice(0, 10).split('-'); return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+m - 1]} ${+d}, ${y}`; }
export const dtFmt = (iso) => (iso ? new Date(iso).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '');
export const dollarsToCents = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(/[$,\s]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) : NaN; };
export const centsToDollars = (c) => (c === null || c === undefined ? '' : (c / 100).toFixed(2));
export const today = () => new Date().toLocaleDateString('en-CA');

// ----- small widgets -----
export const badge = (text, kind = '') => h('span', { class: 'badge ' + kind }, text);
export const alertBox = (kind, ...kids) => h('div', { class: 'alert ' + kind }, h('div', { class: 't' }, ...kids));
export const statusBadge = (s) => badge({ draft: 'Draft', signed: 'Signed', superseded: 'Superseded', open: 'Open', passed: 'Passed', failed: 'Failed', deadlocked: 'Deadlocked', withdrawn: 'Withdrawn', proposed: 'Proposed', adopted: 'Adopted', partially_signed: 'Partly signed', scheduled: 'Scheduled', held: 'Held', archived: 'Archived' }[s] || s,
  { signed: 'ok', passed: 'ok', adopted: 'ok', held: 'ok', archived: 'info', failed: 'bad', deadlocked: 'bad', superseded: '', draft: 'warn', open: 'info', proposed: 'info', partially_signed: 'warn', withdrawn: '' }[s] || '');

export function toast(msg, bad = false) {
  let box = document.querySelector('.toasts');
  if (!box) { box = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.append(box); }
  const t = h('div', { class: 'toast' + (bad ? ' bad' : '') }, msg); box.append(t);
  setTimeout(() => t.remove(), bad ? 7000 : 3500);
}
export const fail = (e) => toast(e && e.message ? e.message : 'Something went wrong.', true);

export function table(cols, rows, { empty = 'Nothing here yet.', rowClass, onRow } = {}) {
  if (!rows.length) return h('div', { class: 'empty' }, empty);
  return h('div', { class: 'scroll' }, h('table', { class: 'tbl' },
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.right ? 'r' : '' }, c.label)))),
    h('tbody', {}, rows.map((r) => h('tr', { class: rowClass ? rowClass(r) : '', onclick: onRow ? () => onRow(r) : undefined },
      cols.map((c) => h('td', { class: (c.right ? 'r num ' : '') + (c.cls || '') }, c.render ? c.render(r) : r[c.key])))))));
}

export function seg(items, active, onPick) {
  const wrap = h('div', { class: 'seg', role: 'tablist' });
  const draw = (cur) => { clear(wrap); items.forEach(([k, label]) => wrap.append(h('button', { class: k === cur ? 'on' : '', role: 'tab', 'aria-selected': k === cur, onclick: () => { draw(k); onPick(k); } }, label))); };
  draw(active); return wrap;
}

// ----- dialogs -----
export function modal({ title, body, actions = [], wide = false, onClose }) {
  const dlg = h('dialog', { class: wide ? 'wide' : '' });
  const close = () => { dlg.close(); dlg.remove(); onClose && onClose(); };
  dlg.append(
    h('div', { class: 'dh' }, h('h2', {}, title), h('button', { class: 'btn ghost sm', 'aria-label': 'Close', onclick: close }, '✕')),
    h('div', { class: 'db' }, body),
    actions.length ? h('div', { class: 'df' }, actions.map((a) => h('button', { class: 'btn ' + (a.kind || ''), onclick: async (e) => { const b = e.currentTarget; b.disabled = true; try { await a.run(close); } catch (err) { fail(err); } finally { b.disabled = false; } } }, a.label))) : null);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  document.body.append(dlg); dlg.showModal();
  return { close, el: dlg };
}
export const confirmBox = (title, message, confirmLabel = 'Confirm', danger = false) => new Promise((res) => {
  let done = false;
  modal({ title, body: h('p', {}, message), onClose: () => { if (!done) res(false); }, actions: [
    { label: 'Cancel', run: async (c) => { done = true; c(); res(false); } },
    { label: confirmLabel, kind: danger ? 'danger' : 'primary', run: async (c) => { done = true; c(); res(true); } }] });
});

// ----- forms -----
// spec: [{name,label,type,options,required,help,wide,value,placeholder,step}]. Money fields take dollars and return cents.
export function form(spec, values = {}) {
  const inputs = {};
  const el = h('div', { class: 'form-grid' });
  for (const f of spec) {
    let input; const v = values[f.name] ?? f.value;
    if (f.type === 'select') {
      input = h('select', { name: f.name }, (f.options || []).map((o) => { const [val, label] = Array.isArray(o) ? o : [o, o]; return h('option', { value: val, selected: String(val) === String(v ?? '') }, label); }));
    } else if (f.type === 'textarea') input = h('textarea', { name: f.name, rows: f.rows || 4, placeholder: f.placeholder }, v ?? '');
    else if (f.type === 'checkbox') input = h('input', { type: 'checkbox', name: f.name, checked: !!v });
    else {
      const type = f.type === 'money' ? 'text' : f.type || 'text';
      input = h('input', { type, name: f.name, placeholder: f.placeholder || (f.type === 'money' ? '0.00' : ''), step: f.step, min: f.min, max: f.max, inputmode: f.type === 'money' ? 'decimal' : f.type === 'number' ? 'decimal' : undefined, autocomplete: 'off' });
      input.value = f.type === 'money' ? centsToDollars(v) : v ?? '';
    }
    inputs[f.name] = { input, spec: f };
    el.append(h('div', { class: 'field' + (f.type === 'checkbox' ? ' check' : '') + (f.wide || f.type === 'textarea' ? ' wide' : '') },
      f.type === 'checkbox' ? [input, h('label', {}, f.label)] : [h('label', {}, f.label + (f.required ? ' *' : '')), input], f.help ? h('div', { class: 'help' }, f.help) : null));
  }
  const get = () => {
    const out = {};
    for (const [name, { input, spec: s }] of Object.entries(inputs)) {
      let val = s.type === 'checkbox' ? input.checked : input.value.trim();
      if (s.type === 'money') { val = dollarsToCents(val); if (Number.isNaN(val)) throw new Error(`${s.label} must be a dollar amount.`); }
      else if (s.type === 'number') val = val === '' ? null : Number(val);
      if (s.required && (val === '' || val === null)) throw new Error(`${s.label} is required.`);
      out[name] = val;
    }
    return out;
  };
  return { el, get, inputs };
}

export function pageHead(title, sub, ...actions) {
  return h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, title), sub ? h('p', {}, sub) : null), h('div', { class: 'row' }, actions));
}
export const card = (title, body, tools, flush = false) => h('section', { class: 'card' }, title || (tools && tools.length) ? h('div', { class: 'hd' }, h('h2', {}, title || ''), h('div', { class: 'row' }, tools || [])) : null, h('div', { class: 'bd' + (flush ? ' flush' : '') }, body));
export const stat = (k, v, s, kind) => h('div', { class: 'card stat' }, h('div', { class: 'k' }, k), h('div', { class: 'v num' + (kind ? ' ' + kind : '') }, v), s ? h('div', { class: 's' }, s) : null);
export const DISCLAIMER = 'A record-keeping tool, not legal advice. Have an attorney review agreements, resolutions and minutes.';
export const disclaimer = (t = DISCLAIMER) => h('p', { class: 'disclaimer' }, t);
