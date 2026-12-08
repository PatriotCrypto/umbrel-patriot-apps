'use strict';
// SQLite storage (node:sqlite), schema, append-only triggers and the hash-chained audit log.
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILES_DIR = path.join(DATA_DIR, 'files');
const DB_PATH = path.join(DATA_DIR, 'owner.db');

let db = null;
let ftsOn = false;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const nowIso = () => new Date().toISOString();
const clean = (p) => p.map((v) => (v === undefined ? null : v));

const SCHEMA = `
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE holders(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE documents(
  id INTEGER PRIMARY KEY, series_id INTEGER NOT NULL, version INTEGER NOT NULL,
  title TEXT NOT NULL, doc_type TEXT NOT NULL, effective_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','signed','superseded')),
  filename TEXT NOT NULL, mime TEXT, size INTEGER NOT NULL, sha256 TEXT NOT NULL, stored_name TEXT NOT NULL,
  text_content TEXT, notes TEXT, change_note TEXT, created_at TEXT NOT NULL,
  UNIQUE(series_id, version));
CREATE INDEX documents_series ON documents(series_id);

CREATE TABLE share_txns(
  id INTEGER PRIMARY KEY, txn_date TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('issuance','transfer','redemption','restatement','void')),
  from_holder_id INTEGER REFERENCES holders(id), to_holder_id INTEGER REFERENCES holders(id),
  shares INTEGER, lines_json TEXT, certificate_no TEXT, price_cents INTEGER,
  document_id INTEGER REFERENCES documents(id), void_of INTEGER REFERENCES share_txns(id),
  notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE amendments(
  id INTEGER PRIMARY KEY, instrument TEXT NOT NULL, title TEXT NOT NULL, effective_date TEXT,
  summary TEXT, old_document_id INTEGER REFERENCES documents(id), new_document_id INTEGER REFERENCES documents(id),
  resolution_id INTEGER, status TEXT NOT NULL DEFAULT 'proposed', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE resolutions(
  id INTEGER PRIMARY KEY, number TEXT NOT NULL, title TEXT NOT NULL, category TEXT, body TEXT NOT NULL,
  resolution_date TEXT, status TEXT NOT NULL DEFAULT 'draft', signed_document_id INTEGER REFERENCES documents(id),
  electorate_json TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE resolution_signatures(
  resolution_id INTEGER NOT NULL REFERENCES resolutions(id), holder_id INTEGER NOT NULL REFERENCES holders(id),
  signed_date TEXT NOT NULL, PRIMARY KEY(resolution_id, holder_id));

CREATE TABLE meetings(
  id INTEGER PRIMARY KEY, meeting_type TEXT NOT NULL, title TEXT NOT NULL, meeting_date TEXT NOT NULL, meeting_time TEXT,
  location TEXT, status TEXT NOT NULL DEFAULT 'scheduled', attendees_json TEXT NOT NULL DEFAULT '[]',
  agenda TEXT, discussion TEXT, action_items_json TEXT NOT NULL DEFAULT '[]', minutes_document_id INTEGER REFERENCES documents(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);

CREATE TABLE motion_categories(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, unanimous INTEGER NOT NULL DEFAULT 0,
  amount_threshold_cents INTEGER, sort INTEGER NOT NULL DEFAULT 0);

CREATE TABLE motions(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, description TEXT, category_id INTEGER REFERENCES motion_categories(id),
  amount_cents INTEGER, meeting_id INTEGER REFERENCES meetings(id), resolution_id INTEGER REFERENCES resolutions(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','passed','failed','deadlocked','withdrawn')),
  electorate_json TEXT NOT NULL DEFAULT '[]', decided_date TEXT, signed_document_id INTEGER REFERENCES documents(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE votes(
  motion_id INTEGER NOT NULL REFERENCES motions(id), holder_id INTEGER NOT NULL REFERENCES holders(id),
  vote TEXT NOT NULL CHECK(vote IN ('yes','no','abstain')), recorded_at TEXT NOT NULL, PRIMARY KEY(motion_id, holder_id));
CREATE TABLE deadlock_steps(
  id INTEGER PRIMARY KEY, motion_id INTEGER NOT NULL REFERENCES motions(id), step_no INTEGER NOT NULL, title TEXT NOT NULL,
  due_date TEXT, completed_date TEXT, notes TEXT);

CREATE TABLE reminders(
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'custom', builtin_key TEXT, due_date TEXT,
  recurrence_months INTEGER, notes TEXT, status TEXT NOT NULL DEFAULT 'open', completed_at TEXT, completed_note TEXT, created_at TEXT NOT NULL);

CREATE TABLE cash_entries(
  id INTEGER PRIMARY KEY, as_of_date TEXT NOT NULL, amount_cents INTEGER NOT NULL, note TEXT, source TEXT NOT NULL DEFAULT 'manual', created_at TEXT NOT NULL);

CREATE TABLE payroll_draws(
  id INTEGER PRIMARY KEY, draw_at TEXT NOT NULL, amount_cents INTEGER NOT NULL, holder_id INTEGER REFERENCES holders(id),
  notice_at TEXT, notes TEXT, created_at TEXT NOT NULL);
CREATE TABLE draw_repayments(
  id INTEGER PRIMARY KEY, draw_id INTEGER NOT NULL REFERENCES payroll_draws(id), paid_date TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE disability_episodes(
  id INTEGER PRIMARY KEY, holder_id INTEGER NOT NULL REFERENCES holders(id), start_date TEXT NOT NULL, end_date TEXT,
  notes TEXT, created_at TEXT NOT NULL);

CREATE TABLE sessions(
  token_hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);

CREATE TABLE audit_log(
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER,
  summary TEXT NOT NULL, detail TEXT, prev_hash TEXT NOT NULL, hash TEXT NOT NULL);

CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT,'the audit log is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT,'the audit log is append-only'); END;
CREATE TRIGGER txns_no_update BEFORE UPDATE ON share_txns BEGIN SELECT RAISE(ABORT,'share transactions are append-only; void and re-enter instead'); END;
CREATE TRIGGER txns_no_delete BEFORE DELETE ON share_txns BEGIN SELECT RAISE(ABORT,'share transactions are append-only; void and re-enter instead'); END;
CREATE TRIGGER docs_no_delete BEFORE DELETE ON documents BEGIN SELECT RAISE(ABORT,'documents are never deleted'); END;
CREATE TRIGGER docs_immutable BEFORE UPDATE ON documents
  WHEN OLD.series_id<>NEW.series_id OR OLD.version<>NEW.version OR OLD.filename<>NEW.filename OR OLD.size<>NEW.size
    OR OLD.sha256<>NEW.sha256 OR OLD.stored_name<>NEW.stored_name OR OLD.created_at<>NEW.created_at
  BEGIN SELECT RAISE(ABORT,'a stored document file is never overwritten; upload a new version'); END;
`;


