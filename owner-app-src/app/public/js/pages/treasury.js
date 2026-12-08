import { get, post, put, api, openBlobPdf } from '../api.js';
import { h, pageHead, card, table, badge, modal, form, fail, toast, money, dateFmt, dtFmt, today, disclaimer, stat, num, confirmBox, clear } from '../ui.js';
import { rerender } from '../app.js';

const btc = (sat) => (sat / 1e8).toFixed(8).replace(/0+$/, '').replace(/\.$/, '.0');
const WTYPES = [['single', 'Single-signature'], ['multisig', 'Multisig'], ['custodial', 'Custodial / exchange'], ['other', 'Other']];
const WLABEL = Object.fromEntries(WTYPES);

export default async function render(root) {
  const o = await get('/api/treasury');
  root.append(pageHead('Bitcoin treasury', 'Records of the wallets, hardware devices and where the backups are kept, plus balances read from your own Mempool. Nothing here holds or moves any bitcoin.',
    h('button', { class: 'btn', onclick: () => openBlobPdf('GET', '/api/treasury.pdf').catch(fail) }, 'Recovery sheet PDF'),
    h('button', { class: 'btn primary', onclick: () => walletDialog() }, 'Add a wallet')));
  root.append(h('div', { class: 'warnbox' }, h('b', {}, 'Never type seed words, passphrases, PINs or private keys into this app. '), 'It only records where they are kept (for example, "steel plate in the office safe, top shelf"). If a field looks like it contains a secret, the app refuses to save it.'));

  const last = o.mempool.last;
  const refreshBtn = h('button', { class: 'btn primary', onclick: async () => {
    refreshBtn.disabled = true; refreshBtn.textContent = 'Refreshing…';
    try { const r = await post('/api/treasury/refresh'); toast(`Updated ${r.ok} address${r.ok === 1 ? '' : 'es'}` + (r.failed ? `, ${r.failed} failed` : '')); rerender(); } catch (e) { fail(e); refreshBtn.disabled = false; refreshBtn.textContent = 'Refresh balances'; }
  } }, 'Refresh balances');
  root.append(h('div', { class: 'grid g4' },
    stat('Total tracked', btc(o.total_sat) + ' BTC', `${num(o.total_sat)} sats`),
    stat('Value', o.value_cents === null ? 'No price yet' : money(o.value_cents), o.price ? `at ${money(o.price.cents)} (${o.price.source})` : 'refresh, or enter a price below'),
    stat('Wallets', String(o.wallets.filter((w) => w.status !== 'retired').length), `${o.wallets.filter((w) => w.status === 'retired').length} retired`),
    stat('Backup checks due', String(o.due_checks.length), o.due_checks.length ? o.due_checks.slice(0, 2).map((d) => d.wallet).join(', ') : 'all up to date', o.due_checks.length ? 'bad' : '')));

  const cf = form([{ name: 'mempool_url', label: 'Your Mempool app address', placeholder: 'http://umbrel.local:3006', help: o.mempool.url ? 'Currently using ' + o.mempool.url : 'Not found yet. On Umbrel this is normally filled in for you. Enter it by hand if not.' }, { name: 'manual_price_usd', label: 'Bitcoin price in dollars (used when Mempool has none)', type: 'number', step: 'any' }], { mempool_url: o.mempool.saved || '', manual_price_usd: o.price ? o.price.cents / 100 : '' });
  root.append(card('Balances from your Mempool', h('div', { class: 'stack' },
    h('div', { class: 'row' }, refreshBtn, h('span', { class: 'small muted' }, last ? `Last refreshed ${dtFmt(last.at)}. Block ${num(last.tip)}.` + (last.failed ? ` ${last.failed} failed.` : '') : 'Not refreshed yet.')),
    cf.el,
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: async () => { try { const v = cf.get(); const r = await post('/api/treasury/test', { mempool_url: v.mempool_url }); toast('Connected. Latest block ' + num(r.tip)); } catch (e) { fail(e); } } }, 'Test connection'),
      h('button', { class: 'btn', onclick: async () => { try { await put('/api/treasury/connection', cf.get()); toast('Saved'); rerender(); } catch (e) { fail(e); } } }, 'Save')),
    h('p', { class: 'small muted' }, 'Balances are read only from this server on your own network. Minute Book never contacts any outside service. Only individual public addresses are tracked, never extended public keys.'))));

  if (!o.wallets.length) root.append(h('div', { class: 'empty' }, 'No wallets recorded yet. Add one to start documenting the treasury.'));
  for (const w of o.wallets) root.append(walletCard(w, o));
  root.append(disclaimer('A record-keeping tool, not legal, tax or security advice. Have a qualified person review your custody and recovery plan.'));
}

