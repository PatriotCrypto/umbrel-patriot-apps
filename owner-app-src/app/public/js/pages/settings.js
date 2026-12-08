import { get, post, put, api, saveBlob } from '../api.js';
import { h, pageHead, card, table, badge, modal, form, fail, toast, money, dtFmt, disclaimer, clear, confirmBox } from '../ui.js';
import { state, loadBase, rerender } from '../app.js';
import { holderDialog } from './register.js';

export default async function render(root) {
  await loadBase();
  const s = state.settings;
  root.append(pageHead('Settings', 'Everything specific to your company is entered here. None of it is stored in the app\'s code or in the public repository.'));

  // company
  const cf = form([{ name: 'company_name', label: 'Company name', required: true }, { name: 'timezone', label: 'Time zone', help: 'For example America/New_York. Used for today\'s date and the day counts.' }], s);
  root.append(card('Company', h('div', { class: 'stack' }, cf.el, h('div', {}, h('button', { class: 'btn primary', onclick: async () => { try { await put('/api/settings', cf.get()); toast('Saved'); await loadBase(); document.getElementById('brandName').textContent = state.settings.company_name; } catch (e) { fail(e); } } }, 'Save')))));

  // owners
  root.append(card('Owners', table([{ label: 'Name', key: 'name' }, { label: '', render: (x) => h('button', { class: 'btn sm', onclick: () => holderDialog(x) }, 'Rename') }], state.holders, { empty: 'No owners yet. Add each owner, then record their shares in the Share register.' }), [h('button', { class: 'btn sm primary', onclick: () => holderDialog() }, 'Add an owner')], true));

  // agreement terms
  const r = s.rules;
  const tf = form([
    { name: 'authorized_shares', label: 'Authorized shares (optional)', type: 'number', min: 1, step: 1, help: 'If set, the register refuses to go above it.' },
    { name: 'min_price_cents', label: 'Death buyout minimum price', type: 'money' }, { name: 'interest_rate_pct', label: 'Note interest rate (% a year, fixed)', type: 'number', step: 'any' },
    { name: 'standard_term_years', label: 'Standard note term (years)', type: 'number', step: 1 }, { name: 'payment_cap_multiple', label: 'Annual payment cap (times annual base salary)', type: 'number', step: 'any' },
    { name: 'disability_lump_months', label: 'Disability up-front lump sum (months of base salary)', type: 'number', step: 'any' },
    { name: 'cash_floor_cents', label: 'Petty cash minimum (alert below this)', type: 'money' }, { name: 'payroll_need_cents', label: 'One week of payroll', type: 'money', help: 'Update when payroll changes. The petty cash alert uses the higher of the minimum and one week of payroll.' },
    { name: 'draw_notice_hours', label: 'Emergency payroll draw: notice required (hours)', type: 'number', step: 'any' }, { name: 'draw_repayment_months', label: 'Emergency payroll draw: repayment period (months)', type: 'number', step: 1 },
    { name: 'insurance_review_months', label: 'Insurance policy review interval (months)', type: 'number', step: 1 }
  ], r);
  root.append(card('Agreement terms', h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Copy these from your signed shareholder agreement. They drive the calculator, the voting checks and the compliance trackers. Leave a field blank if it does not apply.'), tf.el,
    h('div', {}, h('button', { class: 'btn primary', onclick: async () => { try { await put('/api/settings', { rules: tf.get() }); toast('Saved'); await loadBase(); } catch (e) { fail(e); } } }, 'Save terms')), disclaimer())));

  // emergency fund goal
  const ef = (await get('/api/fund')).settings;
  const ff = form([{ name: 'monthly_expenses_cents', label: 'Monthly expenses to cover', type: 'money', wide: true }, { name: 'min_months', label: 'Minimum months', type: 'number', step: 'any', min: 0.5 }, { name: 'max_months', label: 'Target months', type: 'number', step: 'any', min: 0.5 },
    { name: 'bitcoin_enabled', label: 'Count part of the Bitcoin treasury toward the fund', type: 'checkbox' }, { name: 'bitcoin_pct', label: 'Percent of Bitcoin value to count', type: 'number', min: 0, max: 100, step: 1 },
    { name: 'loc_enabled', label: 'Count part of the unused line of credit toward the fund', type: 'checkbox' }, { name: 'loc_pct', label: 'Percent of available credit to count', type: 'number', min: 0, max: 100, step: 1 }], ef);
  root.append(card('Emergency fund goal', h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Three to six months of expenses is a common goal. Savings you record always count. Bitcoin and the line of credit count only if you turn them on, and only the percentage you choose.'), ff.el,
    h('div', {}, h('button', { class: 'btn primary', onclick: async () => { try { await put('/api/fund/settings', ff.get()); toast('Saved'); } catch (e) { fail(e); } } }, 'Save goal')))));

  // decision types
  root.append(card('Decision types', table([{ label: 'Name', key: 'name' }, { label: 'Unanimous', render: (c) => (c.unanimous ? badge('Yes', 'warn') : '') }, { label: 'Amount threshold', render: (c) => (c.amount_threshold_cents !== null ? money(c.amount_threshold_cents) : '') },
    { label: '', render: (c) => h('button', { class: 'btn sm', onclick: () => catDialog(c) }, 'Edit') }], s.categories), [h('button', { class: 'btn sm', onclick: () => catDialog() }, 'Add a type')], true));

  // deadlock template
  const steps = (s.deadlock_template || []).map((x) => ({ ...x }));
  const box = h('div', { class: 'stack' });
  const drawSteps = () => { clear(box); steps.forEach((st, i) => { const t = h('input', { value: st.title, placeholder: 'Step, for example Mediation' }), d = h('input', { type: 'number', min: 0, value: st.days, placeholder: 'Days' });
    t.oninput = () => { st.title = t.value; }; d.oninput = () => { st.days = Number(d.value || 0); };
    box.append(h('div', { class: 'row' }, h('div', { class: 'field' }, t), h('div', { class: 'field' }, d), h('span', { class: 'small muted' }, 'days after the previous step'), h('button', { class: 'btn sm danger', onclick: () => { steps.splice(i, 1); drawSteps(); } }, 'Remove'))); }); };
  drawSteps();
  root.append(card('Deadlock steps', h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'List the steps your agreement requires when the owners cannot agree. When you declare a deadlock these are added to the motion with due dates counted from the deadlock date.'), box,
    h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { steps.push({ title: '', days: 14 }); drawSteps(); } }, 'Add a step'), h('button', { class: 'btn primary sm', onclick: async () => { try { await put('/api/settings', { deadlock_template: steps.filter((x) => x.title.trim()) }); toast('Saved'); } catch (e) { fail(e); } } }, 'Save steps')))));

  // security
  root.append(card('Sign-in security', h('div', { class: 'stack' }, h('div', { class: 'row' }, h('span', {}, 'Two-factor code: '), s.totp ? badge('On', 'ok') : badge('Off', 'warn'),
    s.totp ? h('button', { class: 'btn sm', onclick: disableTotp }, 'Turn off') : h('button', { class: 'btn sm primary', onclick: enableTotp }, 'Turn on')),
  h('div', {}, h('button', { class: 'btn', onclick: passwordDialog }, 'Change password')),
  h('p', { class: 'small muted' }, 'The app is also behind your Umbrel login and reachable only over your private network. Sessions end after 2 idle hours.'))));

  // backups
  root.append(card('Backups', h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'A backup holds the whole database and every stored document, encrypted with a passphrase you choose. Without that passphrase it cannot be opened, and it cannot be recovered if you lose it.'),
    h('div', { class: 'row' }, h('span', {}, 'Last backup: ', s.last_backup_at ? dtFmt(s.last_backup_at) : 'never')),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: backupDialog }, 'Download an encrypted backup'), h('button', { class: 'btn', onclick: restoreDialog }, 'Restore from a backup')))));

  root.append(h('p', { class: 'small faint' }, `Minute Book ${s.version}. All data stays in this app's data folder on your Umbrel. The app makes no outside network calls. Document search: ${s.search_index ? 'full-text index' : 'basic'}.`));
}

