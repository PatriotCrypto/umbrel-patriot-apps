'use strict';
// Data shapes, input cleaning and the one-time upgrade from Rally Point 0.4.x.
// Everything the user can type passes through a clean* function, so bad input
// can never add keys or break the math.

const crypto = require('crypto');
const { isDate } = require('./dates');
const { KINDS, kindById, feedGroupById } = require('./animals');

const uid = () => crypto.randomBytes(6).toString('base64url');

const DEFAULTS = {
  groupName: 'My Group',
  calPerDay: 2000,      // calories per adult per day
  drinkPerDay: 0.5,     // gallons per adult per day to drink
  cookPerDay: 0.5,      // gallons per adult per day for cooking and washing food
  waterPerDay: 1,       // drinking + cooking (kept in step with the two above)
  otherPerDay: 4,       // gallons per person per day of non-potable water (flushing, cleaning, laundry)
  gardenWaterPerSqft: 0.05, // gallons per square foot of garden bed per day in the growing season, on top of rain
  targetDays: 30,
  location: { label: '', lat: null, lon: null },
  frost: { last: '04-25', first: '10-15', auto: false },
  rain: null,           // { monthly: 12 cautious inches, avg: 12 inches, years } once looked up
};

const clone = (o) => JSON.parse(JSON.stringify(o));

function str(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || 200);
}

function num(v, def, min, max) {
  if (v === '' || v == null) return def;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n)) return def;
  return Math.min(max == null ? 1e9 : max, Math.max(min == null ? 0 : min, n));
}

const round = (n, p) => { const k = Math.pow(10, p == null ? 2 : p); return Math.round(n * k) / k; };

function mmdd(v, def) {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec(String(v || '').trim());
  if (!m) return def;
  const mo = +m[1]; const d = +m[2];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return def;
  return String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}

function cleanSettings(cur, patch) {
  const c = cur || DEFAULTS;
  const p = patch || {};
  const has = (o, k) => o && Object.prototype.hasOwnProperty.call(o, k);
  const out = clone(DEFAULTS);
  out.groupName = has(p, 'groupName') ? (str(p.groupName, 40) || DEFAULTS.groupName) : (c.groupName || DEFAULTS.groupName);
  out.calPerDay = num(has(p, 'calPerDay') ? p.calPerDay : c.calPerDay, DEFAULTS.calPerDay, 800, 6000);
  // Water: drinking and cooking are stored separately. An older client that only
  // sends waterPerDay (the total) gets it split in the current ratio.
  const curDrink = c.drinkPerDay != null ? c.drinkPerDay : (c.waterPerDay != null ? c.waterPerDay / 2 : DEFAULTS.drinkPerDay);
  const curCook = c.cookPerDay != null ? c.cookPerDay : (c.waterPerDay != null ? c.waterPerDay / 2 : DEFAULTS.cookPerDay);
  let drink = num(has(p, 'drinkPerDay') ? p.drinkPerDay : curDrink, DEFAULTS.drinkPerDay, 0.1, 5);
  let cook = num(has(p, 'cookPerDay') ? p.cookPerDay : curCook, DEFAULTS.cookPerDay, 0, 5);
  if (has(p, 'waterPerDay') && !has(p, 'drinkPerDay') && !has(p, 'cookPerDay')) {
    const total = num(p.waterPerDay, drink + cook, 0.25, 10);
    const share = drink + cook > 0 ? drink / (drink + cook) : 0.5;
    drink = round(total * share, 3); cook = round(total - drink, 3);
  }
  out.drinkPerDay = round(drink, 3);
  out.cookPerDay = round(cook, 3);
  out.waterPerDay = round(out.drinkPerDay + out.cookPerDay, 3);
  out.otherPerDay = num(has(p, 'otherPerDay') ? p.otherPerDay : c.otherPerDay, DEFAULTS.otherPerDay, 0, 50);
  out.gardenWaterPerSqft = num(has(p, 'gardenWaterPerSqft') ? p.gardenWaterPerSqft : c.gardenWaterPerSqft, DEFAULTS.gardenWaterPerSqft, 0, 2);
  out.targetDays = Math.round(num(has(p, 'targetDays') ? p.targetDays : c.targetDays, DEFAULTS.targetDays, 1, 3650));
  const loc = has(p, 'location') && p.location ? p.location : (c.location || {});
  const lat = num(loc.lat, null, -90, 90);
  const lon = num(loc.lon, null, -180, 180);
  out.location = { label: lat == null || lon == null ? '' : str(loc.label, 120), lat: lat == null || lon == null ? null : round(lat, 4), lon: lat == null || lon == null ? null : round(lon, 4) };
  const fr = has(p, 'frost') && p.frost ? p.frost : (c.frost || {});
  const prev = c.frost || DEFAULTS.frost;
  out.frost = {
    last: mmdd(fr.last, prev.last || DEFAULTS.frost.last),
    first: mmdd(fr.first, prev.first || DEFAULTS.frost.first),
    auto: has(fr, 'auto') ? fr.auto === true : !!prev.auto,
  };
  const rn = has(p, 'rain') ? p.rain : c.rain;
  out.rain = null;
  if (rn && Array.isArray(rn.monthly) && rn.monthly.length === 12) {
    const arr = (a) => (Array.isArray(a) && a.length === 12 ? a.map((x) => round(num(x, 0, 0, 60), 2)) : null);
    const monthly = arr(rn.monthly);
    out.rain = { monthly, avg: arr(rn.avg) || monthly, years: Math.round(num(rn.years, 0, 0, 100)) };
  }
  return out;
}

