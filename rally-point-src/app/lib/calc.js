'use strict';
// The math. Calories and water are totals for the whole group.

const { daysBetween, mmddToDate } = require('./dates');
const { monthly, FEED_GROUPS } = require('./animals');

const r1 = (n) => Math.round(n * 10) / 10;

// Rain: 1 inch on 1 square foot is 0.623 gallons. 0.8 allows for first-flush, splash, evaporation and overflow.
const GAL_PER_SQFT_INCH = 0.623;
const COLLECT = 0.8;
const PASTURE_LB_PER_ACRE_YEAR = 4000;   // usable forage per acre of ordinary improved pasture, a cautious figure
const SUSTAINED = 9999;   // "days" when refill covers the need, so it never runs out
// Planning uses the DRIEST month of a drier-than-usual year (not the yearly average), so refill is never assumed in a dry spell.
const rainInchesPerDay = (rain) => (rain && Array.isArray(rain.monthly) && rain.monthly.length === 12 ? Math.min.apply(null, rain.monthly) / 30.4 : 0);

// Share of an adult's daily need, by age.
function kcalFactor(age) {
  if (age < 2) return 0.4;
  if (age < 4) return 0.5;
  if (age < 9) return 0.7;
  if (age < 14) return 0.9;
  if (age >= 65) return 0.9;
  return 1;
}

function waterFactor(age) {
  if (age < 2) return 0.5;
  if (age < 13) return 0.75;
  return 1;
}

function needs(members, settings) {
  const r2 = (n) => Math.round(n * 100) / 100;
  const people = members.map((m) => ({
    id: m.id, name: m.name, age: m.age,
    kcal: Math.round(settings.calPerDay * kcalFactor(m.age)),
    water: r2(settings.waterPerDay * waterFactor(m.age)),
  }));
  const r3 = (n) => Math.round(n * 1000) / 1000;
  const sum = (f) => r2(members.reduce((t, m) => t + f(m), 0));
  const sum3 = (f) => r3(members.reduce((t, m) => t + f(m), 0));
  return {
    people,
    count: people.length,
    kcal: people.reduce((t, p) => t + p.kcal, 0),
    water: sum((m) => settings.waterPerDay * waterFactor(m.age)),           // drinking + cooking
    waterDrink: sum3((m) => settings.drinkPerDay * waterFactor(m.age)),
    waterCook: sum3((m) => settings.cookPerDay * waterFactor(m.age)),
    waterOther: r2(members.length * settings.otherPerDay),                  // flushing, cleaning, laundry
  };
}

function expiryState(expires, today, soonDays) {
  if (!expires) return { days: null, status: 'none' };
  const d = daysBetween(today, expires);
  return { days: d, status: d < 0 ? 'expired' : d <= soonDays ? 'soon' : 'ok' };
}

// Grass grows a bit before the last frost and a bit after the first, so the grazing season is
// last frost minus 2 weeks to first frost plus 2 weeks. Outside it, grazing counts as nothing.
function grazingSeason(frost, today) {
  const year = +today.slice(0, 4);
  const start = daysBetween(today, mmddToDate(frost.last, year)) - 14;   // days from today until the season starts
  const end = daysBetween(today, mmddToDate(frost.first, year)) + 14;    // days from today until it ends
  const length = Math.max(60, Math.min(330, end - start));
  return { inSeason: start <= 0 && end >= 0, length };
}

