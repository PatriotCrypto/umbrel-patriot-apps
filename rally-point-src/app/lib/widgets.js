'use strict';
// JSON for the umbrelOS home-screen widgets (reached by umbrelOS over the Docker network).

const dayText = (d) => (d == null ? '-' : d >= 3650 ? '\u221e' : String(Math.round(d)));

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
  const T = sum.totals; const P = T.potable; const N = T.nonPotable;
  return {
    type: 'four-stats',
    link: '',
    items: [
      { title: 'Drink + cook', text: gal(P.gallons), subtext: 'gal' },
      { title: 'Non-potable', text: gal(N.gallons), subtext: 'gal' },
      { title: 'Water', text: dayText(T.waterDays), subtext: 'days' },
      { title: 'Rain refill', text: gal(P.refillPerMonth + N.refillPerMonth), subtext: 'gal/mo' },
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

function feedWidget(sum) {
  const F = sum.totals.feed; const d = F.minDays;
  const worst = F.groups.filter((x) => x.needLbDay > 0).sort((a, b) => a.daysNoGrazing - b.daysNoGrazing)[0];
  return {
    type: 'text-with-progress',
    link: '',
    title: 'Animal feed',
    text: d == null ? '-' : dayText(d),
    progressLabel: d == null ? 'Add animals that eat feed' : `days of feed with no grazing (${worst.label.toLowerCase()})`,
    progress: d == null ? 0 : Math.max(0, Math.min(1, d / 90)),
  };
}

function fuelWidget(sum, settings) {
  const d = sum.totals.fuelDays;
  return {
    type: 'text-with-progress',
    link: '',
    title: 'Fuel and heat',
    text: d == null ? '-' : dayText(d),
    progressLabel: d == null ? 'Add your fuel' : `days of fuel (lowest, goal ${settings.targetDays})`,
    progress: d == null ? 0 : Math.max(0, Math.min(1, d / Math.max(1, settings.targetDays))),
  };
}

module.exports = { readinessWidget, suppliesWidget, waterWidget, homesteadWidget, feedWidget, fuelWidget };
