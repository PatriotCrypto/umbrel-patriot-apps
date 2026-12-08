'use strict';
// Encrypted backups: database snapshot + every stored file -> gzip -> AES-256-GCM, key from a passphrase (scrypt).
// File layout: "OWNBAK01" | salt(16) | iv(12) | ciphertext | auth tag(16). The first 36 bytes are authenticated as AAD.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { Readable, Transform, Writable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const db = require('./db');
const { HttpError } = require('./util');

const MAGIC = Buffer.from('OWNBAK01');
const HEAD = 8 + 16 + 12;
const STAGE = () => path.join(db.DATA_DIR, '.restore');

function deriveKey(pass, salt) {
  return new Promise((res, rej) => crypto.scrypt(pass.normalize('NFKC'), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))));
}

function listFiles() {
  const out = [];
  if (!fs.existsSync(db.FILES_DIR)) return out;
  for (const d of fs.readdirSync(db.FILES_DIR)) {
    const dir = path.join(db.FILES_DIR, d);
    if (!fs.statSync(dir).isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.part')) continue;
      out.push({ name: `files/${d}/${f}`, full: path.join(dir, f), size: fs.statSync(path.join(dir, f)).size });
    }
  }
  return out;
}

async function* entries(snapshot) {
  const pack = (name, size) => {
    const j = Buffer.from(JSON.stringify({ name, size }));
    const l = Buffer.alloc(4); l.writeUInt32BE(j.length);
    return Buffer.concat([l, j]);
  };
  const manifest = Buffer.from(JSON.stringify({ app: 'owner-app', created: new Date().toISOString(), format: 1 }));
  yield pack('manifest.json', manifest.length); yield manifest;
  yield pack('owner.db', fs.statSync(snapshot).size);
  for await (const c of fs.createReadStream(snapshot)) yield c;
  for (const f of listFiles()) {
    yield pack(f.name, f.size);
    for await (const c of fs.createReadStream(f.full)) yield c;
  }
}

async function createBackup(passphrase, out) {
  if (typeof passphrase !== 'string' || passphrase.length < 12) throw new HttpError(400, 'Use a backup passphrase of at least 12 characters.');
  const tmpDir = path.join(db.DATA_DIR, '.tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const snap = path.join(tmpDir, `snap-${Date.now()}.db`);
  db.raw().exec(`VACUUM INTO '${snap.replace(/'/g, "''")}'`);
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const head = Buffer.concat([MAGIC, salt, iv]);
  const key = await deriveKey(passphrase, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(head);
  const enc = new Transform({
    transform(chunk, _e, cb) { cb(null, cipher.update(chunk)); },
    flush(cb) { this.push(cipher.final()); this.push(cipher.getAuthTag()); cb(); }
  });
  try {
    out.write(head);
    await pipeline(Readable.from(entries(snap)), zlib.createGzip(), enc, out);
  } finally { fs.rmSync(snap, { force: true }); }
  db.setSetting('last_backup_at', db.nowIso());
}

const NAME_OK = /^(manifest\.json|owner\.db|files\/[0-9a-f]{2}\/[0-9a-f-]{36}\.[a-z0-9]{2,5})$/;

function extractor(stage) {
  let buf = Buffer.alloc(0), state = 'len', need = 4, fd = null, cur = null, sawDb = false;
  const seen = new Set();
  const w = new Writable({
    write(chunk, _e, cb) {
      try {
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        for (;;) {
          if (state === 'len') {
            if (buf.length < 4) break;
            need = buf.readUInt32BE(0); buf = buf.subarray(4);
            if (need === 0 || need > 4096) throw new Error('bad header');
            state = 'hdr';
          } else if (state === 'hdr') {
            if (buf.length < need) break;
            cur = JSON.parse(buf.subarray(0, need).toString('utf8')); buf = buf.subarray(need);
            if (!NAME_OK.test(cur.name) || seen.has(cur.name) || !Number.isInteger(cur.size) || cur.size < 0) throw new Error('bad entry');
            seen.add(cur.name);
            const dest = path.join(stage, cur.name);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fd = fs.openSync(dest, 'wx', 0o600);
            if (cur.name === 'owner.db') sawDb = true;
            need = cur.size; state = 'body';
          } else {
            const n = Math.min(need, buf.length);
            if (n > 0) { fs.writeSync(fd, buf, 0, n); buf = buf.subarray(n); need -= n; }
            if (need > 0) break;
            fs.closeSync(fd); fd = null; state = 'len'; need = 4;
            if (buf.length === 0) break;
          }
        }
        cb();
      } catch (e) { cb(e); }
    },
    final(cb) {
      if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } }
      cb(state !== 'len' || buf.length ? new Error('truncated') : sawDb ? null : new Error('no database in backup'));
    }
  });
  return w;
}

