'use strict';
// Document vault: files are stored once under a random name and never overwritten; text is extracted locally for search.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const db = require('./db');
const { readEntry } = require('./zip');
const { HttpError } = require('./util');

const MAX_UPLOAD = 250 * 1024 * 1024;
const MIME = {
  '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.odt': 'application/vnd.oasis.opendocument.text', '.rtf': 'application/rtf', '.txt': 'text/plain', '.md': 'text/plain', '.csv': 'text/csv',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.xls': 'application/vnd.ms-excel',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.tif': 'image/tiff', '.tiff': 'image/tiff'
};
const INLINE = new Set(['.pdf', '.png', '.jpg', '.jpeg']);
const DOC_TYPES = [
  'Shareholder agreement', 'Articles of Incorporation', 'Bylaws', 'Amendment', 'Buy-sell / stock purchase agreement',
  'Closing documents', 'Loan documents', 'Insurance policy', 'Resolution / written consent', 'Meeting minutes',
  'Tax or accounting record', 'Correspondence', 'Other'
];

const extOf = (n) => path.extname(n || '').toLowerCase();
const safeName = (n) => (String(n || 'document').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 180) || 'document');

async function storeStream(req, filename) {
  const ext = extOf(filename);
  if (!MIME[ext]) throw new HttpError(400, 'That file type is not allowed. Use PDF, Word, text, spreadsheet or image files.');
  const stored = crypto.randomUUID() + ext;
  const dir = path.join(db.FILES_DIR, stored.slice(0, 2));
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, stored + '.part');
  const hash = crypto.createHash('sha256');
  let size = 0;
  const meter = new Transform({
    transform(chunk, _e, cb) {
      size += chunk.length;
      if (size > MAX_UPLOAD) return cb(new HttpError(413, 'That file is too large (250 MB limit).'));
      hash.update(chunk); cb(null, chunk);
    }
  });
  try { await pipeline(req, meter, fs.createWriteStream(tmp, { flags: 'wx', mode: 0o600 })); }
  catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  if (size === 0) { fs.rmSync(tmp, { force: true }); throw new HttpError(400, 'The file is empty.'); }
  const final = path.join(dir, stored);
  fs.renameSync(tmp, final);
  return { stored_name: stored, size, sha256: hash.digest('hex'), ext, path: final };
}

const filePath = (stored) => path.join(db.FILES_DIR, stored.slice(0, 2), stored);

function xmlText(xml) {
  return xml.replace(/<w:tab\/>/g, ' ').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function extractText(p, ext) {
  return new Promise((resolve) => {
    try {
      if (ext === '.pdf') {
        execFile('pdftotext', ['-layout', '-q', p, '-'], { timeout: 90000, maxBuffer: 64 * 1024 * 1024 }, (err, out) => resolve(err ? '' : out));
      } else if (ext === '.docx' || ext === '.odt') {
        const buf = fs.readFileSync(p);
        const entry = readEntry(buf, ext === '.docx' ? 'word/document.xml' : 'content.xml');
        resolve(entry ? xmlText(entry.toString('utf8')).slice(0, 4_000_000) : '');
      } else if (['.txt', '.md', '.csv', '.rtf'].includes(ext)) {
        resolve(fs.readFileSync(p, 'utf8').slice(0, 4_000_000));
      } else resolve('');
    } catch { resolve(''); }
  });
}

function ftsReplace(id, title, notes, body) {
  if (!db.fts()) return;
  db.run('DELETE FROM doc_fts WHERE rowid=?', id);
  db.run('INSERT INTO doc_fts(rowid,title,notes,body) VALUES(?,?,?,?)', id, title || '', notes || '', body || '');
}

function ftsQuery(q) {
  const toks = String(q || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return toks.slice(0, 12).map((t) => `"${t}"*`).join(' ');
}

function search(q) {
  const m = ftsQuery(q);
  if (!m) return [];
  if (db.fts()) {
    return db.all(
      `SELECT d.id, snippet(doc_fts, 2, char(1), char(2), '…', 14) AS snip FROM doc_fts JOIN documents d ON d.id=doc_fts.rowid
       WHERE doc_fts MATCH ? ORDER BY rank LIMIT 200`, m);
  }
  const like = '%' + String(q).replace(/[%_]/g, '') + '%';
  return db.all("SELECT id, '' AS snip FROM documents WHERE title LIKE ? OR notes LIKE ? OR text_content LIKE ? LIMIT 200", like, like, like);
}


// Stores a PDF the app itself made (a signed record) as a new Signed document in the vault.
async function addGenerated(buf, { title, doc_type, filename, notes }) {
  const stored = crypto.randomUUID() + '.pdf';
  const dir = path.join(db.FILES_DIR, stored.slice(0, 2));
  fs.mkdirSync(dir, { recursive: true });
  const final = path.join(dir, stored);
  fs.writeFileSync(final, buf, { flag: 'wx', mode: 0o600 });
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  const text = await extractText(final, '.pdf');
  try {
    return db.tx(() => {
      const sid = db.get('SELECT COALESCE(MAX(series_id),0)+1 n FROM documents').n;
      const name = safeName(filename || 'signed-record.pdf');
      const r = db.run(`INSERT INTO documents(series_id,version,title,doc_type,effective_date,status,filename,mime,size,sha256,stored_name,text_content,notes,change_note,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, sid, 1, title, doc_type, db.todayStr(), 'signed', name, 'application/pdf', buf.length, sha, stored, text, notes || null, null, db.nowIso());
      ftsReplace(r.id, title, notes, text);
      db.audit('create', 'document', r.id, `Signed document created by the app: ${title}`, { sha256: sha, size: buf.length });
      return { id: r.id, title };
    });
  } catch (e) { fs.rmSync(final, { force: true }); throw e; }
}

module.exports = { addGenerated, MIME, INLINE, DOC_TYPES, extOf, safeName, storeStream, filePath, extractText, ftsReplace, search };
