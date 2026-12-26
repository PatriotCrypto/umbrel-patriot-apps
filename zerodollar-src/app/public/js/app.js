import { h, icon, clear, monthLabel, shiftMonth, monthNow, modal, guard, toast } from './ui.js';
import { S, loadMeta, setMonth, setTheme, currentTheme, THEMES } from './state.js';
import { openTxEditor } from './txeditor.js';
import { api } from './api.js';

const ROUTES = {
  dashboard: { title: 'Dashboard', icon: 'dash', biz: true, load: () => import('./views/dashboard.js') },
  budget: { title: 'Budget', icon: 'budget', month: true, load: () => import('./views/budget.js') },
  transactions: { title: 'Transactions', icon: 'list', month: true, load: () => import('./views/transactions.js') },
  reconcile: { title: 'Reconcile', icon: 'check', load: () => import('./views/reconcile.js') },
  paycheck: { title: 'Paycheck Planning', icon: 'paycheck', month: true, load: () => import('./views/paycheck.js') },
  funds: { title: 'Funds', icon: 'funds', month: true, load: () => import('./views/funds.js') },
  debt: { title: 'Debt', icon: 'debt', load: () => import('./views/debt.js') },
  insights: { title: 'Insights', icon: 'insights', load: () => import('./views/insights.js') },
  networth: { title: 'Net worth', icon: 'networth', load: () => import('./views/networth.js') },
  bitcoin: { title: 'Bitcoin', icon: 'bitcoin', load: () => import('./views/bitcoin.js') },
  settings: { title: 'Settings', icon: 'gear', load: () => import('./views/settings.js') }
};
const biz = () => !!S.meta?.settings?.businessMode;
const routeOn = (id) => !ROUTES[id].biz || biz();
const home = () => (biz() ? 'dashboard' : 'budget');
const primary = () => (biz() ? ['dashboard', 'budget', 'transactions', 'paycheck'] : ['budget', 'transactions', 'paycheck', 'insights']);

const app = document.getElementById('app');
let route = 'budget';
let token = 0;

const routeFromHash = () => {
  const r = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return ROUTES[r] && routeOn(r) ? r : home();
};

function shell() {
  const PRIMARY = primary();
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' }, Object.entries(ROUTES).filter(([id]) => routeOn(id)).map(([id, r]) =>
    h('a', { href: '#/' + id, 'data-route': id, class: PRIMARY.includes(id) ? '' : 'desk' }, icon(r.icon), r.title)));
  const more = h('a', { href: '#/more', class: 'mob-more', 'data-route': 'more', onclick: (e) => { e.preventDefault(); openMore(); } }, icon('dots'), 'More');
  more.style.display = 'none';
  nav.append(more);
  const side = h('aside', { class: 'side' },
    h('div', { class: 'brand' }, h('img', { src: '/icon.png', alt: '' }), 'ZeroDollar'),
    nav, h('div', { class: 'grow' }),
    h('div', { class: 'foot' + (S.meta.settings.householdName ? '' : ' plain'), title: 'Household name (Settings)' }, S.meta.settings.householdName || 'Every dollar planned'));
  const title = h('h1', { id: 'page-title' });
  const monthbar = h('div', { class: 'monthbar', id: 'monthbar' },
    h('button', { 'aria-label': 'Previous month', onclick: () => step(-1) }, icon('left')),
    h('button', { class: 'label', id: 'month-label', title: 'Jump to this month', onclick: () => { setMonth(monthNow()); go(); } }),
    h('button', { 'aria-label': 'Next month', onclick: () => step(1) }, icon('right')));
  const content = h('div', { id: 'content' });
  const main = h('main', { class: 'main' }, h('div', { class: 'top' }, title, monthbar), content);
  const fab = h('button', { class: 'fab', 'aria-label': 'Add transaction (N)', title: 'Add transaction (N)', onclick: () => openTxEditor({ onSaved: go }) }, icon('plus'));
  clear(app).append(h('div', { class: 'shell' }, side, main), fab);
  // mobile: collapse secondary links behind "More"
  const mq = matchMedia('(max-width:820px)');
  const sync = () => {
    more.style.display = mq.matches ? '' : 'none';
    nav.querySelectorAll('a.desk').forEach((a) => (a.style.display = mq.matches ? 'none' : ''));
  };
  mq.addEventListener('change', sync);
  sync();
}

