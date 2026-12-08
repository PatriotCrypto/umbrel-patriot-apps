import { get, post, download, openBlobPdf } from '../api.js';
import { h, pageHead, card, table, badge, seg, modal, form, fail, toast, money, num, pct, dateFmt, today, disclaimer, alertBox, clear } from '../ui.js';
import { state, loadBase, rerender } from '../app.js';

let tab = 'cap';
export default async function render(root) {
  const [holders, txns] = await Promise.all([get('/api/holders'), get('/api/ledger/txns')]);
  const docs = await get('/api/documents');
  const body = h('div', { class: 'stack' });
  const draw = async () => {
    clear(body);
    if (tab === 'cap') await capView(body, holders);
    if (tab === 'txns') txnView(body, holders, txns, docs);
    if (tab === 'holders') holderView(body, holders);
  };
  root.append(pageHead('Share register', 'The stock ledger for the company. Every change is a dated transaction tied to the document that authorized it.',
    h('button', { class: 'btn primary', onclick: () => txnDialog(holders, docs) }, 'Record a transaction')),
  seg([['cap', 'Cap table'], ['txns', 'History'], ['holders', 'Holders']], tab, (k) => { tab = k; draw(); }), body);
  await draw();
}

async function capView(body, holders) {
  const asOf = h('input', { type: 'date', value: today() });
  const out = h('div', { class: 'stack' });
  const load = async () => {
    const cap = await get('/api/ledger/cap?asOf=' + asOf.value);
    clear(out);
    out.append(h('div', { class: 'grid g3' },
      h('div', { class: 'card stat' }, h('div', { class: 'k' }, 'Outstanding shares'), h('div', { class: 'v num' }, num(cap.outstanding)), h('div', { class: 's' }, 'as of ' + dateFmt(cap.asOf))),
      h('div', { class: 'card stat' }, h('div', { class: 'k' }, 'Authorized'), h('div', { class: 'v num' }, cap.authorized ? num(cap.authorized) : 'Not set'), h('div', { class: 's' }, cap.authorized ? `${num(cap.authorized - cap.outstanding)} unissued` : 'Set it in Settings to enforce a limit')),
      h('div', { class: 'card stat' }, h('div', { class: 'k' }, 'Holders'), h('div', { class: 'v num' }, String(cap.rows.length)))),
    card('', table([
      { label: 'Holder', render: (r) => h('b', {}, r.name) }, { label: 'Shares', right: true, render: (r) => num(r.shares) },
      { label: 'Ownership', right: true, render: (r) => pct(r.pct) },
      { label: '', render: (r) => { const b = h('div', { class: 'bar' }, h('i')); b.firstChild.style.width = Math.min(100, r.pct) + '%'; return b; } }
    ], cap.rows, { empty: 'No shares recorded for this date. Record the first issuance to begin.' }), [], true));
  };
  asOf.addEventListener('change', () => load().catch(fail));
  body.append(h('div', { class: 'row between' }, h('div', { class: 'row' }, h('div', { class: 'field' }, h('label', {}, 'View as of'), asOf)),
    h('div', { class: 'row' },
      h('button', { class: 'btn', onclick: () => download('GET', '/api/ledger/export/cap.csv?asOf=' + asOf.value, undefined, 'cap-table.csv').catch(fail) }, 'Export CSV'),
      h('button', { class: 'btn', onclick: () => openBlobPdf('GET', '/api/ledger/export/cap.pdf?asOf=' + asOf.value).catch(fail) }, 'Export PDF'))), out, disclaimer());
  await load();
}

function txnView(body, holders, txns, docs) {
  const typeLabel = { issuance: 'Issuance', transfer: 'Transfer', redemption: 'Redemption', restatement: 'Restatement', void: 'Void entry' };
  body.append(h('div', { class: 'row end' },
    h('button', { class: 'btn', onclick: () => download('GET', '/api/ledger/export/txns.csv', undefined, 'share-transactions.csv').catch(fail) }, 'Export CSV'),
    h('button', { class: 'btn', onclick: () => openBlobPdf('GET', '/api/ledger/export/txns.pdf').catch(fail) }, 'Export PDF')),
  card('', table([
    { label: 'Date', render: (t) => dateFmt(t.txn_date) }, { label: 'Type', render: (t) => badge(typeLabel[t.type], t.type === 'void' ? 'warn' : 'info') },
    { label: 'Details', render: (t) => h('div', {}, t.description, t.certificate_no ? h('div', { class: 'small muted' }, 'Certificate ' + t.certificate_no) : null, t.type !== 'void' && t.notes ? h('div', { class: 'small muted' }, t.notes) : null) },
    { label: 'Authorizing document', render: (t) => (t.type === 'void' ? '' : t.document_id ? h('a', { href: `/api/documents/${t.document_id}/file`, target: '_blank' }, t.document_title) : badge('None linked', 'warn')) },
    { label: '', render: (t) => (t.type === 'void' || t.voided ? (t.voided ? badge('Voided', 'bad') : '') : h('button', { class: 'btn sm', onclick: () => voidDialog(t) }, 'Void')) }
  ], txns, { empty: 'No transactions yet.', rowClass: (t) => (t.voided ? 'voided' : '') }), [], true), disclaimer('Entries are never edited or deleted. A mistake is corrected by voiding the entry (the original stays visible) and recording the right one.'));
}

