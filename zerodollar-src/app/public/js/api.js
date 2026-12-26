async function req(method, url, body) {
  let res;
  try {
    res = await fetch('/api' + url, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch {
    throw new Error('Cannot reach the server. Check your connection.');
  }
  const isJson = (res.headers.get('content-type') || '').includes('json');
  const data = isJson ? await res.json() : null;
  if (res.status === 401 && data?.auth) window.dispatchEvent(new Event('zd-auth'));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}
export const api = {
  get: (u) => req('GET', u),
  post: (u, b = {}) => req('POST', u, b),
  put: (u, b = {}) => req('PUT', u, b),
  patch: (u, b = {}) => req('PATCH', u, b),
  del: (u, b) => req('DELETE', u, b)
};
