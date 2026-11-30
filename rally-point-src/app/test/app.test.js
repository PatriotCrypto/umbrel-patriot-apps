'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { createApp } = require('../server');
const calc = require('../lib/calc');
const climate = require('../lib/climate');
const crops = require('../lib/crops');
const D = require('../lib/data');

const H = { 'x-rp': '1', 'content-type': 'application/json' };

function boot(dir, extra) {
  const ctx = createApp(Object.assign({ dataDir: dir, now: () => new Date('2026-11-30T12:00:00Z') }, extra || {}));
  return new Promise((res) => {
    const server = ctx.app.listen(0, '127.0.0.1', () => {
      const base = 'http://127.0.0.1:' + server.address().port;
      const call = async (method, url, body) => {
        const r = await fetch(base + url, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
        let j = null; try { j = await r.json(); } catch (e) { /* none */ }
        return { status: r.status, j };
      };
      res({ ctx, server, call, base });
    });
  });
}

let dir; let t;
before(async () => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-')); t = await boot(dir); });
after(() => { t.ctx.store.flush(); t.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('health and a blank state', async () => {
  assert.equal((await t.call('GET', '/healthz')).j.ok, true);
  const s = (await t.call('GET', '/api/state')).j;
  assert.equal(s.needs.count, 0); assert.equal(s.totals.foodDays, null); assert.equal(s.calendar.length > 10, true);
});

test('writes need the X-RP header', async () => {
  const r = await fetch(t.base + '/api/c/members', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"x","age":3}' });
  assert.equal(r.status, 403);
});

test('group: name and age only, needs scale by age', async () => {
  assert.equal((await t.call('POST', '/api/c/members', { name: '' , age: 3 })).status, 400);
  assert.equal((await t.call('POST', '/api/c/members', { name: 'Kid' })).status, 400);
  await t.call('POST', '/api/c/members', { name: 'Wyley', age: 40 });
  await t.call('POST', '/api/c/members', { name: 'Megan', age: 38 });
  await t.call('POST', '/api/c/members', { name: 'Kid', age: 6 });
  const s = (await t.call('GET', '/api/state')).j;
  assert.equal(s.needs.count, 3);
  assert.equal(s.needs.kcal, 2000 + 2000 + 1400);
  assert.equal(s.needs.water, 1 + 1 + 0.75);
});

test('food and water math, expiry, adjust', async () => {
  const f = (await t.call('POST', '/api/c/food', { name: '3-month kit', qty: 1, servings: 712, calPerServing: 196, expires: '2046-05-01' })).j.rec;
  await t.call('POST', '/api/c/food', { name: 'Old rice', qty: 2, servings: 10, calPerServing: 200, expires: '2020-01-01' });
  await t.call('POST', '/api/c/food', { name: 'Soon beans', qty: 1, servings: 10, calPerServing: 100, expires: '2027-01-15' });
  await t.call('POST', '/api/c/water', { name: '5 gal jugs', qty: 4, gallonsEach: 5 });
  const s = (await t.call('GET', '/api/state')).j;
  assert.equal(s.totals.foodKcal, 712 * 196 + 1000);              // expired rice not counted
  assert.equal(s.totals.foodExpiredKcal, 4000);
  assert.equal(s.totals.foodDays, Math.round(((712 * 196 + 1000) / 5400) * 10) / 10);
  assert.equal(s.totals.gallons, 20);
  assert.equal(s.totals.waterDays, Math.round((20 / 2.75) * 10) / 10);
  assert.equal(s.totals.expiringCount, 2);                         // expired + within 90 days
  assert.equal(s.food.find((x) => x.name === 'Soon beans').expStatus, 'soon');
  const adj = await t.call('POST', `/api/c/food/${f.id}/adjust`, { delta: 2 });
  assert.equal(adj.j.qty, 3);
  assert.equal((await t.call('POST', `/api/c/food/${f.id}/adjust`, { delta: -99 })).j.qty, 0);
  assert.equal((await t.call('POST', '/api/c/food', { name: 'bad', qty: 1 })).status, 400);
});

test('water is labelled drinking, cooking or non-potable', async () => {
  // existing jugs (no label) count as drinking
  let s = (await t.call('GET', '/api/state')).j;
  assert.equal(s.water[0].use, 'drink');
  const rain = (await t.call('POST', '/api/c/water', { name: 'Rain barrel', use: 'cook', qty: 1, gallonsEach: 300, capacity: 400 })).j.rec;
  assert.equal(rain.use, 'cook'); assert.equal(rain.capacity, 400);
  const pool = (await t.call('POST', '/api/c/water', { name: 'Pool', use: 'other', qty: 1, gallonsEach: 24000, capacity: 24000 })).j.rec;
  assert.equal((await t.call('POST', '/api/c/water', { name: 'odd', use: 'bogus', qty: 1, gallonsEach: 1 })).j.rec.use, 'drink');
  s = (await t.call('GET', '/api/state')).j;
  const L = s.totals.waterLevels;
  assert.equal(L.drink.gallons, 21);                                 // jugs + the 'odd' one, not rain or pool
  assert.equal(L.cook.gallons, 300); assert.equal(L.cook.fullPct, 75);
  assert.equal(L.other.gallons, 24000); assert.equal(L.other.fullPct, 100);
  assert.equal(s.totals.gallons, 321);                               // drinkable plus cooking only
  assert.equal(s.totals.gallonsOther, 24000);                        // pool is not counted as drinkable
  // drinking is the limit: cooking water cannot be drunk
  assert.equal(s.totals.waterDays, Math.round(Math.min(21 / 1.375, 321 / 2.75) * 10) / 10);
  assert.equal(L.other.days, Math.round((24000 / 12) * 10) / 10);   // 3 people x 4 gal a day
  await t.call('DELETE', `/api/c/water/${rain.id}`); await t.call('DELETE', `/api/c/water/${pool.id}`);
  for (const w of (await t.call('GET', '/api/state')).j.water.filter((x) => x.name === 'odd')) await t.call('DELETE', `/api/c/water/${w.id}`);
});

test('water that serves for both drinking and cooking, and rain refill', async () => {
  const s0 = (await t.call('GET', '/api/state')).j;
  const base = s0.totals.waterDays;                                  // jugs only (drinking)
  const tank = (await t.call('POST', '/api/c/water', { name: 'Rain tank', use: 'both', qty: 1, gallonsEach: 400, capacity: 400, catchment: 300 })).j.rec;
  assert.equal(tank.use, 'both'); assert.equal(tank.catchment, 300);
  let s = (await t.call('GET', '/api/state')).j;
  assert.equal(s.totals.gallons, 20 + 400);                          // both counts once, not twice
  // without rain data the tank is just stored water: 420 gallons, 2.75 a day to drink and cook, about 152 days
  assert.ok(Math.abs(s.totals.waterDays - 420 / 2.75) < 0.5);
  assert.ok(s.totals.waterDays > base);
  assert.equal(s.totals.potable.refillPerMonth, 0);
  // rainfall known: cautious refill, arriving in storms, never more than the tank holds
  await t.call('PUT', '/api/settings', { rain: { monthly: [1, 2, 3, 3, 3, 3, 3, 2, 2, 2, 2, 2], avg: [3, 3, 4, 4, 4, 4, 4, 3, 3, 3, 3, 3], years: 10 } });
  s = (await t.call('GET', '/api/state')).j;
  assert.ok(s.totals.potable.refillPerMonth > 0);
  assert.ok(s.totals.waterDays > 420 / 2.75);                        // refill stretches the supply
  assert.ok(s.totals.potable.gallons <= 420);                        // today's stored water is what is on hand
  // the tank can never hold more than 400 gallons, however much rain falls
  await t.call('PUT', `/api/c/water/${tank.id}`, { name: 'Rain tank', use: 'both', qty: 1, gallonsEach: 400, capacity: 400, catchment: 30000 });
  s = (await t.call('GET', '/api/state')).j;
  assert.equal(s.totals.waterDays, 9999);                            // a huge roof carries 2.75 gal a day all year
  assert.ok(s.totals.treat !== undefined);
  // a modest roof that cannot keep up shows a finite number of days, not infinity
  await t.call('PUT', `/api/c/water/${tank.id}`, { name: 'Rain tank', use: 'both', qty: 1, gallonsEach: 400, capacity: 400, catchment: 50 });
  s = (await t.call('GET', '/api/state')).j;
  assert.ok(s.totals.waterDays < 3650 && s.totals.waterDays > 420 / 2.75);
  // dry year: no rain at all and the tank drains
  await t.call('PUT', '/api/settings', { rain: { monthly: [0,0,0,0,0,0,0,0,0,0,0,0], avg: [3,3,4,4,4,4,4,3,3,3,3,3], years: 10 } });
  s = (await t.call('GET', '/api/state')).j;
  assert.ok(Math.abs(s.totals.waterDays - 420 / 2.75) < 0.5);
  await t.call('DELETE', `/api/c/water/${tank.id}`);
  await t.call('PUT', '/api/settings', { rain: null });
});

test('treated water, treatment supplies and the usage block', async () => {
  const tank = (await t.call('POST', '/api/c/water', { name: 'Rain tank', use: 'both', qty: 1, gallonsEach: 400, capacity: 400, treat: 'true', treatedOn: '2026-11-01' })).j.rec;
  assert.equal(tank.treat, true);
  const bl = (await t.call('POST', '/api/c/supplies', { name: 'Bleach', kind: 'bleach', qty: 2, sizeOz: 121, strengthPct: 6 })).j.rec;
  assert.equal(bl.kind, 'bleach');
  const s = (await t.call('GET', '/api/state')).j;
  assert.ok(s.totals.treat.needGallons > 0);
  assert.ok(s.totals.treat.haveGallons > 1000);
  assert.equal(s.totals.treat.shortGallons, 0);
  assert.ok(s.totals.usage.drinkDay > 0 && s.totals.usage.kcalDay > 0);
  assert.ok(s.water.find((w) => w.id === tank.id).treatDue);
  await t.call('DELETE', `/api/c/supplies/${bl.id}`); await t.call('DELETE', `/api/c/water/${tank.id}`);
});

test('fuel: days of fuel from what you have and what you burn', async () => {
  const f = (await t.call('POST', '/api/c/fuel', { name: 'Firewood', kind: 'wood', unit: 'cords', qty: 3, perDay: 0.03 })).j.rec;
  assert.equal(f.name, 'Firewood');
  let s = (await t.call('GET', '/api/state')).j;
  assert.equal(s.fuel.find((x) => x.id === f.id).days, 100);
  assert.equal(s.totals.fuelDays, 100);
  assert.equal((await t.call('POST', '/api/c/fuel', { name: '', qty: 1 })).status, 400);
  assert.equal((await t.call('GET', '/widgets/fuel')).j.type, 'text-with-progress');
  await t.call('DELETE', `/api/c/fuel/${f.id}`);
});

test('homestead: garden beds and animals vs the group', async () => {
  const bed = await t.call('POST', '/api/c/plots', { name: 'Potato patch', type: 'staples', sqft: 1000 });
  assert.equal(bed.j.rec.kcalPerSqft, 250);
  assert.equal((await t.call('POST', '/api/c/plots', { name: 'x', sqft: 'abc' })).status, 400);
  const s = (await t.call('GET', '/api/state')).j;
  assert.equal(s.plots[0].yearKcal, 250000); assert.equal(s.plots[0].monthKcal, Math.round(250000 / 12));
  const H = s.totals.homestead;
  assert.equal(H.gardenKcal, Math.round(250000 / 12));
  assert.equal(H.coveragePct, Math.round(((H.animalKcal + H.gardenKcal) / 30.4 / 5400) * 100));
  assert.equal(H.sustainable, false);
  // a big enough bed feeds the group on its own
  await t.call('PUT', `/api/c/plots/${bed.j.rec.id}`, { name: 'Farm', type: 'staples', sqft: 20000 });
  const s2 = (await t.call('GET', '/api/state')).j.totals.homestead;
  assert.equal(s2.sustainable, true); assert.equal(s2.runwayDays, null);
  await t.call('DELETE', `/api/c/plots/${bed.j.rec.id}`);
});

test('animals: monthly output, year mode, custom, validation', async () => {
  const hens = (await t.call('POST', '/api/c/animals', { kind: 'hens', count: 10 })).j.rec;
  assert.equal(hens.per, 18);
  await t.call('POST', '/api/c/animals', { kind: 'pigs', count: 2 });
  assert.equal((await t.call('POST', '/api/c/animals', { kind: 'other', count: 3 })).status, 400);
  const bison = await t.call('POST', '/api/c/animals', { kind: 'other', label: 'Bison', count: 1, product: 'Bison meat', unit: 'lb', per: 300, mode: 'year', kcal: 700, serv: 4 });
  assert.equal(bison.status, 200);
  assert.equal((await t.call('POST', '/api/c/animals', { kind: 'dragon', count: 1 })).status, 400);
  const s = (await t.call('GET', '/api/state')).j;
  const h = s.animals.find((a) => a.kind === 'hens').out;
  assert.equal(h.units, 180); assert.equal(h.kcal, 180 * 72); assert.equal(h.servings, 90);
  const p = s.animals.find((a) => a.kind === 'pigs').out;
  assert.equal(p.units, 20);                                        // 2 pigs x 120 lb / 12 months
  assert.equal(p.kcal, 20 * 1100);
  const b = s.animals.find((a) => a.kind === 'other').out;
  assert.equal(b.units, 25);
});

test('settings are clamped and location is optional', async () => {
  await t.call('PUT', '/api/settings', { calPerDay: 99999, waterPerDay: 'abc', targetDays: 14, groupName: '  Gumps  ' });
  let s = (await t.call('GET', '/api/state')).j.settings;
  assert.equal(s.calPerDay, 6000); assert.equal(s.waterPerDay, 1); assert.equal(s.targetDays, 14); assert.equal(s.groupName, 'Gumps');
  await t.call('PUT', '/api/settings', { drinkPerDay: 0.75, cookPerDay: 0.25, otherPerDay: 6 });
  s = (await t.call('GET', '/api/state')).j.settings;
  assert.equal(s.drinkPerDay, 0.75); assert.equal(s.cookPerDay, 0.25); assert.equal(s.waterPerDay, 1); assert.equal(s.otherPerDay, 6);
  await t.call('PUT', '/api/settings', { drinkPerDay: 0.5, cookPerDay: 0.5, otherPerDay: 4 });
  await t.call('PUT', '/api/settings', { calPerDay: 2000, targetDays: 30, frost: { last: '5-1', first: '13-40' } });
  s = (await t.call('GET', '/api/state')).j.settings;
  assert.equal(s.frost.last, '05-01'); assert.equal(s.frost.first, '10-15');   // bad date ignored
});

test('location lookup uses the weather service only when asked', async () => {
  const seen = [];
  const stub = async (url) => {
    seen.push(url);
    if (url.includes('geocoding')) return { ok: true, json: async () => ({ results: [{ name: 'Sunman', admin1: 'Indiana', country_code: 'US', latitude: 39.2398, longitude: -85.0966 }] }) };
    const times = []; const mins = [];
    for (let y = 2016; y <= 2025; y++) for (let d = new Date(Date.UTC(y, 0, 1)); d.getUTCFullYear() === y; d.setUTCDate(d.getUTCDate() + 1)) {
      const iso = d.toISOString().slice(0, 10); times.push(iso);
      const doy = (d - Date.UTC(y, 0, 1)) / 864e5;
      mins.push(doy >= 110 && doy <= 285 ? 50 : 20);              // frost until ~Apr 20, again from ~Oct 13
    }
    return { ok: true, json: async () => ({ daily: { time: times, temperature_2m_min: mins, precipitation_sum: times.map(() => 0.1) } }) };
  };
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-'));
  const t2 = await boot(dir2, { fetch: stub });
  try {
    const found = (await t2.call('POST', '/api/location/search', { query: '47038' })).j.results;
    assert.equal(found[0].label, 'Sunman, Indiana, US');
    assert.ok(seen[0].includes('countryCode=US'));
    const saved = (await t2.call('POST', '/api/location/save', found[0])).j;
    assert.equal(saved.settings.location.label, 'Sunman, Indiana, US');
    assert.equal(saved.settings.frost.auto, true);
    assert.equal(saved.settings.frost.last, '04-20'); assert.equal(saved.settings.frost.first, '10-14');
    assert.ok(seen[1].includes('precipitation_sum') && seen[1].includes('precipitation_unit=inch'));
    assert.equal(saved.settings.rain.years, 10);
    assert.equal(saved.settings.rain.monthly[0], 3.1);                 // 0.1 in a day x 31 days
    assert.equal(saved.settings.rain.monthly[1], 2.8);                 // 28 days in a non-leap Feb, driest quartile
    // refresh on demand for an already-saved place
    await t2.call('PUT', '/api/settings', { rain: null });
    assert.equal((await t2.call('GET', '/api/state')).j.settings.rain, null);
    assert.equal((await t2.call('POST', '/api/rain/refresh')).status, 200);
    assert.equal((await t2.call('GET', '/api/state')).j.settings.rain.monthly.length, 12);
    assert.equal((await t2.call('POST', '/api/location/save', { lat: 'x', lon: 1 })).status, 400);
    await t2.call('DELETE', '/api/location');
    assert.equal((await t2.call('GET', '/api/state')).j.settings.location.lat, null);
  } finally { t2.server.close(); fs.rmSync(dir2, { recursive: true, force: true }); }
});

test('location lookup failure leaves frost dates alone and says why', async () => {
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-'));
  const t2 = await boot(dir2, { fetch: async () => { throw new Error('offline'); } });
  try {
    const r = await t2.call('POST', '/api/location/search', { query: 'Sunman' });
    assert.equal(r.status, 502); assert.match(r.j.error, /Could not reach/);
    const s = (await t2.call('POST', '/api/location/save', { label: 'X', lat: 39, lon: -85 })).j;
    assert.ok(s.warning); assert.equal(s.settings.frost.auto, false); assert.equal(s.settings.location.lat, 39);
  } finally { t2.server.close(); fs.rmSync(dir2, { recursive: true, force: true }); }
});

test('frost math: frost-free places and short data', () => {
  const times = []; const mins = [];
  for (let y = 2020; y <= 2024; y++) for (let d = new Date(Date.UTC(y, 0, 1)); d.getUTCFullYear() === y; d.setUTCDate(d.getUTCDate() + 1)) { times.push(d.toISOString().slice(0, 10)); mins.push(60); }
  assert.equal(climate.frostFromDaily(times, mins).frostFree, true);
});

test('planting calendar follows the frost dates', () => {
  const cal = crops.calendar({ last: '04-25', first: '10-15' }, 2026);
  const tomato = cal.find((c) => c.crop === 'Tomato');
  assert.deepEqual(tomato.indoor.slice(0, 1), [3]);                   // 6 weeks before Apr 25 = mid March
  assert.ok(tomato.plant.includes(5)); assert.ok(tomato.harvest.includes(7));
  const garlic = cal.find((c) => c.crop === 'Garlic');
  assert.ok(garlic.plant.includes(10) || garlic.plant.includes(11)); assert.ok(garlic.harvest.some((m) => m >= 6 && m <= 8));
  const south = crops.calendar({ last: '02-15', first: '12-01' }, 2026).find((c) => c.crop === 'Tomato');
  assert.ok(south.plant.includes(2) || south.plant.includes(3));      // moves with location
});

test('widgets', async () => {
  const w1 = (await t.call('GET', '/widgets/readiness')).j; const w2 = (await t.call('GET', '/widgets/supplies')).j;
  assert.equal(w1.type, 'text-with-progress'); assert.ok(w1.progress >= 0 && w1.progress <= 1);
  assert.equal(w2.type, 'four-stats'); assert.equal(w2.items.length, 4);
  const w3 = (await t.call('GET', '/widgets/water')).j; const w4 = (await t.call('GET', '/widgets/homestead')).j;
  assert.equal(w3.type, 'four-stats'); assert.deepEqual(w3.items.map((i) => i.title), ['Drink + cook', 'Non-potable', 'Water', 'Rain refill']);
  assert.equal(w4.type, 'text-with-progress'); assert.ok(w4.progress >= 0 && w4.progress <= 1);
  assert.equal((await fetch(t.base + '/widgets/attention')).status, 404);
});

test('backup and restore round trip', async () => {
  const b = (await t.call('GET', '/api/backup')).j;
  assert.equal(b.app, 'rally-point');
  await t.call('POST', '/api/c/members', { name: 'Temp', age: 1 });
  assert.equal((await t.call('POST', '/api/restore', { nope: 1 })).status, 400);
  assert.equal((await t.call('POST', '/api/restore', b)).status, 200);
  const s = (await t.call('GET', '/api/state')).j;
  assert.equal(s.members.some((m) => m.name === 'Temp'), false);
  assert.equal(s.members.length, 3);
});

test('upgrade from 0.4.x keeps food, water and the group and saves a full copy', async () => {
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-'));
  const old = {
    v: 1,
    settings: { groupName: 'Gump Family', targetDays: 60, calories: { perDay: 2200 }, water: { drink: 1, cook: 0.5, hygiene: 1 }, home: { lat: 39.2, lon: -85.1, label: 'Sunman' }, frost: { last: '04-25', first: '10-15' }, ntfy: { token: 'secret' } },
    members: [{ id: 'm1', name: 'Wyley', ptype: 'adult', age: 40, role: 'Leader', phone: '555' }, { id: 'm2', name: 'Kid', ptype: 'child' }, { id: 'm3', name: 'Rex', ptype: 'pet' }],
    items: [
      { id: 'i1', name: '4 Patriots 3-Month Food Supply Kit', cat: 'food', unit: 'each', x: { calories: 139600, servings: 712, storage: 'dehydrated' }, lots: [{ id: 'l1', qty: 1, exp: '2046-05-01', bought: '2026-05-01', cost: 799 }] },
      { id: 'i2', name: 'Pinto beans', cat: 'food', x: { calories: 1600 }, lots: [{ id: 'l2', qty: 3, exp: '2030-01-01' }, { id: 'l3', qty: 2, exp: '2031-01-01' }] },
      { id: 'i3', name: 'Water jugs', cat: 'water', x: { gallons: 5 }, lots: [{ id: 'l4', qty: 6 }] },
      { id: 'i4', name: 'Generator', cat: 'power', lots: [{ id: 'l5', qty: 1 }] },
    ],
    vaultThing: 'kept in the backup copy only',
  };
  fs.writeFileSync(path.join(dir3, 'data.json'), JSON.stringify(old));
  const t3 = await boot(dir3);
  try {
    const s = (await t3.call('GET', '/api/state')).j;
    assert.equal(s.migrated, true);
    assert.equal(s.settings.groupName, 'Gump Family'); assert.equal(s.settings.targetDays, 60);
    assert.equal(s.settings.calPerDay, 2200); assert.equal(s.settings.waterPerDay, 1.5);
    assert.equal(s.settings.location.label, 'Sunman');
    assert.deepEqual(s.members.map((m) => [m.name, m.age]), [['Wyley', 40], ['Kid', 8]]);   // pet dropped, missing age guessed from type
    const kit = s.food.find((f) => f.name.startsWith('4 Patriots'));
    assert.equal(kit.servings, 712); assert.ok(Math.abs(kit.totalKcal - 139600) <= 1); assert.equal(kit.expires, '2046-05-01');
    const beans = s.food.filter((f) => f.name === 'Pinto beans');
    assert.deepEqual(beans.map((b) => [b.qty, b.expires]).sort(), [[2, '2031-01-01'], [3, '2030-01-01']]);
    assert.equal(s.water[0].totalGallons, 30); assert.equal(s.water[0].use, 'drink');
    assert.equal(s.settings.drinkPerDay, 0.75); assert.equal(s.settings.cookPerDay, 0.75);
    assert.equal(s.food.length + s.water.length, 4);                       // generator not carried over
    const saved = JSON.parse(fs.readFileSync(path.join(dir3, 'backups', 'before-0.5-upgrade.json'), 'utf8'));
    assert.equal(saved.items.length, 4); assert.equal(saved.vaultThing, 'kept in the backup copy only');
    t3.ctx.store.flush();
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir3, 'data.json'), 'utf8')).v, 2);
    assert.equal(JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir3, 'data.json'), 'utf8'))).includes('secret'), false);
  } finally { t3.server.close(); fs.rmSync(dir3, { recursive: true, force: true }); }
});

