'use strict';
// JSON for the umbrelOS home-screen widgets (reached by umbrelOS over the Docker network).

const dayText = (d) => (d == null ? '-' : String(Math.round(d)));

function readinessWidget(sum, settings) {
  const T = settings.targetDays;
  const f = sum.totals.foodDays; const w = sum.totals.waterDays;
  const have = f == null || w == null ? 0 : Math.min(f, w);
  return {
    type: 'text-with-progress',
    link: '',
    title: settings.groupName || 'Food and water',
    text: f == null || w == null ? '-' : dayText(have),
    progressLabel: f == null || w == null ? 'Add your group' : `days of food and water (goal ${T})`,
    progress: Math.max(0, Math.min(1, have / Math.max(1, T))),
  };
}

function suppliesWidget(sum) {
  return {
    type: 'four-stats',
    link: '',
    items: [
      { title: 'Food', text: dayText(sum.totals.foodDays), subtext: 'days' },
      { title: 'Water', text: dayText(sum.totals.waterDays), subtext: 'days' },
      { title: 'People', text: String(sum.needs.count), subtext: sum.needs.count === 1 ? 'person' : 'people' },
      { title: 'Expiring', text: String(sum.totals.expiringCount), subtext: 'foods' },
    ],
  };
}

const gal = (g) => (g >= 10000 ? Math.round(g / 1000) + 'k' : String(Math.round(g)));

function waterWidget(sum) {
  const L = sum.totals.waterLevels;
  return {
    type: 'three-stats',
    link: '',
    items: [
      { title: 'Drinking', text: gal(L.drink.gallons), subtext: 'gal' },
      { title: 'Cooking', text: gal(L.cook.gallons), subtext: 'gal' },
      { title: 'Non-potable', text: gal(L.other.gallons), subtext: 'gal' },
    ],
  };
}

function homesteadWidget(sum, settings) {
  const H = sum.totals.homestead; const pct = H.coveragePct;
  return {
    type: 'text-with-progress',
    link: '',
    title: 'Homestead',
    text: pct == null ? '-' : pct + '%',
    progressLabel: pct == null ? 'Add your group' : (H.sustainable ? 'feeds your group on its own' : 'of your group\'s food from the homestead'),
    progress: pct == null ? 0 : Math.max(0, Math.min(1, pct / 100)),
  };
}

module.exports = { readinessWidget, suppliesWidget, waterWidget, homesteadWidget };
