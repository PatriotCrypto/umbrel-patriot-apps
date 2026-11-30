// Console: food, water and homestead at a glance.
import { h, bar, badge, btn, n0, n1, n2 } from './ui.js';
import { RP, go } from './core.js';
import { viewHead, panel, ring, tank, daysKind, expText, dayStr } from './parts.js';

function waterTanks(st, goal) {
  const P = st.totals.potable; const N = st.totals.nonPotable;
  const box = h('div', { class: 'tanks' });
  const fracOf = (lv) => (lv.fullPct != null ? lv.fullPct / 100 : (lv.days == null ? 0 : Math.min(1, lv.days / Math.max(1, goal))));
  const basisOf = (lv) => (lv.fullPct != null ? `of ${n0(lv.capacity)} gal capacity` : `of your ${goal}-day goal`);
  const daysText = (lv, what) => (lv.days == null ? what : (lv.days >= 3650 ? 'Holds all year with rain refill' : `${n1(lv.days)} days`));
  const pf = fracOf(P);
  box.append(tank({
    title: 'Drinking and Cooking', cls: 'w-both', frac: pf, big: n0(P.gallons), unit: 'gal',
    days: daysText(P, 'Safe to drink and cook with'),
    sub: `${Math.round(pf * 100)}% ${basisOf(P)}. Uses ${n1(P.perDay)} gal a day` + (P.refillPerMonth > 0 ? `. Rain adds about ${n0(P.refillPerMonth)} gal a month (cautious, capped by tank size)` : ''),
    onclick: () => go('water'),
  }));
  if (N.gallons > 0 || N.capacity > 0 || N.perDay > 0) {
    const nf = fracOf(N);
    box.append(tank({
      title: 'Non-Potable', cls: 'w-other', frac: nf, big: n0(N.gallons), unit: 'gal',
      days: daysText(N, 'Flushing, cleaning, laundry, animals, garden'),
      sub: `${Math.round(nf * 100)}% ${basisOf(N)}. Uses ${n1(N.perDay)} gal a day (group ${n1(N.group)}, animals ${n1(N.animals)}, garden ${n1(N.garden)})` + (N.refillPerMonth > 0 ? `. Rain adds about ${n0(N.refillPerMonth)} gal a month` : ''),
      onclick: () => go('water'),
    }));
  }
  return box;
}

function usagePanel(st) {
  const U = st.totals.usage; const N = st.totals.nonPotable;
  if (!st.needs.count) return null;
  const rows = [];
  const add = (label, perDay, unit, dec) => {
    if (!(perDay > 0)) return;
    const f = dec === 2 ? n2 : dec ? n1 : n0;
    rows.push(h('tr', null, h('td', null, label), h('td', { class: 'num', 'data-label': 'A day' }, `${f(perDay)} ${unit}`),
      h('td', { class: 'num', 'data-label': 'A week' }, `${f(perDay * 7)} ${unit}`), h('td', { class: 'num', 'data-label': 'A month' }, `${f(perDay * 30.4)} ${unit}`)));
  };
  add('Food', U.kcalDay, 'cal');
  if (U.servingsDay) add('Food servings', U.servingsDay, 'servings', true);
  add('Drinking water', U.drinkDay, 'gal', true);
  add('Cooking water', U.cookDay, 'gal', true);
  add('Non-potable, group', U.groupOtherDay, 'gal', true);
  add('Animal water', U.animalWaterDay, 'gal', true);
  add('Garden water' + (U.gardenInSeason ? '' : ' (off season)'), U.gardenInSeason ? U.gardenWaterDay : 0, 'gal', true);
  add('Animal feed', U.feedLbDay, 'lb', true);
  for (const f of U.fuelUses) add(f.name, f.perDay, f.unit, 2);
  if (!rows.length) return null;
  const tbl = h('table', { class: 'tbl keep' },
    h('thead', null, h('tr', null, h('th', null, 'Your group uses'), h('th', { class: 'num' }, 'A day'), h('th', { class: 'num' }, 'A week'), h('th', { class: 'num' }, 'A month'))),
    h('tbody', null, rows));
  return panel('What your group uses', h('div', { class: 'tbl-wrap' }, tbl));
}

