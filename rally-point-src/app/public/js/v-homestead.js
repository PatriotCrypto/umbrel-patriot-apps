// Homestead: where you are decides when to plant and harvest; animals turn into monthly food.
import { h, badge, btn, n0, n1, toast, clear } from './ui.js';
import { RP, api, act, go } from './core.js';
import { viewHead, tabBar, panel, formModal } from './parts.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// ------------------------------------------------------------------ garden
function mdText(mmdd) {
  const m = /^(\d\d)-(\d\d)$/.exec(mmdd || '');
  return m ? `${MONTHS[+m[1] - 1]} ${+m[2]}` : '';
}

function editFrost() {
  const f = RP.st.settings.frost;
  const mo = (v) => parseInt(v.slice(0, 2), 10); const da = (v) => parseInt(v.slice(3, 5), 10);
  const opts = MONTHS_FULL.map((m, i) => [String(i + 1), m]);
  formModal({
    title: 'Frost dates',
    note: 'Your average last frost in spring and first frost in fall. Your county extension office or an online frost date chart can tell you.',
    fields: [
      { key: 'lm', label: 'Last spring frost: month', type: 'select', options: opts, value: String(mo(f.last)) },
      { key: 'ld', label: 'Day', type: 'number', step: '1', min: 1, value: da(f.last) },
      { key: 'fm', label: 'First fall frost: month', type: 'select', options: opts, value: String(mo(f.first)) },
      { key: 'fd', label: 'Day', type: 'number', step: '1', min: 1, value: da(f.first) },
    ],
    onSave: (v) => {
      const pad = (n) => String(Math.min(31, Math.max(1, Math.round(+n) || 1))).padStart(2, '0');
      return act(() => api('PUT', '/api/settings', { frost: { last: `${String(v.lm).padStart(2, '0')}-${pad(v.ld)}`, first: `${String(v.fm).padStart(2, '0')}-${pad(v.fd)}`, auto: false } }), 'Saved');
    },
  });
}

function locationPanel() {
  const st = RP.st; const loc = st.settings.location;
  const box = h('div', { class: 'panel-body' });
  const results = h('div', { class: 'results' });
  const input = h('input', { type: 'text', placeholder: 'ZIP code or city', autocomplete: 'off', 'aria-label': 'ZIP code or city', onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } } });
  const findBtn = btn('Find', () => find(), 'primary');

  async function find() {
    clear(results);
    const q = input.value.trim();
    if (q.length < 2) { toast('Type a ZIP code or city', 'err'); return; }
    findBtn.disabled = true; results.append(h('div', { class: 'dim' }, 'Looking...'));
    try {
      const r = await api('POST', '/api/location/search', { query: q });
      clear(results);
      if (!r.results.length) results.append(h('div', { class: 'dim' }, 'No match. Try a nearby city name.'));
      for (const p of r.results) results.append(h('button', { class: 'chipbtn pick', onclick: () => choose(p) }, p.label));
    } catch (e) { clear(results); results.append(h('div', { class: 'crit-t' }, e.message)); }
    findBtn.disabled = false;
  }

  async function choose(p) {
    clear(results); results.append(h('div', { class: 'dim' }, 'Working out your frost dates from weather history...'));
    try {
      const r = await api('POST', '/api/location/save', p);
      if (r.warning) toast(r.warning, 'err');
      else toast(r.frost && r.frost.frostFree ? 'Saved. This place rarely freezes, so you can grow most of the year.' : 'Saved');
      await (await import('./core.js')).refresh();
    } catch (e) { clear(results); results.append(h('div', { class: 'crit-t' }, e.message)); }
  }

  if (loc.lat == null) {
    box.append(h('p', null, 'Save where you live and Rally Point will work out the best times to plant and harvest.'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, input), findBtn), results,
      h('p', { class: 'hint' }, 'Pressing Find sends the place you typed to the free Open-Meteo weather service. Nothing else leaves your Umbrel. ',
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); editFrost(); } }, 'Or type your frost dates by hand.')));
  } else {
    box.append(
      h('div', { class: 'row' }, h('strong', null, loc.label || `${loc.lat}, ${loc.lon}`), h('div', { class: 'spacer' }),
        btn('Change place', async () => { await api('DELETE', '/api/location'); await (await import('./core.js')).refresh(); }, 'small ghost'),
        btn('Edit frost dates', editFrost, 'small ghost')),
      h('p', { class: 'dim', style: { margin: '.4rem 0 0' } }, `Average last frost ${mdText(st.settings.frost.last)}, first frost ${mdText(st.settings.frost.first)}`,
        st.settings.frost.auto ? ' (worked out from 10 years of local weather, when lows reach about 36°F).' : ' (entered by hand).'));
  }
  return panel('Your location', box);
}

