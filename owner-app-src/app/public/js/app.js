import { get, post, setAuthLostHandler } from './api.js';
import { h, clear, svg, toast, fail, form, modal } from './ui.js';

export const state = { settings: null, holders: [] };
export async function loadBase() {
  [state.settings, state.holders] = await Promise.all([get('/api/settings'), get('/api/holders')]);
}
export const companyName = () => (state.settings && state.settings.company_name) || 'Your company';

const ICON = {
  home: 'M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  ledger: 'M4 5h16M4 12h16M4 19h10M18 17l2 2 3-4',
  docs: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6',
  gov: 'M12 3l9 5H3zM5 10v8M10 10v8M14 10v8M19 10v8M3 21h18',
  meet: 'M4 5h16v12H8l-4 4zM8 9h8M8 13h5',
  vote: 'M5 12l4 4L19 6M4 20h16',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4M8 14h3',
  calc: 'M6 3h12v18H6zM9 7h6M9 12h2M13 12h2M9 16h2M13 16h2',
  audit: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12l2-1-2-4-2 .8-1.6-1L15 4h-4l-.4 2.8-1.6 1L7 7l-2 4 2 1v2l-2 1 2 4 2-.8 1.6 1L11 21h4l.4-2.8 1.6-1 2 .8 2-4-2-1z',
  sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6L4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 17a5 5 0 100-10 5 5 0 000 10z',
  loc: 'M3 7h18v10H3zM3 11h18M7 15h4',
  btc: 'M9 4v16M13 4v16M7 7h7a2.5 2.5 0 010 5H7h8a2.5 2.5 0 010 5H7',
  fund: 'M12 3l8 3v5c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6zM12 8v6M9 11h6',
  cash: 'M3 7h18v10H3zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5M6 10v4M18 10v4',
  out: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9', menu: 'M4 7h16M4 12h16M4 17h16'
};
const PAGES = [
  { path: '/', label: 'Overview', icon: 'home', mod: './pages/dashboard.js' },
  { grp: 'Records' },
  { path: '/register', label: 'Share register', icon: 'ledger', mod: './pages/register.js' },
  { path: '/documents', label: 'Document vault', icon: 'docs', mod: './pages/documents.js' },
  { path: '/governance', label: 'Amendments and consents', icon: 'gov', mod: './pages/governance.js' },
  { path: '/meetings', label: 'Meeting minutes', icon: 'meet', mod: './pages/meetings.js' },
  { path: '/votes', label: 'Votes', icon: 'vote', mod: './pages/votes.js' },
  { grp: 'Money' },
  { path: '/loc', label: 'Line of credit', icon: 'loc', mod: './pages/loc.js' },
  { path: '/treasury', label: 'Bitcoin treasury', icon: 'btc', mod: './pages/treasury.js' },
  { path: '/fund', label: 'Emergency fund', icon: 'fund', mod: './pages/fund.js' },
  { path: '/petty-cash', label: 'Petty cash', icon: 'cash', mod: './pages/pettycash.js' },
  { grp: 'Planning' },
  { path: '/compliance', label: 'Compliance', icon: 'cal', mod: './pages/compliance.js' },
  { path: '/buyout', label: 'Buyout estimate', icon: 'calc', mod: './pages/buyout.js' },
  { grp: 'System' },
  { path: '/audit', label: 'Audit log', icon: 'audit', mod: './pages/audit.js' },
  { path: '/settings', label: 'Settings', icon: 'gear', mod: './pages/settings.js' }
];

const root = document.getElementById('root');
const getTheme = () => document.documentElement.getAttribute('data-theme');
function toggleTheme() {
  const t = getTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  try { localStorage.setItem('owner-theme', t); } catch { /* storage unavailable */ }
}

