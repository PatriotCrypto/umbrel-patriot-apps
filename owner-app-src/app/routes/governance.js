'use strict';
const db = require('../lib/db');
const ledger = require('../lib/ledger');
const pdf = require('../lib/pdf');
const signing = require('../lib/signing');
const { HttpError, bad, reqDate, optDate, reqText, optText, optId, cents, addDays } = require('../lib/util');

const INSTRUMENTS = ['shareholder_agreement', 'articles', 'bylaws', 'other'];
const nameOf = (id) => db.get('SELECT name FROM holders WHERE id=?', id)?.name || '(unknown)';
const docOk = (id, label) => { if (id && !db.get('SELECT id FROM documents WHERE id=?', id)) throw bad(`${label} does not exist.`); return id; };
const company = () => db.getSetting('company_name', '');

// ---------- resolutions ----------
const recalcResolution = (id) => signing.syncResolution(id);
function resolutionView(r) {
  const electorate = JSON.parse(r.electorate_json);
  const sigs = db.all('SELECT holder_id, signed_date FROM resolution_signatures WHERE resolution_id=?', r.id);
  const dig = db.all("SELECT holder_id, signed_at FROM signatures WHERE entity='resolution' AND entity_id=?", r.id);
  return {
    ...r, electorate, signatures: electorate.map((h) => ({ holder_id: h.id, name: h.name, signed_date: sigs.find((s) => s.holder_id === h.id)?.signed_date || dig.find((s) => s.holder_id === h.id)?.signed_at?.slice(0, 10) || null, digital: !!dig.find((s) => s.holder_id === h.id) })),
    signed_document: r.signed_document_id ? db.get('SELECT id,title,version,status FROM documents WHERE id=?', r.signed_document_id) : null
  };
}

// ---------- motions ----------
function motionView(m) {
  const electorate = JSON.parse(m.electorate_json);
  const votes = db.all('SELECT holder_id, vote, recorded_at FROM votes WHERE motion_id=?', m.id);
  const cat = m.category_id ? db.get('SELECT * FROM motion_categories WHERE id=?', m.category_id) : null;
  const res = m.resolution_id ? db.get('SELECT * FROM resolutions WHERE id=?', m.resolution_id) : null;
  let docId = m.signed_document_id;
  if (!docId && res && res.status === 'signed') docId = res.signed_document_id;
  const doc = docId ? db.get('SELECT id,title,version,status FROM documents WHERE id=?', docId) : null;
  const rows = electorate.map((h) => ({ holder_id: h.id, name: h.name, vote: votes.find((v) => v.holder_id === h.id)?.vote || null }));
  const allVoted = rows.length > 0 && rows.every((r) => r.vote);
  const allYes = allVoted && rows.every((r) => r.vote === 'yes');
  const reasons = [];
  if (!rows.length) reasons.push('There are no owners to vote. Record share holdings first.');
  if (!allVoted) reasons.push('Every owner\'s vote must be entered.');
  else if (!allYes) reasons.push('Every owner must vote yes. The owners disagree.');
  if (!doc) reasons.push('A signed document must be attached.');
  else if (doc.status !== 'signed') reasons.push(`The attached document "${doc.title}" is marked ${doc.status}. Mark it Signed in the document vault once both owners have signed.`);
  const thr = cat?.amount_threshold_cents;
  const unanimous = !!(cat && (cat.unanimous || (thr != null && m.amount_cents != null && m.amount_cents > thr)));
  return {
    ...m, electorate, votes: rows, category: cat, resolution: res ? { id: res.id, number: res.number, title: res.title, status: res.status } : null,
    signed_document: doc, steps: db.all('SELECT * FROM deadlock_steps WHERE motion_id=? ORDER BY step_no', m.id),
    unanimous_required: unanimous, over_threshold: !!(thr != null && m.amount_cents != null && m.amount_cents > thr),
    check: { all_voted: allVoted, all_yes: allYes, signed_ok: !!doc && doc.status === 'signed', can_pass: reasons.length === 0, reasons }
  };
}
const getMotion = (id) => { const m = db.get('SELECT * FROM motions WHERE id=?', id); if (!m) throw new HttpError(404, 'Not found.'); return m; };