function feedSummary(data, s, today) {
  const season = grazingSeason(s.frost, today);
  const groups = {};
  const g = (id) => groups[id] || (groups[id] = { id, label: (FEED_GROUPS.find((x) => x.id === id) || {}).label || id, animals: 0, needLb: 0, grazeLbNow: 0, stockLb: 0, pastureAcres: 0 });
  for (const a of data.animals) {
    if (!a.group || a.group === 'none' || !(a.feedLb > 0) || !(a.count > 0)) continue;
    const need = a.feedMode === 'year' ? (a.count * a.feedLb) / 365 : a.count * a.feedLb;
    const supply = a.pastureAcres > 0 ? (a.pastureAcres * PASTURE_LB_PER_ACRE_YEAR) / season.length : 0;
    const graze = season.inSeason ? Math.min(need * (a.grazePct / 100), supply) : 0;
    const x = g(a.group);
    x.animals += a.count; x.needLb += need; x.grazeLbNow += graze; x.pastureAcres += a.pastureAcres || 0;
  }
  for (const f of data.feed || []) g(f.group).stockLb += f.qty * f.lbsEach;
  const T = s.targetDays;
  const out = Object.values(groups).map((x) => {
    const needNow = Math.max(0, x.needLb - x.grazeLbNow);
    return {
      id: x.id, label: x.label, animals: x.animals, pastureAcres: Math.round(x.pastureAcres * 100) / 100,
      needLbDay: Math.round(x.needLb * 10) / 10, grazeLbDay: Math.round(x.grazeLbNow * 10) / 10,
      grazePctNow: x.needLb > 0 ? Math.round((x.grazeLbNow / x.needLb) * 100) : 0,
      stockLb: Math.round(x.stockLb),
      // days the stored feed lasts: today (with whatever grazing is available) and with no grazing at all (winter, drought)
      daysNow: x.needLb <= 0 ? null : (needNow <= 0 ? SUSTAINED : r1(Math.min(SUSTAINED, x.stockLb / needNow))),
      daysNoGrazing: x.needLb <= 0 ? null : r1(Math.min(SUSTAINED, x.stockLb / x.needLb)),
      needMoreLb: x.needLb > 0 ? Math.max(0, Math.round(x.needLb * T - x.stockLb)) : 0,
    };
  }).sort((a, b) => FEED_GROUPS.findIndex((q) => q.id === a.id) - FEED_GROUPS.findIndex((q) => q.id === b.id));
  const fed = out.filter((x) => x.needLbDay > 0);
  return {
    inSeason: season.inSeason, seasonDays: season.length, groups: out,
    minDays: fed.length ? Math.min.apply(null, fed.map((x) => x.daysNoGrazing)) : null,
    minDaysNow: fed.length ? Math.min.apply(null, fed.map((x) => x.daysNow)) : null,
  };
}

