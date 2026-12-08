'use strict';
// Local PDF generation (pdfkit, built-in fonts). Nothing leaves the server.
const PDFDocument = require('pdfkit');
const { money } = require('./util');

const NOTE = 'Record-keeping output, not legal advice. Have an attorney review before relying on it.';

function build(title, company, draw, { footerNote = NOTE } = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margin: 54, bufferPages: true, info: { Title: title, Producer: 'Minute Book' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      draw(doc);
      const range = doc.bufferedPageRange();
      for (let i = 0; i < range.count; i++) {
        doc.switchToPage(i);
        const b = doc.page.margins.bottom; doc.page.margins.bottom = 0;
        doc.font('Helvetica').fontSize(8).fillColor('#666666');
        doc.text(`${company ? company + '  |  ' : ''}${title}`, 54, doc.page.height - 44, { width: doc.page.width - 108, align: 'left', lineBreak: false });
        doc.text(`Page ${i + 1} of ${range.count}`, 54, doc.page.height - 44, { width: doc.page.width - 108, align: 'right', lineBreak: false });
        doc.text(footerNote, 54, doc.page.height - 31, { width: doc.page.width - 108, align: 'left', lineBreak: false });
        doc.page.margins.bottom = b;
      }
      doc.end();
    } catch (e) { reject(e); }
  });
}

function heading(doc, company, title, sub) {
  doc.font('Helvetica-Bold').fontSize(18).fillColor('#111111').text(title);
  doc.moveDown(0.2);
  doc.font('Helvetica').fontSize(10).fillColor('#444444');
  if (company) doc.text(company);
  if (sub) doc.text(sub);
  doc.moveDown(0.8);
  doc.strokeColor('#cccccc').lineWidth(0.5).moveTo(54, doc.y).lineTo(doc.page.width - 54, doc.y).stroke();
  doc.moveDown(0.8);
  doc.fillColor('#111111');
}

function table(doc, cols, rows) {
  const x0 = 54, totalW = doc.page.width - 108;
  const fixed = cols.reduce((s, c) => s + (c.w || 0), 0);
  const flex = cols.filter((c) => !c.w).length;
  const widths = cols.map((c) => c.w || (totalW - fixed) / flex);
  const rowH = (cells, bold) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    return Math.max(...cells.map((t, i) => doc.heightOfString(String(t ?? ''), { width: widths[i] - 8 }))) + 8;
  };
  const drawRow = (cells, bold, shade) => {
    const h = rowH(cells, bold);
    if (doc.y + h > doc.page.height - 70) doc.addPage();
    const y = doc.y;
    if (shade) doc.rect(x0, y, totalW, h).fill('#f1f1f1');
    doc.fillColor('#111111').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    let x = x0;
    cells.forEach((t, i) => {
      doc.text(String(t ?? ''), x + 4, y + 4, { width: widths[i] - 8, align: cols[i].align || 'left' });
      x += widths[i];
    });
    doc.strokeColor('#dddddd').lineWidth(0.4).moveTo(x0, y + h).lineTo(x0 + totalW, y + h).stroke();
    doc.y = y + h;
  };
  drawRow(cols.map((c) => c.label), true, true);
  rows.forEach((r) => drawRow(cols.map((c) => r[c.key]), false, false));
  doc.moveDown(0.6);
}

const fmtPct = (n) => `${(Math.round(n * 100) / 100).toFixed(2)}%`;

function capTablePdf(company, cap) {
  return build('Cap table', company, (doc) => {
    heading(doc, company, 'Capitalization table', `As of ${cap.asOf}  |  ${cap.outstanding.toLocaleString('en-US')} shares outstanding`);
    table(doc, [{ key: 'name', label: 'Holder' }, { key: 'shares', label: 'Shares', w: 100, align: 'right' }, { key: 'pct', label: 'Ownership', w: 100, align: 'right' }],
      cap.rows.map((r) => ({ name: r.name, shares: r.shares.toLocaleString('en-US'), pct: fmtPct(r.pct) })));
  });
}

