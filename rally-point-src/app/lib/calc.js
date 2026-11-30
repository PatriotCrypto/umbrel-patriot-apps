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
  const people = members.map((m) => ({
    id: m.id, name: m.name, age: m.age,
    kcal: Math.round(settings.calPerDay * kcalFactor(m.age)),
    water: Math.round(settings.waterPerDay * waterFactor(m.age) * 100) / 100,
  }));
  return {
    people,
    count: people.length,
    kcal: people.reduce((t, p) => t + p.kcal, 0),
    water: Math.round(people.reduce((t, p) => t + p.water, 0) * 100) / 100,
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

  let gallons = 0;
  const water = data.water.map((w) => {
    const gal = w.qty * w.gallonsEach;
    gallons += gal;
    return Object.assign({}, w, { totalGallons: r1(gal), days: n.water > 0 ? r1(gal / n.water) : null });
  });

  const T = s.targetDays;
  const foodDays = n.kcal > 0 ? foodKcal / n.kcal : null;
  const waterDays = n.water > 0 ? gallons / n.water : null;
  const needKcal = n.kcal * T;
  const needGal = n.water * T;

  const animals = data.animals.map((a) => Object.assign({}, a, { out: monthly(a, n.kcal) }));
  const animalKcal = animals.reduce((t, a) => t + a.out.kcal, 0);

  const expiring = food.filter((f) => f.expStatus === 'soon' || f.expStatus === 'expired');

  return {
    needs: n,
    food, water, animals,
    totals: {
      foodKcal: Math.round(foodKcal), foodServings: Math.round(servings), foodExpiredKcal: Math.round(foodExpiredKcal),
      foodDays: foodDays == null ? null : r1(foodDays),
      gallons: r1(gallons), waterDays: waterDays == null ? null : r1(waterDays),
      needMoreKcal: n.kcal > 0 ? Math.max(0, Math.round(needKcal - foodKcal)) : 0,
      needMoreGal: n.water > 0 ? Math.max(0, r1(needGal - gallons)) : 0,
      expiringCount: expiring.length,
      animalKcal, animalDays: n.kcal > 0 ? r1(animalKcal / n.kcal) : null,
    },
  };
}

module.exports = { needs, summarize, kcalFactor, waterFactor, expiryState };