function openMore() {
  const PRIMARY = primary();
  const body = h('div', { class: 'stack' }, Object.keys(ROUTES).filter((id) => routeOn(id) && !PRIMARY.includes(id)).map((id) => h('a', { class: 'btn', href: '#/' + id, onclick: () => m.close() }, icon(ROUTES[id].icon), ROUTES[id].title)));
  const m = modal({ title: 'More', body });
}

function step(n) {
  setMonth(shiftMonth(S.month, n));
  go();
}

async function go() {
  route = routeFromHash();
  const my = ++token;
  const r = ROUTES[route];
  document.title = `${r.title} · ZeroDollar`;
  document.getElementById('page-title').textContent = r.title;
  document.getElementById('monthbar').style.display = r.month ? '' : 'none';
  document.getElementById('month-label').textContent = monthLabel(S.month, S.meta.settings.locale);
  document.querySelectorAll('.nav a[data-route]').forEach((a) => {
    const on = a.dataset.route === route || (a.dataset.route === 'more' && !primary().includes(route));
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const content = document.getElementById('content');
  const y = window.scrollY;
  try {
    const mod = await r.load();
    const frag = h('div');
    await mod.render(frag, { refresh: go });
    if (my !== token) return;
    content.replaceChildren(...frag.childNodes);
    window.scrollTo(0, y);
  } catch (e) {
    if (my !== token) return;
    console.error(e);
    content.replaceChildren(h('div', { class: 'card empty' }, h('h3', null, 'Something went wrong'), e.message || String(e), h('div', { style: { marginTop: '12px' } }, h('button', { class: 'btn', onclick: go }, 'Try again'))));
  }
}

/* keyboard: N = new transaction, [ ] = previous / next month */
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target;
  if (t.matches?.('input,textarea,select,[contenteditable]') || document.querySelector('.scrim')) return;
  if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openTxEditor({ onSaved: go }); }
  else if (e.key === '[') step(-1);
  else if (e.key === ']') step(1);
});

/* Easter egg: the Konami code makes it rain dollars. */
const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
let kpos = 0;
document.addEventListener('keydown', (e) => {
  kpos = e.key === KONAMI[kpos] ? kpos + 1 : e.key === KONAMI[0] ? 1 : 0;
  if (kpos === KONAMI.length) { kpos = 0; rain(); }
});
function rain() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return toast('Zero is the hero.');
  const box = h('div', { class: 'rain', 'aria-hidden': 'true' });
  for (let i = 0; i < 70; i++) {
    box.append(h('span', { style: { left: Math.random() * 100 + 'vw', fontSize: 16 + Math.random() * 26 + 'px', animationDuration: 2.2 + Math.random() * 2.4 + 's', animationDelay: Math.random() * 1.2 + 's' } }, S.money.symbol));
  }
  const msg = h('div', { class: 'rain-msg' }, 'Zero is the hero.');
  document.body.append(box, msg);
  setTimeout(() => { box.remove(); msg.remove(); }, 5600);
}

function loginScreen() {
  const pw = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Password', autofocus: true, 'aria-label': 'Password' });
  const msg = h('div', { class: 'muted', style: { color: 'var(--bad)', minHeight: '20px', fontSize: '13.5px' } });
  const go = async () => {
    msg.textContent = '';
    try {
      await api.post('/auth/login', { password: pw.value });
      location.reload();
    } catch (e) {
      msg.textContent = e.message;
      pw.select();
    }
  };
  pw.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  app.replaceChildren(h('div', { class: 'login' }, h('div', { class: 'card' },
    h('img', { src: '/icon.png', alt: '' }), h('h1', { style: { fontSize: '22px' } }, 'ZeroDollar'), h('div', { class: 'muted' }, 'Enter your password to continue.'),
    pw, msg, h('button', { class: 'btn primary', onclick: go }, 'Sign in'))));
  pw.focus();
}
window.addEventListener('zd-auth', () => loginScreen());

async function boot() {
  try {
    const a = await api.get('/auth/status');
    if (a.required && !a.authed) return loginScreen();
  } catch {}
  try {
    await loadMeta();
  } catch (e) {
    app.replaceChildren(h('div', { class: 'boot' }, 'Could not reach the server. ', h('button', { class: 'btn', onclick: () => location.reload() }, 'Retry')));
    return;
  }
  setTheme(currentTheme());
  shell();
  window.addEventListener('hashchange', go);
  window.addEventListener('zd-nav', () => { shell(); go(); });
  go();
}
boot();
void guard; void THEMES;
