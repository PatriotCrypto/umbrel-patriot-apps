// Settings: the few numbers that matter, the look, and backup.
import { h, btn, toast, confirmBox, download } from './ui.js';
import { RP, api, act, saveSettings } from './core.js';
import { viewHead, panel } from './parts.js';

const SKINS = [['glass', 'Glass'], ['bunker', 'Bunker'], ['nightred', 'Night red'], ['homestead', 'Homestead'], ['blueprint', 'Blueprint']];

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
    drinkPerDay: h('input', { type: 'number', value: s.drinkPerDay, min: 0.1, step: 0.05, inputmode: 'decimal' }),
    cookPerDay: h('input', { type: 'number', value: s.cookPerDay, min: 0, step: 0.05, inputmode: 'decimal' }),
    otherPerDay: h('input', { type: 'number', value: s.otherPerDay, min: 0, step: 0.5, inputmode: 'decimal' }),
    gardenWater: h('input', { type: 'number', value: s.gardenWaterPerSqft, min: 0, step: 0.01, inputmode: 'decimal' }),
    targetDays: h('input', { type: 'number', value: s.targetDays, min: 1, step: 1, inputmode: 'numeric' }),
  };
  const field = (label, el, hint) => h('div', { class: 'field' }, h('label', { class: 'lbl' }, label), el, hint ? h('div', { class: 'hint' }, hint) : null);
  root.append(panel('Your group', h('div', { class: 'panel-body' },
    h('div', { class: 'form' },
      field('Group name', f.groupName),
      field('Goal (days)', f.targetDays, 'How many days of food and water you want to have on hand.'),
      field('Calories per adult per day', f.calPerDay, 'Kids and seniors are scaled down by age.'),
      field('Drinking water per adult per day (gallons)', f.drinkPerDay, 'Half a gallon is the usual minimum. Use more in hot weather.'),
      field('Cooking water per adult per day (gallons)', f.cookPerDay, 'Cooking, washing food and dishes, brushing teeth.'),
      field('Non-potable water per person per day (gallons)', f.otherPerDay, 'Flushing, cleaning and laundry. This is what your pool and other non-drinking water covers.'),
      field('Garden water per square foot per day (gallons)', f.gardenWater, 'Counted only in your growing season, on top of rain. 0.05 is a cautious dry-spell figure. Animals drink water too: set that on each animal under Homestead.')),
    btn('Save', () => saveSettings({
      groupName: f.groupName.value, calPerDay: f.calPerDay.value, drinkPerDay: f.drinkPerDay.value, cookPerDay: f.cookPerDay.value, otherPerDay: f.otherPerDay.value, gardenWaterPerSqft: f.gardenWater.value, targetDays: f.targetDays.value,
    }, 'Saved'), 'primary'))));

  const cur = document.documentElement.getAttribute('data-skin') || 'glass';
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
