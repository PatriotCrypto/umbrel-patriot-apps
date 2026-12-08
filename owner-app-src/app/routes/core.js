'use strict';
const fs = require('node:fs');
const path = require('node:path');
const QRCode = require('qrcode');
const db = require('../lib/db');
const auth = require('../lib/auth');
const ledger = require('../lib/ledger');
const backup = require('../lib/backup');
const comp = require('../lib/compliance');
const { HttpError, bad, reqText, optText, isDate, toCsv, daysBetween, optId } = require('../lib/util');
const pkg = require('../package.json');

const RULE_SPEC = {
  min_price_cents: { min: 0, int: true }, interest_rate_pct: { min: 0, max: 100 }, standard_term_years: { min: 1, max: 100, int: true },
  payment_cap_multiple: { min: 0.01, max: 100 }, disability_lump_months: { min: 0, max: 120 }, cash_floor_cents: { min: 0, int: true },
  payroll_need_cents: { min: 0, int: true }, draw_notice_hours: { min: 0, max: 1000 }, draw_repayment_months: { min: 1, max: 120, int: true },
  insurance_review_months: { min: 1, max: 240, int: true }, authorized_shares: { min: 1, int: true }
};

function cleanRules(input) {
  const out = {};
  for (const [k, spec] of Object.entries(RULE_SPEC)) {
    const v = input[k];
    if (v === null || v === undefined || v === '') { out[k] = null; continue; }
    const n = Number(v);
    if (!Number.isFinite(n) || n < spec.min || (spec.max !== undefined && n > spec.max) || (spec.int && !Number.isInteger(n))) throw bad(`Check the value for "${k.replace(/_/g, ' ')}".`);
    out[k] = n;
  }
  return out;
}

function settingsPayload() {
  return {
    company_name: db.getSetting('company_name', ''), timezone: db.getSetting('timezone', 'UTC'), rules: db.getRules(),
    deadlock_template: db.getSetting('deadlock_template', []), categories: db.all('SELECT * FROM motion_categories ORDER BY sort,id'),
    totp: auth.totpEnabled(), last_backup_at: db.getSetting('last_backup_at'), search_index: db.fts(), version: pkg.version
  };
}