function cleanMember(input) {
  const name = str(input && input.name, 60);
  if (!name) throw new Error('Name is required');
  const age = input && input.age !== '' && input.age != null ? Math.round(num(input.age, NaN, 0, 120)) : NaN;
  if (!Number.isFinite(age)) throw new Error('Age is required (use 0 for a baby)');
  return { name, age };
}

function cleanFood(input) {
  const name = str(input && input.name, 80);
  if (!name) throw new Error('Name is required');
  const qty = num(input.qty, NaN, 0, 1e6);
  if (!Number.isFinite(qty)) throw new Error('How many is required');
  const servings = num(input.servings, NaN, 0.01, 1e6);
  if (!Number.isFinite(servings)) throw new Error('Servings per package is required');
  const calPerServing = num(input.calPerServing, NaN, 0, 1e5);
  if (!Number.isFinite(calPerServing)) throw new Error('Calories per serving is required');
  const expires = input.expires && isDate(String(input.expires)) ? String(input.expires) : '';
  return { name, qty: round(qty, 3), servings: round(servings, 3), calPerServing: round(calPerServing, 4), expires };
}

const WATER_USES = ['drink', 'cook', 'both', 'other'];   // Drinking, Cooking, Drinking and Cooking, Non-Potable

function cleanWater(input) {
  const name = str(input && input.name, 80);
  if (!name) throw new Error('Name is required');
  const qty = num(input.qty, NaN, 0, 1e6);
  if (!Number.isFinite(qty)) throw new Error('How many is required');
  const gallonsEach = num(input.gallonsEach, NaN, 0.001, 1e6);
  if (!Number.isFinite(gallonsEach)) throw new Error('Gallons each is required');
  const use = WATER_USES.includes(input.use) ? input.use : 'drink';
  const capacity = num(input.capacity, 0, 0, 1e9);   // optional: gallons it holds when full (tank, barrel, pool)
  const catchment = num(input.catchment, 0, 0, 1e7); // optional: square feet of roof (or pool surface) that rain fills it from
  const treated = input.treat === true || input.treat === 'true' || input.treat === 'on' || input.treat === 1 || input.treat === '1';   // I treat this water before use
  const treatedOn = input.treatedOn && isDate(String(input.treatedOn)) ? String(input.treatedOn) : '';
  return { name, use, qty: round(qty, 3), gallonsEach: round(gallonsEach, 4), capacity: round(capacity, 2), catchment: round(catchment, 1), treat: treated, treatedOn };
}

