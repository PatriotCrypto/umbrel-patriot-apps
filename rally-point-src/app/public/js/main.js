// App shell: routing, navigation, header, easter eggs.
import { h, $, clear, toast, closeTopModal, anyModal } from './ui.js';
import { RP, loadState } from './core.js';
import * as console_ from './v-console.js';
import * as food from './v-food.js';
import * as fuel from './v-fuel.js';
import * as water from './v-water.js';
import * as group from './v-group.js';
import * as homestead from './v-homestead.js';
import * as info from './v-info.js';
import * as settings from './v-settings.js';

const VIEWS = [
  ['console', 'Console', console_], ['food', 'Food', food], ['water', 'Water', water], ['fuel', 'Fuel', fuel], ['group', 'Group', group],
  ['homestead', 'Homestead', homestead], ['info', 'Info', info], ['settings', 'Settings', settings],
];
const SKINS = ['glass', 'bunker', 'nightred', 'homestead', 'blueprint'];

let cur = { view: 'console', sub: '' };
let renderToken = 0;

function parseHash() {
  const m = location.hash.replace(/^#\/?/, '').split('/');
  const view = VIEWS.find((v) => v[0] === m[0]) ? m[0] : 'console';
  return { view, sub: m[1] || '' };
}

function go(view, sub) {
  const next = '#/' + view + (sub ? '/' + sub : '');
  if (location.hash === next) { render(); return; }
  location.hash = next;
}

function drawNav() {
  const nav = $('#side'); clear(nav);
  VIEWS.forEach(([id, label]) => {
    if (id === 'settings') nav.append(h('div', { class: 'sep' }));
    nav.append(h('a', { href: '#/' + id, class: id === cur.view ? 'on' : '', onclick: () => document.body.classList.remove('nav-open') }, label));
  });
  nav.append(h('div', { class: 'foot' }, 'Rally Point ' + RP.st.version));
}

function chipKind(days, goal) {
  if (days == null) return '';
  return days >= goal ? 'good' : days >= goal / 3 ? 'warn' : 'crit';
}

function drawHeader() {
  const st = RP.st; const T = st.totals; const goal = st.settings.targetDays;
  const set = (id, label, days) => {
    const c = $(id);
    c.textContent = `${label} ${days == null ? '-' : days >= 3650 ? '\u221e' : Math.round(days) + 'd'}`;
    c.className = 'chip ' + chipKind(days, goal);
  };
  set('#food-chip', 'FOOD', T.foodDays);
  set('#water-chip', 'WATER', T.waterDays);
  $('#brand-name').textContent = (st.settings.groupName || 'Rally Point').toUpperCase().slice(0, 28);
}

async function render() {
  if (!RP.st) return;
  const token = ++renderToken;
  cur = parseHash();
  const entry = VIEWS.find((v) => v[0] === cur.view);
  const root = $('#view');
  const y = window.scrollY;
  const tmp = h('div');
  drawHeader(); drawNav();
  try {
    await entry[2].render(tmp, cur.sub);
  } catch (e) {
    console.error(e);
    tmp.append(h('div', { class: 'notice' }, 'This screen hit an error: ' + e.message));
  }
  if (token !== renderToken) return;
  root.replaceChildren(...tmp.childNodes);
  document.title = entry[1] + ' | Rally Point';
  window.scrollTo(0, y);
}

RP.render = render; RP.go = go;

// ---------------------------------------------------------------- look
function cycleSkin() {
  const now = document.documentElement.getAttribute('data-skin') || 'glass';
  const next = SKINS[(SKINS.indexOf(now) + 1) % SKINS.length];
  document.documentElement.setAttribute('data-skin', next);
  try { localStorage.setItem('rp.skin', next); } catch (e) { /* ignore */ }
  toast('Look: ' + next);
  if (cur.view === 'settings') render();
}

// ---------------------------------------------------------------- easter eggs
function egg(lines, morse) {
  const pre = h('pre');
  const box = h('div', { class: 'egg', onclick: () => box.remove() }, pre);
  document.body.append(box);
  let i = 0;
  const type = () => {
    if (!box.isConnected) return;
    pre.textContent = lines.slice(0, ++i).join('\n');
    if (i < lines.length) setTimeout(type, 450);
    else if (morse) playMorse(box);
  };
  type();
}

function playMorse(box) {
  const code = { B: '-...', E: '.', P: '.--.', R: '.-.', A: '.-', D: '-..' };
  const strip = h('div', { class: 'morse' });
  box.append(strip);
  for (const ch of 'BE PREPARED') {
    if (ch === ' ') { strip.append(h('span', { style: { width: '1.5rem' } })); continue; }
    for (const s of code[ch]) strip.append(h('i', { style: { width: s === '.' ? '12px' : '36px' } }));
    strip.append(h('span', { style: { width: '.8rem' } }));
  }
}

const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
let kpos = 0; let typed = '';
document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t && /INPUT|TEXTAREA|SELECT/.test(t.tagName)) return;
  kpos = e.key === KONAMI[kpos] ? kpos + 1 : (e.key === KONAMI[0] ? 1 : 0);
  if (kpos === KONAMI.length) { kpos = 0; egg(['> SIGNAL LOCKED', '> ALL STATIONS: RALLY POINT IS UP', '> WATER: STORED   FOOD: STORED   MORALE: HIGH', '> STAND BY.']); }
  // type "prep" anywhere (outside a text box) for the Morse code message
  if (e.key.length === 1) {
    typed = (typed + e.key.toLowerCase()).slice(-4);
    if (typed === 'prep') { typed = ''; egg(['> HAM BONE CALLING ALL STATIONS', '> MESSAGE FOLLOWS:'], true); }
  }
});

// ---------------------------------------------------------------- boot
async function boot() {
  $('#menu').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  $('#skin-btn').addEventListener('click', cycleSkin);
  $('#brand').addEventListener('click', () => go('console'));
  for (const id of ['#food-chip', '#water-chip']) $(id).addEventListener('click', () => go(id === '#food-chip' ? 'food' : 'water'));
  window.addEventListener('hashchange', () => { document.body.classList.remove('nav-open'); render(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && anyModal()) closeTopModal();
  });
  try {
    await loadState();
  } catch (e) {
    $('#view').append(h('div', { class: 'notice' }, 'Could not load data: ' + e.message));
    return;
  }
  await render();
}

boot();
