// Thin fetch wrapper; the token lives in sessionStorage (cleared when the tab closes).
const KEY = 'ais_token';

export const session = {
  get token() { return sessionStorage.getItem(KEY); },
  set token(v) { v ? sessionStorage.setItem(KEY, v) : sessionStorage.removeItem(KEY); },
  user: null,
};

export const canWrite = () => session.user?.role !== 'head';
export const isAdmin = () => session.user?.role === 'admin';

export const todayIso = () => new Date().toISOString().slice(0, 10);
export const addYear = (iso) => { const d = new Date(`${iso}T00:00:00`); d.setFullYear(d.getFullYear() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export class ApiError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export async function api(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(session.token ? { Authorization: `Bearer ${session.token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const isJson = (res.headers.get('content-type') || '').includes('application/json');
  const data = isJson ? await res.json() : await res.blob();
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login') onUnauthorized();
    const detail = Array.isArray(data.details) ? ': ' + data.details.map((d) => d.message).join('; ') : '';
    throw new ApiError(res.status, (data.error || 'Ошибка запроса') + detail, data.details);
  }
  return data;
}

export const get = (p) => api('GET', p);
export const post = (p, b) => api('POST', p, b ?? {});
export const patch = (p, b) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);

export const qs = (params) => {
  const u = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => { if (v !== '' && v !== undefined && v !== null) u.set(k, v); });
  const s = u.toString();
  return s ? `?${s}` : '';
};
