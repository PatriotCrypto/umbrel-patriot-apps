'use strict';
const fs = require('fs');

function atomicWrite(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

// Bitcoin addresses (base58 and bech32) are plain letters and digits. Nothing else is accepted,
// so an address can never smuggle a path or a query into a request to the pool.
const ADDR_RE = /^[A-Za-z0-9]{14,90}$/;
function isAddress(a) { return typeof a === 'string' && ADDR_RE.test(a); }

// Returns a clean "https://host[:port][/prefix]" or null. Query, hash and a trailing /api are dropped.
function cleanUrl(u) {
  if (typeof u !== 'string') return null;
  let s = u.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = 'https://' + s;
  let url;
  try { url = new URL(s); } catch (e) { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  return url.origin + url.pathname.replace(/\/+$/, '').replace(/\/api$/, '');
}

// Public Pool writes "YYYY-MM-DD HH:MM:SS" (UTC, no zone) in some places and ISO strings in others.
function parseTime(v) {
  if (v == null) return null;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const s = String(v);
  const iso = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s) ? s.replace(' ', 'T') + 'Z' : s;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }

module.exports = { atomicWrite, readJson, isAddress, cleanUrl, parseTime, num };
