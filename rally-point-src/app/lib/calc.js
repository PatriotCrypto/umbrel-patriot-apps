'use strict';
// The math. Calories and water are totals for the whole group.

const { daysBetween, mmddToDate, addDays } = require('./dates');
const { monthly, FEED_GROUPS } = require('./animals');
const { supplyGallonsEach } = require('./data');

const r1 = (n) => Math.round(n * 10) / 10;
const BLEACH_ML_PER_GAL = 0.6;   // mL of 6% bleach per gallon of clear water (8 drops), the CDC and EPA dose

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

// ---------------------------------------------------------------- water simulation
// Day by day for a year (or your goal, if longer). Each day rain refills the tanks it feeds,
// the group drinks and cooks, and the animals, garden and household use non-potable water.
// A tank can never hold more than its size, so a big storm into a full tank is wasted, and a
// dry spell is carried by what is in the tank. Rain is the cautious (drier-than-usual) figure
// for each month and arrives in a storm about every 5 days, not as a steady trickle.
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const STORM_EVERY = 5;

function growingSeasonOn(date, frost, cache) {
  const y = date.slice(0, 4);
  let w = cache[y];
  if (!w) {
    w = cache[y] = { start: addDays(mmddToDate(frost.last, +y), -14), end: addDays(mmddToDate(frost.first, +y), 14) };
  }
  return date >= w.start && date <= w.end;
}

