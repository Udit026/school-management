import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Inbox, CircleCheck, CircleAlert, Printer } from 'lucide-react';
import { api, initials } from './api';

/* ---------------- Toasts ---------------- */
let pushToast = () => {};
export const toast = {
  success: (m) => pushToast({ type: 'success', m }),
  error: (m) => pushToast({ type: 'error', m: m?.message || m }),
  info: (m) => pushToast({ type: 'info', m }),
};
export function Toaster() {
  const [list, setList] = useState([]);
  useEffect(() => {
    pushToast = (t) => {
      const id = Math.random();
      setList((l) => [...l, { ...t, id }]);
      setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), 3800);
    };
  }, []);
  return (
    <div className="toasts no-print">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.type}`}>
          {t.type === 'error' ? <CircleAlert size={18} /> : <CircleCheck size={18} />}
          <span>{t.m}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------------- Modal ---------------- */
export function Modal({ open, onClose, title, children, footer, size = '', printable = false }) {
  useEffect(() => {
    if (!open) return;
    const h = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${size}`}>
        <div className="modal-head no-print">
          <h3>{title}</h3>
          <div className="row">
            {printable && <button className="btn btn-sm" onClick={() => window.print()}><Printer size={15} /> Print</button>}
            <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close"><X size={18} /></button>
          </div>
        </div>
        <div className={`modal-body ${printable ? 'print-area' : ''}`}>{children}</div>
        {footer && <div className="modal-foot no-print">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

/* ---------------- Confirm ---------------- */
let confirmFn = null;
export const confirmDialog = (message, opts = {}) => new Promise((resolve) => confirmFn?.({ message, ...opts, resolve }));
export function ConfirmHost() {
  const [s, setS] = useState(null);
  useEffect(() => { confirmFn = setS; }, []);
  const [typed, setTyped] = useState('');
  if (!s) return null;
  const close = (v) => { s.resolve(v); setS(null); setTyped(''); };
  // typeText: the person must type this word first (for actions that remove a lot at once)
  const blocked = !!s.typeText && typed.trim().toUpperCase() !== String(s.typeText).toUpperCase();
  return (
    <Modal open title={s.title || 'Please confirm'} onClose={() => close(false)} size="sm"
      footer={<><button className="btn" onClick={() => close(false)}>Cancel</button><button className={`btn ${s.danger === false ? 'btn-primary' : 'btn-danger'}`} disabled={blocked} onClick={() => close(true)}>{s.okText || 'Confirm'}</button></>}>
      <p style={{ margin: 0 }}>{s.message}</p>
      {s.typeText && <div className="mt"><div className="small">Type <b>{s.typeText}</b> to confirm</div>
        <input className="input mt" style={{ marginTop: 6 }} autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !blocked && close(true)} /></div>}
    </Modal>
  );
}

/* ---------------- Badge ---------------- */
const STATUS_COLORS = {
  green: ['active', 'paid', 'present', 'approved', 'returned', 'delivered', 'completed', 'closed', 'consumed', 'in use', 'pass', 'available', 'recovered', 'yes', 'income', 'solved', 'live', 'published', 'promotion'],
  red: ['inactive', 'unpaid', 'absent', 'rejected', 'overdue', 'cancelled', 'expired', 'lost', 'disposed', 'fail', 'no', 'expense', 'tc'],
  amber: ['pending', 'partial', 'late', 'in progress', 'under repair', 'issued', 'open', 'new', 'generated', 'half day', 'transfer'],
  blue: ['leave', 'on leave', 'refunded', 'attending course', 'in store', 'counseling', 'transferred', 'section change', 'graduated', 'alumni'],
};
export function Badge({ children, color, plain }) {
  let c = color;
  if (!c) {
    const v = String(children ?? '').toLowerCase();
    c = Object.keys(STATUS_COLORS).find((k) => STATUS_COLORS[k].includes(v)) || 'gray';
  }
  return <span className={`badge b-${c} ${plain ? 'plain' : ''}`}>{children}</span>;
}

