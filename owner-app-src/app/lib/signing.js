'use strict';
// Electronic signatures. Each owner signs on the record keeper's screen (drawn or typed). A signature stores who signed,
// when, the exact wording they agreed to, and a SHA-256 fingerprint of the record as it stood. Signatures are permanent,
// and a record with any signature on it is locked so the fingerprint can always be re-checked.
const crypto = require('node:crypto');
const db = require('./db');
const ledger = require('./ledger');
const pdf = require('./pdf');
const vault = require('./vault');
const { HttpError, bad } = require('./util');

const ENTITIES = {
  resolution: 'Written consent', amendment: 'Amendment', meeting: 'Meeting minutes', motion: 'Vote',
  loc_draw: 'Line of credit withdrawal', loc_payment: 'Line of credit payment'
};
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const nameOf = (id) => db.get('SELECT name FROM holders WHERE id=?', id)?.name || '(unknown)';
const MAX_IMAGE = 160 * 1024;

function load(entity, id) {
  if (!ENTITIES[entity]) throw new HttpError(404, 'Unknown record type.');
  const table = { resolution: 'resolutions', amendment: 'amendments', meeting: 'meetings', motion: 'motions', loc_draw: 'loc_draws', loc_payment: 'loc_payments' }[entity];
  const row = db.get(`SELECT * FROM ${table} WHERE id=?`, id);
  if (!row) throw new HttpError(404, 'Not found.');
  return row;
}

// Who can or must sign. need: 'all' means every listed owner, 1 means any one of them.
function signersOf(entity, row) {
  if (entity === 'resolution' || entity === 'motion' || entity === 'loc_draw') return { need: 'all', list: JSON.parse(row.electorate_json) };
  if (entity === 'meeting') return { need: 'all', list: JSON.parse(row.attendees_json).filter((a) => a.present && a.holder_id).map((a) => ({ id: a.holder_id, name: a.name })) };
  if (entity === 'amendment') return { need: 'all', list: ledger.holdersWithShares() };
  return { need: 1, list: ledger.holdersWithShares() }; // loc_payment: recorded and signed by the owner who made it
}

function contentOf(entity, row, holderId) {
  const ids = (list) => list.map((x) => x.id);
  let c;
  if (entity === 'resolution') c = { n: row.number, title: row.title, body: row.body, date: row.resolution_date, owners: ids(JSON.parse(row.electorate_json)) };
  else if (entity === 'motion') {
    const v = db.get('SELECT vote FROM votes WHERE motion_id=? AND holder_id=?', row.id, holderId);
    if (!v) throw bad('Enter this owner\'s vote first, then sign it.');
    c = { title: row.title, description: row.description, category: row.category_id, amount: row.amount_cents, owners: ids(JSON.parse(row.electorate_json)), holder: holderId, vote: v.vote };
  } else if (entity === 'meeting') c = { title: row.title, date: row.meeting_date, time: row.meeting_time, location: row.location, agenda: row.agenda, discussion: row.discussion, attendees: row.attendees_json, actions: row.action_items_json };
  else if (entity === 'amendment') {
    const sh = (id) => (id ? db.get('SELECT sha256 FROM documents WHERE id=?', id)?.sha256 : null);
    c = { instrument: row.instrument, title: row.title, effective: row.effective_date, summary: row.summary, old: sh(row.old_document_id), next: sh(row.new_document_id) };
  } else if (entity === 'loc_draw') c = { date: row.draw_date, amount: row.amount_cents, purpose: row.purpose, owners: ids(JSON.parse(row.electorate_json)) };
  else c = { date: row.pay_date, principal: row.principal_cents, interest: row.interest_cents, fees: row.fees_cents };
  return sha(JSON.stringify([entity, row.id, c]));
}

const isVoided = (entity, row) => (entity === 'loc_draw' || entity === 'loc_payment') && row.voided;