function catDialog(c) {
  const f = form([{ name: 'name', label: 'Name', required: true }, { name: 'unanimous', label: 'Needs a unanimous vote regardless of amount', type: 'checkbox' }, { name: 'amount_threshold_cents', label: 'Becomes unanimous above this amount (optional)', type: 'money', help: 'For example the capital purchase limit.' }], c || {});
  modal({ title: c ? 'Edit decision type' : 'Add a decision type', body: f.el, actions: [{ label: 'Save', kind: 'primary', run: async (close) => { const v = f.get(); await (c ? put('/api/categories/' + c.id, v) : post('/api/categories', v)); close(); rerender(); } }] });
}

async function enableTotp() {
  const b = await post('/api/auth/totp/begin');
  const qr = h('div', { class: 'qr' }); qr.innerHTML = b.qr; // generated locally by the server from a fixed template; contains no stored data
  const f = form([{ name: 'code', label: 'Enter the 6-digit code it shows', required: true }]);
  modal({ title: 'Turn on two-factor sign-in', body: h('div', { class: 'stack' }, h('p', {}, 'Scan this with an authenticator app (any TOTP app works). If you cannot scan, type the key in by hand.'), qr, h('div', { class: 'mono' }, b.secret.match(/.{1,4}/g).join(' ')), f.el), actions: [{ label: 'Turn on', kind: 'primary', run: async (close) => { await post('/api/auth/totp/confirm', f.get()); close(); toast('Two-factor sign-in is on'); rerender(); } }] });
}
function disableTotp() {
  const f = form([{ name: 'password', label: 'Your password', type: 'password', required: true }]);
  modal({ title: 'Turn off two-factor sign-in', body: f.el, actions: [{ label: 'Turn off', kind: 'danger', run: async (close) => { await post('/api/auth/totp/disable', f.get()); close(); toast('Turned off'); rerender(); } }] });
}
function passwordDialog() {
  const f = form([{ name: 'current', label: 'Current password', type: 'password', required: true }, { name: 'next', label: 'New password (12+ characters)', type: 'password', required: true }, { name: 'again', label: 'Repeat the new password', type: 'password', required: true }]);
  modal({ title: 'Change password', body: f.el, actions: [{ label: 'Change', kind: 'primary', run: async (close) => { const v = f.get(); if (v.next !== v.again) throw new Error('The new passwords do not match.'); await post('/api/auth/password', v); close(); toast('Password changed'); } }] });
}
function backupDialog() {
  const f = form([{ name: 'passphrase', label: 'Backup passphrase (12+ characters)', type: 'password', required: true }, { name: 'again', label: 'Repeat the passphrase', type: 'password', required: true }]);
  modal({ title: 'Download an encrypted backup', body: h('div', { class: 'stack' }, h('p', { class: 'muted' }, 'Write the passphrase down and keep it somewhere safe and separate from the backup file. Store the file off this server too (for example on another computer).'), f.el), actions: [{ label: 'Create backup', kind: 'primary', run: async (close) => {
    const v = f.get(); if (v.passphrase !== v.again) throw new Error('The passphrases do not match.');
    const res = await api('POST', '/api/backup', { passphrase: v.passphrase }, { raw: true }); await saveBlob(res, 'owner-app-backup.ownbak'); close(); toast('Backup downloaded'); rerender(); } }] });
}
function restoreDialog() {
  const file = h('input', { type: 'file', accept: '.ownbak' });
  const f = form([{ name: 'passphrase', label: 'Backup passphrase', type: 'password', required: true }, { name: 'password', label: 'Your sign-in password', type: 'password', required: true }]);
  modal({ title: 'Restore from a backup', body: h('div', { class: 'stack' }, h('div', { class: 'alert warn' }, h('div', { class: 't' }, 'This replaces everything in the app with the contents of the backup, including the password and two-factor settings. The current data is kept in a safety folder on the server.')), h('div', { class: 'field' }, h('label', {}, 'Backup file *'), file), f.el), actions: [{ label: 'Restore', kind: 'danger', run: async (close) => {
    if (!file.files[0]) throw new Error('Choose the backup file.'); const v = f.get();
    if (!(await confirmBox('Replace all current data?', 'This cannot be undone from inside the app.', 'Replace everything', true))) return;
    await api('POST', '/api/restore', file.files[0], { headers: { 'X-Backup-Passphrase': v.passphrase, 'X-Confirm-Password': v.password } });
    close(); toast('Verified. The app is restarting. Reload in a few seconds.'); setTimeout(() => location.reload(), 6000); } }] });
}
