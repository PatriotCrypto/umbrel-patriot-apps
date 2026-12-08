// Thin wrapper around fetch. Every call stays on this server.
export class ApiError extends Error { constructor(msg, status, data) { super(msg); this.status = status; this.data = data; } }
let onAuthLost = () => {};
export const setAuthLostHandler = (f) => { onAuthLost = f; };

export async function api(method, url, body, opts = {}) {
  const headers = { 'X-Requested-With': 'owner-app', ...(opts.headers || {}) };
  let payload;
  if (body instanceof Blob || body instanceof ArrayBuffer) payload = body;
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' });
  const type = res.headers.get('content-type') || '';
  if (opts.raw && res.ok) return res;
  const data = type.includes('json') ? await res.json().catch(() => ({})) : null;
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) onAuthLost();
    throw new ApiError((data && data.error) || 'Something went wrong.', res.status, data);
  }
  return data;
}
export const get = (u) => api('GET', u);
export const post = (u, b) => api('POST', u, b ?? {});
export const put = (u, b) => api('PUT', u, b ?? {});
export const patch = (u, b) => api('PATCH', u, b ?? {});

export async function saveBlob(res, fallbackName) {
  const cd = res.headers.get('content-disposition') || '';
  const m = /filename\*=UTF-8''([^;]+)/.exec(cd) || /filename="([^"]+)"/.exec(cd);
  const name = m ? decodeURIComponent(m[1]) : fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export async function openBlobPdf(method, url, body) {
  const res = await api(method, url, body, { raw: true });
  const blob = await res.blob();
  const u = URL.createObjectURL(blob);
  window.open(u, '_blank');
  setTimeout(() => URL.revokeObjectURL(u), 120000);
}
export async function download(method, url, body, fallback) { await saveBlob(await api(method, url, body, { raw: true }), fallback); }

export function uploadDoc(file, meta, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/documents');
    x.setRequestHeader('X-Requested-With', 'owner-app');
    x.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    x.setRequestHeader('X-Doc-Meta', btoa(unescape(encodeURIComponent(JSON.stringify(meta)))));
    x.upload.onprogress = (e) => onProgress && e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => { let d = {}; try { d = JSON.parse(x.responseText); } catch { /* not json */ } x.status < 300 ? resolve(d) : reject(new ApiError(d.error || 'Upload failed.', x.status, d)); };
    x.onerror = () => reject(new ApiError('Upload failed. Check your connection.', 0));
    x.send(file);
  });
}