// Garden beds: what they grow decides a rough calories-per-square-foot-per-year starting point.
const PLOT_TYPES = [
  { id: 'staples', label: 'Calorie crops (potatoes, sweet potatoes, beans, corn, squash)', kcal: 250 },
  { id: 'veg', label: 'Vegetables and greens', kcal: 60 },
  { id: 'fruit', label: 'Fruit and berries', kcal: 50 },
  { id: 'other', label: 'Something else', kcal: 100 },
];
const plotTypeById = (id) => PLOT_TYPES.find((t) => t.id === id) || null;

function cleanPlot(input) {
  const name = str(input && input.name, 80);
  if (!name) throw new Error('Name is required');
  const type = plotTypeById(input.type) || PLOT_TYPES[0];
  const sqft = num(input.sqft, NaN, 0, 1e7);
  if (!Number.isFinite(sqft)) throw new Error('Square feet is required');
  const kcalPerSqft = num(input.kcalPerSqft, type.kcal, 0, 5000);
  return { name, type: type.id, sqft: round(sqft, 1), kcalPerSqft: round(kcalPerSqft, 1) };
}

function cleanFeed(input) {
  const name = str(input && input.name, 80);
  if (!name) throw new Error('Name is required');
  const g = feedGroupById(input.group);
  if (!g) throw new Error('Pick which animals it is for');
  const qty = num(input.qty, NaN, 0, 1e6);
  if (!Number.isFinite(qty)) throw new Error('How many is required');
  const lbsEach = num(input.lbsEach, NaN, 0.01, 1e7);
  if (!Number.isFinite(lbsEach)) throw new Error('Pounds in each is required');
  return { name, group: g.id, qty: round(qty, 3), lbsEach: round(lbsEach, 3) };
}

// Fuel and heat: wood, propane, gas for the generator, and so on. Days = on hand / used per day.
const FUEL_KINDS = [
  { id: 'wood', label: 'Firewood', unit: 'cords' },
  { id: 'propane', label: 'Propane', unit: 'gallons' },
  { id: 'gas', label: 'Gasoline', unit: 'gallons' },
  { id: 'diesel', label: 'Diesel or kerosene', unit: 'gallons' },
  { id: 'charcoal', label: 'Charcoal or pellets', unit: 'lb' },
  { id: 'other', label: 'Other', unit: '' },
];
const fuelKindById = (id) => FUEL_KINDS.find((k) => k.id === id) || null;

function cleanFuel(input) {
  const name = str(input && input.name, 80);
  if (!name) throw new Error('Name is required');
  const kind = fuelKindById(input.kind) || FUEL_KINDS[0];
  const qty = num(input.qty, NaN, 0, 1e9);
  if (!Number.isFinite(qty)) throw new Error('How much you have is required');
  const unit = str(input.unit, 16) || kind.unit;
  const perDay = num(input.perDay, NaN, 0, 1e9);
  if (!Number.isFinite(perDay)) throw new Error('How much you use a day is required');
  return { name, kind: kind.id, qty: round(qty, 3), unit, perDay: round(perDay, 4) };
}

// Water treatment supplies. Bleach is worked out from bottle size and strength; others from gallons each treats.
const SUPPLY_KINDS = [
  { id: 'bleach', label: 'Bleach (plain, unscented)' },
  { id: 'filter', label: 'Water filter or cartridge' },
  { id: 'tablets', label: 'Purification tablets' },
  { id: 'other', label: 'Something else' },
];
const BLEACH_ML_PER_GAL = 0.6;   // millilitres of 6% bleach to treat 1 gallon of clear water (8 drops)
const supplyKindById = (id) => SUPPLY_KINDS.find((k) => k.id === id) || null;