function walletCard(w, o) {
  const sub = [WLABEL[w.wallet_type], w.wallet_type === 'multisig' ? `${w.threshold} of ${w.total_keys}` : null, w.script_type].filter(Boolean).join(' · ');
  const itemLabel = o.item_types;
  const body = h('div', { class: 'stack' },
    h('div', { class: 'row' }, badge(w.status, w.status === 'active' ? 'ok' : w.status === 'retired' ? '' : 'info'), h('span', { class: 'muted' }, sub), h('b', {}, w.balance_sat ? btc(w.balance_sat) + ' BTC' : ''), w.unconfirmed_sat ? badge(`${w.unconfirmed_sat > 0 ? '+' : ''}${num(w.unconfirmed_sat)} sats pending`, 'warn') : null),
    w.purpose ? h('div', { class: 'muted' }, w.purpose) : null,
    w.software || w.descriptor_location ? h('div', { class: 'small muted' }, [w.software ? 'Software: ' + w.software : null, w.descriptor_location ? 'Wallet file / descriptor kept: ' + w.descriptor_location : null].filter(Boolean).join(' · ')) : null,
    h('h3', {}, 'Hardware devices'), h('div', {}, h('button', { class: 'btn sm', onclick: () => deviceDialog(w) }, 'Add a device')),
    table([{ label: 'Device', render: (d) => h('div', {}, h('b', {}, d.label), h('div', { class: 'small muted' }, [d.model, d.firmware ? 'firmware ' + d.firmware : null].filter(Boolean).join(' · '))) },
      { label: 'Key fingerprint', render: (d) => (d.fingerprint ? h('span', { class: 'mono' }, d.fingerprint) : '') }, { label: 'Held by', render: (d) => d.custodian || '' }, { label: 'Kept at', render: (d) => d.location || '' }, { label: 'Status', render: (d) => badge(d.status, d.status === 'active' ? 'ok' : '') },
      { label: '', render: (d) => h('button', { class: 'btn sm', onclick: () => deviceDialog(w, d) }, 'Edit') }], w.devices, { empty: 'No devices recorded.' }),
    h('h3', {}, 'Where backups and credentials are kept'), h('div', {}, h('button', { class: 'btn sm', onclick: () => secretDialog(w, o) }, 'Record a location')),
    table([{ label: 'Item', render: (s) => h('div', {}, h('b', {}, itemLabel[s.item_type]), h('div', { class: 'small muted' }, s.description)) },
      { label: 'Kept at', render: (s) => s.storage_location }, { label: 'Who can get it', render: (s) => s.custodian || '' },
      { label: 'Last checked', render: (s) => (s.last_verified ? dateFmt(s.last_verified) : badge('Never', 'warn')) },
      { label: 'Next check', render: (s) => (s.next_check ? (s.next_check <= today() ? badge('Due ' + dateFmt(s.next_check), 'bad') : dateFmt(s.next_check)) : '') },
      { label: '', render: (s) => h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: async () => { try { await post(`/api/treasury/secrets/${s.id}/verified`, {}); toast('Marked checked today'); rerender(); } catch (e) { fail(e); } } }, 'Checked today'), h('button', { class: 'btn sm', onclick: () => secretDialog(w, o, s) }, 'Edit')) }], w.secrets, { empty: 'Nothing recorded. Add where the seed backup, passphrase and PIN are kept.' }),
    h('h3', {}, 'Recovery tests'), h('div', {}, h('button', { class: 'btn sm', onclick: () => drillDialog(w) }, 'Record a test')),
    table([{ label: 'Date', render: (d) => dateFmt(d.drill_date) }, { label: 'Result', render: (d) => badge(d.result, d.result === 'passed' ? 'ok' : d.result === 'partial' ? 'warn' : 'bad') }, { label: 'By', render: (d) => d.performed_by || '' }, { label: 'Notes', render: (d) => d.notes || '' }], w.drills, { empty: 'No recovery tests yet. Practising a restore is the best proof a backup works.' }),
    h('h3', {}, 'Tracked addresses'), h('div', {}, h('button', { class: 'btn sm', onclick: () => addrDialog(w) }, 'Add addresses')),
    table([{ label: 'Address', render: (a) => h('span', { class: 'mono small' }, a.address.length > 26 ? a.address.slice(0, 12) + '…' + a.address.slice(-10) : a.address) }, { label: 'Label', render: (a) => a.label || '' },
      { label: 'Balance', right: true, render: (a) => (a.checked_at && !a.error ? btc(a.balance_sat || 0) : '-') }, { label: 'Transactions', right: true, render: (a) => (a.checked_at && !a.error ? num(a.tx_count) : '-') },
      { label: 'Checked', render: (a) => (a.error ? badge('Failed', 'bad') : a.checked_at ? dtFmt(a.checked_at) : badge('Not yet', 'warn')) },
      { label: '', render: (a) => h('button', { class: 'btn sm danger', onclick: async () => { if (await confirmBox('Stop tracking this address?', 'The wallet record stays. Only the tracking is removed.', 'Remove', true)) { try { await api('DELETE', '/api/treasury/addresses/' + a.id); rerender(); } catch (e) { fail(e); } } } }, 'Remove') }], w.addresses, { empty: 'No addresses tracked. Add receive addresses to see balances here.' }));
  return card(w.name, body, [h('button', { class: 'btn sm', onclick: () => walletDialog(w) }, 'Edit wallet')]);
}