function simulateWater(o) {
  const src = o.sources.map((x) => Object.assign({ acc: 0, drawn: 0 }, x));
  const potable = (u) => u === 'drink' || u === 'cook' || u === 'both';
  // refill-capable water is used first so the water that cannot refill lasts longer
  // within that, the most specialised water first (cook-only for cooking, drink-only for drinking), so flexible water is kept
  const order = (uses) => src.filter((x) => uses.indexOf(x.use) >= 0)
    .sort((a, b) => ((b.catchment > 0 ? 1 : 0) - (a.catchment > 0 ? 1 : 0)) || (uses.indexOf(a.use) - uses.indexOf(b.use)));
  const forDrink = order(['drink', 'both']);
  const forCook = order(['cook', 'both', 'drink']);
  const forOther = order(['other']);
  const take = (need, list, track) => {
    let got = 0;
    for (const x of list) {
      if (got >= need) break;
      const t = Math.min(x.level, need - got);
      x.level -= t; got += t;
      if (track) x.drawn += t;
    }
    return got;
  };
  const horizon = Math.max(365, o.goal);
  const seasonCache = {};
  let daysPotable = null; let daysOther = null;
  let unmetDrink = 0; let unmetCook = 0; let unmetOther = 0;
  let lowest = Infinity; let gardenDays = 0;
  const sumLevel = (pred) => src.reduce((t, x) => t + (pred(x.use) ? x.level : 0), 0);
  const start = { pot: sumLevel(potable), other: sumLevel((u) => u === 'other') };
  const hasPotNeed = o.drinkDay + o.cookDay > 0;
  const otherBase = o.otherDay + o.animalDay;
  const hasOtherNeed = otherBase > 0 || o.gardenDay > 0;
  for (let i = 0; i < horizon; i++) {
    const date = addDays(o.today, i);
    const mo = +date.slice(5, 7) - 1;
    if (o.rain) {
      for (const x of src) {
        if (!(x.catchment > 0)) continue;
        x.acc += (x.catchment * (o.rain.monthly[mo] / DAYS_IN_MONTH[mo]) * GAL_PER_SQFT_INCH * COLLECT);
        if (i % STORM_EVERY === STORM_EVERY - 1) { x.level = Math.min(x.cap, x.level + x.acc); x.acc = 0; }
      }
    }
    const track = i < o.goal;
    const dD = take(o.drinkDay, forDrink, track);
    const dC = take(o.cookDay, forCook, track);
    const garden = o.gardenDay > 0 && growingSeasonOn(date, o.frost, seasonCache) ? o.gardenDay : 0;
    if (garden > 0) gardenDays++;
    const otherNeed = otherBase + garden;
    const dO = take(otherNeed, forOther, track);
    if (track) { unmetDrink += o.drinkDay - dD; unmetCook += o.cookDay - dC; unmetOther += otherNeed - dO; }
    if (daysPotable == null && hasPotNeed && dD + dC < o.drinkDay + o.cookDay - 1e-9) daysPotable = i + (dC >= o.cookDay - 1e-9 && o.drinkDay > 0 ? dD / o.drinkDay : (dD >= o.drinkDay - 1e-9 && o.cookDay > 0 ? dC / o.cookDay : (dD + dC) / (o.drinkDay + o.cookDay)));
    if (daysOther == null && otherNeed > 0 && dO < otherNeed - 1e-9) daysOther = i + dO / otherNeed;
    let pot = 0; for (const x of src) if (potable(x.use)) pot += x.level;
    if (pot < lowest) lowest = pot;
  }
  // Got through the whole year without running dry? Then it is sustained only if the supply ends the year
  // about where it started. If it ends lower, it is slowly draining, so say how long that takes.
  const end = { pot: sumLevel(potable), other: sumLevel((u) => u === 'other') };
  const lasting = (first, s0, s1) => {
    if (first != null) return first;
    const drop = s0 - s1;
    if (drop <= Math.max(1, s0 * 0.005)) return SUSTAINED;
    return Math.min(SUSTAINED, horizon * (s0 / drop));
  };
  return {
    daysPotable: !hasPotNeed ? null : Math.min(lasting(daysPotable, start.pot, end.pot), SUSTAINED),
    daysOther: !hasOtherNeed ? null : Math.min(lasting(daysOther, start.other, end.other), SUSTAINED),
    unmetDrink, unmetCook, unmetOther,
    lowestPotable: lowest === Infinity ? 0 : lowest,
    drawn: src.map((x) => x.drawn),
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
  const byUse = { drink: 0, cook: 0, both: 0, other: 0 };
  const cap = { drink: 0, cook: 0, both: 0, other: 0 };
  const inflow = { drink: 0, cook: 0, both: 0, other: 0 };   // refill in the driest month, gallons a day (for display)
  const rainIn = rainInchesPerDay(s.rain);
  const T = s.targetDays;

  // Non-potable demand besides the group: animals drink, and the garden is watered in its growing season.
  const animalWaterDay = data.animals.reduce((t, a) => t + (a.count || 0) * (a.waterGal || 0), 0);
  const gardenSqft = (data.plots || []).reduce((t, p) => t + p.sqft, 0);
  const gardenWaterDay = gardenSqft * (s.gardenWaterPerSqft || 0);
  const gardenSeason = growingSeasonOn(today, s.frost, {});

  const sources = [];
  const water = data.water.map((w, i) => {
    const use = byUse[w.use] != null ? w.use : 'drink';
    const gal = w.qty * w.gallonsEach;
    const full = Math.max(w.capacity || 0, gal);
    const refill = rainIn > 0 && w.catchment > 0 ? w.catchment * rainIn * GAL_PER_SQFT_INCH * COLLECT : 0;
    byUse[use] += gal; cap[use] += full; inflow[use] += refill;
    sources.push({ i, use, level: gal, cap: full, catchment: w.catchment || 0 });
    return Object.assign({}, w, { use, totalGallons: r1(gal), refillPerDay: r1(refill), needsCapacity: w.catchment > 0 && !(w.capacity > 0) });
  });

  const gallons = byUse.drink + byUse.cook + byUse.both;      // water you can consume
  const foodDays = n.kcal > 0 ? foodKcal / n.kcal : null;
  const sim = simulateWater({
    sources, today, goal: T, frost: s.frost, rain: s.rain && s.rain.monthly && s.rain.monthly.length === 12 ? s.rain : null,
    drinkDay: n.waterDrink, cookDay: n.waterCook, otherDay: n.waterOther, animalDay: animalWaterDay, gardenDay: gardenWaterDay,
  });
  const waterDays = sim.daysPotable;
  const needKcal = n.kcal * T;
  const drinkShort = sim.unmetDrink; const cookShort = sim.unmetCook;

  // Days for each water row on its own, and for each kind in the gauges.
  const nonPotDay = n.waterOther + animalWaterDay + (gardenSeason ? gardenWaterDay : 0);
  water.forEach((w) => { const need = w.use === 'other' ? nonPotDay : n.water; w.days = need > 0 ? r1(w.totalGallons / need) : null; });
  const lvl = (use, need) => ({
    gallons: r1(byUse[use]), days: need > 0 ? r1(Math.min(byUse[use] / need, SUSTAINED)) : null, perDay: need,
    refillPerDay: r1(inflow[use]), refillPerMonth: Math.round(inflow[use] * 30.4),
    capacity: Math.round(cap[use]), fullPct: cap[use] > 0 ? Math.min(100, Math.round((byUse[use] / cap[use]) * 100)) : null,
  });
  const levels = { drink: lvl('drink', n.waterDrink), cook: lvl('cook', n.waterCook), both: lvl('both', n.water), other: lvl('other', nonPotDay) };
  const rainMonthly = data.water.reduce((t, w) => t + (rainIn > 0 && w.catchment > 0 ? w.catchment : 0), 0);
  const potCap = cap.drink + cap.cook + cap.both;
  const potRefillMonth = Math.round((inflow.drink + inflow.cook + inflow.both) * 30.4);
  const potable = {
    gallons: r1(gallons), capacity: Math.round(potCap), fullPct: potCap > 0 ? Math.min(100, Math.round((gallons / potCap) * 100)) : null,
    days: waterDays, perDay: n.water, refillPerMonth: potRefillMonth, lowest: Math.round(sim.lowestPotable),
  };
  const nonPotable = {
    gallons: r1(byUse.other), capacity: Math.round(cap.other), fullPct: cap.other > 0 ? Math.min(100, Math.round((byUse.other / cap.other) * 100)) : null,
    days: sim.daysOther, perDay: r1(nonPotDay), group: n.waterOther, animals: r1(animalWaterDay), garden: r1(gardenWaterDay), gardenInSeason: gardenSeason,
    refillPerMonth: Math.round(inflow.other * 30.4),
  };

  // Water you treat before use (bleach, filters, tablets): how much you will treat in your goal, and what you have to do it.
  const treatNeed = water.reduce((t, w, i) => t + (w.treat ? sim.drawn[i] : 0), 0);
  const supplies = (data.supplies || []).map((x) => {
    const each = supplyGallonsEach(x);
    const ex = expiryState(x.expires, today, SOON);
    return Object.assign({}, x, { treatsGallons: Math.round(x.qty * each), expDays: ex.days, expStatus: ex.status });
  });
  const treatHave = supplies.reduce((t, x) => t + (x.expStatus === 'expired' ? 0 : x.treatsGallons), 0);
  const TREAT_REFRESH_DAYS = 180;
  water.forEach((w) => {
    if (w.treat && w.treatedOn) {
      const due = addDays(w.treatedOn, TREAT_REFRESH_DAYS);
      w.treatDue = due; w.treatDueDays = daysBetween(today, due);
    }
  });
  const treat = {
    needGallons: Math.round(treatNeed), haveGallons: treatHave, shortGallons: Math.max(0, Math.round(treatNeed - treatHave)),
    bleachFlOzNeeded: r1((treatNeed * BLEACH_ML_PER_GAL) / 29.5735),
  };

  // Fuel and heat
  const fuel = (data.fuel || []).map((f) => {
    const days = f.perDay > 0 ? f.qty / f.perDay : null;
    return Object.assign({}, f, { days: days == null ? null : r1(Math.min(days, SUSTAINED)), needMore: f.perDay > 0 ? Math.max(0, Math.round((f.perDay * T - f.qty) * 100) / 100) : 0 });
  });
  const fuelDays = fuel.filter((f) => f.days != null).map((f) => f.days);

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

  // What the group uses, so the Console can show it per day, week and month next to what is stored.
  const stockServ = food.filter((f) => f.expStatus !== 'expired');
  const servTotal = stockServ.reduce((t, f) => t + f.totalServings, 0);
  const kcalPerServ = servTotal > 0 ? stockServ.reduce((t, f) => t + f.totalKcal, 0) / servTotal : 0;
  const usage = {
    kcalDay: n.kcal, servingsDay: kcalPerServ > 0 ? r1(n.kcal / kcalPerServ) : null,
    drinkDay: n.waterDrink, cookDay: n.waterCook, groupOtherDay: n.waterOther,
    animalWaterDay: r1(animalWaterDay), gardenWaterDay: r1(gardenWaterDay), gardenInSeason: gardenSeason,
    feedLbDay: r1(feedInfo.groups.reduce((t, g) => t + g.needLbDay, 0)),
    fuelUses: fuel.filter((f) => f.perDay > 0).map((f) => ({ name: f.name, unit: f.unit, perDay: f.perDay })),
  };

  return {
    needs: n,
    food, water, supplies, fuel, animals, plots, feedItems: (data.feed || []).map((f) => Object.assign({}, f, { totalLb: Math.round(f.qty * f.lbsEach) })),
    totals: {
      foodKcal: Math.round(foodKcal), foodServings: Math.round(servings), foodExpiredKcal: Math.round(foodExpiredKcal),
      foodDays: foodDays == null ? null : r1(foodDays),
      gallons: r1(gallons), waterDays: waterDays == null ? null : r1(waterDays),
      gallonsOther: r1(byUse.other), waterLevels: levels, potable, nonPotable, treat, rainCatchmentSqft: Math.round(rainMonthly), rainYears: s.rain ? (s.rain.years || 0) : 0, rainDriest: s.rain ? Math.min.apply(null, s.rain.monthly) : null,
      needMoreKcal: n.kcal > 0 ? Math.max(0, Math.round(needKcal - foodKcal)) : 0,
      needMoreGal: n.water > 0 ? r1(drinkShort + cookShort) : 0,
      needMoreDrink: r1(drinkShort), needMoreCook: r1(cookShort), needMoreNonPotable: r1(sim.unmetOther),
      fuelDays: fuelDays.length ? Math.min.apply(null, fuelDays) : null,
      usage,
      homestead, feed: feedInfo,
      expiringCount: expiring.length,
      animalKcal, animalDays: n.kcal > 0 ? r1(animalKcal / n.kcal) : null,
    },
  };
}

module.exports = { needs, summarize, simulateWater, kcalFactor, waterFactor, expiryState, SUSTAINED, GAL_PER_SQFT_INCH, COLLECT };
