'use strict';
// One owner login: scrypt password, optional TOTP (RFC 6238), server-side sessions, lock-out after repeated failures.
const crypto = require('node:crypto');
const db = require('./db');
const { HttpError } = require('./util');

const IDLE_MS = 2 * 60 * 60 * 1000;
const ABSOLUTE_MS = 12 * 60 * 60 * 1000;
const SCRYPT = { N: 32768, r: 8, p: 1 };

function scrypt(pw, salt, N, r, p) {
  return new Promise((res, rej) => crypto.scrypt(pw, salt, 32, { N, r, p, maxmem: 256 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))));
}
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p);
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), key.toString('base64')].join('$');
}
async function checkPassword(pw, stored) {
  if (!stored) return false;
  const [, N, r, p, salt, key] = stored.split('$');
  const got = await scrypt(pw, Buffer.from(salt, 'base64'), +N, +r, +p);
  const want = Buffer.from(key, 'base64');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

// ---- TOTP ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32encode(buf) {
  let bits = '', out = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}
function b32decode(s) {
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) { const v = B32.indexOf(c); if (v >= 0) bits += v.toString(2).padStart(5, '0'); }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function hotp(secret, counter) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const code = ((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1000000;
  return String(code).padStart(6, '0');
}
const newSecret = () => b32encode(crypto.randomBytes(20));
function verifyTotp(secret, code, nowMs = Date.now()) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const step = Math.floor(nowMs / 30000);
  for (const d of [0, -1, 1]) {
    const a = Buffer.from(hotp(secret, step + d)), b = Buffer.from(c);
    if (crypto.timingSafeEqual(a, b)) return step + d;
  }
  return null;
}
const otpauthUri = (secret, label) =>
  `otpauth://totp/${encodeURIComponent('Minute Book:' + label)}?secret=${secret}&issuer=${encodeURIComponent('Minute Book')}&algorithm=SHA1&digits=6&period=30`;

// ---- lock-out (in memory: a restart clears it) ----
const fails = { n: 0, until: 0 };
function assertNotLocked() {
  const wait = fails.until - Date.now();
  if (wait > 0) throw new HttpError(429, `Too many failed attempts. Try again in ${Math.ceil(wait / 60000)} minute(s).`);
}
function recordFail() {
  fails.n++;
  if (fails.n >= 5) fails.until = Date.now() + Math.min(15 * 60000, 30000 * 2 ** (fails.n - 5));
}
const recordOk = () => { fails.n = 0; fails.until = 0; };

// ---- sessions ----
const th = (t) => crypto.createHash('sha256').update(t).digest('hex');
function createSession() {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.run('INSERT INTO sessions(token_hash,created_at,last_seen) VALUES(?,?,?)', th(token), now, now);
  return token;
}
function checkSession(token) {
  if (!token) return false;
  const row = db.get('SELECT * FROM sessions WHERE token_hash=?', th(token));
  if (!row) return false;
  const now = Date.now();
  if (now - row.created_at > ABSOLUTE_MS || now - row.last_seen > IDLE_MS) { db.run('DELETE FROM sessions WHERE token_hash=?', row.token_hash); return false; }
  if (now - row.last_seen > 60000) db.run('UPDATE sessions SET last_seen=? WHERE token_hash=?', now, row.token_hash);
  return true;
}
const endSession = (token) => token && db.run('DELETE FROM sessions WHERE token_hash=?', th(token));
const endAllSessions = () => db.run('DELETE FROM sessions');

const isSetup = () => !!db.getSetting('password_hash');
const totpEnabled = () => !!db.getSetting('totp_secret') && !!db.getSetting('totp_enabled');

function checkSecondFactor(code) {
  const secret = db.getSetting('totp_secret');
  const step = verifyTotp(secret, code);
  if (step === null) return false;
  if (step <= (db.getSetting('totp_last_step') || 0)) return false; // a code can be used only once
  db.setSetting('totp_last_step', step);
  return true;
}

module.exports = {
  hashPassword, checkPassword, newSecret, verifyTotp, otpauthUri, hotp, b32decode, assertNotLocked, recordFail, recordOk,
  createSession, checkSession, endSession, endAllSessions, isSetup, totpEnabled, checkSecondFactor
};