function summarize(data, today) {
  const s = data.settings;
  const n = needs(data.members, s);
  const SOON = 90;

  let foodKcal = 0; let foodExpiredKcal = 0; let servings = 0;
  const food = data.food.map((f) => {
    const totalServ = f.qty * f.servings;
    const kcal = totalServ * f.calPerServing;
    const ex = expiryState(f.expires, today, SOON);
    if (ex.status === 'expired') foodExpiredKcal += kcal; else { foodKcal += kcal; servings += totalServ; }
    return Object.assign({}, f, {
      totalServings: r1(totalServ), totalKcal: Math.round(kcal),
      days: n.kcal > 0 ? r1(kcal / n.kcal) : null,
      expDays: ex.days, expStatus: ex.status,
    });
  });

  // Water, by what it may be used for: drinking, cooking, both, or non-potable.
  const USES = ['drink', 'cook', 'both', 'other'];
  const byUse = { drink: 0, cook: 0, both: 0, other: 0 };
  const cap = { drink: 0, cook: 0, both: 0, other: 0 };
  const inflow = { drink: 0, cook: 0, both: 0, other: 0 };   // cautious rain refill, gallons a day
  const rainIn = rainInchesPerDay(s.rain);
  const water = data.water.map((w) => {
    const use = byUse[w.use] != null ? w.use : 'drink';
    const gal = w.qty * w.gallonsEach;
    const refill = rainIn > 0 && w.catchment > 0 ? w.catchment * rainIn * GAL_PER_SQFT_INCH * COLLECT : 0;
    byUse[use] += gal; cap[use] += Math.max(w.capacity || 0, 0); inflow[use] += refill;
    const need = use === 'other' ? n.waterOther : n.water;
    return Object.assign({}, w, { use, totalGallons: r1(gal), refillPerDay: r1(refill), days: need > 0 ? r1(gal / need) : null });
  });

  const T = s.targetDays;
  const gallons = byUse.drink + byUse.cook + byUse.both;      // water you can consume
  const foodDays = n.kcal > 0 ? foodKcal / n.kcal : null;
  // How long stored water lasts while rain keeps refilling it. null need = no group yet.
  const runway = (stored, refill, need) => (need <= 0 ? null : need - refill <= 0 ? SUSTAINED : stored / (need - refill));
  // Drinking is the limit: cooking-only water cannot be drunk, but anything drinkable can cook.
  const drinkRun = runway(byUse.drink + byUse.both, inflow.drink + inflow.both, n.waterDrink);
  const allRun = runway(gallons, inflow.drink + inflow.cook + inflow.both, n.water);
  const waterDays = drinkRun == null || allRun == null ? null : Math.min(drinkRun, allRun, SUSTAINED);
  const needKcal = n.kcal * T;
  // Goal shortfall over T days, counting the rain refill that arrives in that time.
  const availD = byUse.drink + byUse.both + (inflow.drink + inflow.both) * T;
  const drinkShort = Math.max(0, n.waterDrink * T - availD);
  const spare = Math.max(0, availD - n.waterDrink * T);
  const cookShort = Math.max(0, n.waterCook * T - (byUse.cook + inflow.cook * T) - spare);
  const lvl = (use, need) => {
    const d = runway(byUse[use], inflow[use], need);
    return {
      gallons: r1(byUse[use]), days: d == null ? null : r1(Math.min(d, SUSTAINED)), perDay: need,
      refillPerDay: r1(inflow[use]), refillPerMonth: Math.round(inflow[use] * 30.4),
      capacity: Math.round(cap[use]), fullPct: cap[use] > 0 ? Math.min(100, Math.round((byUse[use] / cap[use]) * 100)) : null,
    };
  };
  const levels = { drink: lvl('drink', n.waterDrink), cook: lvl('cook', n.waterCook), both: lvl('both', n.water), other: lvl('other', n.waterOther) };
  const rainMonthly = (data.water || []).reduce((t, w) => t + (rainIn > 0 && w.catchment > 0 ? w.catchment : 0), 0);

  const animals = data.animals.map((a) => Object.assign({}, a, { out: monthly(a, n.kcal) }));
  const animalKcal = animals.reduce((t, a) => t + a.out.kcal, 0);

  // Garden beds: square feet x calories per square foot per year, averaged over 12 months.
  const plots = (data.plots || []).map((p) => Object.assign({}, p, { yearKcal: Math.round(p.sqft * p.kcalPerSqft), monthKcal: Math.round((p.sqft * p.kcalPerSqft) / 12) }));
  const gardenKcal = plots.reduce((t, p) => t + p.monthKcal, 0);   // per month, on average

  // How close the homestead is to feeding the group without stored food.
  const DAYS_MONTH = 30.4;
  const prodDaily = (animalKcal + gardenKcal) / DAYS_MONTH;
  const coverage = n.kcal > 0 ? prodDaily / n.kcal : null;
  const netDaily = n.kcal - prodDaily;
  const homestead = {
    animalKcal, gardenKcal, kcalMonth: animalKcal + gardenKcal,
    coveragePct: coverage == null ? null : Math.round(coverage * 100),
    sustainable: n.kcal > 0 && netDaily <= 0,
    // days the stored food lasts when the homestead is also producing
    runwayDays: n.kcal <= 0 ? null : (netDaily <= 0 ? null : r1(foodKcal / netDaily)),
    sqft: Math.round(plots.reduce((t, p) => t + p.sqft, 0)),
    // calories a month the homestead still falls short of feeding the group
    gapKcalMonth: n.kcal > 0 ? Math.max(0, Math.round(n.kcal * DAYS_MONTH - animalKcal - gardenKcal)) : 0,
  };

  // Animal feed: pounds a day each group eats, how much grazing covers, and how long the stored feed lasts.
  const feedInfo = feedSummary(data, s, today);

  const expiring = food.filter((f) => f.expStatus === 'soon' || f.expStatus === 'expired');

  return {
    needs: n,
    food, water, animals, plots, feedItems: (data.feed || []).map((f) => Object.assign({}, f, { totalLb: Math.round(f.qty * f.lbsEach) })),
    totals: {
      foodKcal: Math.round(foodKcal), foodServings: Math.round(servings), foodExpiredKcal: Math.round(foodExpiredKcal),
      foodDays: foodDays == null ? null : r1(foodDays),
      gallons: r1(gallons), waterDays: waterDays == null ? null : r1(waterDays),
      gallonsOther: r1(byUse.other), waterLevels: levels, rainCatchmentSqft: Math.round(rainMonthly), rainYears: s.rain ? (s.rain.years || 0) : 0, rainDriest: s.rain ? Math.min.apply(null, s.rain.monthly) : null,
      needMoreKcal: n.kcal > 0 ? Math.max(0, Math.round(needKcal - foodKcal)) : 0,
      needMoreGal: n.water > 0 ? r1(drinkShort + cookShort) : 0,
      needMoreDrink: r1(drinkShort), needMoreCook: r1(cookShort),
      homestead, feed: feedInfo,
      expiringCount: expiring.length,
      animalKcal, animalDays: n.kcal > 0 ? r1(animalKcal / n.kcal) : null,
    },
  };
}

module.exports = { needs, summarize, kcalFactor, waterFactor, expiryState, SUSTAINED, GAL_PER_SQFT_INCH, COLLECT };
