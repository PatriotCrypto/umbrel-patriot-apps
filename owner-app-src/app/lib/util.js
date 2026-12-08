'use strict';
// Small shared helpers: validation, dates, CSV, errors.
class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; if (extra) this.extra = extra; }
}
const bad = (msg) => new HttpError(400, msg);

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) &&
  new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const isDateTime = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s) && isDate(s.slice(0, 10));

function reqDate(v, label) { if (!isDate(v)) throw bad(`${label} must be a valid date (YYYY-MM-DD).`); return v; }
function optDate(v, label) { if (v === undefined || v === null || v === '') return null; return reqDate(v, label); }
function reqText(v, label, max = 300) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw bad(`${label} is required.`);
  if (s.length > max) throw bad(`${label} is too long.`);
  return s;
}
function optText(v, max = 20000) {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (s.length > max) throw bad('Text is too long.');
  return s || null;
}
function posInt(v, label) {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw bad(`${label} must be a whole number greater than zero.`);
  return n;
}
function optId(v) { if (v === undefined || v === null || v === '') return null; const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; }
function cents(v, label, { allowZero = true, allowNull = false } = {}) {
  if (v === undefined || v === null || v === '') { if (allowNull) return null; throw bad(`${label} is required.`); }
  const n = Number(v);
  if (!Number.isFinite(n) || (!allowZero && n === 0)) throw bad(`${label} must be a number.`);
  return Math.round(n);
}

const dayNum = (s) => Math.floor(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000);
const daysBetween = (a, b) => dayNum(b) - dayNum(a);
function addDays(s, n) { return new Date((dayNum(s) + n) * 86400000).toISOString().slice(0, 10); }
function addMonths(s, n) {
  const y = +s.slice(0, 4), m = +s.slice(5, 7) - 1, d = +s.slice(8, 10);
  const t = new Date(Date.UTC(y, m + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
}
const minutesNum = (dt) => Date.UTC(+dt.slice(0, 4), +dt.slice(5, 7) - 1, +dt.slice(8, 10), +dt.slice(11, 13), +dt.slice(14, 16)) / 60000;

function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // keep spreadsheet programs from running a cell as a formula
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(columns, rows) {
  const lines = [columns.map((c) => csvCell(c.label)).join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvCell(typeof c.get === 'function' ? c.get(r) : r[c.key])).join(','));
  return lines.join('\r\n') + '\r\n';
}
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}
const money = (c) => (c === null || c === undefined ? '' : (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));

module.exports = { HttpError, bad, isDate, isDateTime, reqDate, optDate, reqText, optText, posInt, optId, cents, dayNum, daysBetween, addDays, addMonths, minutesNum, toCsv, parseCsv, money };
