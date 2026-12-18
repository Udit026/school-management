// ---------- which school is this browser talking to ----------
// 1) subdomain  dps.localhost / dps.yoursite.com is resolved by the server from the address
// 2) ?school=dps in the address (remembered)  3) remembered choice
let activeSchool = null;
export const hostSchool = () => {
  const h = location.hostname;
  return h.endsWith('.localhost') && h.split('.').length === 2 ? h.split('.')[0] : null;
};
export function detectSchool() {
  const q = new URLSearchParams(location.search).get('school');
  if (q) localStorage.setItem('sms_school', q.trim().toLowerCase());
  activeSchool = hostSchool() || localStorage.getItem('sms_school') || null;
  return activeSchool;
}
export const setActiveSchool = (code) => { activeSchool = code; if (code && !hostSchool()) localStorage.setItem('sms_school', code); };
export const clearSchool = () => localStorage.removeItem('sms_school');
export const getSchoolCode = () => activeSchool;

// login token is kept per school (so switching schools never mixes sessions)
const tokenKey = () => 'sms_token:' + (activeSchool || '');
export const getToken = () => localStorage.getItem(tokenKey());
export const setToken = (t) => (t ? localStorage.setItem(tokenKey(), t) : localStorage.removeItem(tokenKey()));
export const setTokenFor = (code, t) => localStorage.setItem('sms_token:' + code, t);

// Super Admin (platform owner) session
const SA_KEY = 'sms_super_token';
export const getSuperToken = () => localStorage.getItem(SA_KEY);
export const setSuperToken = (t) => (t ? localStorage.setItem(SA_KEY, t) : localStorage.removeItem(SA_KEY));

// A double click must not save twice (two receipts, two purchases…): while a change is on its way,
// the very same request again gets the answer of the first one instead of being sent again.
const inFlight = new Map();
function request(method, url, body, opts = {}) {
  if (method === 'GET' || body instanceof FormData) return send(method, url, body, opts);
  let key;
  try { key = `${opts.platform ? 'P' : activeSchool}|${method}|${url}|${body == null ? '' : JSON.stringify(body)}`; } catch { return send(method, url, body, opts); }
  if (inFlight.has(key)) return inFlight.get(key);
  const p = send(method, url, body, opts).finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

async function send(method, url, body, opts = {}) {
  const headers = {};
  const token = opts.platform ? getSuperToken() : getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (!opts.platform && activeSchool) headers['X-School'] = activeSchool;
  const child = localStorage.getItem('child');
  if (child) headers['X-Student-Id'] = child;
  let payload = body;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch('/api' + url, { method, headers, body: payload });
  if (res.status === 401 && !opts.noRedirect) {
    if (opts.platform) {
      setSuperToken(null);
      if (!location.pathname.startsWith('/super/login')) location.href = '/super/login?expired=1';
    } else {
      setToken(null);
      if (!location.pathname.startsWith('/login')) location.href = '/login?expired=1';
    }
  }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) throw Object.assign(new Error((data && data.error) || `Request failed (${res.status})`), { code: data && data.code, status: res.status });
  return data;
}

// Super Admin API (/api/platform/...)
export const papi = {
  get: (url) => request('GET', '/platform' + url, null, { platform: true }),
  post: (url, body) => request('POST', '/platform' + url, body || {}, { platform: true }),
  put: (url, body) => request('PUT', '/platform' + url, body || {}, { platform: true }),
  del: (url, body) => request('DELETE', '/platform' + url, body || {}, { platform: true }),
  login: (username, password) => request('POST', '/platform/login', { username, password }, { platform: true, noRedirect: true }),
};

export const api = {
  get: (url, params) => {
    const qs = params ? '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString() : '';
    return request('GET', url + qs);
  },
  post: (url, body) => request('POST', url, body),
  put: (url, body) => request('PUT', url, body),
  del: (url) => request('DELETE', url),
  upload: (url, file, field = 'file') => {
    const fd = new FormData();
    fd.append(field, file);
    return request('POST', url, fd);
  },
  download: async (url, filename) => {
    const res = await fetch('/api' + url, { headers: { Authorization: `Bearer ${getToken()}`, ...(activeSchool ? { 'X-School': activeSchool } : {}) } });
    if (!res.ok) throw new Error('Download failed');
    const a = document.createElement('a');
    // files kept in cloud storage come back as a short-lived direct link
    if ((res.headers.get('content-type') || '').includes('application/json')) {
      const j = await res.json();
      if (!j.url) throw new Error('Download failed');
      a.href = j.url;
      a.download = filename;
      a.click();
      return;
    }
    const blob = await res.blob();
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  },
};

// ---------- formatting helpers ----------
export const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const inrShort = (n) => {
  n = Number(n || 0);
  if (Math.abs(n) >= 1e7) return '₹' + (n / 1e7).toFixed(2) + ' Cr';
  if (Math.abs(n) >= 1e5) return '₹' + (n / 1e5).toFixed(2) + ' L';
  if (Math.abs(n) >= 1e3) return '₹' + (n / 1e3).toFixed(1) + 'K';
  return '₹' + n;
};
export const fmtDate = (d) => {
  if (!d) return '—';
  const x = new Date(String(d).length === 10 ? d + 'T00:00:00' : d);
  if (isNaN(x)) return d;
  return x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const fmtTime = (t) => {
  if (!t) return '';
  const [h, m] = String(t).split(':');
  const hh = +h % 12 || 12;
  return `${hh}:${m} ${+h >= 12 ? 'PM' : 'AM'}`;
};
export const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const monthStart = () => today().slice(0, 8) + '01';
// "Class 5 – A", or just "Class 5" for a class that has no sections
export const classLabel = (course, section) => [course || '—', section].filter(Boolean).join(' – ');
// the year after an academic year: 2026-27 -> 2027-28
export const nextAcademicYear = (ay) => {
  const y = parseInt(String(ay || '').slice(0, 4), 10);
  return y ? `${y + 1}-${String(y + 2).slice(2)}` : '';
};
export const initials = (name = '') => name.split(' ').filter(Boolean).slice(0, 2).map((s) => s[0]).join('').toUpperCase();
export const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const timeAgo = (d) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 604800) return Math.floor(s / 86400) + 'd ago';
  return fmtDate(d);
};