function fuelPanel(st) {
  if (!st.fuel.length) return null;
  const goal = st.settings.targetDays;
  const rows = h('div', { class: 'feedrows' });
  for (const f of st.fuel.filter((x) => x.days != null)) {
    const kind = daysKind(f.days, goal);
    rows.append(h('div', { class: 'feedrow', onclick: () => go('fuel') },
      h('div', { class: 'f-name' }, f.name, h('span', { class: 'dim small' }, ` ${n1(f.qty)} ${f.unit}, uses ${n2(f.perDay)} a day`)),
      bar(f.days / Math.max(1, goal), kind),
      h('div', { class: 'f-days' }, h('strong', { class: kind + '-t' }, `${dayStr(f.days, n0)} days`))));
  }
  return panel('Fuel and heat', h('div', { class: 'panel-body' }, rows.childNodes.length ? rows : h('p', { class: 'dim' }, 'Add how much you use a day to see how long your fuel lasts.')));
}

function homesteadPanel(st) {
  const H = st.totals.homestead; const need = st.needs.kcal;
  const hasAny = st.animals.length || st.plots.length;
  const body = h('div', { class: 'panel-body' });
  if (!need) { body.append(h('p', { class: 'dim' }, 'Add your group to see how close your homestead is to feeding them.')); return panel('Homestead', body); }
  const pct = H.coveragePct || 0;
  const kind = pct >= 100 ? 'good' : pct >= 50 ? 'warn' : 'crit';
  const parts = h('div', { class: 'split' });
  const total = Math.max(1, H.kcalMonth);
  const a = (H.animalKcal / total) * 100; const g = (H.gardenKcal / total) * 100;
  parts.append(h('i', { class: 'seg animals', style: { width: a.toFixed(1) + '%' }, title: 'Animals' }), h('i', { class: 'seg garden', style: { width: g.toFixed(1) + '%' }, title: 'Garden' }));
  body.append(
    h('div', { class: 'hs' },
      ring({ title: 'of your food', big: pct, unit: '%', frac: Math.min(1, pct / 100), kind, sub: H.sustainable ? 'Self-feeding' : 'from the homestead', onclick: () => go('homestead', 'animals') }),
      h('div', { class: 'hs-side' },
        h('div', { class: 'hs-line' }, h('span', null, 'Animals'), h('strong', null, `${n0(H.animalKcal)} cal/mo`), h('span', { class: 'dim' }, `${n1(st.totals.animalDays || 0)} days of food`)),
        h('div', { class: 'hs-line' }, h('span', null, 'Garden'), h('strong', null, `${n0(H.gardenKcal)} cal/mo`), h('span', { class: 'dim' }, H.sqft ? `${n0(H.sqft)} sq ft` : 'no beds yet')),
        h('div', { class: 'hs-line' }, h('span', null, 'Group needs'), h('strong', null, `${n0(Math.round(need * 30.4))} cal/mo`), h('span', { class: 'dim' }, `${n0(need)} a day`)),
        hasAny ? parts : null,
        h('p', { class: 'hs-note' },
          H.sustainable
            ? h('span', { class: 'good-t' }, 'Your homestead makes enough on average to feed your group without stored food.')
            : [h('span', { class: pct >= 50 ? 'warn-t' : 'crit-t' }, `Short by ${n0(H.gapKcalMonth)} calories a month.`), ' ',
              H.runwayDays != null && st.totals.foodKcal > 0 ? `With the homestead helping, your stored food lasts about ${n0(H.runwayDays)} days instead of ${n0(st.totals.foodDays)}.` : null]),
        h('div', { class: 'row' }, btn('Animals', () => go('homestead', 'animals'), 'small ghost'), btn('Garden beds', () => go('homestead', 'beds'), 'small ghost')))));
  if (!hasAny) body.append(h('p', { class: 'hint' }, 'Add your animals and garden beds under Homestead to fill this in.'));
  else body.append(h('p', { class: 'hint' }, 'Garden calories are a yearly average spread over 12 months, so winter is leaner than this and summer is richer. Stored food covers the gap.'));
  return panel('Homestead', body);
}

