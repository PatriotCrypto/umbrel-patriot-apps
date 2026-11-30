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

module.exports = { readinessWidget, suppliesWidget };