function garden(root) {
  const st = RP.st;
  root.append(locationPanel());
  const now = new Date(); const cm = now.getMonth() + 1;
  const cal = st.calendar;

  const nowList = (label, key) => {
    const list = cal.filter((c) => c[key].includes(cm)).map((c) => c.crop);
    return h('div', { class: 'now-col' }, h('h4', null, label), list.length ? h('div', { class: 'chips' }, list.map((n) => badge(n))) : h('div', { class: 'dim' }, 'Nothing this month'));
  };
  root.append(panel(`In ${MONTHS_FULL[cm - 1]}`, h('div', { class: 'panel-body now' },
    nowList('Start seeds indoors', 'indoor'), nowList('Plant outdoors', 'plant'), nowList('Harvest (if planted on time)', 'harvest'))));

  const head = h('tr', null, h('th', null, 'Crop'), MONTHS.map((m, i) => h('th', { class: 'mo' + (i + 1 === cm ? ' cur' : '') }, m[0], h('span', { class: 'mo-full' }, m.slice(1)))));
  const cell = (c, m) => h('td', { class: 'mo' + (m === cm ? ' cur' : '') },
    c.indoor.includes(m) ? h('i', { class: 'cal i', title: 'Start indoors' }, 'I') : null,
    c.plant.includes(m) ? h('i', { class: 'cal p', title: 'Plant outdoors' }, 'P') : null,
    c.harvest.includes(m) ? h('i', { class: 'cal hv', title: 'Harvest' }, 'H') : null);
  const tbl = h('table', { class: 'tbl keep calgrid' }, h('thead', null, head),
    h('tbody', null, cal.map((c) => h('tr', null, h('td', null, c.crop), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => cell(c, m))))));
  root.append(panel('Planting calendar', h('div', null,
    h('div', { class: 'legend' }, h('i', { class: 'cal i' }, 'I'), ' start seeds indoors   ', h('i', { class: 'cal p' }, 'P'), ' plant outdoors   ', h('i', { class: 'cal hv' }, 'H'), ' harvest'),
    h('div', { class: 'tbl-wrap' }, tbl),
    st.settings.location.lat == null && !st.settings.frost.auto ? h('p', { class: 'notice pad' }, 'This calendar is using default frost dates until you save your location above.') : null,
    h('p', { class: 'hint pad' }, 'Timing is worked out from your frost dates. It is a good starting point for a temperate garden; check your seed packets and local advice.'))));
}

// ------------------------------------------------------------------ animals
function editAnimal(a) {
  const kinds = RP.meta.kinds;
  const vals = a || { kind: 'hens', count: '' };
  const kindOf = (id) => kinds.find((k) => k.id === id);
  const startKind = kindOf(vals.kind) || kinds[0];
  const src = a || startKind;
  let fm;
  const show = (key, on) => { const el = fm.root.querySelector(`[data-key="${key}"]`); if (el) el.classList.toggle('hide', !on); };
  const setUnits = (k, isOther) => {
    const hint = fm.root.querySelector('[data-key="count"] .hint'); if (hint) hint.textContent = k.countHint;
    const per = fm.root.querySelector('[data-key="per"] .lbl'); if (per) per.firstChild.textContent = isOther ? 'Amount per animal' : (k.mode === 'year' ? `${k.unit || 'Amount'} from each animal (once)` : `${k.unit || 'Amount'} from each animal, each month`);
    show('label', isOther); show('mode', isOther);
  };
  fm = formModal({
    title: a ? 'Edit animals' : 'Add animals',
    note: 'Pick the animal and how many. The numbers are typical homestead averages, so adjust them below if yours differ.',
    fields: [
      { key: 'kind', label: 'Animal', type: 'select', options: kinds.map((k) => [k.id, k.label]), value: vals.kind, wide: true },
      { key: 'label', label: 'Name of the animal', value: vals.label || '', hidden: vals.kind !== 'other', placeholder: 'Quail, alpacas, bison...' },
      { key: 'count', label: 'How many', type: 'number', step: '1', min: 0, value: vals.count, req: true, hint: startKind.countHint },
      { key: 'product', label: 'What it makes', value: src.product || '', adv: true },
      { key: 'unit', label: 'Measured in', value: src.unit || '', adv: true, placeholder: 'eggs, gal, lb' },
      { key: 'mode', label: 'Counted', type: 'select', options: [['month', 'Each month'], ['year', 'Once, per animal processed'] ], value: src.mode || 'month', adv: true, hidden: vals.kind !== 'other' },
      { key: 'per', label: 'Amount from each animal', type: 'number', min: 0, value: src.per, adv: true },
      { key: 'kcal', label: 'Calories per unit', type: 'number', min: 0, value: src.kcal, adv: true },
      { key: 'serv', label: 'Servings per unit', type: 'number', min: 0, value: src.serv, adv: true, hint: 'Egg serving = 2 eggs, meat = 4 oz, milk = 1 cup.' },
    ],
    onField: (key, val, inputs) => {
      if (key !== 'kind') return;
      const k = kindOf(val); if (!k) return;
      inputs.product.value = k.product; inputs.unit.value = k.unit; inputs.per.value = k.per; inputs.kcal.value = k.kcal; inputs.serv.value = k.serv; inputs.mode.value = k.mode;
      setUnits(k, val === 'other');
      if (val === 'other') fm.details.open = true;
    },
    preview: (v) => {
      const per = +v.per || 0; const cnt = +v.count || 0; const mode = v.kind === 'other' ? v.mode : (kindOf(v.kind) || {}).mode;
      const units = mode === 'year' ? (cnt * per) / 12 : cnt * per;
      const kcal = units * (+v.kcal || 0);
      const need = RP.st.needs.kcal;
      return units > 0 ? `About ${n0(units)} ${v.unit || 'units'} of ${(v.product || 'food').toLowerCase()} a month, ${n0(kcal)} calories${need > 0 ? ` (${n1(kcal / need)} days of food for your group)` : ''}.` : '';
    },
    onSave: (v) => act(() => (a ? api('PUT', '/api/c/animals/' + a.id, v) : api('POST', '/api/c/animals', v)), a ? 'Saved' : 'Added'),
    onDelete: a ? async () => act(() => api('DELETE', '/api/c/animals/' + a.id), 'Deleted') : null,
  });
  setUnits(startKind, vals.kind === 'other');
  if (vals.kind === 'other') fm.details.open = true;
}