const SCHEMA2 = `
CREATE TABLE signatures(
  id INTEGER PRIMARY KEY, entity TEXT NOT NULL, entity_id INTEGER NOT NULL, holder_id INTEGER NOT NULL REFERENCES holders(id),
  method TEXT NOT NULL CHECK(method IN ('drawn','typed')), typed_name TEXT NOT NULL, image BLOB,
  content_hash TEXT NOT NULL, statement TEXT NOT NULL, signed_at TEXT NOT NULL,
  UNIQUE(entity, entity_id, holder_id));
CREATE TRIGGER sig_no_update BEFORE UPDATE ON signatures BEGIN SELECT RAISE(ABORT,'signatures are permanent and cannot be changed'); END;
CREATE TRIGGER sig_no_delete BEFORE DELETE ON signatures BEGIN SELECT RAISE(ABORT,'signatures are permanent and cannot be removed'); END;
CREATE TABLE signed_records(
  entity TEXT NOT NULL, entity_id INTEGER NOT NULL, document_id INTEGER NOT NULL REFERENCES documents(id), created_at TEXT NOT NULL,
  PRIMARY KEY(entity, entity_id));

CREATE TABLE loc_draws(
  id INTEGER PRIMARY KEY, draw_date TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK(amount_cents > 0), purpose TEXT NOT NULL,
  motion_id INTEGER REFERENCES motions(id), electorate_json TEXT NOT NULL DEFAULT '[]', notes TEXT,
  signed_document_id INTEGER REFERENCES documents(id), voided INTEGER NOT NULL DEFAULT 0, void_reason TEXT, created_at TEXT NOT NULL);
CREATE TABLE loc_payments(
  id INTEGER PRIMARY KEY, pay_date TEXT NOT NULL, principal_cents INTEGER NOT NULL DEFAULT 0 CHECK(principal_cents >= 0),
  interest_cents INTEGER NOT NULL DEFAULT 0 CHECK(interest_cents >= 0), fees_cents INTEGER NOT NULL DEFAULT 0 CHECK(fees_cents >= 0),
  note TEXT, voided INTEGER NOT NULL DEFAULT 0, void_reason TEXT, created_at TEXT NOT NULL);
CREATE TRIGGER loc_draw_no_delete BEFORE DELETE ON loc_draws BEGIN SELECT RAISE(ABORT,'line of credit records are never deleted; void the entry instead'); END;
CREATE TRIGGER loc_pay_no_delete BEFORE DELETE ON loc_payments BEGIN SELECT RAISE(ABORT,'line of credit records are never deleted; void the entry instead'); END;
CREATE TRIGGER loc_draw_immutable BEFORE UPDATE ON loc_draws
  WHEN OLD.draw_date<>NEW.draw_date OR OLD.amount_cents<>NEW.amount_cents OR OLD.purpose<>NEW.purpose OR OLD.created_at<>NEW.created_at OR OLD.electorate_json<>NEW.electorate_json
  BEGIN SELECT RAISE(ABORT,'a recorded withdrawal cannot be changed; void it and record it again'); END;
CREATE TRIGGER loc_pay_immutable BEFORE UPDATE ON loc_payments
  WHEN OLD.pay_date<>NEW.pay_date OR OLD.principal_cents<>NEW.principal_cents OR OLD.interest_cents<>NEW.interest_cents OR OLD.fees_cents<>NEW.fees_cents OR OLD.created_at<>NEW.created_at
  BEGIN SELECT RAISE(ABORT,'a recorded payment cannot be changed; void it and record it again'); END;

CREATE TABLE tr_wallets(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, wallet_type TEXT NOT NULL CHECK(wallet_type IN ('single','multisig','custodial','other')),
  threshold INTEGER, total_keys INTEGER, script_type TEXT, purpose TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('planned','active','retired')),
  software TEXT, descriptor_location TEXT, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE tr_devices(
  id INTEGER PRIMARY KEY, wallet_id INTEGER NOT NULL REFERENCES tr_wallets(id), label TEXT NOT NULL, model TEXT, firmware TEXT, fingerprint TEXT,
  custodian TEXT, location TEXT, purchased_date TEXT, status TEXT NOT NULL DEFAULT 'active', notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE tr_secrets(
  id INTEGER PRIMARY KEY, wallet_id INTEGER NOT NULL REFERENCES tr_wallets(id), device_id INTEGER REFERENCES tr_devices(id),
  item_type TEXT NOT NULL CHECK(item_type IN ('seed_phrase','passphrase','pin','descriptor_backup','other')),
  description TEXT NOT NULL, storage_location TEXT NOT NULL, custodian TEXT, access_notes TEXT, last_verified TEXT, next_check TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE tr_drills(
  id INTEGER PRIMARY KEY, wallet_id INTEGER NOT NULL REFERENCES tr_wallets(id), drill_date TEXT NOT NULL, performed_by TEXT,
  result TEXT NOT NULL CHECK(result IN ('passed','partial','failed')), notes TEXT, created_at TEXT NOT NULL);
CREATE TABLE tr_addresses(
  id INTEGER PRIMARY KEY, wallet_id INTEGER NOT NULL REFERENCES tr_wallets(id), address TEXT NOT NULL UNIQUE, label TEXT,
  balance_sat INTEGER, unconfirmed_sat INTEGER, tx_count INTEGER, checked_at TEXT, error TEXT, created_at TEXT NOT NULL);

CREATE TABLE ef_balances(
  id INTEGER PRIMARY KEY, account TEXT NOT NULL, as_of_date TEXT NOT NULL, amount_cents INTEGER NOT NULL, note TEXT, created_at TEXT NOT NULL);
CREATE TRIGGER ef_no_update BEFORE UPDATE ON ef_balances BEGIN SELECT RAISE(ABORT,'balance entries are never changed; add a new entry instead'); END;
CREATE TRIGGER ef_no_delete BEFORE DELETE ON ef_balances BEGIN SELECT RAISE(ABORT,'balance entries are never deleted; add a new entry instead'); END;
`;