function status(entity, id) {
  const row = load(entity, id);
  const { need, list } = signersOf(entity, row);
  const sigs = db.all('SELECT id,holder_id,method,typed_name,content_hash,statement,signed_at,(image IS NOT NULL) has_image FROM signatures WHERE entity=? AND entity_id=?', entity, id);
  const signers = list.map((h) => {
    const s = sigs.find((x) => x.holder_id === h.id);
    let valid = null;
    if (s) { try { valid = contentOf(entity, row, h.id) === s.content_hash; } catch { valid = false; } }
    return { holder_id: h.id, name: h.name, signed: !!s, signature: s ? { id: s.id, method: s.method, typed_name: s.typed_name, signed_at: s.signed_at, valid, image_url: s.has_image ? `/api/signature-image/${s.id}` : null } : null };
  });
  const done = signers.filter((s) => s.signed).length;
  const complete = need === 'all' ? signers.length > 0 && done === signers.length : done >= 1;
  const rec = db.get('SELECT d.id,d.title,d.version FROM signed_records r JOIN documents d ON d.id=r.document_id WHERE r.entity=? AND r.entity_id=?', entity, id);
  return { entity, entity_id: id, label: ENTITIES[entity], need, signers, complete, locked: sigs.length > 0, voided: !!isVoided(entity, row), document: rec || null };
}

const isLocked = (entity, id) => !!db.get('SELECT 1 x FROM signatures WHERE entity=? AND entity_id=?', entity, id);
function assertUnlocked(entity, id, what = 'record') {
  if (isLocked(entity, id)) throw bad(`Someone has already signed this ${what}, so it can no longer be changed. Create a new one instead.`);
}

function parseImage(dataUrl) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw bad('Draw your signature in the box first.');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > MAX_IMAGE) throw bad('That signature image is too large. Clear it and sign again.');
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw bad('That is not a valid signature image.');
  return buf;
}

function syncResolution(id) {
  const r = db.get('SELECT * FROM resolutions WHERE id=?', id);
  if (!r) return null;
  const electorate = JSON.parse(r.electorate_json);
  const have = new Set([
    ...db.all('SELECT holder_id FROM resolution_signatures WHERE resolution_id=?', id).map((s) => s.holder_id),
    ...db.all("SELECT holder_id FROM signatures WHERE entity='resolution' AND entity_id=?", id).map((s) => s.holder_id)
  ]);
  const all = electorate.length > 0 && electorate.every((h) => have.has(h.id));
  const st = all && r.signed_document_id ? 'signed' : have.size ? 'partially_signed' : 'draft';
  if (st !== r.status) db.run('UPDATE resolutions SET status=?, updated_at=? WHERE id=?', st, db.nowIso(), id);
  return st;
}

async function sign(entity, id, holderId, body) {
  const row = load(entity, id);
  if (isVoided(entity, row)) throw bad('This entry was voided and cannot be signed.');
  if (entity === 'motion' && !['open', 'deadlocked'].includes(row.status)) throw bad('This motion is already decided.');
  if (entity === 'meeting' && row.status !== 'held') throw bad('Mark the meeting as held before the minutes are signed.');
  if (entity === 'resolution' && row.status === 'signed') throw bad('This consent is already fully signed.');
  const { list } = signersOf(entity, row);
  const signer = list.find((h) => h.id === holderId);
  if (!signer) throw bad('That person is not an owner who signs this record.');
  if (db.get('SELECT 1 x FROM signatures WHERE entity=? AND entity_id=? AND holder_id=?', entity, id, holderId)) throw bad(`${signer.name} has already signed this.`);
  if (body.agree !== true) throw bad('Tick the box to confirm you have read the record and agree to sign it.');
  const method = body.method === 'typed' ? 'typed' : body.method === 'drawn' ? 'drawn' : null;
  if (!method) throw bad('Choose how to sign.');
  const typed = String(body.typed_name || '').trim();
  if (typed.length < 2 || typed.length > 120) throw bad('Type the full name of the person signing.');
  const image = method === 'drawn' ? parseImage(body.image) : null;
  const hash = contentOf(entity, row, holderId);
  const statement = `I, ${typed}, have read this record in full and agree to it. I intend the signature I am entering here to be my legally binding electronic signature on it.`;
  db.tx(() => {
    const r = db.run('INSERT INTO signatures(entity,entity_id,holder_id,method,typed_name,image,content_hash,statement,signed_at) VALUES(?,?,?,?,?,?,?,?,?)',
      entity, id, holderId, method, typed, image, hash, statement, db.nowIso());
    db.audit('sign', entity, id, `${signer.name} signed electronically: ${ENTITIES[entity]} #${id}`, { signature_id: r.id, method, content_hash: hash });
    if (entity === 'resolution') syncResolution(id);
  });
  let finalized = null, finalizeError = null;
  try { finalized = await finalize(entity, id); } catch (e) { finalizeError = e.message || 'The signed PDF could not be created.'; }
  return { ...status(entity, id), finalizeError, finalized: !!finalized };
}

