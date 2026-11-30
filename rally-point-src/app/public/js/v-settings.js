// Settings: the few numbers that matter, the look, and backup.
import { h, btn, toast, confirmBox, download } from './ui.js';
import { RP, api, act, saveSettings } from './core.js';
import { viewHead, panel } from './parts.js';

const SKINS = [['bunker', 'Bunker'], ['nightred', 'Night red'], ['homestead', 'Homestead'], ['blueprint', 'Blueprint']];

export function setSkin(s) {
  document.documentElement.setAttribute('data-skin', s);
  try { localStorage.setItem('rp.skin', s); } catch (e) { /* ignore */ }
}

export function render(root) {
  const st = RP.st; const s = st.settings;
  root.append(viewHead('Settings'));

  const f = {
    groupName: h('input', { type: 'text', value: s.groupName, maxlength: 40 }),
    calPerDay: h('input', { type: 'number', value: s.calPerDay, min: 800, step: 50, inputmode: 'numeric' }),
    waterPerDay: h('input', { type: 'number', value: s.waterPerDay, min: 0.25, step: 0.25, inputmode: 'decimal' }),
    targetDays: h('input', { type: 'number', value: s.targetDays, min: 1, step: 1, inputmode: 'numeric' }),
  };
  const field = (label, el, hint) => h('div', { class: 'field' }, h('label', { class: 'lbl' }, label), el, hint ? h('div', { class: 'hint' }, hint) : null);
  root.append(panel('Your group', h('div', { class: 'panel-body' },
    h('div', { class: 'form' },
      field('Group name', f.groupName),
      field('Goal (days)', f.targetDays, 'How many days of food and water you want to have on hand.'),
      field('Calories per adult per day', f.calPerDay, 'Kids and seniors are scaled down by age.'),
      field('Gallons of water per adult per day', f.waterPerDay, '1 gallon covers drinking and basic cooking. Use 2 for hot weather.')),
    btn('Save', () => saveSettings({
      groupName: f.groupName.value, calPerDay: f.calPerDay.value, waterPerDay: f.waterPerDay.value, targetDays: f.targetDays.value,
    }, 'Saved'), 'primary'))));

  const cur = document.documentElement.getAttribute('data-skin') || 'bunker';
  root.append(panel('Look', h('div', { class: 'panel-body chips' }, SKINS.map(([id, label]) =>
    h('button', { class: 'chipbtn' + (id === cur ? ' on' : ''), onclick: () => { setSkin(id); RP.render(); } }, label)))));

  const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async () => {
    const fl = file.files[0]; if (!fl) return;
    let data;
    try { data = JSON.parse(await fl.text()); } catch (e) { toast('That file could not be read', 'err'); return; }
    if (!(await confirmBox('Replace everything in Rally Point with this backup? A copy of your current data is kept on the server first.', { okText: 'Restore', danger: true }))) { file.value = ''; return; }
    await act(() => api('POST', '/api/restore', data), 'Restored');
    file.value = '';
  } });
  root.append(panel('Backup', h('div', { class: 'panel-body' },
    h('p', { class: 'dim', style: { marginTop: 0 } }, 'Everything is stored on your Umbrel. A daily copy of the last 7 days is kept automatically. You can also save a copy to your computer.'),
    h('div', { class: 'row' },
      btn('Download backup', async () => {
        const r = await fetch('/api/backup'); download(`rally-point-backup-${st.today}.json`, await r.text(), 'application/json');
      }, 'ghost'),
      btn('Restore from a backup', () => file.click(), 'ghost'), file))));

  root.append(h('p', { class: 'hint' }, `Rally Point ${st.version}. No accounts, no tracking.`));
  if (st.migrated) root.append(h('div', { class: 'notice good' }, 'This version was simplified. Your food, water and group were carried over. A full copy of your old data is saved on the server in backups/before-0.5-upgrade.json.'));
}
