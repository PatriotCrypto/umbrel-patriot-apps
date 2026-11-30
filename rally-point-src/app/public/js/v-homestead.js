// Homestead: where you are decides when to plant and harvest; animals turn into monthly food.
import { h, badge, btn, n0, n1, toast, clear } from './ui.js';
import { RP, api, act, go } from './core.js';
import { viewHead, tabBar, panel, formModal, dayStr, daysKind } from './parts.js';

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
      { key: 'pastureAcres', label: 'Grazing land, acres (optional)', type: 'number', min: 0, value: vals.pastureAcres || '', hint: 'Acres of pasture these animals graze. Leave it empty if they get none. Grazing then covers part of their feed in the growing season.' },
      { key: 'product', label: 'What it makes', value: src.product || '', adv: true },
      { key: 'unit', label: 'Measured in', value: src.unit || '', adv: true, placeholder: 'eggs, gal, lb' },
      { key: 'mode', label: 'Counted', type: 'select', options: [['month', 'Each month'], ['year', 'Once, per animal processed'] ], value: src.mode || 'month', adv: true, hidden: vals.kind !== 'other' },
      { key: 'per', label: 'Amount from each animal', type: 'number', min: 0, value: src.per, adv: true },
      { key: 'kcal', label: 'Calories per unit', type: 'number', min: 0, value: src.kcal, adv: true },
      { key: 'serv', label: 'Servings per unit', type: 'number', min: 0, value: src.serv, adv: true, hint: 'Egg serving = 2 eggs, meat = 4 oz, milk = 1 cup.' },
      { key: 'waterGal', label: 'Water it drinks (gallons per animal per day)', type: 'number', min: 0, value: src.waterGal != null ? src.waterGal : 0, adv: true, hint: 'A cow drinks about 25 gallons on a warm day, a hen about a cup. This comes out of your non-potable water.' },
      { key: 'group', label: 'Feed it eats', type: 'select', options: [['none', 'None (no feed to store)']].concat(RP.meta.feedGroups.map((g) => [g.id, g.label])), value: src.group || 'none', adv: true },
      { key: 'feedLb', label: 'Pounds of feed', type: 'number', min: 0, value: src.feedLb, adv: true, hint: 'As fed, in pounds. A laying hen eats about a quarter pound a day.' },
      { key: 'feedMode', label: 'Counted', type: 'select', options: [['day', 'Per animal, each day'], ['year', 'In all, for each animal raised and processed']], value: src.feedMode || 'day', adv: true },
      { key: 'grazePct', label: 'Most of its feed grazing can cover (%)', type: 'number', min: 0, step: '1', value: src.grazePct != null ? src.grazePct : 0, adv: true, hint: 'Cows and goats can live on grass in season. Chickens and rabbits only get a part of their food from it.' },
    ],
    onField: (key, val, inputs) => {
      if (key !== 'kind') return;
      const k = kindOf(val); if (!k) return;
      inputs.product.value = k.product; inputs.unit.value = k.unit; inputs.per.value = k.per; inputs.kcal.value = k.kcal; inputs.serv.value = k.serv; inputs.mode.value = k.mode;
      inputs.waterGal.value = k.waterGal; inputs.group.value = k.group; inputs.feedLb.value = k.feedLb; inputs.feedMode.value = k.feedMode; inputs.grazePct.value = k.grazePct;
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

// ------------------------------------------------------------------ animal feed
function editFeed(f) {
  const groups = RP.meta.feedGroups;
  const vals = f || {};
  formModal({
    title: f ? 'Edit feed' : 'Add feed',
    note: 'Add what you have stored for your animals: bags of feed, bales of hay, buckets of grain.',
    fields: [
      { key: 'name', label: 'What is it', value: vals.name, req: true, wide: true, placeholder: 'Layer pellets, round bales, rabbit pellets...' },
      { key: 'group', label: 'Which animals eat it', type: 'select', options: groups.map((g) => [g.id, g.label]), value: vals.group || groups[0].id, wide: true },
      { key: 'qty', label: 'How many', type: 'number', value: vals.qty != null ? vals.qty : 1, req: true, min: 0, hint: 'Bags, bales or buckets.' },
      { key: 'lbsEach', label: 'Pounds in each', type: 'number', value: vals.lbsEach, req: true, min: 0, hint: 'A feed bag is usually 50. A small square bale is about 50 and a round bale 600 to 1,000.' },
    ],
    preview: (v) => { const t = (+v.qty || 0) * (+v.lbsEach || 0); return t > 0 ? `That is ${n0(t)} pounds in all.` : ''; },
    onSave: (v) => act(() => (f ? api('PUT', '/api/c/feed/' + f.id, v) : api('POST', '/api/c/feed', v)), f ? 'Saved' : 'Added'),
    onDelete: f ? async () => act(() => api('DELETE', '/api/c/feed/' + f.id), 'Deleted') : null,
  });
}

function feed(root) {
  const st = RP.st; const F = st.totals.feed; const goal = st.settings.targetDays;
  root.append(h('div', { class: 'toolbar' }, h('span', { class: 'dim' }, 'How long the feed you have stored lasts for your animals, counting grazing.'), h('div', { class: 'spacer' }), btn('+ Add feed', () => editFeed(null), 'primary')));
  if (!F.groups.length) {
    root.append(panel(null, h('div', { class: 'empty' }, 'No animals that eat feed yet. Add them on the ', h('a', { href: '#/homestead/animals' }, 'Animals'), ' tab, then add the feed you store here.')));
    return;
  }
  root.append(h('p', { class: F.inSeason ? 'good-t' : 'dim' }, F.inSeason
    ? `It is grazing season (about ${F.seasonDays} days a year, worked out from your frost dates). Grazing covers part of the feed below.`
    : 'It is outside grazing season, so the feed below counts with no grazing.'));
  const tbl = h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, ['Animals', 'Eat a day', 'Grazing covers', 'Stored', 'Lasts now', 'With no grazing', `Add for ${goal} days`].map((t, i) => h('th', { class: i > 0 ? 'num' : '' }, t)))),
    h('tbody', null, F.groups.map((g) => h('tr', null,
      h('td', null, g.label, h('div', { class: 'dim small' }, `${n0(g.animals)} ${g.animals === 1 ? 'animal' : 'animals'}${g.pastureAcres ? `, ${n1(g.pastureAcres)} acres of pasture` : ''}`)),
      h('td', { class: 'num', 'data-label': 'Eat a day' }, g.needLbDay > 0 ? `${n1(g.needLbDay)} lb` : '-'),
      h('td', { class: 'num', 'data-label': 'Grazing' }, g.needLbDay > 0 ? `${g.grazePctNow}%` : '-'),
      h('td', { class: 'num', 'data-label': 'Stored' }, `${n0(g.stockLb)} lb`),
      h('td', { class: 'num', 'data-label': 'Lasts now' }, g.needLbDay > 0 ? dayStr(g.daysNow, n0) + ' days' : '-'),
      h('td', { class: 'num ' + (g.needLbDay > 0 ? daysKind(g.daysNoGrazing, goal) + '-t' : ''), 'data-label': 'No grazing' }, g.needLbDay > 0 ? n0(g.daysNoGrazing) + ' days' : '-'),
      h('td', { class: 'num', 'data-label': 'Need more' }, g.needMoreLb > 0 ? `${n0(g.needMoreLb)} lb` : (g.needLbDay > 0 ? h('span', { class: 'good-t' }, 'Enough') : '-'))))));
  root.append(panel(null, h('div', { class: 'tbl-wrap' }, tbl)));
  if (st.feedItems.length) {
    const items = st.feedItems.slice().sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
    const gl = (id) => (RP.meta.feedGroups.find((x) => x.id === id) || {}).label || id;
    const t2 = h('table', { class: 'tbl' },
      h('thead', null, h('tr', null, ['Feed', 'How many', 'Pounds each', 'Pounds'].map((t, i) => h('th', { class: i > 0 ? 'num' : '' }, t)))),
      h('tbody', null, items.map((f) => h('tr', { class: 'click', onclick: () => editFeed(f) },
        h('td', null, f.name, ' ', h('span', { class: 'dim small' }, gl(f.group))),
        h('td', { class: 'num', 'data-label': 'How many', onclick: (ev) => ev.stopPropagation() },
          h('span', { class: 'inv-qty' },
            h('button', { class: 'qbtn', title: 'One less', onclick: () => act(() => api('POST', `/api/c/feed/${f.id}/adjust`, { delta: -1 })) }, '\u2212'),
            h('span', { class: 'q' }, n0(f.qty)),
            h('button', { class: 'qbtn', title: 'One more', onclick: () => act(() => api('POST', `/api/c/feed/${f.id}/adjust`, { delta: 1 })) }, '+'))),
        h('td', { class: 'num', 'data-label': 'Each' }, n0(f.lbsEach)),
        h('td', { class: 'num', 'data-label': 'Pounds' }, n0(f.totalLb)))))); 
    root.append(panel('Feed you have', h('div', { class: 'tbl-wrap' }, t2)));
  }
  root.append(h('p', { class: 'hint' }, 'The "no grazing" column is the safe one to plan on: it is how long your stored feed lasts in winter or a drought. Feed needs and how much grass gives are typical figures. Change them for each animal under Animals, in "Adjust the numbers". Pasture is counted at a cautious 4,000 pounds of usable forage per acre a year.'));
}

export function render(root, sub) {
  const tab = ['animals', 'beds', 'feed'].includes(sub) ? sub : 'garden';
  root.append(viewHead('Homestead'), tabBar([['garden', 'Planting'], ['beds', 'Garden beds'], ['animals', 'Animals'], ['feed', 'Animal feed']], tab, (t) => go('homestead', t === 'garden' ? '' : t)));
  if (tab === 'garden') garden(root); else if (tab === 'beds') beds(root); else if (tab === 'feed') feed(root); else animals(root);
}
