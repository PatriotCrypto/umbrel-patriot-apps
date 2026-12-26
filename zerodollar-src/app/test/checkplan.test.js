import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';
import { scheduleDates, cleanSchedule } from '../lib/paycheck.js';

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-ck-'));
  const { app } = createApp({ dataDir: dir, publicDir: dir });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (m, p, b) => {
    const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json() };
  };
  return { call, close: () => server.close() };
}

test('pay schedule dates: every Friday, every other Friday', () => {
  assert.deepEqual(scheduleDates('2027-01', { every: 1, weekday: 5 }), ['2027-01-01', '2027-01-08', '2027-01-15', '2027-01-22', '2027-01-29']);
  assert.deepEqual(scheduleDates('2027-01', { every: 2, weekday: 5, anchor: '2026-12-25' }), ['2027-01-08', '2027-01-22']);
  assert.throws(() => cleanSchedule({ every: 2, weekday: 5, anchor: '2026-12-24' }), /weekday/);
  assert.throws(() => cleanSchedule({ every: 3, weekday: 5 }), /every week/);
});

test('each Friday check says what to pay, set aside and spend', async () => {
  const { call, close } = await boot();
  try {
    const meta = (await call('GET', '/meta')).body;
    const cat = (n) => meta.categories.find((c) => c.name === n);
    const inc = cat('Paycheck 1'), rent = cat('Rent / mortgage'), elec = cat('Electric'), groc = cat('Groceries');
    for (const m of ['2027-01']) {
      await call('POST', `/budget/${m}/init`, { mode: 'blank' });
      await call('PUT', `/budget/${m}/planned`, { catId: inc.id, amount: 500000 });
      await call('PUT', `/budget/${m}/planned`, { catId: rent.id, amount: 150000 });
      await call('PUT', `/budget/${m}/planned`, { catId: elec.id, amount: 15000 });
      await call('PUT', `/budget/${m}/planned`, { catId: groc.id, amount: 50000 });
    }
    await call('PATCH', `/categories/${elec.id}`, { dueDay: 15 });
    let r = await call('PUT', '/paychecks/schedule', { catId: inc.id, schedule: { every: 1, weekday: 5, amount: 100000 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const p = (await call('GET', '/paychecks?today=2027-01-04')).body;
    const [c1, c2, c3] = p.checks;
    assert.equal(c1.date, '2027-01-01');
    assert.equal(c1.amount, 100000);
    // Rent is due the 1st, so the Jan 1 check pays it. Bills come first, so groceries go uncovered.
    const rentPay = c1.pay.find((x) => x.catId === rent.id);
    assert.equal(rentPay.amount, 150000);
    assert.equal(rentPay.fromThis, 100000);
    assert.equal(rentPay.short, 50000); // nothing earlier to set aside from: short
    const g1 = c1.spend.find((x) => x.catId === groc.id);
    assert.equal(g1.amount, 10000);
    assert.equal(g1.covered, 0);
    // Electric on the 15th is paid by the Jan 15 check; nothing needs setting aside.
    assert.equal(c3.date, '2027-01-15');
    assert.equal(c3.pay.find((x) => x.catId === elec.id).fromThis, 15000);
    assert.equal(c2.left, 90000);
    // February isn't planned: it borrows January as an estimate, and late-January checks set
    // money aside for February 1st rent.
    assert.deepEqual(p.estimatedMonths, ['2027-02', '2027-03']);
    const last = p.checks.find((c) => c.date === '2027-01-29');
    // Feb 1 rent falls before the next Friday, so the Jan 29 check pays it, helped by money
    // the Jan 22 check set aside.
    const febRent = last.pay.find((x) => x.catId === rent.id && x.due === '2027-02-01');
    assert.equal(febRent.fromThis, 100000);
    assert.equal(febRent.fromSaved, 50000);
    const j22 = p.checks.find((c) => c.date === '2027-01-22');
    assert.equal(j22.save.find((x) => x.due === '2027-02-01').amount, 50000);
    assert.equal(j22.spend.find((x) => x.catId === groc.id).covered, 10000);
    assert.equal(j22.left, 40000);
    // Ticking things off
    const done = (await call('PUT', '/paychecks/done', { check: c1.key, item: `pay:${rentPay.key}`, done: true, today: '2027-01-04' })).body.done;
    assert.deepEqual(done, [`pay:${rentPay.key}`]);
    assert.equal((await call('PUT', '/paychecks/done', { check: 'x', item: 'pay:1', done: true })).status, 400);
    const again = (await call('GET', '/paychecks?today=2027-01-04')).body;
    assert.deepEqual(again.checks[0].done, [`pay:${rentPay.key}`]);
  } finally { close(); }
});

test('a big bill is saved for across earlier checks, newest first', async () => {
  const { call, close } = await boot();
  try {
    const meta = (await call('GET', '/meta')).body;
    const cat = (n) => meta.categories.find((c) => c.name === n);
    const inc = cat('Paycheck 1'), rent = cat('Rent / mortgage');
    await call('POST', '/budget/2027-01/init', { mode: 'blank' });
    await call('PUT', '/budget/2027-01/planned', { catId: inc.id, amount: 400000 });
    await call('PUT', '/budget/2027-01/planned', { catId: rent.id, amount: 150000 });
    await call('PATCH', `/categories/${rent.id}`, { dueDay: 31 });
    await call('PUT', '/paychecks/schedule', { catId: inc.id, schedule: { every: 1, weekday: 5, amount: 60000 } });
    const p = (await call('GET', '/paychecks?today=2027-01-01')).body;
    const jan = p.checks.filter((c) => c.month === '2027-01');
    assert.equal(jan.length, 5);
    const payer = jan[4];
    const pay = payer.pay.find((x) => x.catId === rent.id);
    assert.equal(pay.fromThis, 60000);
    assert.equal(pay.fromSaved, 90000);
    assert.equal(jan[3].save.find((x) => x.catId === rent.id).amount, 60000);
    assert.equal(jan[2].save.find((x) => x.catId === rent.id).amount, 30000);
    assert.equal(jan[0].save.length, 0);
    assert.equal(pay.short, 0);
  } finally { close(); }
});
