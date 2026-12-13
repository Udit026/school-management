import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Upload } from 'lucide-react';
import { useLookup, useLookupState, toast } from './ui';
import { api } from './api';

/* Searchable select (combobox) */
export function SearchSelect({ options = [], value, onChange, placeholder = 'Select…', disabled, allowClear = true, small }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef();
  useEffect(() => {
    const h = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const selected = options.find((o) => String(o.id ?? o.value) === String(value));
  const filtered = useMemo(() => {
    const s = q.toLowerCase();
    return options.filter((o) => String(o.label).toLowerCase().includes(s)).slice(0, 150);
  }, [options, q]);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button type="button" disabled={disabled} className={`input ${small ? 'input-sm' : ''}`} onClick={() => setOpen((o) => !o)}
        style={{ textAlign: 'left', display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', gap: 6 }}>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: selected ? 'var(--text)' : 'var(--text-3)' }}>{selected ? selected.label : placeholder}</span>
        <ChevronDown size={15} style={{ flexShrink: 0, color: 'var(--text-3)' }} />
      </button>
      {open && (
        <div className="card" style={{ position: 'absolute', zIndex: 60, top: 'calc(100% + 4px)', left: 0, right: 0, minWidth: 240, boxShadow: 'var(--shadow-lg)', overflow: 'hidden' }}>
          <div style={{ padding: 8, borderBottom: '1px solid var(--border)' }}>
            <input autoFocus className="input input-sm" placeholder="Type to search…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div style={{ maxHeight: 260, overflowY: 'auto' }}>
            {allowClear && value && <div className="chat-item" style={{ padding: '8px 12px', color: 'var(--text-3)' }} onClick={() => { onChange(''); setOpen(false); }}>— Clear —</div>}
            {filtered.map((o) => (
              <div key={o.id ?? o.value} className={`chat-item ${String(o.id ?? o.value) === String(value) ? 'active' : ''}`} style={{ padding: '8px 12px', fontSize: 13.5 }}
                onClick={() => { onChange(o.id ?? o.value, o); setOpen(false); setQ(''); }}>{o.label}</div>
            ))}
            {!filtered.length && <div className="faint small" style={{ padding: 12 }}>No matches</div>}
          </div>
        </div>
      )}
    </div>
  );
}

export function LookupSelect({ lookup, params, value, onChange, placeholder, small, disabled }) {
  const list = useLookup(lookup, params);
  if (list.length > 12) return <SearchSelect small={small} options={list} value={value} onChange={onChange} placeholder={placeholder} disabled={disabled} />;
  return (
    <select className={`input ${small ? 'input-sm' : ''}`} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value, list.find((x) => String(x.id) === e.target.value))}>
      <option value="">{placeholder || 'Select…'}</option>
      {list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
    </select>
  );
}

/* Section of a class. Every school defines its own sections per class (Courses → Sections).
   - a class without sections shows "No sections" and the value stays empty
   - allowAll: an "All sections" choice (value '') for filters / reports
   - a class with exactly one open section gets it pre-selected in forms (autoFirst: always pick the first) */
export function SectionSelect({ courseId, value, onChange, allowAll, small, includeClosed, disabled, placeholder, autoFirst }) {
  const [list, loaded] = useLookupState(courseId ? 'sections' : null, courseId ? { course_id: courseId, ...(includeClosed ? { all: '1' } : {}) } : null);
  const cls = `input ${small ? 'input-sm' : ''}`;
  const has = (v) => list.some((x) => String(x.id) === String(v));
  useEffect(() => {
    if (!courseId || !loaded) return;
    const first = list.length && !allowAll && (autoFirst || list.length === 1) ? list[0].id : '';
    if (value && !has(value)) onChange(first);
    else if (!value && first) onChange(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId, loaded, list]);
  if (!courseId) return <select className={cls} disabled><option>Select class first</option></select>;
  if (loaded && !list.length) return <select className={cls} disabled title="This class has no sections. Add them in Courses → Sections."><option>No sections</option></select>;
  return (
    <select className={cls} value={value ?? ''} disabled={disabled || !loaded} onChange={(e) => onChange(e.target.value)}>
      {allowAll ? <option value="">All sections</option> : <option value="">{placeholder || 'Select section…'}</option>}
      {list.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}{o.capacity ? ` (${o.students}/${o.capacity})` : ''}{!o.is_active ? ' – closed' : ''}
        </option>
      ))}
    </select>
  );
}

export function ImageInput({ value, onChange }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="row">
      <input className="input" placeholder="Image URL or upload" value={value || ''} onChange={(e) => onChange(e.target.value)} />
      <label className="btn" style={{ flexShrink: 0 }}>
        <Upload size={15} /> {busy ? '…' : 'Upload'}
        <input type="file" accept="image/*" hidden onChange={async (e) => {
          const f = e.target.files[0]; if (!f) return;
          setBusy(true);
          try { const r = await api.upload('/upload', f); onChange(r.url); } catch (er) { toast.error(er); } finally { setBusy(false); }
        }} />
      </label>
      {value && <img src={value} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 8 }} />}
    </div>
  );
}

export function FieldInput({ f, value, onChange, values }) {
  const v = value ?? '';
  switch (f.type) {
    case 'select':
      return (
        <select className="input" value={v} onChange={(e) => onChange(e.target.value)} required={f.required}>
          <option value="">{f.placeholder || 'Select…'}</option>
          {(f.options || []).map((o) => typeof o === 'string' ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    case 'lookup':
      return <LookupSelect lookup={f.lookup} params={typeof f.lookupParams === 'function' ? f.lookupParams(values) : f.lookupParams} value={v} onChange={(x) => onChange(x)} placeholder={f.placeholder} />;
    case 'textarea':
      return <textarea className="input" rows={f.rows || 3} value={v} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} required={f.required} />;
    case 'checkbox':
      return <label className="check"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} /> {f.checkLabel || 'Yes'}</label>;
    case 'section': // f.course(values) gives the class id
      return <SectionSelect courseId={f.course ? f.course(values) : values.course_id} value={v} onChange={(x) => onChange(x)} allowAll={f.allowAll} />;
    case 'image':
      return <ImageInput value={v} onChange={onChange} />;
    default:
      return <input className="input" type={f.type || 'text'} step={f.step || (f.type === 'number' ? 'any' : undefined)} value={f.type === 'time' && v ? String(v).slice(0, 5) : v}
        onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} required={f.required} min={f.min} max={f.max} />;
  }
}

export function FormFields({ fields, values, setValues, cols }) {
  return (
    <div className={`form-grid ${cols === 3 ? 'cols-3' : ''}`}>
      {fields.filter((f) => !f.showIf || f.showIf(values)).map((f) => (
        <div key={f.name} className={`field ${f.full || f.type === 'textarea' ? 'full' : ''}`}>
          {f.type !== 'checkbox' || f.label ? <label>{f.label}{f.required && <span className="req"> *</span>}</label> : null}
          <FieldInput f={f} value={values[f.name]} values={values} onChange={(v) => setValues((s) => ({ ...s, [f.name]: v, ...(f.onChangeSet ? f.onChangeSet(v, s) : {}) }))} />
          {f.hint && <span className="field-hint">{f.hint}</span>}
        </div>
      ))}
    </div>
  );
}

export const validate = (fields, values) => {
  for (const f of fields) {
    if (f.showIf && !f.showIf(values)) continue;
    if (f.required && (values[f.name] === undefined || values[f.name] === null || values[f.name] === '')) return `${f.label} is required`;
  }
  return null;
};
