// Water: containers you have filled.
import { h, btn, n0, n1 } from './ui.js';
import { RP, api, act, go } from './core.js';
import { viewHead, panel, tile, formModal, daysKind } from './parts.js';

function editWater(w) {
  const vals = w || {};
  formModal({
    title: w ? 'Edit water' : 'Add water',
    fields: [
      { key: 'name', label: 'What is it', value: vals.name, req: true, wide: true, placeholder: '5-gallon jugs, water barrel, case of bottles...' },
      { key: 'qty', label: 'How many', type: 'number', value: vals.qty != null ? vals.qty : 1, req: true, min: 0 },
      { key: 'gallonsEach', label: 'Gallons in each', type: 'number', value: vals.gallonsEach, req: true, min: 0, hint: 'A 5-gallon jug is 5. A case of 24 half-liter bottles is about 3.' },
    ],
    preview: (v) => { const g = (+v.qty || 0) * (+v.gallonsEach || 0); return g > 0 ? `That is ${n1(g)} gallons in all.` : ''; },
    onSave: (v) => act(() => (w ? api('PUT', '/api/c/water/' + w.id, v) : api('POST', '/api/c/water', v)), w ? 'Saved' : 'Added'),
    onDelete: w ? async () => act(() => api('DELETE', '/api/c/water/' + w.id), 'Deleted') : null,
  });
}

export function render(root) {
  const st = RP.st; const T = st.totals; const goal = st.settings.targetDays;
  root.append(viewHead('Water', btn('How to treat water', () => go('info', 'water'), 'ghost'), btn('+ Add water', () => editWater(null), 'primary')));

  const tiles = h('div', { class: 'tiles' });
  tiles.append(tile({ title: 'Stored', big: n1(T.gallons), unit: 'gallons' }));
  tiles.append(tile({
    title: 'Days of water', big: T.waterDays == null ? '-' : n1(T.waterDays), unit: 'days',
    sub: `${n1(st.needs.water)} gallons a day for your group`, kind: T.waterDays == null ? '' : daysKind(T.waterDays, goal),
  }));
  if (st.needs.count) tiles.append(tile({
    title: `For ${goal} days`, big: T.needMoreGal > 0 ? n1(T.needMoreGal) : 'Done', unit: T.needMoreGal > 0 ? 'more gallons' : '',
    kind: T.needMoreGal > 0 ? 'warn' : 'good',
  }));
  root.append(tiles);

  if (!st.water.length) {
    root.append(panel(null, h('div', { class: 'empty' }, 'No water yet. Press ', h('strong', null, '+ Add water'), ' to start.')));
    return;
  }
  const items = st.water.slice().sort((a, b) => a.name.localeCompare(b.name));
  const tbl = h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, ['Water', 'How many', 'Gallons each', 'Gallons', 'Days for group'].map((t, i) => h('th', { class: i > 0 ? 'num' : '' }, t)))),
    h('tbody', null, items.map((w) => h('tr', { class: 'click', onclick: () => editWater(w) },
      h('td', null, w.name),
      h('td', { class: 'num', 'data-label': 'How many', onclick: (ev) => ev.stopPropagation() },
        h('span', { class: 'inv-qty' },
          h('button', { class: 'qbtn', title: 'One less', onclick: () => act(() => api('POST', `/api/c/water/${w.id}/adjust`, { delta: -1 })) }, '−'),
          h('span', { class: 'q' }, n0(w.qty)),
          h('button', { class: 'qbtn', title: 'One more', onclick: () => act(() => api('POST', `/api/c/water/${w.id}/adjust`, { delta: 1 })) }, '+'))),
      h('td', { class: 'num', 'data-label': 'Gallons each' }, n1(w.gallonsEach)),
      h('td', { class: 'num', 'data-label': 'Gallons' }, n1(w.totalGallons)),
      h('td', { class: 'num', 'data-label': 'Days' }, w.days == null ? '-' : n1(w.days))))),
    h('tfoot', null, h('tr', null, h('td', null, 'Total'), h('td'), h('td'),
      h('td', { class: 'num', 'data-label': 'Gallons' }, n1(T.gallons)), h('td', { class: 'num', 'data-label': 'Days' }, T.waterDays == null ? '-' : n1(T.waterDays)))));
  root.append(panel(null, h('div', { class: 'tbl-wrap' }, tbl)));
}