test('calc: age factors', () => {
  assert.equal(calc.kcalFactor(1), 0.4); assert.equal(calc.kcalFactor(30), 1); assert.equal(calc.kcalFactor(70), 0.9);
  assert.equal(calc.waterFactor(1), 0.5); assert.equal(calc.waterFactor(10), 0.75); assert.equal(calc.waterFactor(20), 1);
  assert.equal(D.normalize({ v: 2, settings: {}, members: [{ name: 'A', age: 5 }, { name: '' }] }).members.length, 1);
});

test('animal feed: needs, grazing credit by season, stored feed, widget', async () => {
  const dir4 = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-feed-'));
  const mk = (iso) => boot(dir4, { now: () => new Date(iso) });
  let t4 = await mk('2026-07-01T12:00:00Z');
  try {
    await t4.call('PUT', '/api/settings', { frost: { last: '04-20', first: '10-14' }, targetDays: 60 });
    await t4.call('POST', '/api/c/members', { name: 'A', age: 40 });
    await t4.call('POST', '/api/c/animals', { kind: 'hens', count: 12 });
    await t4.call('POST', '/api/c/animals', { kind: 'cow-milk', count: 2, pastureAcres: 3 });
    await t4.call('POST', '/api/c/animals', { kind: 'rabbits', count: 24 });
    const bad = await t4.call('POST', '/api/c/feed', { name: 'x', group: 'nope', qty: 1, lbsEach: 50 });
    assert.equal(bad.status, 400);
    await t4.call('POST', '/api/c/feed', { name: 'Layer pellets', group: 'poultry', qty: 4, lbsEach: 50 });
    const hay = (await t4.call('POST', '/api/c/feed', { name: 'Hay', group: 'cattle', qty: 10, lbsEach: 800 })).j.rec;
    let s = (await t4.call('GET', '/api/state')).j;
    const g = (id) => s.totals.feed.groups.find((x) => x.id === id);
    assert.equal(s.totals.feed.inSeason, true);
    assert.equal(g('poultry').needLbDay, 3); assert.equal(g('poultry').daysNoGrazing, 66.7);
    assert.equal(g('cattle').needLbDay, 56); assert.ok(g('cattle').grazePctNow > 0);   // pasture helps in season
    assert.equal(g('cattle').daysNoGrazing, 142.9);                                      // but plan on none
    assert.equal(g('rabbits').stockLb, 0); assert.ok(g('rabbits').needMoreLb > 0);
    assert.equal(s.totals.feed.minDays, 0);
    await t4.call('POST', `/api/c/feed/${hay.id}/adjust`, { delta: -1 });
    s = (await t4.call('GET', '/api/state')).j;
    assert.equal(g('cattle').stockLb, 7200);
    assert.equal((await t4.call('GET', '/widgets/feed')).j.type, 'text-with-progress');
  } finally { t4.ctx.store.flush(); t4.server.close(); }
  // winter: no grazing credit at all
  const t5 = await mk('2026-12-15T12:00:00Z');
  try {
    const s = (await t5.call('GET', '/api/state')).j;
    assert.equal(s.totals.feed.inSeason, false);
    assert.equal(s.totals.feed.groups.find((x) => x.id === 'cattle').grazeLbDay, 0);
  } finally { t5.server.close(); fs.rmSync(dir4, { recursive: true, force: true }); }
});
