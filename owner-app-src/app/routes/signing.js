'use strict';
const db = require('../lib/db');
const signing = require('../lib/signing');
const { HttpError, optId, bad } = require('../lib/util');

module.exports = function register(route) {
  route('GET', '/api/signatures/:entity/:id', (c) => signing.status(c.params.entity, Number(c.params.id)));
  route('POST', '/api/signatures/:entity/:id/sign', async (c) => {
    const b = await c.json();
    const hid = optId(b.holder_id);
    if (!hid) throw bad('Choose who is signing.');
    return signing.sign(c.params.entity, Number(c.params.id), hid, b);
  });
  // Retry creating the signed PDF if it failed after the last signature went in.
  route('POST', '/api/signatures/:entity/:id/finalize', async (c) => {
    await signing.finalize(c.params.entity, Number(c.params.id));
    return signing.status(c.params.entity, Number(c.params.id));
  });
  route('GET', '/api/signature-image/:id', (c) => {
    const s = db.get('SELECT image FROM signatures WHERE id=?', Number(c.params.id));
    if (!s || !s.image) throw new HttpError(404, 'Not found.');
    c.res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': s.image.length, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
    c.res.end(Buffer.from(s.image));
  });
};
