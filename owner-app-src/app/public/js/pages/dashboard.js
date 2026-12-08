import { get } from '../api.js';
import { h, pageHead, card, stat, table, badge, alertBox, money, num, pct, dateFmt, dtFmt, disclaimer } from '../ui.js';
import { companyName } from '../app.js';

export default async function render(root) {
  const d = await get('/api/dashboard');
  root.append(pageHead('Overview', companyName() + (d.today ? ' · ' + dateFmt(d.today) : '')));

  const alerts = [];
  if (!d.holders) alerts.push(['info', h('span', {}, 'Start in ', h('a', { href: '#/settings' }, 'Settings'), ' and add the owners, then record the share issuances in the ', h('a', { href: '#/register' }, 'Share register'), '.')]);
  if (d.rulesMissing) alerts.push(['info', h('span', {}, `${d.rulesMissing} agreement term${d.rulesMissing === 1 ? ' is' : 's are'} not entered yet. The calculator and the trackers need them. `, h('a', { href: '#/settings' }, 'Enter them in Settings.'))]);
  if (d.cash.state === 'low') alerts.push(['bad', h('span', {}, `Cash on hand is ${money(d.cash.amount_cents)} (as of ${dateFmt(d.cash.as_of)}), ${d.cash.reasons.join(' and ')}. `, h('a', { href: '#/compliance' }, 'Open cash tracker'))]);
  if (d.cash.state === 'none') alerts.push(['info', h('span', {}, 'No cash balance recorded yet. ', h('a', { href: '#/compliance' }, 'Add one.'))]);
  for (const x of d.disability) if (x.exceeded) alerts.push(['bad', `${x.name} has passed ${x.trigger_days} consecutive days of disability (${x.days} days counted). The buyout trigger has been reached.`]);
    else if (x.ongoing && x.days_until_trigger !== null && x.days_until_trigger <= 30) alerts.push(['warn', `${x.name} is at ${x.days} days of disability. The trigger is ${x.days_until_trigger} day(s) away.`]);
  for (const r of d.reminders) if (r.days !== null && r.days < 0) alerts.push(['bad', h('span', {}, `Overdue: ${r.title} (was due ${dateFmt(r.due_date)}). `, h('a', { href: '#/compliance' }, 'Open'))]);
  for (const s of d.steps) if (s.due_date && s.due_date < d.today) alerts.push(['bad', `Deadlock step overdue on "${s.motion_title}": ${s.title} (due ${dateFmt(s.due_date)})`]);
  for (const x of d.draws) if (x.state === 'overdue') alerts.push(['bad', `An emergency payroll draw of ${money(x.amount_cents)} is past its repayment date.`]);
  if (!d.last_backup_at) alerts.push(['warn', h('span', {}, 'No backup downloaded yet. ', h('a', { href: '#/settings' }, 'Make an encrypted backup.'))]);
  else if ((Date.now() - new Date(d.last_backup_at)) / 86400000 > 45) alerts.push(['warn', h('span', {}, `Your last backup was ${dtFmt(d.last_backup_at)}. `, h('a', { href: '#/settings' }, 'Make a new one.'))]);
  if (alerts.length) root.append(h('div', { class: 'stack' }, alerts.map(([k, c]) => h('div', { class: 'alert ' + k }, h('div', { class: 't' }, c)))));

  root.append(h('div', { class: 'grid g4' },
    stat('Shares outstanding', num(d.cap.outstanding), d.cap.authorized ? `${num(d.cap.authorized)} authorized` : ''),
    stat('Owners', String(d.cap.rows.length), d.cap.rows.map((r) => `${r.name} ${pct(r.pct)}`).join(' · ')),
    stat('Cash on hand', d.cash.amount_cents !== undefined ? money(d.cash.amount_cents) : '-', d.cash.as_of ? 'as of ' + dateFmt(d.cash.as_of) : 'not recorded', d.cash.state === 'low' ? 'bad' : ''),
    stat('Documents', String(d.docs), `${d.audit} audit entries`)));

  const up = d.reminders.filter((r) => r.days === null || r.days <= 120);
  root.append(h('div', { class: 'grid g2' },
    card('Coming up', table([
      { label: 'Item', render: (r) => r.title },
      { label: 'Due', cls: 'nw', render: (r) => (r.due_date ? dateFmt(r.due_date) : badge('No date set', 'warn')) },
      { label: '', render: (r) => (r.days === null ? '' : r.days < 0 ? badge(`${-r.days}d overdue`, 'bad') : badge(`in ${r.days}d`, r.days <= 30 ? 'warn' : '')) }
    ], up.slice(0, 8), { empty: 'Nothing due in the next four months.' }), [h('a', { href: '#/compliance', class: 'btn sm' }, 'All')], true),
    card('Open decisions', table([
      { label: 'Motion', render: (m) => h('a', { href: '#/votes' }, m.title) },
      { label: 'Status', render: (m) => badge(m.status === 'deadlocked' ? 'Deadlocked' : 'Open', m.status === 'deadlocked' ? 'bad' : 'info') }
    ], d.motions, { empty: 'No open motions.' }), [h('a', { href: '#/votes', class: 'btn sm' }, 'Votes')], true)));

  root.append(h('div', { class: 'grid g2' },
    card('Cap table', table([{ label: 'Holder', key: 'name' }, { label: 'Shares', right: true, render: (r) => num(r.shares) }, { label: 'Ownership', right: true, render: (r) => pct(r.pct) }], d.cap.rows, { empty: 'No shares recorded yet.' }), [h('a', { href: '#/register', class: 'btn sm' }, 'Register')], true),
    card('Recent activity', table([{ label: 'When', render: (r) => dtFmt(r.ts) }, { label: 'What', key: 'summary' }], d.recent, { empty: 'No activity yet.' }), [h('a', { href: '#/audit', class: 'btn sm' }, 'Audit log')], true)));
  if (d.draws.length) root.append(card('Emergency payroll draws outstanding', table([
    { label: 'Drawn', render: (x) => dateFmt(x.draw_at.slice(0, 10)) }, { label: 'Amount', right: true, render: (x) => money(x.amount_cents) },
    { label: 'Still owed', right: true, render: (x) => money(x.outstanding_cents) }, { label: 'Repay by', render: (x) => dateFmt(x.due_date) },
    { label: '', render: (x) => badge({ on_track: 'On track', behind: 'Behind', overdue: 'Overdue' }[x.state], x.state === 'on_track' ? 'ok' : x.state === 'behind' ? 'warn' : 'bad') }], d.draws), [], true));
  root.append(disclaimer());
}