function open() {
  fs.mkdirSync(FILES_DIR, { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
  const ver = db.prepare('PRAGMA user_version').get().user_version;
  const step = (target, sql) => {
    db.exec('BEGIN');
    try { db.exec(sql); db.exec(`PRAGMA user_version=${target}`); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  if (ver < 1) step(1, SCHEMA);
  if (ver < 2) step(2, SCHEMA2);
  try {
    db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS doc_fts USING fts5(title, notes, body, tokenize='porter unicode61')");
    ftsOn = true;
  } catch { ftsOn = false; }
  seedDefaults();
  return db;
}

function close() { if (db) { try { db.close(); } catch { /* ignore */ } db = null; } }

const all = (sql, ...p) => db.prepare(sql).all(...clean(p));
const get = (sql, ...p) => db.prepare(sql).get(...clean(p));
function run(sql, ...p) {
  const r = db.prepare(sql).run(...clean(p));
  return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
}

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch { /* ignore */ } throw e; }
}

function getSetting(key, fallback = null) {
  const r = get('SELECT value FROM settings WHERE key=?', key);
  if (!r) return fallback;
  try { return JSON.parse(r.value); } catch { return fallback; }
}
function setSetting(key, value) {
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value));
}

// Rules that come from the signed agreement. Nothing is pre-filled: every figure is entered in the app.
const RULE_KEYS = [
  'min_price_cents', 'interest_rate_pct', 'standard_term_years', 'payment_cap_multiple', 'disability_lump_months',
  'cash_floor_cents', 'payroll_need_cents', 'draw_notice_hours', 'draw_repayment_months',
  'insurance_review_months', 'authorized_shares'
];
function getRules() {
  const stored = getSetting('rules', {}) || {};
  const out = {};
  for (const k of RULE_KEYS) out[k] = stored[k] === undefined || stored[k] === '' ? null : stored[k];
  return out;
}