function feedPanel(st) {
  const F = st.totals.feed; const goal = st.settings.targetDays;
  const fed = F.groups.filter((g) => g.needLbDay > 0);
  if (!fed.length) return null;
  const rows = h('div', { class: 'feedrows' });
  for (const g of fed) {
    const kind = daysKind(g.daysNoGrazing, goal);
    rows.append(h('div', { class: 'feedrow', onclick: () => go('homestead', 'feed') },
      h('div', { class: 'f-name' }, g.label, h('span', { class: 'dim small' }, ` ${n0(g.animals)} ${g.animals === 1 ? 'animal' : 'animals'}, ${n1(g.needLbDay)} lb a day`)),
      bar(g.daysNoGrazing / Math.max(1, goal), kind),
      h('div', { class: 'f-days' }, h('strong', { class: kind + '-t' }, `${n0(g.daysNoGrazing)} days`), h('span', { class: 'dim small' }, ' with no grazing'),
        g.grazePctNow > 0 ? h('span', { class: 'dim small' }, `, ${dayStr(g.daysNow, n0)} days now (grazing covers ${g.grazePctNow}%)`) : null)));
  }
  return panel('Animal feed', h('div', { class: 'panel-body' }, rows,
    fed.some((g) => g.needMoreLb > 0) ? h('p', { class: 'warn-t' }, 'To reach ' + goal + ' days with no grazing, add ' + fed.filter((g) => g.needMoreLb > 0).map((g) => `${n0(g.needMoreLb)} lb for ${g.label.toLowerCase()}`).join(', ') + '.')
      : h('p', { class: 'good-t' }, `Your stored feed covers ${goal} days even with no grazing.`)));
}