module.exports = function register(route) {
  // ---------- auth ----------
  route('GET', '/api/auth/status', (c) => ({ setup: auth.isSetup(), loggedIn: auth.checkSession(c.token), totp: auth.totpEnabled() }));

  route('POST', '/api/auth/setup', async (c) => {
    if (auth.isSetup()) throw new HttpError(409, 'Already set up.');
    const b = await c.json();
    if (typeof b.password !== 'string' || b.password.length < 12) throw bad('Use a password of at least 12 characters.');
    db.setSetting('password_hash', await auth.hashPassword(b.password));
    try { new Intl.DateTimeFormat('en-US', { timeZone: b.timezone }); db.setSetting('timezone', b.timezone); } catch { db.setSetting('timezone', 'UTC'); }
    db.tx(() => db.audit('create', 'system', null, 'Minute Book set up'));
    const token = auth.createSession();
    c.send({ ok: true }, 200, { 'Set-Cookie': c.setCookie(token) });
  });

  route('POST', '/api/auth/login', async (c) => {
    if (!auth.isSetup()) throw new HttpError(409, 'Not set up yet.');
    auth.assertNotLocked();
    const b = await c.json();
    const okPw = await auth.checkPassword(String(b.password || ''), db.getSetting('password_hash'));
    if (!okPw) { auth.recordFail(); throw new HttpError(401, 'That password is not right.'); }
    if (auth.totpEnabled()) {
      if (!b.code) throw new HttpError(401, 'Enter the 6-digit code from your authenticator app.', { needCode: true });
      if (!auth.checkSecondFactor(b.code)) { auth.recordFail(); throw new HttpError(401, 'That code is not right or was already used.', { needCode: true }); }
    }
    auth.recordOk();
    const token = auth.createSession();
    db.tx(() => db.audit('login', 'system', null, 'Signed in'));
    c.send({ ok: true }, 200, { 'Set-Cookie': c.setCookie(token) });
  });

  route('POST', '/api/auth/logout', (c) => { auth.endSession(c.token); c.send({ ok: true }, 200, { 'Set-Cookie': c.setCookie('') }); });

  route('POST', '/api/auth/password', async (c) => {
    auth.assertNotLocked();
    const b = await c.json();
    if (!(await auth.checkPassword(String(b.current || ''), db.getSetting('password_hash')))) { auth.recordFail(); throw new HttpError(401, 'The current password is not right.'); }
    if (typeof b.next !== 'string' || b.next.length < 12) throw bad('Use a new password of at least 12 characters.');
    db.setSetting('password_hash', await auth.hashPassword(b.next));
    auth.endAllSessions();
    db.tx(() => db.audit('update', 'system', null, 'Password changed'));
    const token = auth.createSession();
    c.send({ ok: true }, 200, { 'Set-Cookie': c.setCookie(token) });
  });

  route('POST', '/api/auth/totp/begin', async () => {
    const secret = auth.newSecret();
    db.setSetting('totp_pending', secret);
    const uri = auth.otpauthUri(secret, 'owner');
    return { secret, uri, qr: await QRCode.toString(uri, { type: 'svg', margin: 1, width: 192 }) };
  });
  route('POST', '/api/auth/totp/confirm', async (c) => {
    const b = await c.json();
    const secret = db.getSetting('totp_pending');
    const step = secret ? auth.verifyTotp(secret, b.code) : null;
    if (step === null) throw bad('That code is not right. Check the time on your phone and try again.');
    db.setSetting('totp_secret', secret); db.setSetting('totp_enabled', true); db.setSetting('totp_last_step', step); db.setSetting('totp_pending', null);
    db.tx(() => db.audit('update', 'system', null, 'Two-factor sign-in turned on'));
    return { ok: true };
  });
  route('POST', '/api/auth/totp/disable', async (c) => {
    auth.assertNotLocked();
    const b = await c.json();
    if (!(await auth.checkPassword(String(b.password || ''), db.getSetting('password_hash')))) { auth.recordFail(); throw new HttpError(401, 'That password is not right.'); }
    db.setSetting('totp_enabled', false); db.setSetting('totp_secret', null);
    db.tx(() => db.audit('update', 'system', null, 'Two-factor sign-in turned off'));
    return { ok: true };
  });

  // ---------- settings ----------
  route('GET', '/api/settings', () => settingsPayload());
  route('PUT', '/api/settings', async (c) => {
    const b = await c.json();
    db.tx(() => {
      const changes = {};
      if (b.company_name !== undefined) { const v = String(b.company_name).trim().slice(0, 200); changes.company_name = [db.getSetting('company_name'), v]; db.setSetting('company_name', v); }
      if (b.timezone !== undefined) {
        try { new Intl.DateTimeFormat('en-US', { timeZone: b.timezone }); } catch { throw bad('Unknown time zone.'); }
        changes.timezone = [db.getSetting('timezone'), b.timezone]; db.setSetting('timezone', b.timezone);
      }
      if (b.rules !== undefined) { const before = db.getRules(), after = cleanRules(b.rules); changes.rules = { before, after }; db.setSetting('rules', after); }
      if (b.deadlock_template !== undefined) {
        if (!Array.isArray(b.deadlock_template) || b.deadlock_template.length > 20) throw bad('Too many deadlock steps.');
        const t = b.deadlock_template.map((s) => ({ title: reqText(s.title, 'Step name', 200), days: Math.max(0, Math.min(3650, parseInt(s.days, 10) || 0)) }));
        changes.deadlock_template = { before: db.getSetting('deadlock_template'), after: t }; db.setSetting('deadlock_template', t);
      }
      db.audit('update', 'settings', null, 'Settings changed: ' + Object.keys(changes).join(', '), changes);
    });
    return settingsPayload();
  });

  route('POST', '/api/categories', async (c) => {
    const b = await c.json();
    const name = reqText(b.name, 'Name', 120);
    const thr = b.amount_threshold_cents === '' || b.amount_threshold_cents == null ? null : Math.round(Number(b.amount_threshold_cents));
    const r = db.tx(() => {
      const x = db.run('INSERT INTO motion_categories(name,unanimous,amount_threshold_cents,sort) VALUES(?,?,?,?)', name, b.unanimous ? 1 : 0, thr, 99);
      db.audit('create', 'category', x.id, `Decision type added: ${name}`); return x;
    });
    return { id: r.id };
  });
  route('PUT', '/api/categories/:id', async (c) => {
    const b = await c.json(); const id = Number(c.params.id);
    const cur = db.get('SELECT * FROM motion_categories WHERE id=?', id); if (!cur) throw new HttpError(404, 'Not found.');
    const name = reqText(b.name ?? cur.name, 'Name', 120);
    const thr = b.amount_threshold_cents === '' || b.amount_threshold_cents == null ? null : Math.round(Number(b.amount_threshold_cents));
    db.tx(() => {
      db.run('UPDATE motion_categories SET name=?, unanimous=?, amount_threshold_cents=? WHERE id=?', name, b.unanimous ? 1 : 0, thr, id);
      db.audit('update', 'category', id, `Decision type changed: ${name}`, { before: cur, after: { name, unanimous: !!b.unanimous, amount_threshold_cents: thr } });
    });
    return { ok: true };
  });

  // ---------- holders ----------
  route('GET', '/api/holders', () => {
    const cap = ledger.capTable();
    const sh = new Map(cap.rows.map((r) => [r.holder_id, r]));
    return db.all('SELECT * FROM holders ORDER BY id').map((h) => ({ ...h, shares: sh.get(h.id)?.shares || 0, pct: sh.get(h.id)?.pct || 0 }));
  });
  route('POST', '/api/holders', async (c) => {
    const b = await c.json(); const name = reqText(b.name, 'Name', 150);
    return db.tx(() => { const r = db.run('INSERT INTO holders(name,notes,created_at) VALUES(?,?,?)', name, optText(b.notes, 1000), db.nowIso()); db.audit('create', 'holder', r.id, `Holder added: ${name}`); return { id: r.id }; });
  });
  route('PUT', '/api/holders/:id', async (c) => {
    const b = await c.json(); const id = Number(c.params.id);
    const cur = db.get('SELECT * FROM holders WHERE id=?', id); if (!cur) throw new HttpError(404, 'Not found.');
    const name = reqText(b.name, 'Name', 150);
    db.tx(() => { db.run('UPDATE holders SET name=?, notes=? WHERE id=?', name, optText(b.notes, 1000), id); db.audit('update', 'holder', id, `Holder renamed: ${cur.name} to ${name}`); });
    return { ok: true };
  });

  // ---------- audit ----------
  route('GET', '/api/audit', (c) => {
    const lim = Math.min(500, Number(c.query.limit) || 100), off = Math.max(0, Number(c.query.offset) || 0);
    const where = [], p = [];
    if (c.query.entity) { where.push('entity=?'); p.push(c.query.entity); }
    if (c.query.q) { where.push('summary LIKE ?'); p.push('%' + c.query.q.replace(/[%_]/g, '') + '%'); }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    return { total: db.get(`SELECT COUNT(*) c FROM audit_log ${w}`, ...p).c, rows: db.all(`SELECT id,ts,action,entity,entity_id,summary,detail FROM audit_log ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, ...p, lim, off) };
  });
  route('GET', '/api/audit/verify', () => db.verifyAudit());
  route('GET', '/api/audit/export.csv', (c) => {
    const rows = db.all('SELECT * FROM audit_log ORDER BY id');
    const csv = toCsv([{ key: 'id', label: 'ID' }, { key: 'ts', label: 'Time (UTC)' }, { key: 'action', label: 'Action' }, { key: 'entity', label: 'Area' }, { key: 'entity_id', label: 'Record' }, { key: 'summary', label: 'Summary' }, { key: 'detail', label: 'Detail' }, { key: 'hash', label: 'Hash' }], rows);
    c.file(Buffer.from(csv), 'text/csv; charset=utf-8', 'audit-log.csv');
  });

  // ---------- backup ----------
  route('POST', '/api/backup', async (c) => {
    const b = await c.json();
    if (typeof b.passphrase !== 'string' || b.passphrase.length < 12) throw bad('Use a backup passphrase of at least 12 characters.');
    const name = `owner-app-backup-${db.todayStr()}.ownbak`;
    c.res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    try { await backup.createBackup(b.passphrase, c.res); db.tx(() => db.audit('backup', 'system', null, 'Encrypted backup downloaded')); }
    catch (e) { console.error('backup failed', e.message); c.res.destroy(); }
  });
  route('POST', '/api/restore', async (c) => {
    auth.assertNotLocked();
    const pass = String(c.req.headers['x-backup-passphrase'] || ''), pw = String(c.req.headers['x-confirm-password'] || '');
    if (!(await auth.checkPassword(pw, db.getSetting('password_hash')))) { auth.recordFail(); throw new HttpError(401, 'The sign-in password is not right.'); }
    const tmp = path.join(db.DATA_DIR, '.tmp'); fs.mkdirSync(tmp, { recursive: true });
    const up = path.join(tmp, 'upload.ownbak');
    await require('node:stream/promises').pipeline(c.req, fs.createWriteStream(up, { mode: 0o600 }));
    try { await backup.stageRestore(up, pass); } finally { fs.rmSync(up, { force: true }); }
    c.send({ ok: true, message: 'The backup was verified. The app is restarting to finish the restore.' });
    setTimeout(() => process.exit(1), 800);
  });

  // ---------- dashboard ----------
  route('GET', '/api/dashboard', () => {
    const today = db.todayStr(), rules = db.getRules();
    const cap = ledger.capTable();
    const cash = comp.cashStatus(db.get('SELECT * FROM cash_entries ORDER BY as_of_date DESC, id DESC LIMIT 1'), rules);
    const reminders = db.all("SELECT * FROM reminders WHERE status='open' ORDER BY due_date IS NULL, due_date LIMIT 50").map((r) => ({ ...r, days: r.due_date ? daysBetween(today, r.due_date) : null }));
    const motions = db.all("SELECT id,title,status FROM motions WHERE status IN ('open','deadlocked') ORDER BY id DESC");
    const steps = db.all(`SELECT s.*, m.title motion_title FROM deadlock_steps s JOIN motions m ON m.id=s.motion_id WHERE s.completed_date IS NULL AND m.status='deadlocked' ORDER BY s.due_date`);
    const draws = db.all('SELECT * FROM payroll_draws').map((d) => ({ d, s: comp.drawStatus(d, db.all('SELECT * FROM draw_repayments WHERE draw_id=?', d.id), rules, today) }))
      .filter((x) => x.s.outstanding_cents > 0).map((x) => ({ id: x.d.id, draw_at: x.d.draw_at, amount_cents: x.d.amount_cents, ...x.s }));
    const rulesMissing = Object.entries(rules).filter(([k, v]) => v === null && k !== 'authorized_shares').length;
    const locMod = require('./loc'); const facility = locMod.facilityOf(); const locTotals = locMod.totals(facility);
    const locDraws = db.all('SELECT d.id,d.draw_date,d.amount_cents,d.purpose,d.motion_id,m.status mstatus FROM loc_draws d LEFT JOIN motions m ON m.id=d.motion_id WHERE d.voided=0 ORDER BY d.id DESC');
    const locNoVote = locDraws.filter((d) => d.mstatus !== 'passed').length;
    const fund = require('./fund').summary();
    const tr = require('./treasury').overview();
    return {
      loc: { has: !!(facility.credit_limit_cents != null || locDraws.length), totals: locTotals, limit_cents: facility.credit_limit_cents, no_vote: locNoVote },
      fund: { state: fund.state, total_cents: fund.total_cents, months: fund.months_covered, min_target_cents: fund.min_target_cents, max_target_cents: fund.max_target_cents },
      treasury: { sats: tr.total_sat, value_cents: tr.value_cents, due_checks: tr.due_checks.length, wallets: tr.wallets.length, last_refresh: tr.mempool.last },
      today, cap, cash, reminders, motions, steps, draws, rulesMissing, holders: db.get('SELECT COUNT(*) c FROM holders').c,
      docs: db.get('SELECT COUNT(DISTINCT series_id) c FROM documents').c, last_backup_at: db.getSetting('last_backup_at'),
      audit: db.get('SELECT COUNT(*) c FROM audit_log').c,
      recent: db.all('SELECT id,ts,action,entity,summary FROM audit_log ORDER BY id DESC LIMIT 8')
    };
  });
};