function ledgerPdf(company, txns) {
  return build('Share transaction history', company, (doc) => {
    heading(doc, company, 'Share transaction history', `Printed ${new Date().toISOString().slice(0, 10)}`);
    table(doc, [
      { key: 'date', label: 'Date', w: 62 }, { key: 'type', label: 'Type', w: 66 }, { key: 'desc', label: 'Details' },
      { key: 'cert', label: 'Cert.', w: 44 }, { key: 'authority', label: 'Authorizing document', w: 130 }
    ], txns.map((t) => ({ date: t.txn_date, type: t.type + (t.voided ? ' (voided)' : ''), desc: t.description, cert: t.certificate_no || '', authority: t.document_title || '' })));
  });
}

function resolutionPdf(company, r, signers) {
  return build(r.number, company, (doc) => {
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#a00000')
      .text('TEMPLATE FOR DISCUSSION. Have an attorney review this document before it is signed.', { align: 'center' });
    doc.moveDown(1);
    doc.fillColor('#111111').font('Helvetica-Bold').fontSize(14).text('WRITTEN CONSENT IN LIEU OF A MEETING', { align: 'center' });
    doc.fontSize(12).text('OF THE SHAREHOLDERS' + (company ? ' OF ' + company.toUpperCase() : ''), { align: 'center' });
    doc.moveDown(0.3).font('Helvetica').fontSize(10).fillColor('#444444').text(`${r.number}${r.resolution_date ? '  |  ' + r.resolution_date : ''}`, { align: 'center' });
    doc.moveDown(1.2).fillColor('#111111').font('Helvetica-Bold').fontSize(11).text(r.title);
    doc.moveDown(0.6).font('Helvetica').fontSize(11).text(r.body, { align: 'left', lineGap: 3 });
    doc.moveDown(1.5);
    doc.font('Helvetica').fontSize(11).text('The undersigned, being all of the shareholders entitled to vote on this matter, consent to and adopt the foregoing resolutions without a meeting. This consent may be signed in counterparts.', { lineGap: 3 });
    doc.moveDown(2);
    for (const s of signers) {
      if (doc.y > doc.page.height - 150) doc.addPage();
      const y = doc.y;
      doc.strokeColor('#111111').lineWidth(0.6).moveTo(54, y + 22).lineTo(300, y + 22).stroke();
      doc.moveTo(330, y + 22).lineTo(450, y + 22).stroke();
      doc.font('Helvetica').fontSize(9).fillColor('#444444').text(s.name, 54, y + 26).text('Date', 330, y + 26);
      doc.fillColor('#111111'); doc.y = y + 56;
    }
  }, { footerNote: 'Draft template. Not legal advice. An attorney should review before signing.' });
}

