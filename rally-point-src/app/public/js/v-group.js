// Group: just a name and an age. Needs are worked out from the age.
import { h, btn, n0, n1 } from './ui.js';
import { RP, api, act } from './core.js';
import { viewHead, panel, formModal } from './parts.js';

function editPerson(p) {
  const vals = p || {};
  formModal({
    title: p ? 'Edit person' : 'Add person',
    fields: [
      { key: 'name', label: 'Name', value: vals.name, req: true },
      { key: 'age', label: 'Age', type: 'number', step: '1', value: vals.age, req: true, min: 0, hint: 'Use 0 for a baby. Age sets how many calories and how much water they need.' },
    ],
    onSave: (v) => act(() => (p ? api('PUT', '/api/c/members/' + p.id, v) : api('POST', '/api/c/members', v)), p ? 'Saved' : 'Added'),
    onDelete: p ? async () => act(() => api('DELETE', '/api/c/members/' + p.id), 'Removed') : null,
  });
}

export function render(root) {
  const st = RP.st;
  root.append(viewHead('Group', btn('+ Add person', () => editPerson(null), 'primary')));
  if (!st.members.length) {
    root.append(panel(null, h('div', { class: 'empty' }, 'No one yet. Press ', h('strong', null, '+ Add person'), ' and enter a name and age.')));
    return;
  }
  const rows = st.members.slice();
  const tbl = h('table', { class: 'tbl' },
    h('thead', null, h('tr', null, ['Name', 'Age', 'Calories per day', 'Water per day (gal)'].map((t, i) => h('th', { class: i > 0 ? 'num' : '' }, t)))),
    h('tbody', null, rows.map((p) => h('tr', { class: 'click', onclick: () => editPerson(st.members.find((m) => m.id === p.id)) },
      h('td', null, p.name), h('td', { class: 'num', 'data-label': 'Age' }, String(p.age)),
      h('td', { class: 'num', 'data-label': 'Calories' }, n0(p.kcal)), h('td', { class: 'num', 'data-label': 'Water' }, n1(p.water))))),
    h('tfoot', null, h('tr', null, h('td', null, `Total (${st.needs.count})`), h('td'),
      h('td', { class: 'num', 'data-label': 'Calories' }, n0(st.needs.kcal)), h('td', { class: 'num', 'data-label': 'Water' }, n1(st.needs.water)))));
  root.append(panel(null, h('div', { class: 'tbl-wrap' }, tbl)));
  root.append(h('p', { class: 'hint' }, `Adults are figured at ${n0(st.settings.calPerDay)} calories and ${n1(st.settings.waterPerDay)} gallon of water a day. Kids and seniors need a bit less. Change the adult numbers in Settings.`));
}