// Once everyone required has signed, make the signed PDF, store it in the vault as a Signed document and link it.
async function finalize(entity, id) {
  const st = status(entity, id);
  if (!st.complete) return null;
  if (st.document) return st.document;
  const row = load(entity, id);
  const d = describe(entity, row);
  const sigs = db.all('SELECT * FROM signatures WHERE entity=? AND entity_id=? ORDER BY id', entity, id)
    .map((s) => ({ ...s, name: nameOf(s.holder_id), valid: st.signers.find((x) => x.holder_id === s.holder_id)?.signature?.valid }));
  const tip = db.get('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1');
  const buf = await pdf.signedRecordPdf(db.getSetting('company_name', ''), d, sigs, { tz: db.getSetting('timezone', 'UTC'), auditTip: tip ? tip.hash : '', sigCount: sigs.length });
  const doc = await vault.addGenerated(buf, { title: `${d.title} (electronically signed)`, doc_type: d.docType, filename: `${d.fileBase}-signed.pdf`, notes: `Generated by Minute Book when ${sigs.length} signature(s) were completed.` });
  db.tx(() => {
    db.run('INSERT INTO signed_records(entity,entity_id,document_id,created_at) VALUES(?,?,?,?)', entity, id, doc.id, db.nowIso());
    if (entity === 'resolution') { db.run('UPDATE resolutions SET signed_document_id=COALESCE(signed_document_id,?), updated_at=? WHERE id=?', doc.id, db.nowIso(), id); syncResolution(id); }
    else if (entity === 'motion') db.run('UPDATE motions SET signed_document_id=?, updated_at=? WHERE id=?', doc.id, db.nowIso(), id);
    else if (entity === 'meeting') db.run("UPDATE meetings SET minutes_document_id=COALESCE(minutes_document_id,?), status='archived', updated_at=? WHERE id=?", doc.id, db.nowIso(), id);
    else if (entity === 'loc_draw') db.run('UPDATE loc_draws SET signed_document_id=COALESCE(signed_document_id,?) WHERE id=?', doc.id, id);
    db.audit('create', 'signed_record', id, `Signed PDF stored for ${ENTITIES[entity]} #${id}`, { document_id: doc.id });
  });
  return doc;
}