function walletDialog(w) {
  const f = form([{ name: 'name', label: 'Name', required: true }, { name: 'wallet_type', label: 'Type', type: 'select', options: WTYPES }, { name: 'threshold', label: 'Multisig: signatures needed', type: 'number', min: 1, step: 1 }, { name: 'total_keys', label: 'Multisig: total keys', type: 'number', min: 1, step: 1 },
    { name: 'script_type', label: 'Address type', placeholder: 'Native SegWit, Taproot…' }, { name: 'status', label: 'Status', type: 'select', options: [['planned', 'Planned'], ['active', 'Active'], ['retired', 'Retired']] }, { name: 'software', label: 'Coordinator software', placeholder: 'Sparrow, Nunchuk, Specter…' },
    { name: 'purpose', label: 'Purpose', wide: true }, { name: 'descriptor_location', label: 'Where the wallet file / descriptor backup is kept', wide: true }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 3 }], w || { status: 'active', wallet_type: 'single' });
  modal({ title: w ? 'Edit wallet' : 'Add a wallet', wide: true, body: f.el, actions: [
    ...(w ? [{ label: 'Delete', kind: 'danger', run: async (c) => { if (!(await confirmBox('Delete this wallet record?', 'Only possible if it has no devices, locations or addresses.', 'Delete', true))) return; await api('DELETE', '/api/treasury/wallets/' + w.id); c(); rerender(); } }] : []),
    { label: 'Save', kind: 'primary', run: async (c) => { const v = f.get(); await (w ? put('/api/treasury/wallets/' + w.id, v) : post('/api/treasury/wallets', v)); c(); rerender(); } }] });
}
function deviceDialog(w, d) {
  const f = form([{ name: 'label', label: 'Device name', required: true }, { name: 'model', label: 'Make and model' }, { name: 'firmware', label: 'Firmware version' }, { name: 'fingerprint', label: 'Key fingerprint (8 characters, optional)', help: 'This is public, not a secret.' },
    { name: 'custodian', label: 'Held by' }, { name: 'location', label: 'Kept at' }, { name: 'purchased_date', label: 'Purchased', type: 'date' }, { name: 'status', label: 'Status', type: 'select', options: [['active', 'Active'], ['spare', 'Spare'], ['retired', 'Retired']] }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 2 }], d || { status: 'active' });
  modal({ title: d ? 'Edit device' : 'Add a device', wide: true, body: f.el, actions: [
    ...(d ? [{ label: 'Remove', kind: 'danger', run: async (c) => { await api('DELETE', '/api/treasury/devices/' + d.id); c(); rerender(); } }] : []),
    { label: 'Save', kind: 'primary', run: async (c) => { const v = f.get(); await (d ? put('/api/treasury/devices/' + d.id, v) : post(`/api/treasury/wallets/${w.id}/devices`, v)); c(); rerender(); } }] });
}
function secretDialog(w, o, s) {
  const f = form([{ name: 'item_type', label: 'What is it', type: 'select', options: Object.entries(o.item_types) }, { name: 'device_id', label: 'Related device (optional)', type: 'select', options: [['', 'None'], ...w.devices.map((d) => [d.id, d.label])] },
    { name: 'description', label: 'Description', required: true, wide: true, placeholder: 'For example: Key 1 seed backup, steel plate' }, { name: 'storage_location', label: 'Where it is kept', required: true, wide: true, placeholder: 'For example: Fireproof safe, main office, top shelf' },
    { name: 'custodian', label: 'Who can get to it' }, { name: 'access_notes', label: 'How to get to it (no codes or combinations)', type: 'textarea', rows: 2 }, { name: 'last_verified', label: 'Last checked in person', type: 'date' }, { name: 'next_check', label: 'Next check due', type: 'date' }], s || { item_type: 'seed_phrase' });
  modal({ title: s ? 'Edit location' : 'Record a location', wide: true, body: h('div', { class: 'stack' }, h('div', { class: 'warnbox' }, 'Describe the place, never the secret. Do not type seed words, a passphrase, a PIN, or a safe combination.'), f.el), actions: [
    ...(s ? [{ label: 'Remove', kind: 'danger', run: async (c) => { await api('DELETE', '/api/treasury/secrets/' + s.id); c(); rerender(); } }] : []),
    { label: 'Save', kind: 'primary', run: async (c) => { const v = f.get(); v.device_id = v.device_id ? Number(v.device_id) : null; await (s ? put('/api/treasury/secrets/' + s.id, v) : post(`/api/treasury/wallets/${w.id}/secrets`, v)); c(); rerender(); } }] });
}
function drillDialog(w) {
  const f = form([{ name: 'drill_date', label: 'Date', type: 'date', value: today(), required: true }, { name: 'result', label: 'Result', type: 'select', options: [['passed', 'Passed'], ['partial', 'Partly worked'], ['failed', 'Failed']] }, { name: 'performed_by', label: 'Done by' }, { name: 'notes', label: 'Notes', type: 'textarea', rows: 3 }]);
  modal({ title: 'Record a recovery test', body: f.el, actions: [{ label: 'Save', kind: 'primary', run: async (c) => { await post(`/api/treasury/wallets/${w.id}/drills`, f.get()); c(); rerender(); } }] });
}
function addrDialog(w) {
  const f = form([{ name: 'addresses', label: 'Bitcoin addresses (one per line)', type: 'textarea', rows: 5, required: true, wide: true }, { name: 'label', label: 'Label (optional)' }]);
  modal({ title: 'Track addresses', wide: true, body: h('div', { class: 'stack' }, f.el, h('p', { class: 'small muted' }, 'Public receive addresses only. Extended public keys and private keys are refused.')), actions: [{ label: 'Add', kind: 'primary', run: async (c) => { const r = await post(`/api/treasury/wallets/${w.id}/addresses`, f.get()); c(); toast(`Added ${r.added}` + (r.skipped ? `, ${r.skipped} already tracked` : '')); rerender(); } }] });
}
