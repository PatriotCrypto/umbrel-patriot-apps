// Console: food and water at a glance.
import { h, bar, badge, btn, n0, n1 } from './ui.js';
import { RP, go } from './core.js';
import { viewHead, tile, panel, daysKind, expText } from './parts.js';

function goalRow(label, days, target, have, need, unitWord) {
  const kind = daysKind(days, target);
  const gap = need > 0
    ? h('span', { class: 'warn-t' }, `Add ${n0(need)} ${unitWord} to reach ${target} days.`)
    : h('span', { class: 'good-t' }, `You have enough for ${target} days.`);
  return h('div', { class: 'goal' },
    h('div', { class: 'goal-top' }, h('strong', null, label), h('span', { class: 'dim' }, days == null ? '-' : `${n1(days)} of ${target} days`)),
    bar(days == null ? 0 : days / Math.max(1, target), kind),
    h('div', { class: 'hint' }, have, ' ', gap));
}

export function render(root) {
  const st = RP.st; const T = st.totals; const goal = st.settings.targetDays;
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

  const tiles = h('div', { class: 'tiles' });
  tiles.append(tile({
    title: 'Food', big: T.foodDays == null ? '-' : n1(T.foodDays), unit: 'days',
    sub: `${n0(T.foodKcal)} calories stored, ${n0(st.needs.kcal)} needed per day`,
    kind: T.foodDays == null ? '' : daysKind(T.foodDays, goal), onclick: () => go('food'),
  }));
  tiles.append(tile({
    title: 'Water', big: T.waterDays == null ? '-' : n1(T.waterDays), unit: 'days',
    sub: `${n1(T.gallons)} gallons stored, ${n1(st.needs.water)} needed per day`,
    kind: T.waterDays == null ? '' : daysKind(T.waterDays, goal), onclick: () => go('water'),
  }));
  root.append(tiles);

  if (st.needs.count) {
    root.append(panel('Your goal', h('div', { class: 'panel-body' },
      goalRow('Food', T.foodDays, goal, `${n0(T.foodKcal)} calories stored.`, T.needMoreKcal, 'calories'),
      goalRow('Water', T.waterDays, goal, `${n1(T.gallons)} gallons stored.`, T.needMoreGal, 'gallons'))));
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

  if (st.animals.length && T.animalKcal > 0) {
    root.append(panel('Homestead', h('div', { class: 'panel-body' },
      h('p', null, 'Your animals make about ', h('strong', null, `${n0(T.animalKcal)} calories`), ' a month', T.animalDays != null ? [', or ', h('strong', null, `${n1(T.animalDays)} days`), ' of food for your group.'] : '.'),
      btn('See animals', () => go('homestead', 'animals'), 'small'))));
  }
  if (st.settings.location.lat == null) {
    root.append(h('p', { class: 'hint' }, 'Tip: save your location under ', h('a', { href: '#/homestead' }, 'Homestead'), ' to see the best times to plant and harvest.'));
  }
}
