// Food: what you have stored. Five fields, all from the Nutrition Facts label.
import { h, badge, btn, n0, n1, fmtDate } from './ui.js';
import { RP, api, act } from './core.js';
import { viewHead, panel, formModal, expText } from './parts.js';

let sort = 'name';

function editFood(f) {
  const vals = f || {};
  formModal({
    title: f ? 'Edit food' : 'Add food',
    note: 'Read these off the package. The Nutrition Facts label shows servings per container and calories per serving.',
    fields: [
      { key: 'name', label: 'What is it', value: vals.name, req: true, wide: true, placeholder: 'Rice, canned beans, 3-month food kit...' },
      { key: 'qty', label: 'How many do you have', type: 'number', value: vals.qty != null ? vals.qty : 1, req: true, min: 0, hint: 'Cans, bags, buckets or kits.' },
      { key: 'servings', label: 'Servings in each one', type: 'number', value: vals.servings, req: true, min: 0, hint: '"Servings per container".' },
      { key: 'calPerServing', label: 'Calories per serving', type: 'number', value: vals.calPerServing, req: true, min: 0 },
      { key: 'expires', label: 'Best by (optional)', type: 'date', value: vals.expires || '' },
    ],
    preview: (v) => {
      const total = (+v.qty || 0) * (+v.servings || 0) * (+v.calPerServing || 0);
      const serv = (+v.qty || 0) * (+v.servings || 0);
      return total > 0 ? `That is ${n0(serv)} servings and ${n0(total)} calories in all.` : '';
    },
    onSave: (v) => act(() => (f ? api('PUT', '/api/c/food/' + f.id, v) : api('POST', '/api/c/food', v)), f ? 'Saved' : 'Added'),
    onDelete: f ? async () => act(() => api('DELETE', '/api/c/food/' + f.id), 'Deleted') : null,
  });
}

export function render(root) {
  const st = RP.st; const T = st.totals;
  root.append(viewHead('Food',
    h('select', { class: 'sortsel', 'aria-label': 'Sort', onchange: (e) => { sort = e.target.value; RP.render(); }, value: sort },
      [['name', 'Sort: name'], ['expires', 'Sort: expires first'], ['days', 'Sort: most days']].map(([v, l]) => h('option', { value: v, selected: v === sort }, l))),
    btn('+ Add food', () => editFood(null), 'primary')));

  const items = st.food.slice();
  if (sort === 'expires') items.sort((a, b) => (a.expires || '9999') < (b.expires || '9999') ? -1 : 1);
  else if (sort === 'days') items.sort((a, b) => (b.totalKcal - a.totalKcal));
  else items.sort((a, b) => a.name.localeCompare(b.name));

  if (!items.length) {
    root.append(panel(null, h('div', { class: 'empty' }, 'No food yet. Press ', h('strong', null, '+ Add food'), ' to start.')));
    return;
  }

  const tbl = h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, ['Food', 'How many', 'Servings', 'Calories', 'Days for group', 'Best by'].map((t, i) => h('th', { class: i > 0 && i < 5 ? 'num' : '' }, t)))),
    h('tbody', null, items.map((f) => {
      const e = expText(f);
      return h('tr', { class: 'click' + (f.expStatus === 'expired' ? ' expired' : ''), onclick: () => editFood(f) },
        h('td', null, f.name),
        h('td', { class: 'num', 'data-label': 'How many', onclick: (ev) => ev.stopPropagation() },
          h('span', { class: 'inv-qty' },
            h('button', { class: 'qbtn', title: 'One less', onclick: () => act(() => api('POST', `/api/c/food/${f.id}/adjust`, { delta: -1 })) }, '−'),
            h('span', { class: 'q' }, n0(f.qty)),
            h('button', { class: 'qbtn', title: 'One more', onclick: () => act(() => api('POST', `/api/c/food/${f.id}/adjust`, { delta: 1 })) }, '+'))),
        h('td', { class: 'num', 'data-label': 'Servings' }, n0(f.totalServings)),
        h('td', { class: 'num', 'data-label': 'Calories' }, n0(f.totalKcal)),
        h('td', { class: 'num', 'data-label': 'Days' }, f.days == null ? '-' : n1(f.days)),
        h('td', { 'data-label': 'Best by' }, f.expires ? [fmtDate(f.expires), ' ', e.text ? badge(e.text, e.kind) : null] : h('span', { class: 'dim' }, '-')));
    })),
    h('tfoot', null, h('tr', null,
      h('td', null, 'Total'), h('td'), h('td', { class: 'num', 'data-label': 'Servings' }, n0(T.foodServings)),
      h('td', { class: 'num', 'data-label': 'Calories' }, n0(T.foodKcal)),
      h('td', { class: 'num', 'data-label': 'Days' }, T.foodDays == null ? '-' : n1(T.foodDays)), h('td'))));
  root.append(panel(null, h('div', { class: 'tbl-wrap' }, tbl)));
  if (T.foodExpiredKcal > 0) root.append(h('p', { class: 'hint' }, 'Expired food is left out of the total and the days.'));
  if (!st.needs.count) root.append(h('p', { class: 'hint' }, 'Add your group so the days column can be worked out.'));
}
