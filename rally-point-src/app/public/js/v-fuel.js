// Fuel and heat: firewood, propane, gasoline and so on, and how many days each lasts.
import { h, bar, btn, n0, n1, n2 } from './ui.js';
import { RP, api, act } from './core.js';
import { viewHead, panel, tile, formModal, daysKind, dayStr } from './parts.js';

function editFuel(f) {
  const kinds = RP.meta.fuelKinds;
  const vals = f || {};
  const m = formModal({
    title: f ? 'Edit fuel' : 'Add fuel',
    note: 'Add what you keep for heat, cooking and the generator. Rally Point works out how many days each lasts from how much you use a day.',
    fields: [
      { key: 'name', label: 'What is it', value: vals.name, req: true, wide: true, placeholder: 'Firewood, propane tanks, generator gas...' },
      { key: 'kind', label: 'Kind', type: 'select', options: kinds.map((k) => [k.id, k.label]), value: vals.kind || kinds[0].id },
      { key: 'unit', label: 'Unit', value: vals.unit != null ? vals.unit : kinds[0].unit, placeholder: 'cords, gallons, lb', hint: 'What you count it in.' },
      { key: 'qty', label: 'How much you have', type: 'number', value: vals.qty != null ? vals.qty : '', req: true, min: 0 },
      { key: 'perDay', label: 'How much you use a day', type: 'number', value: vals.perDay != null ? vals.perDay : '', req: true, min: 0,
        hint: 'An average over the days you would use it. For firewood, a cord is 128 cubic feet: 3 cords over a 100-day heating season is 0.03 a day.' },
    ],
    onField: (key, val, inputs) => { if (key === 'kind') { const k = kinds.find((x) => x.id === val); if (k && !f) inputs.unit.value = k.unit; } },
    onSave: (v) => act(() => (f ? api('PUT', '/api/c/fuel/' + f.id, v) : api('POST', '/api/c/fuel', v)), f ? 'Saved' : 'Added'),
    onDelete: f ? async () => act(() => api('DELETE', '/api/c/fuel/' + f.id), 'Deleted') : null,
  });
  return m;
}

export function render(root) {
  const st = RP.st; const T = st.totals; const goal = st.settings.targetDays;
  root.append(viewHead('Fuel and heat', btn('+ Add fuel', () => editFuel(null), 'primary')));
  if (!st.fuel.length) {
    root.append(panel(null, h('div', { class: 'empty' }, 'No fuel yet. Add firewood, propane, gasoline or anything else you burn, with how much you use a day, to see how many days it lasts.')));
    return;
  }
  const short = st.fuel.filter((f) => f.needMore > 0);
  const tiles = h('div', { class: 'tiles' });
  tiles.append(tile({ title: 'Lowest fuel', big: dayStr(T.fuelDays), unit: T.fuelDays == null ? '' : 'days', sub: `goal ${goal} days`, kind: T.fuelDays == null ? '' : daysKind(T.fuelDays, goal) }));
  tiles.append(tile({ title: 'Fuel types', big: String(st.fuel.length), sub: short.length ? `${short.length} short of your ${goal}-day goal` : `all cover ${goal} days`, kind: short.length ? 'warn' : 'good' }));
  root.append(tiles);
  const rows = st.fuel.slice().sort((a, b) => (a.days == null) - (b.days == null) || a.days - b.days);
  const tbl = h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, ['Fuel', 'On hand', 'Used a day', 'Days', `Add for ${goal} days`].map((t, i) => h('th', { class: i > 0 ? 'num' : '' }, t)))),
    h('tbody', null, rows.map((f) => h('tr', { class: 'click', onclick: () => editFuel(f) },
      h('td', null, f.name, f.days != null ? h('div', { style: { maxWidth: '220px', marginTop: '.3rem' } }, bar(f.days / Math.max(1, goal), daysKind(f.days, goal))) : null),
      h('td', { class: 'num', 'data-label': 'On hand' }, `${n1(f.qty)} ${f.unit}`),
      h('td', { class: 'num', 'data-label': 'Used a day' }, f.perDay > 0 ? `${n2(f.perDay)} ${f.unit}` : '-'),
      h('td', { class: 'num ' + (f.days == null ? '' : daysKind(f.days, goal) + '-t'), 'data-label': 'Days' }, f.days == null ? '-' : dayStr(f.days, n0)),
      h('td', { class: 'num', 'data-label': 'Need more' }, f.needMore > 0 ? `${n1(f.needMore)} ${f.unit}` : (f.perDay > 0 ? h('span', { class: 'good-t' }, 'Enough') : '-'))))));
  root.append(panel(null, h('div', { class: 'tbl-wrap' }, tbl)));
  root.append(h('p', { class: 'hint' }, 'Use an average for how much you burn a day. If you only heat in winter, work it out over the days you would run it. Store fuel safely, away from the house, and never run a generator or burn charcoal indoors.'));
}
