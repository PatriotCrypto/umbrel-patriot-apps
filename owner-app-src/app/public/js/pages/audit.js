import { get, download } from '../api.js';
import { h, pageHead, card, table, badge, dtFmt, fail, disclaimer, clear, alertBox } from '../ui.js';

let page = 0, entity = '', q = '';
const AREAS = [['', 'All areas'], ['ledger', 'Share register'], ['document', 'Documents'], ['amendment', 'Amendments'], ['resolution', 'Consents'], ['meeting', 'Meetings'], ['motion', 'Votes'], ['reminder', 'Reminders'], ['cash', 'Petty cash'], ['draw', 'Payroll draws'], ['loc', 'Line of credit'], ['loc_draw', 'LOC withdrawals'], ['loc_payment', 'LOC payments'], ['treasury', 'Bitcoin treasury'], ['fund', 'Emergency fund'], ['settings', 'Settings'], ['system', 'System']];
const SIZE = 50;

export default async function render(root) {
  const list = h('div', {}); const status = h('div', {});
  const load = async () => {
    const d = await get(`/api/audit?limit=${SIZE}&offset=${page * SIZE}` + (entity ? '&entity=' + entity : '') + (q ? '&q=' + encodeURIComponent(q) : ''));
    clear(list);
    list.append(card('', table([
      { label: 'When', render: (r) => dtFmt(r.ts) }, { label: 'Area', render: (r) => badge(r.entity) }, { label: 'What happened', render: (r) => h('div', {}, r.summary, r.detail ? h('details', { class: 'small muted' }, h('summary', {}, 'Details'), h('pre', { class: 'mono' }, JSON.stringify(JSON.parse(r.detail), null, 2))) : null) }, { label: '#', render: (r) => h('span', { class: 'faint' }, r.id) }
    ], d.rows, { empty: 'No entries.' }), [h('span', { class: 'small muted' }, `${d.total} entries`),
      h('button', { class: 'btn sm', disabled: page === 0, onclick: () => { page--; load(); } }, 'Newer'), h('button', { class: 'btn sm', disabled: (page + 1) * SIZE >= d.total, onclick: () => { page++; load(); } }, 'Older')], true));
  };
  const sel = h('select', {}, AREAS.map(([v, l]) => h('option', { value: v, selected: v === entity }, l))); sel.onchange = () => { entity = sel.value; page = 0; load().catch(fail); };
  const search = h('input', { type: 'search', placeholder: 'Search the log', value: q }); let t; search.oninput = () => { clearTimeout(t); t = setTimeout(() => { q = search.value; page = 0; load().catch(fail); }, 250); };
  const verify = async () => { const r = await get('/api/audit/verify'); clear(status); status.append(r.ok ? h('div', { class: 'alert ok' }, h('div', { class: 't' }, `The chain of ${r.entries} entries checks out. No entry has been changed or removed.`)) : h('div', { class: 'alert bad' }, h('div', { class: 't' }, `Entry ${r.brokenAt} does not match its checksum. The log has been tampered with or damaged. Restore from a backup and investigate.`))); };
  root.append(pageHead('Audit log', 'Every change, with its date. Entries can only be added, never edited or removed. Each one is chained to the one before it.',
    h('button', { class: 'btn', onclick: verify }, 'Verify the chain'), h('button', { class: 'btn', onclick: () => download('GET', '/api/audit/export.csv', undefined, 'audit-log.csv').catch(fail) }, 'Export CSV')),
  status, h('div', { class: 'row' }, h('div', { class: 'field fit' }, sel), h('div', { class: 'field grow' }, search)), list, disclaimer('The audit log records what was entered in this app. It does not replace the signed documents.'));
  await load();
}