// "144 eggs", "20 lb of pork", "40 gal of milk"
function makes(o) {
  const prod = (o.product || '').toLowerCase(); const unit = (o.unit || '').toLowerCase();
  if (!unit) return `${n0(o.units)} ${prod}`.trim();
  return prod.includes(unit) ? `${n0(o.units)} ${prod}` : `${n0(o.units)} ${unit} of ${prod}`;
}

function animals(root) {
  const st = RP.st; const T = st.totals;
  root.append(h('div', { class: 'toolbar' }, h('span', { class: 'dim' }, 'What your animals make each month, and how much of your group\'s food that covers.'), h('div', { class: 'spacer' }), btn('+ Add animals', () => editAnimal(null), 'primary')));
  if (!st.animals.length) {
    root.append(panel(null, h('div', { class: 'empty' }, 'No animals yet. Press ', h('strong', null, '+ Add animals'), ' and pick chickens, goats, cows or others.')));
    return;
  }
  const need = st.needs.kcal;
  const tbl = h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, ['Animals', 'How many', 'Makes each month', 'Servings', 'Calories', 'Days of food'].map((t, i) => h('th', { class: i > 0 ? 'num' : '' }, t)))),
    h('tbody', null, st.animals.map((a) => h('tr', { class: 'click', onclick: () => editAnimal(a) },
      h('td', null, a.out.label), h('td', { class: 'num', 'data-label': 'How many' }, n0(a.count)),
      h('td', { class: 'num', 'data-label': 'Makes' }, makes(a.out)),
      h('td', { class: 'num', 'data-label': 'Servings' }, n0(a.out.servings)),
      h('td', { class: 'num', 'data-label': 'Calories' }, n0(a.out.kcal)),
      h('td', { class: 'num', 'data-label': 'Days' }, a.out.days == null ? '-' : n1(a.out.days))))),
    h('tfoot', null, h('tr', null, h('td', null, 'All together'), h('td'), h('td'),
      h('td', { class: 'num', 'data-label': 'Servings' }, n0(st.animals.reduce((t, a) => t + a.out.servings, 0))),
      h('td', { class: 'num', 'data-label': 'Calories' }, n0(T.animalKcal)),
      h('td', { class: 'num', 'data-label': 'Days' }, T.animalDays == null ? '-' : n1(T.animalDays)))));
  root.append(panel(null, h('div', { class: 'tbl-wrap' }, tbl)));
  if (need > 0) {
    const pct = Math.round((T.animalKcal / (need * 30.4)) * 100);
    root.append(h('p', null, `Your animals cover about ${pct}% of your group's calories in a month.`));
  } else root.append(h('p', { class: 'hint' }, 'Add your group to see how much of their food this covers.'));
  root.append(h('p', { class: 'hint' }, 'Meat animals are spread over the year: if you process 12 chickens a year, that is 1 chicken a month on average.'));
}