const money = (c) => (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

// What the signed PDF says. The same facts the fingerprint covers.
function describe(entity, row) {
  const co = db.getSetting('company_name', '');
  if (entity === 'resolution') return {
    label: 'Written consent in lieu of a meeting', title: `${row.number} ${row.title}`, sub: row.resolution_date || '', docType: 'Resolution / written consent', fileBase: row.number,
    sections: [{ title: 'Resolution', text: row.body }, { title: 'Consent', text: `The undersigned, being all of the shareholders${co ? ' of ' + co : ''} entitled to vote on this matter, consent to and adopt the foregoing resolutions without a meeting. This consent may be signed electronically and in counterparts.` }]
  };
  if (entity === 'motion') {
    const votes = db.all('SELECT holder_id, vote, recorded_at FROM votes WHERE motion_id=?', row.id);
    const cat = row.category_id ? db.get('SELECT name FROM motion_categories WHERE id=?', row.category_id)?.name : null;
    return {
      label: 'Record of vote', title: row.title, sub: cat || '', docType: 'Resolution / written consent', fileBase: `vote-${row.id}`,
      sections: [{ title: 'Motion', text: [row.description, row.amount_cents != null ? `Amount: ${money(row.amount_cents)}` : null].filter(Boolean).join('\n') || row.title },
        { title: 'Votes', text: JSON.parse(row.electorate_json).map((h) => `${h.name}: ${votes.find((v) => v.holder_id === h.id)?.vote || 'not entered'}`).join('\n') }]
    };
  }
  if (entity === 'meeting') {
    const att = JSON.parse(row.attendees_json), acts = JSON.parse(row.action_items_json);
    const mot = db.all('SELECT id,title,status FROM motions WHERE meeting_id=? ORDER BY id', row.id);
    return {
      label: 'Meeting minutes', title: row.title, sub: `${row.meeting_type === 'annual' ? 'Annual' : 'Special'} meeting | ${row.meeting_date}${row.location ? ' | ' + row.location : ''}`, docType: 'Meeting minutes', fileBase: `minutes-${row.meeting_date}`,
      sections: [{ title: 'Attendees', text: att.map((a) => `${a.name} (${a.present ? 'present' : 'absent'})`).join('\n') || 'None recorded.' }, { title: 'Agenda', text: row.agenda || 'None recorded.' },
        { title: 'Discussion', text: row.discussion || 'None recorded.' },
        { title: 'Motions', text: mot.map((m) => `${m.title}: ${m.status}`).join('\n') || 'None recorded.' },
        { title: 'Action items', text: acts.map((a) => `${a.task}${a.owner ? ' (' + a.owner + ')' : ''}${a.due ? ' due ' + a.due : ''}`).join('\n') || 'None recorded.' }]
    };
  }
  if (entity === 'amendment') {
    const t = (id) => (id ? db.get('SELECT title,version FROM documents WHERE id=?', id) : null);
    const o = t(row.old_document_id), n = t(row.new_document_id);
    return {
      label: 'Amendment', title: row.title, sub: row.effective_date ? 'Effective ' + row.effective_date : '', docType: 'Amendment', fileBase: `amendment-${row.id}`,
      sections: [{ title: 'Summary of the change', text: row.summary || 'None recorded.' }, { title: 'Documents', text: `Old version: ${o ? o.title + ' v' + o.version : 'none linked'}\nNew version: ${n ? n.title + ' v' + n.version : 'none linked'}` }]
    };
  }
  if (entity === 'loc_draw') {
    const m = row.motion_id ? db.get('SELECT title,status FROM motions WHERE id=?', row.motion_id) : null;
    return {
      label: 'Line of credit withdrawal', title: `Withdrawal of ${money(row.amount_cents)} on ${row.draw_date}`, sub: db.getSetting('loc', {}).lender || '', docType: 'Loan documents', fileBase: `loc-withdrawal-${row.id}`,
      sections: [{ title: 'Amount', text: money(row.amount_cents) }, { title: 'Purpose', text: row.purpose }, { title: 'Vote on record', text: m ? `${m.title}: ${m.status}` : 'No vote linked.' }, { title: 'Notes', text: row.notes || 'None.' }]
    };
  }
  return {
    label: 'Line of credit payment', title: `Payment on ${row.pay_date}`, sub: db.getSetting('loc', {}).lender || '', docType: 'Loan documents', fileBase: `loc-payment-${row.id}`,
    sections: [{ title: 'Payment', text: `Principal: ${money(row.principal_cents)}\nInterest: ${money(row.interest_cents)}\nFees: ${money(row.fees_cents)}\nTotal: ${money(row.principal_cents + row.interest_cents + row.fees_cents)}` }, { title: 'Note', text: row.note || 'None.' }]
  };
}

module.exports = { ENTITIES, status, sign, finalize, isLocked, assertUnlocked, syncResolution, load };