function cleanSupply(input) {
  const name = str(input && input.name, 80);
  if (!name) throw new Error('Name is required');
  const kind = supplyKindById(input.kind) || SUPPLY_KINDS[0];
  const qty = num(input.qty, NaN, 0, 1e6);
  if (!Number.isFinite(qty)) throw new Error('How many is required');
  const out = { name, kind: kind.id, qty: round(qty, 3) };
  if (kind.id === 'bleach') {
    const sizeOz = num(input.sizeOz, NaN, 0.1, 1e5);
    if (!Number.isFinite(sizeOz)) throw new Error('Bottle size in ounces is required');
    out.sizeOz = round(sizeOz, 2);
    out.strengthPct = round(num(input.strengthPct, 6, 1, 15), 2);
  } else {
    const g = num(input.gallonsEach, NaN, 0.01, 1e9);
    if (!Number.isFinite(g)) throw new Error('Gallons each one treats is required');
    out.gallonsEach = round(g, 2);
  }
  out.expires = input.expires && isDate(String(input.expires)) ? String(input.expires) : '';
  return out;
}

// gallons of clear water one unit can treat
function supplyGallonsEach(s) {
  if (s.kind === 'bleach') {
    const mlPerGal = BLEACH_ML_PER_GAL * (6 / (s.strengthPct || 6));
    return (s.sizeOz * 29.5735) / mlPerGal;
  }
  return s.gallonsEach || 0;
}

function cleanAnimal(input) {
  const kind = kindById(input && input.kind);
  if (!kind) throw new Error('Pick an animal');
  const count = Math.round(num(input.count, NaN, 0, 100000));
  if (!Number.isFinite(count)) throw new Error('How many animals is required');
  const out = { kind: kind.id, count };
  const custom = kind.id === 'other';
  out.product = str(input.product, 40) || kind.product;
  out.unit = str(input.unit, 20) || kind.unit;
  out.per = round(num(input.per, kind.per, 0, 1e6), 3);
  out.kcal = round(num(input.kcal, kind.kcal, 0, 1e6), 2);
  out.serv = round(num(input.serv, kind.serv, 0, 1e6), 3);
  out.mode = custom ? (input.mode === 'year' ? 'year' : 'month') : kind.mode;
  // feed and grazing
  const g = feedGroupById(input.group);
  out.group = g ? g.id : (custom ? 'none' : (input.group === 'none' ? 'none' : kind.group));
  out.feedLb = round(num(input.feedLb, kind.feedLb, 0, 1e7), 2);
  out.feedMode = custom ? (input.feedMode === 'year' ? 'year' : 'day') : (input.feedMode === 'year' || input.feedMode === 'day' ? input.feedMode : kind.feedMode);
  out.pastureAcres = round(num(input.pastureAcres, 0, 0, 1e5), 2);   // acres they graze, 0 = none
  out.grazePct = Math.round(num(input.grazePct, kind.grazePct, 0, 100));
  out.waterGal = round(num(input.waterGal, kind.waterGal || 0, 0, 1000), 3);   // gallons per animal per day
  if (custom) {
    const label = str(input.label, 40);
    if (!label) throw new Error('Name the animal');
    out.label = label;
    if (!str(input.product, 40)) throw new Error('Say what it produces');
  }
  return out;
}

// ---------------------------------------------------------------- upgrade from 0.4.x
const AGE_BY_TYPE = { adult: 30, teen: 15, child: 8, infant: 1, senior: 70 };

