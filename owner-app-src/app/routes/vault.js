'use strict';
const fs = require('node:fs');
const db = require('../lib/db');
const vault = require('../lib/vault');
const { HttpError, bad, optDate, reqText, optText, optId } = require('../lib/util');

const STATUSES = ['draft', 'signed', 'superseded'];
const COLS = 'id,series_id,version,title,doc_type,effective_date,status,filename,mime,size,sha256,notes,change_note,created_at';

const decorate = (d) => ({ ...d, versions: db.get('SELECT COUNT(*) c FROM documents WHERE series_id=?', d.series_id).c });

function cleanMeta(m, { forUpdate = false } = {}) {
  const doc_type = reqText(m.doc_type, 'Type', 80);
  const status = STATUSES.includes(m.status) ? m.status : 'draft';
  return { title: reqText(m.title, 'Title', 200), doc_type, effective_date: optDate(m.effective_date, 'Effective date'), status, notes: optText(m.notes, 4000) };
}

module.exports = function register(route) {
  route('GET', '/api/documents/types', () => vault.DOC_TYPES);

  route('GET', '/api/documents', (c) => {
    const { q, type, status, all } = c.query;
    let rows;
    if (q && q.trim()) {
      const hits = vault.search(q);
      const snip = new Map(hits.map((h) => [h.id, h.snip]));
      rows = hits.length ? db.all(`SELECT ${COLS} FROM documents WHERE id IN (${hits.map(() => '?').join(',')})`, ...hits.map((h) => h.id)) : [];
      rows = rows.map((r) => ({ ...r, snippet: snip.get(r.id) }));
      rows.sort((a, b) => hits.findIndex((h) => h.id === a.id) - hits.findIndex((h) => h.id === b.id));
    } else if (all === '1') rows = db.all(`SELECT ${COLS} FROM documents ORDER BY created_at DESC`);
    else rows = db.all(`SELECT ${COLS} FROM documents d WHERE version=(SELECT MAX(version) FROM documents WHERE series_id=d.series_id) ORDER BY COALESCE(effective_date,'') DESC, id DESC`);
    if (type) rows = rows.filter((r) => r.doc_type === type);
    if (status) rows = rows.filter((r) => r.status === status);
    return rows.map(decorate);
  });

  route('GET', '/api/documents/:id', (c) => {
    const d = db.get(`SELECT ${COLS} FROM documents WHERE id=?`, Number(c.params.id));
    if (!d) throw new HttpError(404, 'Not found.');
    const versions = db.all(`SELECT ${COLS} FROM documents WHERE series_id=? ORDER BY version DESC`, d.series_id);
    const used = db.all('SELECT id, type, txn_date FROM share_txns WHERE document_id=?', d.id);
    return { ...d, versions, used_in_ledger: used };
  });

  route('POST', '/api/documents', async (c) => {
    const name = vault.safeName(decodeURIComponent(String(c.req.headers['x-file-name'] || 'document')));
    let meta;
    try { meta = JSON.parse(Buffer.from(String(c.req.headers['x-doc-meta'] || ''), 'base64').toString('utf8')); } catch { throw bad('Missing document details.'); }
    const m = cleanMeta(meta);
    const seriesId = optId(meta.series_id);
    if (seriesId && !db.get('SELECT 1 x FROM documents WHERE series_id=?', seriesId)) throw bad('That document series does not exist.');
    const stored = await vault.storeStream(c.req, name);
    try {
      const text = await vault.extractText(stored.path, stored.ext);
      const dup = db.get('SELECT id,title,version FROM documents WHERE sha256=? LIMIT 1', stored.sha256);
      const out = db.tx(() => {
        const sid = seriesId || db.get('SELECT COALESCE(MAX(series_id),0)+1 n FROM documents').n;
        const ver = db.get('SELECT COALESCE(MAX(version),0)+1 n FROM documents WHERE series_id=?', sid).n;
        if (seriesId && meta.supersede_previous) {
          const prev = db.get('SELECT id,status FROM documents WHERE series_id=? ORDER BY version DESC LIMIT 1', sid);
          if (prev && prev.status !== 'superseded') { db.run("UPDATE documents SET status='superseded' WHERE id=?", prev.id); db.audit('update', 'document', prev.id, 'Marked superseded by a newer version', { status: [prev.status, 'superseded'] }); }
        }
        const r = db.run(`INSERT INTO documents(series_id,version,title,doc_type,effective_date,status,filename,mime,size,sha256,stored_name,text_content,notes,change_note,created_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, sid, ver, m.title, m.doc_type, m.effective_date, m.status, name, vault.MIME[stored.ext], stored.size, stored.sha256, stored.stored_name, text, m.notes, optText(meta.change_note, 1000), db.nowIso());
        vault.ftsReplace(r.id, m.title, m.notes, text);
        db.audit('create', 'document', r.id, `Document stored: ${m.title} (version ${ver})`, { filename: name, sha256: stored.sha256, size: stored.size, status: m.status });
        return { id: r.id, series_id: sid, version: ver, text_indexed: text.length > 0 };
      });
      return { ...out, duplicate_of: dup || null };
    } catch (e) { fs.rmSync(stored.path, { force: true }); throw e; }
  });

  route('PATCH', '/api/documents/:id', async (c) => {
    const id = Number(c.params.id);
    const cur = db.get('SELECT * FROM documents WHERE id=?', id);
    if (!cur) throw new HttpError(404, 'Not found.');
    const b = await c.json();
    const m = cleanMeta({ ...cur, ...b });
    db.tx(() => {
      db.run('UPDATE documents SET title=?, doc_type=?, effective_date=?, status=?, notes=? WHERE id=?', m.title, m.doc_type, m.effective_date, m.status, m.notes, id);
      vault.ftsReplace(id, m.title, m.notes, cur.text_content);
      const diff = {};
      for (const k of ['title', 'doc_type', 'effective_date', 'status', 'notes']) if ((cur[k] ?? null) !== (m[k] ?? null)) diff[k] = [cur[k], m[k]];
      db.audit('update', 'document', id, `Document details changed: ${cur.title}` + (diff.status ? ` (status ${diff.status[0]} to ${diff.status[1]})` : ''), diff);
    });
    return { ok: true };
  });

  route('GET', '/api/documents/:id/file', (c) => {
    const d = db.get('SELECT * FROM documents WHERE id=?', Number(c.params.id));
    if (!d) throw new HttpError(404, 'Not found.');
    const p = vault.filePath(d.stored_name);
    if (!fs.existsSync(p)) throw new HttpError(410, 'The stored file is missing from disk.');
    const inline = vault.INLINE.has(vault.extOf(d.filename)) && c.query.download !== '1';
    c.res.writeHead(200, {
      'Content-Type': d.mime || 'application/octet-stream', 'Content-Length': d.size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'same-origin', ...(inline && vault.extOf(d.filename) !== '.pdf' ? { 'Content-Security-Policy': "default-src 'none'; sandbox" } : {}),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${d.filename.replace(/[^\w.\- ]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(d.filename)}`
    });
    fs.createReadStream(p).pipe(c.res);
  });

  route('GET', '/api/documents/:id/verify', async (c) => {
    const d = db.get('SELECT * FROM documents WHERE id=?', Number(c.params.id));
    if (!d) throw new HttpError(404, 'Not found.');
    const p = vault.filePath(d.stored_name);
    if (!fs.existsSync(p)) return { ok: false, reason: 'missing' };
    const h = require('node:crypto').createHash('sha256');
    for await (const chunk of fs.createReadStream(p)) h.update(chunk);
    return { ok: h.digest('hex') === d.sha256, reason: 'checksum' };
  });
};
