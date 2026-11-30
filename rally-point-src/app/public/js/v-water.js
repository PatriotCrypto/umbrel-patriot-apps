// Water: containers you have filled.
import { h, btn, n0, n1 } from './ui.js';
import { RP, api, act, go } from './core.js';
import { viewHead, panel, tile, formModal, daysKind, dayStr } from './parts.js';

export const USES = [['drink', 'Drinking'], ['cook', 'Cooking'], ['both', 'Drinking and Cooking'], ['other', 'Non-Potable']];
export const useLabel = (u) => (USES.find((x) => x[0] === u) || USES[0])[1];
let filter = 'all';

function editWater(w) {
  const vals = w || {};
  formModal({
    title: w ? 'Edit water' : 'Add water',
    fields: [
      { key: 'name', label: 'What is it', value: vals.name, req: true, wide: true, placeholder: '5-gallon jugs, water barrel, case of bottles...' },
      { key: 'qty', label: 'How many', type: 'number', value: vals.qty != null ? vals.qty : 1, req: true, min: 0 },
      { key: 'use', label: 'What is it for', type: 'select', options: USES, value: vals.use || 'drink', wide: true,
        hint: 'Drinking: safe to drink. Cooking: for cooking only. Drinking and Cooking: bottled water or rain water you treat so it is safe for both. Non-Potable: flushing, cleaning, laundry, never to drink or cook with.' },
      { key: 'gallonsEach', label: 'Gallons in each', type: 'number', value: vals.gallonsEach, req: true, min: 0, hint: 'A 5-gallon jug is 5. A case of 24 half-liter bottles is about 3. For a tank, barrel or pool use 1 for "how many" and put the gallons in it now here.' },
      { key: 'capacity', label: 'Holds when full (optional)', type: 'number', value: vals.capacity || '', min: 0, hint: 'Fill in for a tank, barrel or pool so the Console can show how full it is, such as 400 or 24000.' },
      { key: 'catchment', label: 'Rain catchment, square feet (optional)', type: 'number', value: vals.catchment || '', min: 0, wide: true,
        hint: 'If rain refills this: the roof area that drains into it, or the pool surface. The roof area is length times width of the part of the roof that feeds the gutter. Rally Point counts only a cautious share of the rain.' },
    ],
    preview: (v) => { const g = (+v.qty || 0) * (+v.gallonsEach || 0); return g > 0 ? `That is ${n1(g)} gallons in all.` : ''; },
    onSave: (v) => act(() => (w ? api('PUT', '/api/c/water/' + w.id, v) : api('POST', '/api/c/water', v)), w ? 'Saved' : 'Added'),
    onDelete: w ? async () => act(() => api('DELETE', '/api/c/water/' + w.id), 'Deleted') : null,
  });
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Rain refill: monthly gallons from the cautious rainfall figures, for what has a catchment area.
function rainPanel(st) {
  const loc = st.settings.location; const rain = st.settings.rain;
  const withRoof = st.water.filter((w) => w.catchment > 0);
  const box = h('div', { class: 'panel-body' });
  if (loc.lat == null) {
    box.append(h('p', null, 'Save where you live under ', h('a', { href: '#/homestead' }, 'Homestead'), ' and Rally Point can work out how much rain refills your tank or pool.'));
    return panel('Rain refill', box);
  }
  const look = async () => {
    try { await api('POST', '/api/rain/refresh'); await (await import('./core.js')).refresh(); } catch (e) { (await import('./ui.js')).toast(e.message, 'err'); }
  };
  if (!rain) {
    box.append(h('p', null, 'Look up the rainfall for ', h('strong', null, loc.label || 'your place'), ' to count rain refill in your water days.'),
      btn('Look up rainfall', look, 'primary'),
      h('p', { class: 'hint' }, 'Pressing this sends your saved coordinates to the free Open-Meteo weather service. Nothing else leaves your Umbrel.'));
    return panel('Rain refill', box);
  }
  const yr = rain.monthly.reduce((t, x) => t + x, 0); const avgYr = rain.avg.reduce((t, x) => t + x, 0);
  box.append(h('p', { class: 'dim', style: { marginTop: 0 } }, `${loc.label || 'Your place'}: about ${n0(avgYr)} inches of rain in an average year. Rally Point plans on a drier year (${n0(yr)} inches), only counts 80% of what falls on the catchment, and uses your driest month when working out days of water.`));
  if (!withRoof.length) {
    box.append(h('p', { class: 'warn-t' }, 'No rain-fed water yet. Edit your rain tank or pool and fill in its rain catchment (square feet).'));
  } else {
    const gal = (sq, i) => Math.round(sq * i * 0.623 * 0.8);
    const tbl = h('table', { class: 'tbl keep rain' },
      h('thead', null, h('tr', null, h('th', null, ''), MON.map((m) => h('th', { class: 'num' }, m)), h('th', { class: 'num' }, 'Year'))),
      h('tbody', null,
        h('tr', null, h('td', null, 'Rain (in)'), rain.monthly.map((x) => h('td', { class: 'num' }, String(x))), h('td', { class: 'num' }, n0(yr))),
        withRoof.map((w) => h('tr', null, h('td', null, w.name, h('div', { class: 'dim small' }, `${n0(w.catchment)} sq ft`)),
          rain.monthly.map((x) => h('td', { class: 'num' }, n0(gal(w.catchment, x)))), h('td', { class: 'num' }, n0(gal(w.catchment, yr)))))));
    box.append(h('div', { class: 'tbl-wrap' }, tbl), h('p', { class: 'hint' }, 'Gallons per month the catchment collects in a drier-than-usual year. A full tank or pool overflows, so refill beyond its size is wasted. Snow and frozen gutters can stop collection in winter, and the roof area is your own estimate, so check these numbers against real life.'));
  }
  box.append(h('div', { class: 'row' }, btn('Update rainfall', look, 'small ghost')));
  return panel('Rain refill', box);
}

export function render(root) {
  const st = RP.st; const T = st.totals; const goal = st.settings.targetDays;
  root.append(viewHead('Water', btn('How to treat water', () => go('info', 'water'), 'ghost'), btn('+ Add water', () => editWater(null), 'primary')));

  const tiles = h('div', { class: 'tiles' });
  tiles.append(tile({ title: 'To drink or cook', big: n1(T.gallons), unit: 'gallons', sub: `plus ${n1(T.gallonsOther)} gallons non-potable` }));
  tiles.append(tile({
    title: 'Days of water', big: dayStr(T.waterDays), unit: 'days',
    sub: T.waterDays != null && T.waterDays >= 3650 ? 'Rain refill covers your daily use, even in your driest month' : `${n1(st.needs.water)} gallons a day for your group`, kind: T.waterDays == null ? '' : daysKind(T.waterDays, goal),
  }));
  if (st.needs.count) tiles.append(tile({
    title: `For ${goal} days`, big: T.needMoreGal > 0 ? n1(T.needMoreGal) : 'Done', unit: T.needMoreGal > 0 ? 'more gallons' : '',
    kind: T.needMoreGal > 0 ? 'warn' : 'good',
  }));
  root.append(tiles);
  root.append(rainPanel(st));

  if (!st.water.length) {
    root.append(panel(null, h('div', { class: 'empty' }, 'No water yet. Press ', h('strong', null, '+ Add water'), ' to start.')));
    return;
  }
  const chips = h('div', { class: 'chips filter' }, [['all', 'All']].concat(USES).map(([id, label]) =>
    h('button', { class: 'chipbtn' + (id === filter ? ' on' : ''), onclick: () => { filter = id; RP.render(); } }, label)));
  root.append(chips);
  const order = { drink: 0, cook: 1, other: 2 };
  const items = st.water.filter((w) => filter === 'all' || w.use === filter)
    .sort((a, b) => (order[a.use] - order[b.use]) || a.name.localeCompare(b.name));
  const tbl = h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, ['Water', 'How many', 'Gallons each', 'Gallons', 'Days for group'].map((t, i) => h('th', { class: i > 0 ? 'num' : '' }, t)))),
    h('tbody', null, items.map((w) => h('tr', { class: 'click', onclick: () => editWater(w) },
      h('td', null, w.name, ' ', h('span', { class: 'badge use-' + w.use }, useLabel(w.use)),
        w.capacity > 0 ? h('span', { class: 'dim small' }, ` ${Math.round((w.totalGallons / w.capacity) * 100)}% of ${n0(w.capacity)} gal`) : null),
      h('td', { class: 'num', 'data-label': 'How many', onclick: (ev) => ev.stopPropagation() },
        h('span', { class: 'inv-qty' },
          h('button', { class: 'qbtn', title: 'One less', onclick: () => act(() => api('POST', `/api/c/water/${w.id}/adjust`, { delta: -1 })) }, '−'),
          h('span', { class: 'q' }, n0(w.qty)),
          h('button', { class: 'qbtn', title: 'One more', onclick: () => act(() => api('POST', `/api/c/water/${w.id}/adjust`, { delta: 1 })) }, '+'))),
      h('td', { class: 'num', 'data-label': 'Gallons each' }, n1(w.gallonsEach)),
      h('td', { class: 'num', 'data-label': 'Gallons' }, n1(w.totalGallons)),
      h('td', { class: 'num', 'data-label': 'Days' }, w.days == null ? '-' : n1(w.days))))),
    h('tfoot', null, h('tr', null, h('td', null, filter === 'all' ? 'Total to drink or cook' : 'Total'), h('td'), h('td'),
      h('td', { class: 'num', 'data-label': 'Gallons' }, n1(filter === 'all' ? T.gallons : items.reduce((t, w) => t + w.totalGallons, 0))),
      h('td', { class: 'num', 'data-label': 'Days' }, filter === 'all' ? dayStr(T.waterDays) : ''))));
  root.append(panel(null, h('div', { class: 'tbl-wrap' }, tbl)));
}
