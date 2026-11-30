'use strict';
// Typical homestead averages. These are starting points, not promises: the form
// lets you change every number.
//
// mode 'month': `per` is what ONE animal gives each month (eggs, milk, honey).
// mode 'year':  `per` is what ONE animal gives once when processed; the monthly
//               figure is count x per / 12 (animals raised for meat each year).
// kcal: calories per unit.  serv: servings per unit (an egg serving is 2 eggs,
// a meat serving is 4 oz, a milk serving is 1 cup, a honey serving is 1 tbsp).

// Feed. Each kind belongs to a feed group (what you buy and store for it).
// feedLb: pounds of feed per animal, as fed. feedMode 'day' = per animal per day;
// 'year' = the whole raising of one animal that is processed (spread over 12 months).
// grazePct: the most of its feed that grazing can ever supply, in the growing season.
// waterGal: gallons of water one animal drinks a day (average, a cautious mid-summer-leaning figure).
const FEED_GROUPS = [
  { id: 'poultry', label: 'Chickens, ducks and turkeys' },
  { id: 'rabbits', label: 'Rabbits' },
  { id: 'cattle',  label: 'Cows and cattle' },
  { id: 'goats',   label: 'Goats and sheep' },
  { id: 'pigs',    label: 'Pigs' },
];
const feedGroupById = (id) => FEED_GROUPS.find((g) => g.id === id) || null;
const FEED = {
  'hens':      { group: 'poultry', feedLb: 0.25, feedMode: 'day',  grazePct: 25, waterGal: 0.06 },
  'ducks':     { group: 'poultry', feedLb: 0.3,  feedMode: 'day',  grazePct: 25, waterGal: 0.15 },
  'cow-milk':  { group: 'cattle',  feedLb: 28,   feedMode: 'day',  grazePct: 100, waterGal: 25 },
  'goat-milk': { group: 'goats',   feedLb: 5,    feedMode: 'day',  grazePct: 100, waterGal: 2 },
  'bees':      { group: 'none',    feedLb: 0,    feedMode: 'day',  grazePct: 0, waterGal: 0 },
  'broilers':  { group: 'poultry', feedLb: 18,   feedMode: 'year', grazePct: 25, waterGal: 0.08 },
  'turkeys':   { group: 'poultry', feedLb: 90,   feedMode: 'year', grazePct: 25, waterGal: 0.15 },
  'rabbits':   { group: 'rabbits', feedLb: 20,   feedMode: 'year', grazePct: 30, waterGal: 0.1 },
  'goat-meat': { group: 'goats',   feedLb: 600,  feedMode: 'year', grazePct: 100, waterGal: 1.5 },
  'sheep':     { group: 'goats',   feedLb: 800,  feedMode: 'year', grazePct: 100, waterGal: 1.5 },
  'pigs':      { group: 'pigs',    feedLb: 700,  feedMode: 'year', grazePct: 20, waterGal: 3 },
  'beef':      { group: 'cattle',  feedLb: 8000, feedMode: 'year', grazePct: 100, waterGal: 12 },
  'other':     { group: 'none',    feedLb: 0,    feedMode: 'day',  grazePct: 0, waterGal: 0 },
};

const KINDS = [
  { id: 'hens',     label: 'Laying hens',          product: 'Eggs',         unit: 'eggs', mode: 'month', per: 18,   kcal: 72,   serv: 0.5,  countHint: 'Hens you keep' },
  { id: 'ducks',    label: 'Ducks (eggs)',         product: 'Duck eggs',    unit: 'eggs', mode: 'month', per: 17,   kcal: 130,  serv: 0.5,  countHint: 'Ducks you keep' },
  { id: 'cow-milk', label: 'Dairy cows',           product: 'Milk',         unit: 'gal',  mode: 'month', per: 70,   kcal: 2400, serv: 16,   countHint: 'Cows you milk' },
  { id: 'goat-milk', label: 'Dairy goats',         product: 'Milk',         unit: 'gal',  mode: 'month', per: 20,   kcal: 2700, serv: 16,   countHint: 'Does you milk' },
  { id: 'bees',     label: 'Honey bees',           product: 'Honey',        unit: 'lb',   mode: 'month', per: 5,    kcal: 1380, serv: 21,   countHint: 'Hives' },
  { id: 'broilers', label: 'Chickens for meat',    product: 'Chicken meat', unit: 'lb',   mode: 'year',  per: 4,    kcal: 600,  serv: 4,    countHint: 'Birds you process per year' },
  { id: 'turkeys',  label: 'Turkeys for meat',     product: 'Turkey meat',  unit: 'lb',   mode: 'year',  per: 16,   kcal: 550,  serv: 4,    countHint: 'Birds you process per year' },
  { id: 'rabbits',  label: 'Rabbits for meat',     product: 'Rabbit meat',  unit: 'lb',   mode: 'year',  per: 3,    kcal: 550,  serv: 4,    countHint: 'Rabbits you process per year' },
  { id: 'goat-meat', label: 'Goats for meat',      product: 'Goat meat',    unit: 'lb',   mode: 'year',  per: 30,   kcal: 640,  serv: 4,    countHint: 'Goats you process per year' },
  { id: 'sheep',    label: 'Sheep for meat',       product: 'Lamb',         unit: 'lb',   mode: 'year',  per: 40,   kcal: 900,  serv: 4,    countHint: 'Sheep you process per year' },
  { id: 'pigs',     label: 'Pigs for meat',        product: 'Pork',         unit: 'lb',   mode: 'year',  per: 120,  kcal: 1100, serv: 4,    countHint: 'Pigs you process per year' },
  { id: 'beef',     label: 'Cattle for beef',      product: 'Beef',         unit: 'lb',   mode: 'year',  per: 400,  kcal: 1000, serv: 4,    countHint: 'Cattle you process per year' },
  { id: 'other',    label: 'Something else',       product: '',             unit: '',     mode: 'month', per: 0,    kcal: 0,    serv: 0,    countHint: 'How many animals' },
];

for (const k of KINDS) Object.assign(k, FEED[k.id]);

const kindById = (id) => KINDS.find((k) => k.id === id) || null;

// One animal entry -> monthly output for the group.
function monthly(a, groupKcalPerDay) {
  const k = kindById(a.kind) || {};
  const perMonth = a.mode === 'year' ? (a.count * a.per) / 12 : a.count * a.per;
  const kcal = perMonth * (a.kcal || 0);
  const servings = perMonth * (a.serv || 0);
  const days = groupKcalPerDay > 0 ? kcal / groupKcalPerDay : null;
  return {
    label: a.kind === 'other' ? (a.label || 'Animals') : (k.label || a.kind),
    product: a.product, unit: a.unit,
    units: Math.round(perMonth * 10) / 10,
    servings: Math.round(servings),
    kcal: Math.round(kcal),
    days: days == null ? null : Math.round(days * 10) / 10,
  };
}

module.exports = { KINDS, kindById, monthly, FEED_GROUPS, feedGroupById };