function holderView(body, holders) {
  body.append(card('Holders', table([{ label: 'Name', key: 'name' }, { label: 'Shares now', right: true, render: (h2) => num(h2.shares) }, { label: 'Ownership', right: true, render: (h2) => pct(h2.pct) },
    { label: '', render: (hd) => h('button', { class: 'btn sm', onclick: () => holderDialog(hd) }, 'Rename') }], holders, { empty: 'No holders yet.' }),
    [h('button', { class: 'btn primary sm', onclick: () => holderDialog() }, 'Add holder')], true));
}

export function holderDialog(hd) {
  const f = form([{ name: 'name', label: 'Name as shown on records', required: true }, { name: 'notes', label: 'Notes (optional)', type: 'textarea', rows: 2 }], hd || {});
  modal({ title: hd ? 'Rename holder' : 'Add holder', body: f.el, actions: [{ label: 'Save', kind: 'primary', run: async (close) => {
    const v = f.get(); await (hd ? fetchPut(`/api/holders/${hd.id}`, v) : post('/api/holders', v)); close(); await loadBase(); rerender(); toast('Saved'); } }] });
}
const fetchPut = (u, b) => import('../api.js').then((m) => m.put(u, b));

function txnDialog(holders, docs) {
  if (!holders.length) { holderDialog(); return; }
  const hopt = [['', 'Choose…'], ...holders.map((x) => [x.id, x.name])];
  const dopt = [['', 'None yet'], ...docs.map((d) => [d.id, `${d.title} (v${d.version}, ${d.status})`])];
  const typeSel = form([{ name: 'type', label: 'What happened', type: 'select', options: [['issuance', 'New shares issued'], ['transfer', 'Shares transferred between holders'], ['redemption', 'Shares redeemed by the company'], ['restatement', 'Restatement (set every holding)']] }]);
  const area = h('div', {});
  let f; let lines = [];
  const build = () => {
    clear(area); const t = typeSel.get().type;
    const common = [{ name: 'txn_date', label: 'Effective date', type: 'date', required: true, value: today() }];
    const tail = [{ name: 'certificate_no', label: 'Certificate number (optional)' }, { name: 'price_cents', label: 'Price per share (optional)', type: 'money' },
      { name: 'document_id', label: 'Authorizing document', type: 'select', options: dopt, help: 'Link the signed agreement. You can upload it first in the Document vault.' }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 }];
    if (t === 'issuance') f = form([...common, { name: 'to_holder_id', label: 'Issued to', type: 'select', options: hopt, required: true }, { name: 'shares', label: 'Shares', type: 'number', required: true, min: 1, step: 1 }, ...tail]);
    if (t === 'redemption') f = form([...common, { name: 'from_holder_id', label: 'Redeemed from', type: 'select', options: hopt, required: true }, { name: 'shares', label: 'Shares', type: 'number', required: true, min: 1, step: 1 }, ...tail]);
    if (t === 'transfer') f = form([...common, { name: 'from_holder_id', label: 'From', type: 'select', options: hopt, required: true }, { name: 'to_holder_id', label: 'To', type: 'select', options: hopt, required: true }, { name: 'shares', label: 'Shares', type: 'number', required: true, min: 1, step: 1 }, ...tail]);
    if (t === 'restatement') {
      f = form([...common, ...tail]);
      lines = holders.map((x) => ({ holder: x, input: h('input', { type: 'number', min: 0, step: 1, value: String(x.shares) }) }));
      area.append(h('div', { class: 'field' }, h('label', {}, 'Shares each holder will have after this date'), ...lines.map((l) => h('div', { class: 'row between' }, h('span', {}, l.holder.name), h('div', { style: '' }, l.input)))));
    }
    area.prepend(f.el);
  };
  typeSel.inputs.type.input.addEventListener('change', build); build();
  modal({ title: 'Record a share transaction', wide: true, body: h('div', { class: 'stack' }, typeSel.el, area, disclaimer('The signed document is the legal record. This ledger only mirrors it.')), actions: [{ label: 'Save transaction', kind: 'primary', run: async (close) => {
    const v = f.get(); v.type = typeSel.get().type;
    if (v.type === 'restatement') v.lines = lines.map((l) => ({ holder_id: l.holder.id, shares: Number(l.input.value || 0) }));
    const r = await post('/api/ledger/txns', v); close(); toast(r.warning || 'Transaction recorded'); rerender();
  } }] });
}

function voidDialog(t) {
  const f = form([{ name: 'reason', label: 'Why is this entry being voided?', type: 'textarea', required: true, rows: 3 }, { name: 'txn_date', label: 'Date of the correction', type: 'date', value: today() }]);
  modal({ title: `Void entry from ${dateFmt(t.txn_date)}`, body: h('div', { class: 'stack' }, h('p', {}, t.description), f.el), actions: [{ label: 'Void this entry', kind: 'danger', run: async (close) => { await post(`/api/ledger/txns/${t.id}/void`, f.get()); close(); toast('Voided. The original stays in the history.'); rerender(); } }] });
}