// Decrypts and unpacks into a staging folder; the live data is not touched until the next start.
async function stageRestore(uploadPath, passphrase) {
  const stage = STAGE();
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(path.join(stage, 'content'), { recursive: true });
  const size = fs.statSync(uploadPath).size;
  if (size < HEAD + 16 + 20) throw new HttpError(400, 'That does not look like a backup file.');
  const fd = fs.openSync(uploadPath, 'r');
  const head = Buffer.alloc(HEAD), tag = Buffer.alloc(16);
  fs.readSync(fd, head, 0, HEAD, 0); fs.readSync(fd, tag, 0, 16, size - 16); fs.closeSync(fd);
  if (!head.subarray(0, 8).equals(MAGIC)) throw new HttpError(400, 'That does not look like a backup file.');
  const key = await deriveKey(passphrase || '', head.subarray(8, 24));
  const dec = crypto.createDecipheriv('aes-256-gcm', key, head.subarray(24, 36));
  dec.setAAD(head); dec.setAuthTag(tag);
  try {
    await pipeline(fs.createReadStream(uploadPath, { start: HEAD, end: size - 17 }), dec, zlib.createGunzip(), extractor(path.join(stage, 'content')));
  } catch {
    fs.rmSync(stage, { recursive: true, force: true });
    throw new HttpError(400, 'The passphrase is wrong, or the backup file is damaged.');
  }
  fs.writeFileSync(path.join(stage, 'READY'), db.nowIso());
}

// Called once at start-up, before the database opens.
function applyPendingRestore() {
  const stage = STAGE();
  if (!fs.existsSync(path.join(stage, 'READY'))) return false;
  const keep = path.join(db.DATA_DIR, 'pre-restore-' + new Date().toISOString().replace(/[:.]/g, '-'));
  fs.mkdirSync(keep, { recursive: true });
  for (const f of ['owner.db', 'owner.db-wal', 'owner.db-shm']) {
    const p = path.join(db.DATA_DIR, f); if (fs.existsSync(p)) fs.renameSync(p, path.join(keep, f));
  }
  if (fs.existsSync(db.FILES_DIR)) fs.renameSync(db.FILES_DIR, path.join(keep, 'files'));
  const content = path.join(stage, 'content');
  fs.renameSync(path.join(content, 'owner.db'), db.DB_PATH);
  fs.renameSync(fs.existsSync(path.join(content, 'files')) ? path.join(content, 'files') : (fs.mkdirSync(path.join(content, 'files')), path.join(content, 'files')), db.FILES_DIR);
  fs.rmSync(stage, { recursive: true, force: true });
  // keep only the two most recent safety copies
  const olds = fs.readdirSync(db.DATA_DIR).filter((n) => n.startsWith('pre-restore-')).sort();
  for (const o of olds.slice(0, -2)) fs.rmSync(path.join(db.DATA_DIR, o), { recursive: true, force: true });
  return true;
}

module.exports = { createBackup, stageRestore, applyPendingRestore, STAGE };