// ------------------------------------------------------------------ garden beds
function editBed(b) {
  const types = RP.meta.plotTypes;
  const vals = b || { type: types[0].id };
  const typeOf = (id) => types.find((t) => t.id === id) || types[0];
  const src = b || typeOf(vals.type);
  formModal({
    title: b ? 'Edit garden bed' : 'Add garden bed',
    note: 'Say what you grow and how much room it has. The calories are a cautious average for a home garden, so change them below if your results differ.',
    fields: [
      { key: 'name', label: 'Name', value: vals.name, req: true, wide: true, placeholder: 'Back garden, potato patch, raised beds...' },
      { key: 'type', label: 'What it mostly grows', type: 'select', options: types.map((t) => [t.id, t.label]), value: vals.type, wide: true },
      { key: 'sqft', label: 'Square feet', type: 'number', value: vals.sqft, req: true, min: 0, hint: 'Length times width. A 4 by 8 raised bed is 32.' },
      { key: 'kcalPerSqft', label: 'Calories per square foot per year', type: 'number', value: src.kcalPerSqft != null ? src.kcalPerSqft : src.kcal, adv: true, min: 0 },
    ],
    onField: (key, val, inputs) => { if (key === 'type') inputs.kcalPerSqft.value = typeOf(val).kcal; },
    preview: (v) => {
      const yr = (+v.sqft || 0) * (+v.kcalPerSqft || 0); const need = RP.st.needs.kcal;
      return yr > 0 ? `About ${n0(yr)} calories a year, ${n0(yr / 12)} a month${need > 0 ? ` (${n1(yr / 12 / need)} days of food a month for your group)` : ''}.` : '';
    },
    onSave: (v) => act(() => (b ? api('PUT', '/api/c/plots/' + b.id, v) : api('POST', '/api/c/plots', v)), b ? 'Saved' : 'Added'),
    onDelete: b ? async () => act(() => api('DELETE', '/api/c/plots/' + b.id), 'Deleted') : null,
  });
}

function beds(root) {
  const st = RP.st; const H = st.totals.homestead;
  root.append(h('div', { class: 'toolbar' }, h('span', { class: 'dim' }, 'Your garden beds and roughly how many calories they grow in a year.'), h('div', { class: 'spacer' }), btn('+ Add garden bed', () => editBed(null), 'primary')));
  if (!st.plots.length) {
    root.append(panel(null, h('div', { class: 'empty' }, 'No garden beds yet. Press ', h('strong', null, '+ Add garden bed'), ' and tell Rally Point how much you grow.')));
    return;
  }
  const typeName = (id) => (RP.meta.plotTypes.find((t) => t.id === id) || {}).label || id;
  const tbl = h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, ['Bed', 'Square feet', 'Calories a year', 'Calories a month'].map((t, i) => h('th', { class: i > 0 ? 'num' : '' }, t)))),
    h('tbody', null, st.plots.map((b) => h('tr', { class: 'click', onclick: () => editBed(b) },
      h('td', null, b.name, ' ', h('span', { class: 'dim small' }, typeName(b.type).split(' (')[0])),
      h('td', { class: 'num', 'data-label': 'Square feet' }, n0(b.sqft)),
      h('td', { class: 'num', 'data-label': 'A year' }, n0(b.yearKcal)),
      h('td', { class: 'num', 'data-label': 'A month' }, n0(b.monthKcal))))),
    h('tfoot', null, h('tr', null, h('td', null, 'All together'), h('td', { class: 'num', 'data-label': 'Square feet' }, n0(H.sqft)),
      h('td', { class: 'num', 'data-label': 'A year' }, n0(st.plots.reduce((t, b) => t + b.yearKcal, 0))),
      h('td', { class: 'num', 'data-label': 'A month' }, n0(H.gardenKcal)))));
  root.append(panel(null, h('div', { class: 'tbl-wrap' }, tbl)));
  if (st.needs.kcal > 0) {
    const pct = Math.round((H.gardenKcal / (st.needs.kcal * 30.4)) * 100);
    root.append(h('p', null, `Your garden covers about ${pct}% of your group's calories on average.`));
  }
  root.append(h('p', { class: 'hint' }, 'Calorie crops (potatoes, sweet potatoes, dry beans, corn, winter squash) are what feed people. Salad crops and vegetables add vitamins but few calories.'));
}

export function render(root, sub) {
  const tab = sub === 'animals' ? 'animals' : sub === 'beds' ? 'beds' : 'garden';
  root.append(viewHead('Homestead'), tabBar([['garden', 'Planting'], ['beds', 'Garden beds'], ['animals', 'Animals']], tab, (t) => go('homestead', t === 'garden' ? '' : t)));
  if (tab === 'garden') garden(root); else if (tab === 'beds') beds(root); else animals(root);
}
