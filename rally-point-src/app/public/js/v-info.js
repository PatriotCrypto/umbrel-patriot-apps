// Info: water treatment and radio frequencies. Plain reference, works offline.
import { h, n1 } from './ui.js';
import { RP, go } from './core.js';
import { viewHead, tabBar, panel } from './parts.js';

function bleachCalc() {
  const out = h('div', { class: 'calc-out' });
  const gal = h('input', { type: 'number', min: 0, step: 'any', value: 5, inputmode: 'decimal', 'aria-label': 'Gallons of water', oninput: update });
  const cloudy = h('input', { type: 'checkbox', onchange: update, 'aria-label': 'Cloudy or cold' });
  function update() {
    const g = Math.max(0, parseFloat(gal.value) || 0);
    const mult = cloudy.checked ? 2 : 1;
    const d6 = Math.ceil(8 * g * mult); const d825 = Math.ceil(6 * g * mult);
    const tsp = (d) => (d >= 48 ? `about ${n1(d / 48)} tsp` : `${d} drops`);
    out.textContent = g > 0 ? `Treat ${n1(g)} gallons: ${d6} drops of 6% bleach (${tsp(d6)}), or ${d825} drops of 8.25% bleach (${tsp(d825)}). Stir, wait 30 minutes.` : '';
  }
  update();
  return h('div', { class: 'calc' },
    h('h4', null, 'Bleach dose calculator'),
    h('div', { class: 'row' }, h('label', { class: 'lbl', style: { margin: 0 } }, 'Gallons'), h('div', { style: { width: '120px' } }, gal),
      h('label', { class: 'chk' }, cloudy, 'Cloudy or very cold')), out);
}

function waterTab(root) {
  const blocks = RP.meta.water.map((s) => h('div', { class: 'panel-body info-block' },
    h('h4', { style: { marginTop: 0 } }, s.title),
    h('ul', null, s.points.map((p) => h('li', null, p))),
    s.calc ? bleachCalc() : null));
  root.append(panel(null, h('div', null, blocks)));
  root.append(h('p', { class: 'hint' }, 'General information, not professional advice. Follow the directions on any filter, tablet or bleach you use, and local health guidance.'));
}

function radioTab(root) {
  for (const s of RP.meta.radio) {
    const body = h('div', { class: 'panel-body' });
    if (s.note) body.append(h('p', { class: 'dim', style: { marginTop: 0 } }, s.note));
    if (s.rows) {
      const long = s.rows.length > 8;
      const tbl = h('table', { class: 'tbl keep' + (long ? ' two' : '') },
        h('thead', null, h('tr', null, s.cols.map((c) => h('th', null, c)))),
        h('tbody', null, s.rows.map((r) => h('tr', null, r.map((c, i) => h('td', { class: i === 1 ? 'mono' : '' }, c))))));
      body.append(h('div', { class: 'tbl-wrap' }, tbl));
    }
    if (s.list) body.append(h('ul', null, s.list.map((p) => h('li', null, p))));
    root.append(panel(s.title, body));
  }
  root.append(h('p', { class: 'hint' }, 'US frequencies. Check the rules for your radio and your area before you transmit.'));
}

export function render(root, sub) {
  const tab = sub === 'radio' ? 'radio' : 'water';
  root.append(viewHead('Info'), tabBar([['water', 'Treating water'], ['radio', 'Radio frequencies']], tab, (t) => go('info', t === 'water' ? '' : t)));
  if (tab === 'water') waterTab(root); else radioTab(root);
}
