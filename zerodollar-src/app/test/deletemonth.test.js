import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server.js';

test('deleting a month removes its plan, and its transactions only when asked', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-del-'));
  const { app } = createApp({ dataDir: dir, publicDir: dir });
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (m, p, b) => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  try {
    const meta = (await call('GET', '/meta')).body;
    const cat = meta.categories.find((c) => c.name === 'Groceries');
    const acct = meta.accounts[0].id;
    for (const m of ['2026-12', '2027-01']) {
      await call('POST', `/budget/${m}/init`, { mode: 'blank' });
      await call('PUT', `/budget/${m}/planned`, { catId: cat.id, amount: 50000 });
      await call('POST', '/transactions', { date: `${m}-05`, type: 'expense', amount: 4000, payee: 'Kroger', catId: cat.id, accountId: acct });
    }
    const pv = (await call('GET', '/budget/2026-12/delete')).body;
    assert.deepEqual([pv.hasPlan, pv.transactions], [true, 1]);
    assert.equal((await call('DELETE', '/budget/2026-12', { confirm: '2027-01' })).status, 400);
    let r = await call('DELETE', '/budget/2026-12', { confirm: '2026-12' });
    assert.equal(r.status, 200);
    assert.equal((await call('GET', '/budget/2026-12')).body.initialized, false);
    assert.equal((await call('GET', '/budget/2026-12')).body.monthTxCount, 1);
    r = await call('DELETE', '/budget/2026-12', { confirm: '2026-12', transactions: true });
    assert.equal(r.body.deletedTransactions, 1);
    const left = (await call('GET', '/transactions')).body;
    const list = Array.isArray(left) ? left : left.transactions;
    assert.equal(list.length, 1);
    assert.equal(list[0].date, '2027-01-05');
    assert.equal((await call('GET', '/budget/2027-01')).body.initialized, true);
  } finally { server.close(); }
});