export function render(root) {
  const st = RP.st; const T = st.totals; const goal = st.settings.targetDays; const H = T.homestead;
  root.append(viewHead(st.settings.groupName,
    badge(`${st.needs.count} ${st.needs.count === 1 ? 'person' : 'people'}`), badge(`goal ${goal} days`)));

  if (!st.needs.count) {
    root.append(h('div', { class: 'notice' }, h('strong', null, 'Start here. '),
      'Add the people in your group (just a name and age) so Rally Point can work out how long your food and water will last. ',
      btn('Add your group', () => go('group'), 'small')));
  } else if (!st.food.length && !st.water.length) {
    root.append(h('div', { class: 'notice' }, 'Next, add what you have stored. ',
      btn('Add food', () => go('food'), 'small'), ' ', btn('Add water', () => go('water'), 'small')));
  }

  // big gauges
  const have = T.foodDays == null || T.waterDays == null ? null : Math.min(T.foodDays, T.waterDays);
  const rings = h('div', { class: 'rings' });
  rings.append(
    ring({ title: 'Food', big: T.foodDays == null ? '-' : n0(T.foodDays), unit: 'days', frac: T.foodDays == null ? 0 : T.foodDays / Math.max(1, goal),
      kind: T.foodDays == null ? '' : daysKind(T.foodDays, goal), sub: `${n0(T.foodKcal)} cal stored`, onclick: () => go('food') }),
    ring({ title: 'Drinking and cooking water', big: dayStr(T.waterDays, n0), unit: 'days', frac: T.waterDays == null ? 0 : T.waterDays / Math.max(1, goal),
      kind: T.waterDays == null ? '' : daysKind(T.waterDays, goal), sub: `${n0(T.gallons)} gal on hand${T.potable.refillPerMonth > 0 ? ', rain refills' : ''}`, onclick: () => go('water') }),
    ring({ title: 'Homestead', big: H.coveragePct == null ? '-' : H.coveragePct, unit: H.coveragePct == null ? '' : '%', frac: H.coveragePct == null ? 0 : Math.min(1, H.coveragePct / 100),
      kind: H.coveragePct == null ? '' : (H.coveragePct >= 100 ? 'good' : H.coveragePct >= 50 ? 'warn' : 'crit'), sub: H.sustainable ? 'feeds your group' : 'of daily food', onclick: () => go('homestead', 'animals') }));
  root.append(h('div', { class: 'hero' },
    h('div', { class: 'hero-top' }, h('div', { class: 'hero-lbl' }, 'READY FOR'), h('div', { class: 'hero-big' }, dayStr(have, n0), h('small', null, 'days')),
      h('div', { class: 'hero-sub' }, have == null ? 'Add your group, food and water' : `of food and water, goal ${goal} days`)),
    bar(have == null ? 0 : have / Math.max(1, goal), have == null ? '' : daysKind(have, goal)),
    rings));

  root.append(panel('Water on hand', h('div', { class: 'panel-body' }, waterTanks(st, goal),
    T.treat.needGallons > 0 ? h('p', { class: T.treat.shortGallons > 0 ? 'warn-t' : 'dim' }, `You will treat about ${n0(T.treat.needGallons)} gallons of this. ` + (T.treat.shortGallons > 0 ? `Your treatment supplies cover ${n0(T.treat.haveGallons)}. ` : 'Your treatment supplies cover it. '), h('a', { href: '#/water' }, 'Water treatment')) : null,
    T.needMoreGal > 0 ? h('p', { class: 'warn-t' }, `Add ${n0(T.needMoreGal)} more gallons of drinking and cooking water to reach ${goal} days.`)
      : (st.needs.count && st.water.length ? h('p', { class: 'good-t' }, `You have enough drinking and cooking water for ${goal} days.`) : null))));

  const up = usagePanel(st); if (up) root.append(up);
  root.append(homesteadPanel(st));
  const fuelp = fuelPanel(st); if (fuelp) root.append(fuelp);
  const fp = feedPanel(st); if (fp) root.append(fp);

  if (st.needs.count) {
    root.append(panel('Your goal', h('div', { class: 'panel-body' },
      goalRow('Food', T.foodDays, goal, `${n0(T.foodKcal)} calories stored.`, T.needMoreKcal, 'calories'),
      goalRow('Drinking and cooking water', T.waterDays, goal, `${n1(T.gallons)} gallons on hand.`, T.needMoreGal, 'gallons'))));
  }

  const soon = st.food.filter((f) => f.expStatus === 'soon' || f.expStatus === 'expired').sort((a, b) => a.expDays - b.expDays);
  if (soon.length) {
    const ul = h('ul', { class: 'alerts' });
    for (const f of soon.slice(0, 8)) {
      const e = expText(f);
      ul.append(h('li', { class: f.expStatus === 'expired' ? 'crit' : 'warn', onclick: () => go('food') },
        h('span', { class: 'dot' }), h('span', null, f.name), h('span', { class: 'det' }, e.text)));
    }
    root.append(panel(`Expiring soon (${soon.length})`, ul));
    if (T.foodExpiredKcal > 0) root.append(h('p', { class: 'hint' }, `Expired food (${n0(T.foodExpiredKcal)} calories) is not counted in your days of food.`));
  }
  if (st.settings.location.lat == null) {
    root.append(h('p', { class: 'hint' }, 'Tip: save your location under ', h('a', { href: '#/homestead' }, 'Homestead'), ' to see the best times to plant and harvest.'));
  }
}

function goalRow(label, days, target, have, need, unitWord) {
  const kind = daysKind(days, target);
  const gap = need > 0
    ? h('span', { class: 'warn-t' }, `Add ${n0(need)} ${unitWord} to reach ${target} days.`)
    : h('span', { class: 'good-t' }, `You have enough for ${target} days.`);
  return h('div', { class: 'goal' },
    h('div', { class: 'goal-top' }, h('strong', null, label), h('span', { class: 'dim' }, days == null ? '-' : (days >= 3650 ? `holds past your ${target} days` : `${n1(days)} of ${target} days`))),
    bar(days == null ? 0 : days / Math.max(1, target), kind),
    h('div', { class: 'hint' }, have, ' ', gap));
}