function seedDefaults() {
  if (get('SELECT COUNT(*) c FROM motion_categories').c === 0) {
    const cats = [
      ['Borrowing or guaranteeing debt', 1], ['Sale, merger or liquidation', 1],
      ['Capital purchase outside day-to-day operations', 1], ['Annual owner compensation', 1],
      ['Other decision', 0]
    ];
    cats.forEach(([n, u], i) => run('INSERT INTO motion_categories(name,unanimous,sort) VALUES(?,?,?)', n, u, i));
  }
  if (get('SELECT COUNT(*) c FROM reminders').c === 0) {
    const seeds = [
      ['annual_comp', 'Owner compensation review and vote', 12],
      ['annual_tax_dist', 'Annual tax distribution', 12],
      ['annual_meeting', 'Annual owners meeting', 12],
      ['insurance_review', 'Review company-owned life insurance policies', null]
    ];
    for (const [key, title, months] of seeds) {
      run("INSERT INTO reminders(title,kind,builtin_key,recurrence_months,created_at) VALUES(?,?,?,?,?)", title, 'builtin', key, months, nowIso());
    }
  }
  if (getSetting('deadlock_template') === null) setSetting('deadlock_template', []);
  if (getSetting('company_name') === null) setSetting('company_name', '');
}

function audit(action, entity, entityId, summary, detail) {
  const last = db.prepare('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1').get();
  const prev = last ? last.hash : '0'.repeat(64);
  const ts = nowIso();
  const det = detail == null ? '' : JSON.stringify(detail);
  const hash = sha256([prev, ts, action, entity, entityId ?? '', summary, det].join('|'));
  db.prepare('INSERT INTO audit_log(ts,action,entity,entity_id,summary,detail,prev_hash,hash) VALUES(?,?,?,?,?,?,?,?)')
    .run(ts, action, entity, entityId ?? null, summary, det || null, prev, hash);
}

function verifyAudit() {
  let prev = '0'.repeat(64);
  let n = 0;
  for (const r of db.prepare('SELECT * FROM audit_log ORDER BY id').iterate()) {
    const hash = sha256([prev, r.ts, r.action, r.entity, r.entity_id ?? '', r.summary, r.detail ?? ''].join('|'));
    if (r.prev_hash !== prev || r.hash !== hash) return { ok: false, entries: n, brokenAt: r.id };
    prev = r.hash; n++;
  }
  return { ok: true, entries: n };
}

function todayStr(tz) {
  const zone = tz || getSetting('timezone') || process.env.TZ || 'UTC';
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
}

module.exports = {
  DATA_DIR, FILES_DIR, DB_PATH, open, close, all, get, run, tx, getSetting, setSetting, getRules, RULE_KEYS,
  audit, verifyAudit, todayStr, nowIso, sha256, fts: () => ftsOn, raw: () => db
};