// ---------- sign-in screens ----------
function authScreen(status) {
  clear(root);
  const setup = !status.setup;
  const f = form([
    { name: 'password', label: setup ? 'Choose a password (12+ characters)' : 'Password', type: 'password', required: true },
    ...(setup ? [{ name: 'again', label: 'Repeat the password', type: 'password', required: true }] : []),
    ...(!setup && status.totp ? [{ name: 'code', label: '6-digit code from your authenticator app', type: 'text', placeholder: '123456' }] : [])
  ]);
  f.el.style.display = 'none'; // layout is replaced below with a simple stack
  const stack = h('div', { class: 'stack' }, ...Object.values(f.inputs).map(({ input, spec }) => h('div', { class: 'field' }, h('label', {}, spec.label), input)));
  const err = h('div', { class: 'alert bad', hidden: true });
  const go = async (ev) => {
    ev && ev.preventDefault(); err.hidden = true;
    try {
      const v = f.get();
      if (setup) {
        if (v.password !== v.again) throw new Error('The two passwords do not match.');
        await post('/api/auth/setup', { password: v.password, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      } else await post('/api/auth/login', { password: v.password, code: v.code || undefined });
      boot();
    } catch (e) {
      err.hidden = false; err.textContent = e.message;
      if (e.data && e.data.needCode) status.totp = true, authScreen(status);
    }
  };
  stack.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  root.append(h('div', { class: 'auth' }, h('div', { class: 'card' },
    h('img', { src: '/icon.svg', alt: '' }), h('h1', {}, 'Minute Book'),
    h('p', { class: 'muted' }, setup ? 'First time here. Create the single login for this app. It stays on your server.' : 'Private corporate record book.'),
    h('div', { class: 'stack' }, err, stack, h('button', { class: 'btn primary', onclick: go }, setup ? 'Create login' : 'Sign in')))));
  const first = stack.querySelector('input'); first && first.focus();
}

// ---------- shell ----------
let current = null;
function shell() {
  clear(root);
  const side = h('aside', { class: 'side' });
  const scrim = h('div', { class: 'scrim', hidden: true });
  const closeNav = () => { side.classList.remove('open'); scrim.hidden = true; };
  scrim.onclick = closeNav;
  side.append(h('div', { class: 'brand' }, h('img', { src: '/icon.svg', alt: '' }), h('div', {}, h('b', { id: 'brandName' }, companyName()), h('span', {}, 'Owner records'))));
  const nav = h('nav', { class: 'nav' });
  for (const p of PAGES) {
    if (p.grp) nav.append(h('div', { class: 'grp' }, p.grp));
    else nav.append(h('a', { href: '#' + p.path, 'data-path': p.path, onclick: closeNav }, svg(ICON[p.icon]), p.label));
  }
  side.append(nav, h('div', { class: 'side-foot' },
    h('button', { class: 'btn sm', title: 'Switch light and dark', onclick: toggleTheme }, svg(ICON.sun), 'Theme'),
    h('button', { class: 'btn sm', onclick: async () => { await post('/api/auth/logout'); boot(); } }, svg(ICON.out), 'Sign out')));
  const main = h('main', { class: 'main', id: 'main' });
  root.append(h('div', { class: 'shell' }, side, h('div', {}, h('div', { class: 'top' }, h('button', { class: 'btn sm', 'aria-label': 'Menu', onclick: () => { side.classList.add('open'); scrim.hidden = false; } }, svg(ICON.menu)), h('b', {}, companyName()), h('span')), main)), scrim);
  return main;
}

async function route() {
  const main = document.getElementById('main'); if (!main) return;
  const path = (location.hash.replace(/^#/, '') || '/').split('?')[0];
  const page = PAGES.find((p) => p.path === path) || PAGES[0];
  document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('on', a.dataset.path === page.path));
  document.title = `${page.label} · Minute Book`;
  clear(main); main.append(h('div', { class: 'muted' }, 'Loading…'));
  const token = (current = Symbol());
  try {
    const mod = await import(page.mod);
    const holder = h('div', { class: 'stack' });
    await mod.default(holder);
    if (token !== current) return;
    clear(main); main.append(holder);
    window.scrollTo(0, 0);
  } catch (e) { clear(main); main.append(h('div', { class: 'alert bad' }, e.message || 'Could not load this page.')); }
}
export const rerender = () => route();

export async function boot() {
  let status;
  try { status = await get('/api/auth/status'); } catch { root.textContent = 'Cannot reach the server.'; return; }
  if (!status.loggedIn) return authScreen(status);
  try { await loadBase(); } catch (e) { return fail(e); }
  shell();
  if (!state.settings.company_name && !state.holders.length && location.hash !== '#/settings') location.hash = '#/settings';
  route();
}
setAuthLostHandler(() => { toast('Your session ended. Please sign in again.', true); boot(); });
window.addEventListener('hashchange', route);
boot();