/* ---------------- Misc ---------------- */
export function Stat({ icon: Icon, label, value, hint, tone = 'primary', onClick }) {
  return (
    <div className="card stat" onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined}>
      <div className={`ico tone-${tone}`}><Icon size={21} /></div>
      <div style={{ minWidth: 0 }}>
        <div className="label">{label}</div>
        <div className="value">{value}</div>
        {hint && <div className="hint">{hint}</div>}
      </div>
    </div>
  );
}

export function PageHeader({ title, subtitle, crumbs, children }) {
  return (
    <div className="page-head no-print">
      <div>
        {crumbs && <div className="crumbs">{crumbs}</div>}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs no-print">
      {tabs.map((t) => {
        const key = t.key ?? t;
        const Icon = t.icon;
        return (
          <button key={key} className={`tab ${value === key ? 'active' : ''}`} onClick={() => onChange(key)}>
            {Icon && <Icon size={15} />}{t.label ?? t}
            {t.count != null && <span className="badge b-gray plain">{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Pills({ options, value, onChange }) {
  return (
    <div className="pills">
      {options.map((o) => {
        const key = o.value ?? o;
        return <button key={key} className={`pill ${value === key ? 'active' : ''}`} onClick={() => onChange(key)}>{o.label ?? o}</button>;
      })}
    </div>
  );
}

export const Loading = () => <div className="loading-box"><div className="spinner" /></div>;
export const Empty = ({ text = 'No records found', icon: Icon = Inbox }) => <div className="empty"><Icon size={40} /><div>{text}</div></div>;

export function Avatar({ name, src, size = '' }) {
  if (src) return <img className={`avatar ${size}`} src={src} alt={name} />;
  const hue = [...(name || 'x')].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  return <div className={`avatar ${size}`} style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 55%), hsl(${(hue + 40) % 360} 70% 45%))` }}>{initials(name)}</div>;
}

export function Progress({ value, color }) {
  return <div className="progress"><div style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: color }} /></div>;
}

/* ---------------- Hooks ---------------- */
export function useFetch(url, params, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const key = JSON.stringify(params || {});
  const load = useCallback(async () => {
    if (!url) { setLoading(false); return; }
    setLoading(true);
    try { setData(await api.get(url, params)); setError(null); } catch (e) { setError(e.message); toast.error(e); } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, key, ...deps]);
  useEffect(() => { load(); }, [load]);
  return { data, loading, error, reload: load, setData };
}

const lookupCache = {};
// [list, loaded] - "loaded" tells an empty list apart from one that is still loading
export function useLookupState(name, params) {
  const key = name + JSON.stringify(params || {});
  const [state, setState] = useState({ key, list: lookupCache[key] || [], loaded: !!lookupCache[key] });
  useEffect(() => {
    if (!name) { setState({ key, list: [], loaded: true }); return; }
    let alive = true;
    if (lookupCache[key]) setState({ key, list: lookupCache[key], loaded: true });
    else setState({ key, list: [], loaded: false });
    api.get('/lookup/' + name, params).then((d) => { lookupCache[key] = d; if (alive) setState({ key, list: d, loaded: true }); }).catch(() => { if (alive) setState({ key, list: [], loaded: true }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // while a new key is loading, never show the list of the previous key
  return state.key === key ? [state.list, state.loaded] : [lookupCache[key] || [], !!lookupCache[key]];
}
export function useLookup(name, params) {
  return useLookupState(name, params)[0];
}
export const clearLookupCache = () => Object.keys(lookupCache).forEach((k) => delete lookupCache[k]);

export function useDebounce(v, ms = 300) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

export function useClickOutside(cb) {
  const ref = useRef();
  useEffect(() => {
    const h = (e) => ref.current && !ref.current.contains(e.target) && cb();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [cb]);
  return ref;
}
