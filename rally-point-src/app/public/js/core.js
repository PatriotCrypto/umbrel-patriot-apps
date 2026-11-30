// Shared app state and API access.
import { toast } from './ui.js';

export const RP = { st: null, meta: null, render: null, go: null };

export async function api(method, url, body) {
  const opts = { method, headers: { 'x-rp': '1' } };
  if (body !== undefined) { opts.headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(url, opts); } catch (e) { throw new Error('Cannot reach the server'); }
  let j = null;
  try { j = await res.json(); } catch (e) { /* not json */ }
  if (!res.ok) throw new Error((j && j.error) || ('Request failed (' + res.status + ')'));
  return j;
}

export async function loadState() {
  RP.st = await api('GET', '/api/state');
  if (!RP.meta) RP.meta = await api('GET', '/api/meta');
  return RP.st;
}

export async function refresh() {
  await loadState();
  if (RP.render) RP.render();
}

// run an action, toast failures, refresh on success
export async function act(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg);
    await refresh();
    return r === undefined ? true : r;
  } catch (e) {
    toast(e.message, 'err');
    return false;
  }
}

export function go(view, sub) { if (RP.go) RP.go(view, sub); }

export const saveSettings = (patch, msg) => act(() => api('PUT', '/api/settings', patch), msg);