function minutesPdf(company, m, attendees, motions, owners) {
  return build('Meeting minutes', company, (doc) => {
    heading(doc, company, m.title, `${m.meeting_type === 'annual' ? 'Annual' : 'Special'} meeting  |  ${m.meeting_date}${m.meeting_time ? ' ' + m.meeting_time : ''}${m.location ? '  |  ' + m.location : ''}`);
    const sec = (t, body) => {
      doc.font('Helvetica-Bold').fontSize(11).text(t).moveDown(0.2);
      doc.font('Helvetica').fontSize(10.5).text(body || 'None recorded.', { lineGap: 2 }).moveDown(0.8);
    };
    sec('Attendees', attendees.length ? attendees.map((a) => `${a.name}${a.present ? '  (present)' : '  (absent)'}`).join('\n') : '');
    sec('Agenda', m.agenda);
    sec('Discussion', m.discussion);
    doc.font('Helvetica-Bold').fontSize(11).text('Motions and votes').moveDown(0.3);
    if (!motions.length) doc.font('Helvetica').fontSize(10.5).text('None recorded.').moveDown(0.8);
    else table(doc, [{ key: 'title', label: 'Motion' }, { key: 'votes', label: 'Votes', w: 170 }, { key: 'result', label: 'Result', w: 70 }],
      motions.map((x) => ({ title: x.title, votes: x.votes.map((v) => `${v.name}: ${v.vote}`).join('; ') || 'none', result: x.status })));
    doc.font('Helvetica-Bold').fontSize(11).text('Action items').moveDown(0.3);
    const items = JSON.parse(m.action_items_json || '[]');
    if (!items.length) doc.font('Helvetica').fontSize(10.5).text('None recorded.').moveDown(0.8);
    else table(doc, [{ key: 'task', label: 'Task' }, { key: 'owner', label: 'Owner', w: 110 }, { key: 'due', label: 'Due', w: 70 }], items.map((i) => ({ task: i.task, owner: i.owner || '', due: i.due || '' })));
    doc.moveDown(1.5);
    for (const s of owners) {
      if (doc.y > doc.page.height - 120) doc.addPage();
      const y = doc.y;
      doc.strokeColor('#111111').lineWidth(0.6).moveTo(54, y + 22).lineTo(300, y + 22).stroke();
      doc.font('Helvetica').fontSize(9).fillColor('#444444').text(`${s.name}, approving`, 54, y + 26); doc.fillColor('#111111'); doc.y = y + 50;
    }
  }, { footerNote: 'Template. Not legal advice. An attorney should review before use.' });
}

function buyoutPdf(company, r) {
  return build('Buyout estimate', company, (doc) => {
    heading(doc, company, `Buyout estimate: ${r.kind === 'death' ? 'death' : 'disability'}`, 'ESTIMATE ONLY. Not legal advice. The signed agreement controls.');
    const rows = [
      ['Fair market value entered', money(r.fmv_cents)], ['Ownership percentage', `${r.pct}%`], ['Ownership share of value', money(r.pro_rata_cents)],
      ['Minimum price', money(r.min_price_cents) + (r.min_applied ? '  (applies)' : '')], ['Buyout price', money(r.price_cents)],
      ...r.down_parts.map((p) => [p.label, money(p.cents)]),
      ['Promissory note', money(r.note_cents)], ['Interest rate (fixed)', `${r.rate_pct}%`],
      ['Standard term', `${r.standard_years} years`], ['Term used', `${r.term_years} years` + (r.extended_by_years ? `  (extended ${r.extended_by_years})` : '')],
      [`Payment (${r.frequency})`, money(r.payment_cents)], ['Annual payments', money(r.annual_payment_cents)], ['Annual payment cap', money(r.cap_cents)],
      ['Total interest', money(r.total_interest_cents)], ['Total paid', money(r.total_paid_cents)]
    ].map(([a, b]) => ({ a, b }));
    table(doc, [{ key: 'a', label: 'Item' }, { key: 'b', label: 'Amount', w: 160, align: 'right' }], rows);
    if (!r.cap_feasible) doc.font('Helvetica-Bold').fillColor('#a00000').text('No term up to 100 years keeps the annual payment under the cap.').fillColor('#111111').moveDown();
    if (r.annual.length) {
      doc.font('Helvetica-Bold').fontSize(11).text('Payments by year').moveDown(0.3);
      table(doc, [{ key: 'year', label: 'Year', w: 44 }, { key: 'payment', label: 'Paid', align: 'right' }, { key: 'interest', label: 'Interest', align: 'right' }, { key: 'principal', label: 'Principal', align: 'right' }, { key: 'balance', label: 'Balance', align: 'right' }],
        r.annual.map((a) => ({ year: a.year, payment: money(a.payment), interest: money(a.interest), principal: money(a.principal), balance: money(a.balance) })));
    }
  }, { footerNote: 'Estimate for reference only. Not legal advice.' });
}

function genericTablePdf(company, title, sub, cols, rows) {
  return build(title, company, (doc) => { heading(doc, company, title, sub); table(doc, cols, rows); });
}

module.exports = { capTablePdf, ledgerPdf, resolutionPdf, minutesPdf, buyoutPdf, genericTablePdf };
