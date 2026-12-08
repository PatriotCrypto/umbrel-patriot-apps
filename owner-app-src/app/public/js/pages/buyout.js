import { get, post, download, openBlobPdf } from '../api.js';
import { h, pageHead, card, table, badge, form, fail, money, money0, dateFmt, pct, disclaimer, clear, stat, alertBox } from '../ui.js';

export default async function render(root) {
  const d = await get('/api/buyout/defaults');
  const r = d.rules;
  const f = form([
    { name: 'kind', label: 'Event', type: 'select', options: [['death', 'Death of an owner'], ['disability', 'Disability of an owner']] },
    { name: 'fmv_cents', label: 'Fair market value of the company', type: 'money', required: true, help: 'As determined under the agreement.' },
    { name: 'pct', label: 'Ownership percentage of the owner leaving', type: 'number', step: 'any', required: true },
    { name: 'salary_cents', label: 'Annual base salary of that owner', type: 'money', required: true },
    { name: 'cash_cents', label: 'Cash the company can afford to pay now', type: 'money', help: 'The amount your CPA determines is affordable.' },
    { name: 'insurance_cents', label: 'Insurance proceeds', type: 'money' },
    { name: 'lump_cents', label: 'Up-front lump sum (disability)', type: 'money', help: r.disability_lump_months !== null ? `At least ${r.disability_lump_months} months of base salary is used if this is lower.` : 'Set the minimum in Settings.' },
    { name: 'frequency', label: 'Note payments', type: 'select', options: [['monthly', 'Monthly'], ['annual', 'Annually']] },
    { name: 'start_date', label: 'First payment date (optional)', type: 'date' }
  ], { kind: 'death', frequency: 'monthly' });
  const pick = h('select', {}, h('option', { value: '' }, 'Fill from the cap table…'), d.cap.rows.map((x) => h('option', { value: x.pct }, `${x.name} (${pct(x.pct)})`)));
  pick.onchange = () => { if (pick.value) { f.inputs.pct.input.value = String(Math.round(Number(pick.value) * 10000) / 10000); run(); } };
  const out = h('div', { class: 'stack' });
  let timer;
  const toggle = () => { const k = f.inputs.kind.input.value; f.inputs.insurance_cents.input.closest('.field').hidden = k === 'disability'; f.inputs.lump_cents.input.closest('.field').hidden = k === 'death'; };
  const payload = () => { const v = f.get(); return v; };
  const run = async () => {
    toggle(); clear(out);
    let v; try { v = payload(); } catch (e) { out.append(h('div', { class: 'empty' }, 'Enter the value, ownership and salary to see an estimate.')); return; }
    try { show(out, await post('/api/buyout/estimate', v), v); } catch (e) { out.append(h('div', { class: 'alert info' }, h('div', { class: 't' }, e.message, ' ', h('a', { href: '#/settings' }, 'Open Settings')))); }
  };
  f.el.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 350); });
  f.el.addEventListener('change', run);
  root.append(pageHead('Buyout estimate', 'A reference calculator for the death and disability buyout formulas. It is an estimate only.'),
    h('div', { class: 'alert warn' }, h('div', { class: 't' }, h('b', {}, 'Estimate only. Not legal advice. '), 'The signed agreement controls. Have your attorney and CPA confirm every figure before relying on it.')),
    card('Inputs', h('div', { class: 'stack' }, h('div', { class: 'field' }, h('label', {}, 'Shortcut'), pick), f.el)), out);
  toggle(); run();
}

function show(out, x, v) {
  const row = (a, b, strong) => h('tr', {}, h('td', {}, strong ? h('b', {}, a) : a), h('td', { class: 'r num' }, strong ? h('b', {}, b) : b));
  out.append(h('div', { class: 'grid g3' }, stat('Buyout price', money(x.price_cents), x.min_applied ? 'The minimum price applies' : 'Ownership share of value'), stat('Paid up front', money(x.down_cents), x.down_parts.map((p) => p.label).join(' + ')),
    stat('Promissory note', money(x.note_cents), `${x.rate_pct}% fixed`)));
  if (x.note_cents > 0) out.append(h('div', { class: 'grid g3' }, stat(x.frequency === 'monthly' ? 'Monthly payment' : 'Annual payment', money(x.payment_cents), `${money(x.annual_payment_cents)} a year`), stat('Term', `${x.term_years} years`, x.extended_by_years ? `Extended ${x.extended_by_years} year(s) from ${x.standard_years} to stay under the cap` : `Standard ${x.standard_years}-year term`), stat('Annual payment cap', money(x.cap_cents), 'Multiple of base salary')));
  if (!x.cap_feasible) out.append(h('div', { class: 'alert bad' }, h('div', { class: 't' }, 'Even a 100-year term cannot keep the annual payment under the cap at this interest rate. Interest alone is higher than the cap.')));
  out.append(card('Breakdown', h('table', { class: 'tbl' }, h('tbody', {},
    row('Fair market value entered', money(x.fmv_cents)), row(`Ownership share (${x.pct}%)`, money(x.pro_rata_cents)), row('Minimum price', money(x.min_price_cents) + (x.min_applied ? '  (applies)' : '')), row('Buyout price (greater of the two)', money(x.price_cents), true),
    x.down_parts.map((p) => row(p.label, money(p.cents))), row('Remaining balance as a note', money(x.note_cents), true), row('Total interest over the term', money(x.total_interest_cents)), row('Total paid', money(x.total_paid_cents)))), [
    h('button', { class: 'btn sm', onclick: () => openBlobPdf('POST', '/api/buyout/pdf', v).catch(fail) }, 'PDF'),
    h('button', { class: 'btn sm', onclick: () => download('POST', '/api/buyout/csv', v, 'buyout-schedule.csv').catch(fail) }, 'Schedule CSV')], true));
  if (x.annual.length) {
    out.append(card('Payments by year', table([{ label: 'Year', key: 'year' }, { label: 'Paid', right: true, render: (a) => money(a.payment) }, { label: 'Interest', right: true, render: (a) => money(a.interest) }, { label: 'Principal', right: true, render: (a) => money(a.principal) }, { label: 'Balance at year end', right: true, render: (a) => money(a.balance) }], x.annual), [], true));
    const det = h('details', {}, h('summary', { class: 'btn sm' }, `Show all ${x.schedule.length} payments`));
    det.addEventListener('toggle', () => { if (det.open && det.children.length === 1) det.append(table([{ label: '#', key: 'n' }, { label: 'Date', render: (p) => dateFmt(p.date) }, { label: 'Payment', right: true, render: (p) => money(p.payment) }, { label: 'Interest', right: true, render: (p) => money(p.interest) }, { label: 'Principal', right: true, render: (p) => money(p.principal) }, { label: 'Balance', right: true, render: (p) => money(p.balance) }], x.schedule)); });
    out.append(det);
  }
  out.append(disclaimer('Estimate only. Not legal advice. Payments are assumed level and the term grows in whole years until the annual total fits under the cap.'));
}