function migrate(raw) {
  const out = { v: 2, settings: clone(DEFAULTS), members: [], food: [], water: [], animals: [], plots: [], feed: [], fuel: [], supplies: [] };
  const old = raw.settings || {};
  const patch = {};
  if (old.groupName) patch.groupName = old.groupName;
  if (old.targetDays) patch.targetDays = old.targetDays;
  if (old.calories && old.calories.perDay) patch.calPerDay = old.calories.perDay;
  if (old.water && (old.water.drink != null || old.water.cook != null)) patch.waterPerDay = (+old.water.drink || 0) + (+old.water.cook || 0) || undefined;
  if (old.home && old.home.lat != null && old.home.lon != null) patch.location = old.home;
  if (old.frost) patch.frost = { last: old.frost.last, first: old.frost.first, auto: false };
  out.settings = cleanSettings(null, patch);

  for (const m of raw.members || []) {
    if (!m || m.ptype === 'pet' || !m.name) continue;
    let age = m.age != null && m.age !== '' && Number.isFinite(+m.age) ? +m.age : AGE_BY_TYPE[m.ptype];
    if (age == null) age = 30;
    try { out.members.push(Object.assign({ id: m.id || uid(), created: m.created, updated: m.updated }, cleanMember({ name: m.name, age }))); } catch (e) { /* skip */ }
  }

  for (const it of raw.items || []) {
    if (!it || (it.cat !== 'food' && it.cat !== 'water')) continue;
    const x = it.x || {};
    const lots = (it.lots || []).filter((l) => l && +l.qty > 0);
    if (!lots.length) continue;
    // one record per lot when the lots have different expiry dates, otherwise a single record
    const groups = new Map();
    for (const l of lots) {
      const exp = l.exp || (it.shelfMonths && l.bought ? addMonthsStr(l.bought, +it.shelfMonths) : '');
      const key = it.cat === 'food' ? exp : '';
      groups.set(key, (groups.get(key) || 0) + (+l.qty || 0));
    }
    for (const [exp, qty] of groups) {
      try {
        if (it.cat === 'food') {
          const cal = +x.calories || 0;
          const serv = +x.servings > 0 ? +x.servings : 1;
          out.food.push(Object.assign({ id: uid(), created: it.created, updated: it.updated },
            cleanFood({ name: it.name, qty, servings: serv, calPerServing: cal / serv, expires: exp })));
        } else {
          out.water.push(Object.assign({ id: uid(), created: it.created, updated: it.updated },
            cleanWater({ name: it.name, qty, gallonsEach: +x.gallons || 1 })));
        }
      } catch (e) { /* skip bad rows */ }
    }
  }
  return out;
}

function addMonthsStr(s, n) {
  const { addMonths } = require('./dates');
  return isDate(s) ? addMonths(s, n) : '';
}

function normalize(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.v !== 2) return migrate(raw);
  const out = { v: 2, settings: cleanSettings(raw.settings, null), members: [], food: [], water: [], animals: [], plots: [], feed: [], fuel: [], supplies: [] };
  const keep = (coll, fn) => {
    for (const r of Array.isArray(raw[coll]) ? raw[coll] : []) {
      try { out[coll].push(Object.assign({ id: r.id || uid(), created: r.created, updated: r.updated }, fn(r))); } catch (e) { /* skip */ }
    }
  };
  keep('members', cleanMember); keep('food', cleanFood); keep('water', cleanWater); keep('animals', cleanAnimal); keep('plots', cleanPlot); keep('feed', cleanFeed); keep('fuel', cleanFuel); keep('supplies', cleanSupply);
  return out;
}

const COLL = {
  members: { label: 'person', max: 200, clean: cleanMember },
  food: { label: 'food', max: 2000, clean: cleanFood },
  water: { label: 'water', max: 500, clean: cleanWater },
  animals: { label: 'animals', max: 200, clean: cleanAnimal },
  plots: { label: 'garden bed', max: 200, clean: cleanPlot },
  feed: { label: 'feed', max: 500, clean: cleanFeed },
  fuel: { label: 'fuel', max: 200, clean: cleanFuel },
  supplies: { label: 'supply', max: 300, clean: cleanSupply },
};

module.exports = { uid, DEFAULTS, COLL, cleanSettings, cleanMember, cleanFood, cleanWater, cleanAnimal, cleanPlot, cleanFeed, cleanFuel, cleanSupply, supplyGallonsEach, FUEL_KINDS, SUPPLY_KINDS, normalize, migrate, KINDS, WATER_USES, PLOT_TYPES };