function meetingView(m) {
  return { ...m, attendees: JSON.parse(m.attendees_json), action_items: JSON.parse(m.action_items_json) };
}
function cleanAttendees(list, owners) {
  const src = Array.isArray(list) ? list : [];
  return src.slice(0, 40).map((a) => ({ holder_id: optId(a.holder_id), name: reqText(a.name, 'Attendee name', 150), present: !!a.present }))
    .concat([]).filter(Boolean);
}
function cleanActions(list) {
  return (Array.isArray(list) ? list : []).slice(0, 60).filter((a) => a && String(a.task || '').trim()).map((a) => ({
    task: reqText(a.task, 'Task', 500), owner: optText(a.owner, 150), due: optDate(a.due, 'Due date'), done: !!a.done
  }));
}

module.exports = function register(route) {
  // ===== amendments =====
  const amendView = (a) => ({
    ...a,
    old_document: a.old_document_id ? db.get('SELECT id,title,version FROM documents WHERE id=?', a.old_document_id) : null,
    new_document: a.new_document_id ? db.get('SELECT id,title,version FROM documents WHERE id=?', a.new_document_id) : null
  });
  route('GET', '/api/amendments', () => db.all('SELECT * FROM amendments ORDER BY COALESCE(effective_date,created_at) DESC, id DESC').map(amendView));
  const cleanAmend = (b) => {
    if (!INSTRUMENTS.includes(b.instrument)) throw bad('Choose what is being amended.');
    return {
      instrument: b.instrument, title: reqText(b.title, 'Title', 200), effective_date: optDate(b.effective_date, 'Effective date'), summary: optText(b.summary, 8000),
      old_document_id: docOk(optId(b.old_document_id), 'The old version'), new_document_id: docOk(optId(b.new_document_id), 'The new version'),
      resolution_id: optId(b.resolution_id), status: b.status === 'adopted' ? 'adopted' : 'proposed'
    };
  };
  route('POST', '/api/amendments', async (c) => {
    const m = cleanAmend(await c.json());
    return db.tx(() => {
      const r = db.run(`INSERT INTO amendments(instrument,title,effective_date,summary,old_document_id,new_document_id,resolution_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,
        m.instrument, m.title, m.effective_date, m.summary, m.old_document_id, m.new_document_id, m.resolution_id, m.status, db.nowIso(), db.nowIso());
      db.audit('create', 'amendment', r.id, `Amendment logged: ${m.title}`, m);
      return { id: r.id };
    });
  });
  route('PUT', '/api/amendments/:id', async (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM amendments WHERE id=?', id);
    if (!cur) throw new HttpError(404, 'Not found.');
    signing.assertUnlocked('amendment', id, 'amendment');
    const b = await c.json(); const m = cleanAmend({ ...cur, ...b });
    db.tx(() => {
      db.run(`UPDATE amendments SET instrument=?,title=?,effective_date=?,summary=?,old_document_id=?,new_document_id=?,resolution_id=?,status=?,updated_at=? WHERE id=?`,
        m.instrument, m.title, m.effective_date, m.summary, m.old_document_id, m.new_document_id, m.resolution_id, m.status, db.nowIso(), id);
      if (b.supersede_old && m.status === 'adopted' && m.old_document_id) {
        const od = db.get('SELECT status FROM documents WHERE id=?', m.old_document_id);
        if (od && od.status !== 'superseded') { db.run("UPDATE documents SET status='superseded' WHERE id=?", m.old_document_id); db.audit('update', 'document', m.old_document_id, 'Marked superseded by an adopted amendment', { status: [od.status, 'superseded'] }); }
      }
      db.audit('update', 'amendment', id, `Amendment updated: ${m.title}`, { before: cur, after: m });
    });
    return { ok: true };
  });

  // ===== resolutions =====
  route('GET', '/api/resolutions', () => db.all('SELECT * FROM resolutions ORDER BY id DESC').map(resolutionView));
  route('GET', '/api/resolutions/:id', (c) => { const r = db.get('SELECT * FROM resolutions WHERE id=?', Number(c.params.id)); if (!r) throw new HttpError(404, 'Not found.'); return resolutionView(r); });
  route('POST', '/api/resolutions', async (c) => {
    const b = await c.json();
    const title = reqText(b.title, 'Title', 200), body = reqText(b.body, 'Resolution text', 20000);
    const date = optDate(b.resolution_date, 'Date');
    const electorate = ledger.holdersWithShares();
    if (!electorate.length) throw bad('Record share holdings first so the signature lines know who the owners are.');
    return db.tx(() => {
      const year = (date || db.todayStr()).slice(0, 4);
      const n = db.get("SELECT COUNT(*) c FROM resolutions WHERE number LIKE ?", `R-${year}-%`).c + 1;
      const number = `R-${year}-${String(n).padStart(3, '0')}`;
      const r = db.run(`INSERT INTO resolutions(number,title,category,body,resolution_date,electorate_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
        number, title, optText(b.category, 100), body, date, JSON.stringify(electorate), db.nowIso(), db.nowIso());
      db.audit('create', 'resolution', r.id, `Resolution drafted: ${number} ${title}`);
      return { id: r.id, number };
    });
  });
  route('PUT', '/api/resolutions/:id', async (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM resolutions WHERE id=?', id);
    if (!cur) throw new HttpError(404, 'Not found.');
    if (cur.status === 'signed') throw bad('A fully signed resolution cannot be edited. Draft a new one instead.');
    if (db.get('SELECT 1 x FROM resolution_signatures WHERE resolution_id=?', id)) throw bad('Someone has already signed this text. Draft a new resolution instead.');
    signing.assertUnlocked('resolution', id, 'consent');
    const b = await c.json();
    const title = reqText(b.title, 'Title', 200), body = reqText(b.body, 'Resolution text', 20000), date = optDate(b.resolution_date, 'Date');
    db.tx(() => {
      db.run('UPDATE resolutions SET title=?, body=?, category=?, resolution_date=?, updated_at=? WHERE id=?', title, body, optText(b.category, 100), date, db.nowIso(), id);
      db.audit('update', 'resolution', id, `Resolution edited: ${cur.number}`, { before: { title: cur.title, body: cur.body }, after: { title, body } });
    });
    return { ok: true };
  });
  route('GET', '/api/resolutions/:id/pdf', async (c) => {
    const r = db.get('SELECT * FROM resolutions WHERE id=?', Number(c.params.id)); if (!r) throw new HttpError(404, 'Not found.');
    const buf = await pdf.resolutionPdf(company(), r, JSON.parse(r.electorate_json));
    c.file(buf, 'application/pdf', `${r.number}.pdf`, true);
  });
  route('POST', '/api/resolutions/:id/sign', async (c) => {
    const id = Number(c.params.id); const r = db.get('SELECT * FROM resolutions WHERE id=?', id);
    if (!r) throw new HttpError(404, 'Not found.');
    const b = await c.json();
    const hid = optId(b.holder_id);
    if (!JSON.parse(r.electorate_json).some((h) => h.id === hid)) throw bad('That person is not an owner on this resolution.');
    const date = b.signed_date ? reqDate(b.signed_date, 'Signed date') : null;
    db.tx(() => {
      if (!date) { db.run('DELETE FROM resolution_signatures WHERE resolution_id=? AND holder_id=?', id, hid); db.audit('update', 'resolution', id, `Signature cleared for ${nameOf(hid)} on ${r.number}`); }
      else { db.run('INSERT INTO resolution_signatures(resolution_id,holder_id,signed_date) VALUES(?,?,?) ON CONFLICT(resolution_id,holder_id) DO UPDATE SET signed_date=excluded.signed_date', id, hid, date); db.audit('update', 'resolution', id, `${nameOf(hid)} signed ${r.number} on ${date}`); }
      recalcResolution(id);
    });
    return resolutionView(db.get('SELECT * FROM resolutions WHERE id=?', id));
  });
  route('POST', '/api/resolutions/:id/attach', async (c) => {
    const id = Number(c.params.id); const r = db.get('SELECT * FROM resolutions WHERE id=?', id);
    if (!r) throw new HttpError(404, 'Not found.');
    const b = await c.json(); const docId = docOk(optId(b.document_id), 'That document');
    db.tx(() => { db.run('UPDATE resolutions SET signed_document_id=?, updated_at=? WHERE id=?', docId, db.nowIso(), id); db.audit('update', 'resolution', id, `Signed copy attached to ${r.number}`, { document_id: docId }); recalcResolution(id); });
    return resolutionView(db.get('SELECT * FROM resolutions WHERE id=?', id));
  });

  // ===== meetings =====
  route('GET', '/api/meetings', () => db.all('SELECT * FROM meetings ORDER BY meeting_date DESC, id DESC').map(meetingView));
  route('GET', '/api/meetings/:id', (c) => {
    const m = db.get('SELECT * FROM meetings WHERE id=?', Number(c.params.id)); if (!m) throw new HttpError(404, 'Not found.');
    return { ...meetingView(m), motions: db.all('SELECT id FROM motions WHERE meeting_id=? ORDER BY id', m.id).map((x) => motionView(getMotion(x.id))) };
  });
  const cleanMeeting = (b, cur) => {
    if (!['annual', 'special'].includes(b.meeting_type)) throw bad('Choose annual or special.');
    return {
      meeting_type: b.meeting_type, title: reqText(b.title, 'Title', 200), meeting_date: reqDate(b.meeting_date, 'Date'), meeting_time: optText(b.meeting_time, 20),
      location: optText(b.location, 200), agenda: optText(b.agenda, 20000), discussion: optText(b.discussion, 40000),
      attendees: cleanAttendees(b.attendees), actions: cleanActions(b.action_items), status: ['scheduled', 'held', 'archived'].includes(b.status) ? b.status : (cur?.status || 'scheduled'),
      minutes_document_id: docOk(optId(b.minutes_document_id), 'The signed minutes document')
    };
  };
  route('POST', '/api/meetings', async (c) => {
    const m = cleanMeeting(await c.json());
    if (!m.attendees.length) m.attendees = ledger.holdersWithShares().map((h) => ({ holder_id: h.id, name: h.name, present: true }));
    return db.tx(() => {
      const r = db.run(`INSERT INTO meetings(meeting_type,title,meeting_date,meeting_time,location,status,attendees_json,agenda,discussion,action_items_json,minutes_document_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        m.meeting_type, m.title, m.meeting_date, m.meeting_time, m.location, m.status, JSON.stringify(m.attendees), m.agenda, m.discussion, JSON.stringify(m.actions), m.minutes_document_id, db.nowIso(), db.nowIso());
      db.audit('create', 'meeting', r.id, `Meeting created: ${m.title} (${m.meeting_date})`);
      return { id: r.id };
    });
  });
  route('PUT', '/api/meetings/:id', async (c) => {
    const id = Number(c.params.id); const cur = db.get('SELECT * FROM meetings WHERE id=?', id);
    if (!cur) throw new HttpError(404, 'Not found.');
    const b = await c.json();
    if (cur.status === 'archived') {
      if (b.minutes_document_id === undefined) throw bad('Archived minutes are locked. You can still attach the signed minutes.');
      const docId = docOk(optId(b.minutes_document_id), 'The signed minutes document');
      db.tx(() => { db.run('UPDATE meetings SET minutes_document_id=?, updated_at=? WHERE id=?', docId, db.nowIso(), id); db.audit('update', 'meeting', id, `Signed minutes attached to ${cur.title}`, { document_id: docId }); });
      return { ok: true };
    }
    signing.assertUnlocked('meeting', id, 'set of minutes');
    const m = cleanMeeting({ ...meetingView(cur), ...b, action_items: b.action_items ?? JSON.parse(cur.action_items_json), attendees: b.attendees ?? JSON.parse(cur.attendees_json) }, cur);
    db.tx(() => {
      db.run(`UPDATE meetings SET meeting_type=?,title=?,meeting_date=?,meeting_time=?,location=?,status=?,attendees_json=?,agenda=?,discussion=?,action_items_json=?,minutes_document_id=?,updated_at=? WHERE id=?`,
        m.meeting_type, m.title, m.meeting_date, m.meeting_time, m.location, m.status, JSON.stringify(m.attendees), m.agenda, m.discussion, JSON.stringify(m.actions), m.minutes_document_id, db.nowIso(), id);
      db.audit('update', 'meeting', id, `Meeting ${cur.status !== m.status ? m.status : 'updated'}: ${m.title}`, { before: cur, after: m });
    });
    return { ok: true };
  });
  route('GET', '/api/meetings/:id/pdf', async (c) => {
    const m = db.get('SELECT * FROM meetings WHERE id=?', Number(c.params.id)); if (!m) throw new HttpError(404, 'Not found.');
    const motions = db.all('SELECT id FROM motions WHERE meeting_id=? ORDER BY id', m.id).map((x) => motionView(getMotion(x.id))).map((x) => ({ title: x.title, status: x.status, votes: x.votes.filter((v) => v.vote).map((v) => ({ name: v.name, vote: v.vote })) }));
    const owners = JSON.parse(m.attendees_json).filter((a) => a.present);
    c.file(await pdf.minutesPdf(company(), m, JSON.parse(m.attendees_json), motions, owners), 'application/pdf', `minutes-${m.meeting_date}.pdf`, true);
  });

  // ===== motions and voting =====
  route('GET', '/api/motions', (c) => {
    const where = c.query.meeting_id ? 'WHERE meeting_id=?' : '';
    return db.all(`SELECT id FROM motions ${where} ORDER BY id DESC`, ...(where ? [Number(c.query.meeting_id)] : [])).map((x) => motionView(getMotion(x.id)));
  });
  route('GET', '/api/motions/:id', (c) => motionView(getMotion(Number(c.params.id))));
  route('POST', '/api/motions', async (c) => {
    const b = await c.json();
    const catId = optId(b.category_id);
    if (catId && !db.get('SELECT 1 x FROM motion_categories WHERE id=?', catId)) throw bad('Unknown decision type.');
    const electorate = ledger.holdersWithShares();
    if (!electorate.length) throw bad('Record share holdings first so the app knows who votes.');
    return db.tx(() => {
      const r = db.run(`INSERT INTO motions(title,description,category_id,amount_cents,meeting_id,resolution_id,electorate_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`,
        reqText(b.title, 'Motion', 300), optText(b.description, 8000), catId, b.amount_cents === '' || b.amount_cents == null ? null : cents(b.amount_cents, 'Amount'),
        optId(b.meeting_id), optId(b.resolution_id), JSON.stringify(electorate), db.nowIso(), db.nowIso());
      db.audit('create', 'motion', r.id, `Motion created: ${b.title}`);
      return { id: r.id };
    });
  });
  route('PUT', '/api/motions/:id', async (c) => {
    const id = Number(c.params.id); const m = getMotion(id); const b = await c.json();
    if (['passed', 'failed', 'withdrawn'].includes(m.status)) {
      // a decided motion can only gain its paperwork links
      db.tx(() => { db.run('UPDATE motions SET signed_document_id=COALESCE(?,signed_document_id), updated_at=? WHERE id=?', docOk(optId(b.signed_document_id), 'That document'), db.nowIso(), id); db.audit('update', 'motion', id, `Document attached to decided motion: ${m.title}`); });
      return { ok: true };
    }
    signing.assertUnlocked('motion', id, 'motion');
    const catId = optId(b.category_id);
    db.tx(() => {
      db.run('UPDATE motions SET title=?, description=?, category_id=?, amount_cents=?, meeting_id=?, resolution_id=?, signed_document_id=?, updated_at=? WHERE id=?',
        reqText(b.title ?? m.title, 'Motion', 300), optText(b.description ?? m.description, 8000), catId, b.amount_cents === '' || b.amount_cents == null ? null : cents(b.amount_cents, 'Amount'),
        optId(b.meeting_id), optId(b.resolution_id), docOk(optId(b.signed_document_id), 'That document'), db.nowIso(), id);
      db.audit('update', 'motion', id, `Motion edited: ${m.title}`, { before: m });
    });
    return { ok: true };
  });
  route('POST', '/api/motions/:id/votes', async (c) => {
    const id = Number(c.params.id); const m = getMotion(id); const b = await c.json();
    if (!['open', 'deadlocked'].includes(m.status)) throw bad('Voting is closed on this motion.');
    const hid = optId(b.holder_id);
    if (!JSON.parse(m.electorate_json).some((h) => h.id === hid)) throw bad('That person does not vote on this motion.');
    if (!['yes', 'no', 'abstain'].includes(b.vote)) throw bad('Choose yes, no or abstain.');
    if (db.get("SELECT 1 x FROM signatures WHERE entity='motion' AND entity_id=? AND holder_id=?", id, hid)) throw bad(`${nameOf(hid)} has signed this vote, so it cannot be changed.`);
    db.tx(() => {
      const prev = db.get('SELECT vote FROM votes WHERE motion_id=? AND holder_id=?', id, hid);
      db.run('INSERT INTO votes(motion_id,holder_id,vote,recorded_at) VALUES(?,?,?,?) ON CONFLICT(motion_id,holder_id) DO UPDATE SET vote=excluded.vote, recorded_at=excluded.recorded_at', id, hid, b.vote, db.nowIso());
      db.audit('vote', 'motion', id, `${nameOf(hid)} voted ${b.vote} on: ${m.title}` + (prev ? ` (was ${prev.vote})` : ''));
    });
    return motionView(getMotion(id));
  });
  route('POST', '/api/motions/:id/decide', async (c) => {
    const id = Number(c.params.id); const m = getMotion(id); const b = await c.json();
    if (['passed', 'failed', 'withdrawn'].includes(m.status)) throw bad('This motion is already decided.');
    if (!['passed', 'failed', 'withdrawn'].includes(b.result)) throw bad('Choose a result.');
    const date = reqDate(b.decided_date, 'Decision date');
    const docId = b.signed_document_id ? docOk(optId(b.signed_document_id), 'That document') : m.signed_document_id;
    db.tx(() => {
      if (docId !== m.signed_document_id) db.run('UPDATE motions SET signed_document_id=? WHERE id=?', docId, id);
      const v = motionView(getMotion(id));
      if (b.result === 'passed' && !v.check.can_pass) throw bad('This motion cannot be marked passed yet. ' + v.check.reasons.join(' '));
      if (b.result === 'failed' && !v.check.all_voted) throw bad('Enter every owner\'s vote before marking a motion failed.');
      db.run('UPDATE motions SET status=?, decided_date=?, updated_at=? WHERE id=?', b.result, date, db.nowIso(), id);
      db.audit('decide', 'motion', id, `Motion ${b.result}: ${m.title}`, { decided_date: date, signed_document_id: docId, votes: v.votes });
    });
    return motionView(getMotion(id));
  });

  // ===== deadlock tracking =====
  route('POST', '/api/motions/:id/deadlock', async (c) => {
    const id = Number(c.params.id); const m = getMotion(id); const b = await c.json();
    if (m.status !== 'open') throw bad('Only an open motion can be marked deadlocked.');
    const start = reqDate(b.start_date, 'Deadlock date');
    db.tx(() => {
      const v = motionView(m);
      if (!v.check.all_voted || v.check.all_yes) throw bad('A deadlock needs every vote entered and at least one owner not voting yes.');
      db.run("UPDATE motions SET status='deadlocked', updated_at=? WHERE id=?", db.nowIso(), id);
      let due = start; let n = 1;
      for (const s of db.getSetting('deadlock_template', [])) { due = addDays(due, s.days); db.run('INSERT INTO deadlock_steps(motion_id,step_no,title,due_date) VALUES(?,?,?,?)', id, n++, s.title, due); }
      db.audit('deadlock', 'motion', id, `Deadlock declared: ${m.title}`, { start_date: start });
    });
    return motionView(getMotion(id));
  });
  route('POST', '/api/motions/:id/steps', async (c) => {
    const id = Number(c.params.id); const m = getMotion(id); const b = await c.json();
    if (m.status !== 'deadlocked') throw bad('This motion is not deadlocked.');
    const n = db.get('SELECT COALESCE(MAX(step_no),0)+1 n FROM deadlock_steps WHERE motion_id=?', id).n;
    db.tx(() => { const r = db.run('INSERT INTO deadlock_steps(motion_id,step_no,title,due_date) VALUES(?,?,?,?)', id, n, reqText(b.title, 'Step', 200), optDate(b.due_date, 'Due date')); db.audit('create', 'deadlock_step', r.id, `Deadlock step added to: ${m.title}`); });
    return motionView(getMotion(id));
  });
  route('PUT', '/api/steps/:id', async (c) => {
    const id = Number(c.params.id); const s = db.get('SELECT * FROM deadlock_steps WHERE id=?', id);
    if (!s) throw new HttpError(404, 'Not found.'); const b = await c.json();
    db.tx(() => {
      db.run('UPDATE deadlock_steps SET title=?, due_date=?, completed_date=?, notes=? WHERE id=?', reqText(b.title ?? s.title, 'Step', 200), optDate(b.due_date, 'Due date'), optDate(b.completed_date, 'Completed date'), optText(b.notes, 2000), id);
      db.audit('update', 'deadlock_step', id, `Deadlock step ${b.completed_date ? 'completed' : 'updated'}: ${s.title}`, { before: s });
    });
    return motionView(getMotion(s.motion_id));
  });
};
