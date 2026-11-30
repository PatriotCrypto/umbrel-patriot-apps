'use strict';
// The math. Calories and water are totals for the whole group.

const { daysBetween } = require('./dates');
const { monthly } = require('./animals');

const r1 = (n) => Math.round(n * 10) / 10;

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

  // Water, by what it may be used for: drinking, cooking, or non-potable.
  const byUse = { drink: 0, cook: 0, other: 0 };
  const cap = { drink: 0, cook: 0, other: 0 };
  const water = data.water.map((w) => {
    const use = byUse[w.use] != null ? w.use : 'drink';
    const gal = w.qty * w.gallonsEach;
    byUse[use] += gal; cap[use] += Math.max(w.capacity || 0, 0);
    return Object.assign({}, w, { use, totalGallons: r1(gal), days: use === 'other' ? (n.waterOther > 0 ? r1(gal / n.waterOther) : null) : (n.water > 0 ? r1(gal / n.water) : null) });
  });

  const T = s.targetDays;
  const gallons = byUse.drink + byUse.cook;      // water you can consume
  const foodDays = n.kcal > 0 ? foodKcal / n.kcal : null;
  // Cooking water can't be drunk, but spare drinking water can cook. Drinking is the limit.
  const drinkDaysRaw = n.waterDrink > 0 ? byUse.drink / n.waterDrink : null;
  const bothDaysRaw = n.water > 0 ? gallons / n.water : null;
  const waterDays = drinkDaysRaw == null || bothDaysRaw == null ? null : Math.min(drinkDaysRaw, bothDaysRaw);
  const needKcal = n.kcal * T;
  const spareDrink = Math.max(0, byUse.drink - n.waterDrink * T);
  const drinkShort = Math.max(0, n.waterDrink * T - byUse.drink);
  const cookShort = Math.max(0, n.waterCook * T - byUse.cook - spareDrink);
  const cookDaysRaw = n.waterCook > 0 ? (byUse.cook + spareDrink) / n.waterCook : null;
  const otherDaysRaw = n.waterOther > 0 ? byUse.other / n.waterOther : null;
  const lvl = (use, daysRaw, needPerDay) => ({
    gallons: r1(byUse[use]), days: daysRaw == null ? null : r1(daysRaw), perDay: needPerDay,
    capacity: Math.round(cap[use]), fullPct: cap[use] > 0 ? Math.min(100, Math.round((byUse[use] / cap[use]) * 100)) : null,
  });
  const levels = {
    drink: lvl('drink', drinkDaysRaw, n.waterDrink),
    cook: lvl('cook', cookDaysRaw, n.waterCook),
    other: lvl('other', otherDaysRaw, n.waterOther),
  };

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

  const expiring = food.filter((f) => f.expStatus === 'soon' || f.expStatus === 'expired');

  return {
    needs: n,
    food, water, animals, plots,
    totals: {
      foodKcal: Math.round(foodKcal), foodServings: Math.round(servings), foodExpiredKcal: Math.round(foodExpiredKcal),
      foodDays: foodDays == null ? null : r1(foodDays),
      gallons: r1(gallons), waterDays: waterDays == null ? null : r1(waterDays),
      gallonsOther: r1(byUse.other), waterLevels: levels,
      needMoreKcal: n.kcal > 0 ? Math.max(0, Math.round(needKcal - foodKcal)) : 0,
      needMoreGal: n.water > 0 ? r1(drinkShort + cookShort) : 0,
      needMoreDrink: r1(drinkShort), needMoreCook: r1(cookShort),
      homestead,
      expiringCount: expiring.length,
      animalKcal, animalDays: n.kcal > 0 ? r1(animalKcal / n.kcal) : null,
    },
  };
}

module.exports = { needs, summarize, kcalFactor, waterFactor, expiryState };
