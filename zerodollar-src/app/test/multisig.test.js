// Multisig (Bitkey-style) wallet support. All keys here are made up from fixed test seeds: no real wallet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { HDKey } from '@scure/bip32';
import { bech32 } from '@scure/base';
import { classifyInput, parseMultisigDescriptor, multisigDeriver } from '../lib/bitcoin.js';
import { openElectrum, scanMultisigElectrum, scriptToScripthash } from '../lib/electrum.js';
import { createApp } from '../server.js';

const XVER = { private: 0x0488ade4, public: 0x0488b21e };
const xpubFor = (n) => HDKey.fromMasterSeed(new Uint8Array(32).fill(n), XVER).derive("m/84'/0'/0'").publicExtendedKey;
const K = [xpubFor(1), xpubFor(2), xpubFor(3)];
const desc = (keys, chain, m = 2) => `wsh(sortedmulti(${m},${keys.map((k, i) => `[0000000${i}/84'/0'/0']${k}/${chain}/*`).join(',')}))`;
const FILE = `External: ${desc(K, 0)}\n\nInternal: ${desc(K, 1)}\n`;

test('parses a Bitkey-style export (both lines, one line, or pasted with the line breaks removed)', () => {
  const want = { m: 2, keys: [...K].sort() };
  assert.deepEqual(parseMultisigDescriptor(FILE), want);
  assert.deepEqual(parseMultisigDescriptor(desc(K, 0)), want);
  assert.deepEqual(parseMultisigDescriptor(FILE.replace(/\n/g, '')), want);
  assert.deepEqual(parseMultisigDescriptor(desc([K[2], K[0], K[1]], 0) + '#abcd1234'), want);
  const c = classifyInput(FILE);
  assert.equal(c.kind, 'multisig');
  assert.equal(c.value, `2:${want.keys.join(',')}`);
});

test('rejects private keys, mismatched lines, repeated keys, bad checksums and unsupported types', () => {
  assert.throws(() => classifyInput(FILE + ' xprv' + 'a'.repeat(107)), /PRIVATE key/);
  assert.throws(() => classifyInput(`${desc(K, 0)}\n${desc([K[0], K[1], xpubFor(9)], 1)}`), /different keys/);
  assert.throws(() => classifyInput(desc([K[0], K[0], K[1]], 0)), /same key twice/);
  assert.throws(() => classifyInput(desc(K, 0, 4)), /does not look right/);
  const bad = K[0].slice(0, -3) + (K[0].endsWith('abc') ? 'xyz' : 'abc');
  assert.throws(() => classifyInput(desc([bad, K[1], K[2]], 0)), /not valid/);
  assert.throws(() => classifyInput('wsh(multi(2,foo,bar))'), /sortedmulti/);
  assert.throws(() => classifyInput('sh(wsh(sortedmulti(2,a,b)))'), /not a valid xpub|sortedmulti|valid/);
});

test('addresses match an independent calculation and do not depend on key order', () => {
  const ms = parseMultisigDescriptor(desc(K, 0));
  const d = multisigDeriver(ms);
  for (const [chain, i] of [[0, 0], [0, 7], [1, 2]]) {
    // independent: public keys from the plain keys, sorted as hex strings, OP_2 <k1> <k2> <k3> OP_3 OP_CHECKMULTISIG, then P2WSH
    const pubs = K.map((x) => Buffer.from(HDKey.fromExtendedKey(x, XVER).deriveChild(chain).deriveChild(i).publicKey).toString('hex')).sort();
    const ws = Buffer.from('52' + pubs.map((p) => '21' + p).join('') + '53ae', 'hex');
    const prog = createHash('sha256').update(ws).digest();
    const want = bech32.encode('bc', [0, ...bech32.toWords(prog)]);
    const got = d(chain, i);
    assert.equal(got.address, want);
    assert.equal(Buffer.from(got.script).toString('hex'), '0020' + prog.toString('hex'));
    assert.match(got.address, /^bc1q[a-z0-9]{58}$/);
  }
  const shuffled = multisigDeriver(parseMultisigDescriptor(desc([K[2], K[0], K[1]], 0)));
  assert.equal(shuffled(0, 5).address, d(0, 5).address);
  assert.notEqual(d(0, 0).address, d(1, 0).address);
});

function fakeElectrs(table) {
  const server = net.createServer((sock) => {
    let buf = ''; sock.setEncoding('utf8');
    sock.on('data', (c) => {
      buf += c; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const { id, method, params } = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        const e = table[params?.[0]];
        const result = method === 'server.version' ? ['fake', '1.4'] : method === 'blockchain.scripthash.get_history' ? (e ? e.history : []) : (e ? e.balance : { confirmed: 0, unconfirmed: 0 });
        sock.write(JSON.stringify({ id, result }) + '\n');
      }
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ addr: `127.0.0.1:${server.address().port}`, close: () => server.close() })));
}
const tx = (n) => Array.from({ length: n }, () => ({ tx_hash: 'ab'.repeat(32), height: 900000 }));
const ms = parseMultisigDescriptor(desc(K, 0));
const derive = multisigDeriver(ms);
const sh = (c, i) => scriptToScripthash(derive(c, i).script);
const table = () => ({
  [sh(0, 0)]: { history: tx(1), balance: { confirmed: 90000, unconfirmed: 0 } },
  [sh(0, 4)]: { history: tx(2), balance: { confirmed: 20000, unconfirmed: 0 } },
  [sh(1, 0)]: { history: tx(1), balance: { confirmed: 5000, unconfirmed: 700 } },
});

test('Electrs scan adds up receiving and change addresses of a multisig wallet', async () => {
  const f = await fakeElectrs(table());
  try {
    const c = await openElectrum(f.addr);
    const r = await scanMultisigElectrum(c, ms, { gap: 6 });
    assert.deepEqual({ ...r, checked: 0 }, { confirmed: 115000, pending: 700, txCount: 4, used: 3, checked: 0 });
    c.close();
  } finally { f.close(); }
});

test('through the app: paste the export, refresh, balance appears, and keys never leave the server', async () => {
  const f = await fakeElectrs(table());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zd-ms-'));
  const { app } = createApp({ dataDir: dir, publicDir: dir });
  app.locals.fetch = async (url) => {
    if (String(url).endsWith('/v1/prices')) return { ok: true, status: 200, json: async () => ({ USD: 50000 }) };
    throw new Error('Mempool address lookups must not be used when Electrs is set');
  };
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const call = async (m, p, b) => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  try {
    await call('PUT', '/settings', { btcElectrs: f.addr });
    const add = await call('POST', '/btc/wallets', { name: 'Bitkey', input: FILE.replace(/\n/g, '') });
    assert.equal(add.status, 201);
    assert.equal(add.body.wallets[0].kind, 'multisig');
    assert.equal(add.body.wallets[0].hint, '2-of-3');
    assert.ok(!JSON.stringify(add.body).includes(K[0]), 'xpubs must not be sent back to the browser');
    assert.equal((await call('POST', '/btc/wallets', { name: 'Again', input: FILE })).status, 409);
    const r = await call('POST', '/btc/refresh');
    assert.equal(r.body.wallets[0].last.error, undefined);
    assert.equal(r.body.sats, 115000);
    assert.equal(r.body.wallets[0].last.pending, 700);
  } finally { server.close(); f.close(); }
});
