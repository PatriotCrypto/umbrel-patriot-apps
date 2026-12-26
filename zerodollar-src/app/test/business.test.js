import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-biz-'));
  const { app } = createApp({ dataDir: dir, publicDir: dir });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (m, p, b) => {
    const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: await r.json() };
  };
  return { call, close: () => server.close() };
}

test('weekly bills, paydays from two jobs on the same day, and the dashboard', async () => {
  const { call, close } = await boot();
  try {
    let meta = (await call('GET', '/meta')).body;
    const cat = (n) => meta.categories.find((c) => c.name === n);
    const groupId = cat('Paycheck 1').groupId;
    await call('POST', '/categories', { groupId, name: 'St. Elizabeth' });
    meta = (await call('GET', '/meta')).body;
    const a = cat('Paycheck 1'), b = cat('St. Elizabeth'), church = cat('Charity');
    await call('POST', '/budget/2027-01/init', { mode: 'blank' });
    await call('PUT', '/budget/2027-01/planned', { catId: a.id, amount: 1000000 });
    await call('PUT', '/budget/2027-01/planned', { catId: b.id, amount: 320000 });
    await call('PUT', '/budget/2027-01/planned', { catId: church.id, amount: 50000 });
    // Weekly bill: $500 over January's five Fridays is $100 each.
    let r = await call('PATCH', `/categories/${church.id}`, { billSchedule: { every: 1, weekday: 5 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.dueDay, undefined);
    assert.equal((await call('PATCH', `/categories/${church.id}`, { billSchedule: { every: 9, weekday: 5 } })).status, 400);
    // Both jobs pay on Fridays; one every week, one every other week.
    assert.equal((await call('PATCH', `/categories/${a.id}`, { paySchedule: { every: 1, weekday: 5, amount: 200000 } })).status, 200);
    assert.equal((await call('PATCH', `/categories/${b.id}`, { paySchedule: { every: 2, weekday: 5, anchor: '2027-01-08', amount: 160000 } })).status, 200);
    const p = (await call('GET', '/paychecks?today=2027-01-01')).body;
    const jan8 = p.checks.find((c) => c.date === '2027-01-08');
    assert.equal(jan8.amount, 360000);
    assert.equal(jan8.key, 'day|2027-01-08');
    assert.match(jan8.name, /Paycheck 1 \+ St. Elizabeth|St. Elizabeth \+ Paycheck 1/);
    assert.equal(p.checks.filter((c) => c.date === '2027-01-08').length, 1);
    const fri = p.checks.filter((c) => c.month === '2027-01');
    assert.equal(fri.length, 5);
    for (const c of fri) assert.equal(c.pay.find((x) => x.catId === church.id).amount, 10000);
    // Ticking an item on a combined check works.
    assert.equal((await call('PUT', '/paychecks/done', { check: jan8.key, item: `pay:${church.id}|2027-01-08`, done: true, today: '2027-01-01' })).status, 200);
    // Setting a monthly due day replaces the weekly schedule.
    r = await call('PATCH', `/categories/${church.id}`, { dueDay: 3 });
    assert.equal(r.body.dueDay, 3);
    assert.equal(r.body.billSchedule, undefined);
    // Business Mode
    assert.equal((await call('PUT', '/settings', { businessMode: true, dashboard: [{ id: 'giving', on: true }, { id: 'nope', on: true }] })).body.businessMode, true);
    await call('POST', '/transactions', { date: '2027-01-02', type: 'income', amount: 200000, payee: 'RDES', catId: a.id, accountId: meta.accounts[0].id });
    await call('POST', '/transactions', { date: '2027-01-03', type: 'expense', amount: 10000, payee: 'Rising Sun', catId: church.id, accountId: meta.accounts[0].id });
    const d = (await call('GET', '/dashboard?today=2027-01-05')).body;
    assert.equal(d.cashflow.ytd.in, 200000);
    assert.equal(d.cashflow.ytd.out, 10000);
    assert.equal(d.net.ytd, 190000);
    assert.equal(d.giving.ytd, 10000);
    assert.equal(d.giving.ofIncome, 5);
    assert.equal(d.layout[0].id, 'giving');
    assert.ok(!d.layout.some((w) => w.id === 'nope'));
    assert.equal(d.layout.length, 12);
  } finally { close(); }
});
