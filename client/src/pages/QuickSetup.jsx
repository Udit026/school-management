// Quick Setup: a school's classes, sections, subjects and fees in a few minutes instead of one record at a time.
// Everything is shown first (preview) and nothing that already exists is made twice, so it is safe to run again.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Wand2, Layers, BookOpen, IndianRupee, FileSpreadsheet, Download, Upload, CircleCheck, CircleAlert, Save, UserPlus, KeyRound, Clock } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { exportCSV } from '../lib/DataTable';
import { Badge, Empty, Loading, Modal, PageHeader, Tabs, toast, useFetch, useLookup, useLookupState, confirmDialog, clearLookupCache } from '../lib/ui';
import { parseCSV, cell } from './Import';

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
const STYLES = [
  { value: 'Class', label: 'Class 1', fmt: (n) => `Class ${n}` },
  { value: 'Grade', label: 'Grade 1', fmt: (n) => `Grade ${n}` },
  { value: 'Std', label: 'Std 1', fmt: (n) => `Std ${n}` },
  { value: 'Roman', label: 'Class I', fmt: (n) => `Class ${ROMAN[n]}` },
];
const LEVELS = [
  { key: 'pre', label: 'Pre-primary', names: 'Nursery, LKG, UKG', on: true, sections: 'A', subjects: 'English, Hindi, Maths, EVS, Drawing, Rhymes' },
  { key: 'pri', label: 'Primary', from: 1, to: 5, on: true, sections: 'A, B', subjects: 'English, Hindi, Maths, EVS, Computer, GK, Art' },
  { key: 'mid', label: 'Middle', from: 6, to: 8, on: true, sections: 'A, B', subjects: 'English, Hindi, Maths, Science, Social Science, Sanskrit, Computer' },
  { key: 'sec', label: 'Secondary', from: 9, to: 10, on: true, sections: 'A, B', subjects: 'English, Hindi, Maths, Science, Social Science, Computer Applications' },
  { key: 'sen', label: 'Senior Secondary', from: 11, to: 12, on: false, sections: 'A', subjects: 'English, Physical Education' },
];
const STREAMS = {
  Science: 'English, Physics, Chemistry, Maths, Biology, Computer Science, Physical Education',
  Commerce: 'English, Accountancy, Business Studies, Economics, Maths, Physical Education',
  Arts: 'English, History, Political Science, Geography, Economics, Hindi, Physical Education',
};
const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const FREQS = ['Monthly', 'Quarterly', 'Yearly', 'One-time'];

// the number in a class name ("Class 7", "Grade VII", "Std 11 Science") → 7 / 7 / 11; Nursery, LKG… → 0
function classNo(name) {
  const m = String(name).match(/\b(\d{1,2})\b/);
  if (m) return +m[1];
  const r = String(name).toUpperCase().match(/\b(XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I)\b/);
  return r ? ROMAN.indexOf(r[1]) : 0;
}
const levelOf = (name) => { const n = classNo(name); return n === 0 ? 'pre' : n <= 5 ? 'pri' : n <= 8 ? 'mid' : n <= 10 ? 'sec' : 'sen'; };

function Result({ r }) {
  if (!r) return null;
  const made = r.classes_created.length + r.sections_created.length;
  return (
    <div className={`notice ${made ? 'ok' : 'info'} mt`} style={{ display: 'block' }}>
      {r.dry_run ? <b>Preview: this will be made</b> : <b><CircleCheck size={15} /> Done</b>}
      <div className="small mt" style={{ marginTop: 6 }}>
        New classes: <b>{r.classes_created.length}</b>{r.classes_created.length ? ` (${r.classes_created.join(', ')})` : ''}<br />
        New sections: <b>{r.sections_created.length}</b>
        {!!(r.classes_existing.length || r.sections_existing.length) && <><br /><span className="muted">Already there, left as they are: {r.classes_existing.length} classes, {r.sections_existing.length} sections</span></>}
      </div>
    </div>
  );
}

/* ---------- 1. classes & sections from a template ---------- */
function StructureStep({ onDone }) {
  const [style, setStyle] = useState('Class');
  const [levels, setLevels] = useState(LEVELS.map((l) => ({ ...l })));
  const [streams, setStreams] = useState({ Science: true, Commerce: true, Arts: false });
  const [streamMode, setStreamMode] = useState('classes');
  const [capacity, setCapacity] = useState(40);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, patch) => { setLevels(levels.map((l) => (l.key === k ? { ...l, ...patch } : l))); setPreview(null); };
  const fmt = STYLES.find((s) => s.value === style).fmt;

  const items = useMemo(() => {
    const out = [];
    for (const l of levels) {
      if (!l.on) continue;
      if (l.key === 'pre') { list(l.names).forEach((n) => out.push({ name: n, sections: list(l.sections) })); continue; }
      const from = Math.max(1, Math.min(12, +l.from || 1)); const to = Math.max(from, Math.min(12, +l.to || from));
      for (let n = from; n <= to; n++) {
        const st = Object.keys(STREAMS).filter((s) => streams[s]);
        if (l.key === 'sen' && st.length && streamMode === 'classes') st.forEach((s) => out.push({ name: `${fmt(n)} ${s}`, sections: list(l.sections) }));
        else if (l.key === 'sen' && st.length && streamMode === 'sections') out.push({ name: fmt(n), sections: st });
        else out.push({ name: fmt(n), sections: list(l.sections) });
      }
    }
    return out.map((x) => ({ ...x, capacity }));
  }, [levels, style, streams, streamMode, capacity]);

  const send = async (dry) => {
    if (!items.length) return toast.error('Tick at least one level');
    if (!dry && !(await confirmDialog(`Make ${preview?.classes_created.length ?? ''} classes and ${preview?.sections_created.length ?? ''} sections now?`, { danger: false, okText: 'Create' }))) return;
    setBusy(true);
    try {
      const r = await api.post('/setup/structure', { items, dry_run: dry });
      setPreview(r);
      if (!dry) { clearLookupCache(); toast.success(`${r.classes_created.length} classes and ${r.sections_created.length} sections made`); onDone?.(); }
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  return (
    <div className="card card-pad">
      <h3 style={{ marginTop: 0 }}>Make all classes and sections from a template</h3>
      <p className="small muted">Tick the levels your school has, change the sections if needed, press <b>Preview</b>, then <b>Create</b>. Classes and sections that already exist are left as they are.</p>
      <div className="row mb" style={{ flexWrap: 'wrap' }}>
        <span className="small"><b>Class names like</b></span>
        {STYLES.map((s) => <label key={s.value} className="check small"><input type="radio" name="style" checked={style === s.value} onChange={() => { setStyle(s.value); setPreview(null); }} /> {s.label}</label>)}
        <span className="small" style={{ marginLeft: 12 }}><b>Seats per section</b></span>
        <input className="input input-sm" type="number" min="1" max="1000" style={{ width: 80 }} value={capacity} onChange={(e) => { setCapacity(e.target.value); setPreview(null); }} />
      </div>
      <div className="table-wrap"><table className="table">
        <thead><tr><th style={{ width: 40 }} /><th>Level</th><th>Classes</th><th>Sections in each class</th></tr></thead>
        <tbody>{levels.map((l) => (
          <tr key={l.key} style={l.on ? undefined : { opacity: 0.5 }}>
            <td><input type="checkbox" checked={l.on} onChange={(e) => set(l.key, { on: e.target.checked })} /></td>
            <td><b>{l.label}</b></td>
            <td>{l.key === 'pre'
              ? <input className="input input-sm" value={l.names} onChange={(e) => set(l.key, { names: e.target.value })} placeholder="Nursery, LKG, UKG" />
              : <div className="row"><span className="small">from</span><input className="input input-sm" type="number" min="1" max="12" style={{ width: 64 }} value={l.from} onChange={(e) => set(l.key, { from: e.target.value })} />
                <span className="small">to</span><input className="input input-sm" type="number" min="1" max="12" style={{ width: 64 }} value={l.to} onChange={(e) => set(l.key, { to: e.target.value })} /></div>}</td>
            <td>{l.key === 'sen' && streamMode === 'sections' && Object.values(streams).some(Boolean)
              ? <span className="small muted">the streams are the sections</span>
              : <input className="input input-sm" value={l.sections} onChange={(e) => set(l.key, { sections: e.target.value })} placeholder="A, B, C (empty = no sections)" />}</td>
          </tr>))}</tbody>
      </table></div>
      {levels.find((l) => l.key === 'sen').on && (
        <div className="card-pad" style={{ background: 'var(--surface-2, transparent)', borderRadius: 10 }}>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <b className="small">Streams in 11–12:</b>
            {Object.keys(STREAMS).map((s) => <label key={s} className="check small"><input type="checkbox" checked={streams[s]} onChange={(e) => { setStreams({ ...streams, [s]: e.target.checked }); setPreview(null); }} /> {s}</label>)}
            <b className="small" style={{ marginLeft: 12 }}>Make each stream</b>
            <label className="check small"><input type="radio" name="sm" checked={streamMode === 'classes'} onChange={() => { setStreamMode('classes'); setPreview(null); }} /> a separate class ({fmt(11)} Science)</label>
            <label className="check small"><input type="radio" name="sm" checked={streamMode === 'sections'} onChange={() => { setStreamMode('sections'); setPreview(null); }} /> a section ({fmt(11)} – Science)</label>
          </div>
        </div>
      )}
      <div className="mt small"><b>{items.length} classes:</b> <span className="muted">{items.map((x) => x.name + (x.sections.length ? ` (${x.sections.join(', ')})` : '')).join(' · ') || '—'}</span></div>
      <div className="row mt">
        <button className="btn" disabled={busy} onClick={() => send(true)}>Preview</button>
        <button className="btn btn-primary" disabled={busy || !preview || !preview.dry_run || !(preview.classes_created.length + preview.sections_created.length)} onClick={() => send(false)}><Wand2 size={15} /> Create</button>
      </div>
      <Result r={preview} />
    </div>
  );
}

/* ---------- 2. subjects ---------- */
function SubjectsStep() {
  const [courses, loaded] = useLookupState('courses');
  const [picked, setPicked] = useState([]);
  const [names, setNames] = useState('');
  const [max, setMax] = useState(100);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [gridClass, setGridClass] = useState('');
  const [tick, setTick] = useState(0);
  if (!loaded) return <Loading />;
  if (!courses.length) return <div className="card"><Empty text="Make the classes first (step 1)" icon={Layers} /></div>;
  const byLevel = (k) => courses.filter((c) => levelOf(c.label) === k).map((c) => c.id);
  const choose = (ids) => { setPicked(ids); setPreview(null); const lv = courses.find((c) => c.id === ids[0]); if (lv && (!names.trim() || [...LEVELS.map((l) => l.subjects), ...Object.values(STREAMS)].includes(names))) setNames((LEVELS.find((l) => l.key === levelOf(lv.label)) || {}).subjects || ''); };
  const send = async (dry) => {
    setBusy(true);
    try {
      const r = await api.post('/setup/subjects', { course_ids: picked, names, max_marks: max, dry_run: dry });
      setPreview(r);
      if (!dry) { clearLookupCache(); setTick(tick + 1); toast.success(`${r.created.length} subjects made`); }
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="card card-pad mb">
        <h3 style={{ marginTop: 0 }}>Add the same subjects to many classes</h3>
        <div className="small"><b>1. Choose the classes</b> <span className="muted">(or a whole level)</span></div>
        <div className="row mt" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          <button className="btn btn-sm" onClick={() => choose(courses.map((c) => c.id))}>All</button>
          {LEVELS.map((l) => byLevel(l.key).length ? <button key={l.key} className="btn btn-sm" onClick={() => choose(byLevel(l.key))}>{l.label}</button> : null)}
          <button className="btn btn-sm" onClick={() => choose([])}>None</button>
        </div>
        <div className="row mt" style={{ flexWrap: 'wrap', gap: 10, marginTop: 8 }}>
          {courses.map((c) => <label key={c.id} className="check small"><input type="checkbox" checked={picked.includes(c.id)} onChange={(e) => { setPicked(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id)); setPreview(null); }} /> {c.label}</label>)}
        </div>
        <div className="small mt"><b>2. Subjects</b> <span className="muted">separated by commas. Use a suggested list:</span></div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          {LEVELS.map((l) => <button key={l.key} className="btn btn-sm btn-ghost" onClick={() => { setNames(l.subjects); setPreview(null); }}>{l.label}</button>)}
          {Object.keys(STREAMS).map((s) => <button key={s} className="btn btn-sm btn-ghost" onClick={() => { setNames(STREAMS[s]); setPreview(null); }}>11–12 {s}</button>)}
        </div>
        <textarea className="input mt" rows={2} value={names} onChange={(e) => { setNames(e.target.value); setPreview(null); }} placeholder="English, Hindi, Maths, Science" />
        <div className="row mt">
          <span className="small">Max marks</span><input className="input input-sm" type="number" style={{ width: 90 }} value={max} onChange={(e) => setMax(e.target.value)} />
          <div className="grow" />
          <button className="btn" disabled={busy || !picked.length || !names.trim()} onClick={() => send(true)}>Preview</button>
          <button className="btn btn-primary" disabled={busy || !preview?.dry_run || !preview.created.length} onClick={() => send(false)}><BookOpen size={15} /> Add subjects</button>
        </div>
        {preview && <div className={`notice ${preview.created.length ? 'ok' : 'info'} mt`} style={{ display: 'block' }}>
          <b>{preview.dry_run ? 'Preview: ' : 'Done: '}{preview.created.length} new subjects</b>
          {!!preview.existing.length && <span className="small muted"> · {preview.existing.length} already there (left as they are)</span>}
        </div>}
      </div>
      <TeacherGrid courses={courses} value={gridClass} onChange={setGridClass} tick={tick} />
    </>
  );
}

// many teachers at once: one per line "Name, Phone, Subject"; optional teacher logins (shown once, can be downloaded)
function AddTeachers({ onClose, onDone }) {
  const [text, setText] = useState('');
  const [logins, setLogins] = useState(true);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState(null);
  const lines = text.split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((x) => x[0]);
  const save = async () => {
    if (!lines.length) return toast.error('Write at least one teacher, e.g. Anita Sharma, 9876543210, Maths');
    if (lines.some((x) => x[1] && !/^[0-9+ -]{6,20}$/.test(x[1]))) return toast.error('A phone number is not valid (second value on the line)');
    setBusy(true);
    const out = [];
    try {
      for (const [name, phone, subject] of lines) {
        const parts = name.split(/\s+/);
        const st = await api.post('/r/staff', { first_name: parts.shift(), last_name: parts.join(' ') || null, phone: phone || null, department: subject || null, designation: 'Teacher', staff_type: 'Permanent', status: 'Active' });
        const row = { name, staff_no: st.staff_no, subject: subject || '' };
        if (logins) { try { const a = await api.post(`/hr/staff/${st.id}/account`, { role: 'teacher' }); row.username = a.username; row.password = a.password; } catch (e) { row.username = '—'; row.password = e.message; } }
        out.push(row);
      }
      clearLookupCache(); setMade(out); onDone?.(); toast.success(`${out.length} teacher(s) added`);
    } catch (e) { toast.error(`${e.message || e}${out.length ? ` (${out.length} were added before this)` : ''}`); if (out.length) { clearLookupCache(); setMade(out); onDone?.(); } } finally { setBusy(false); }
  };
  const download = () => exportCSV('teacher-logins', [{ key: 'name', label: 'Teacher' }, { key: 'staff_no', label: 'Staff No' }, { key: 'subject', label: 'Subject' }, { key: 'username', label: 'Username' }, { key: 'password', label: 'Password' }], made);
  return (
    <Modal open onClose={onClose} size="lg" title="Add teachers"
      footer={made ? <><button className="btn" onClick={onClose}>Close</button>{made.some((m) => m.password) && <button className="btn btn-primary" onClick={download}><KeyRound size={15} /> Download logins</button>}</>
        : <><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !lines.length} onClick={save}><UserPlus size={15} /> {busy ? 'Adding…' : `Add ${lines.length || ''} teacher(s)`}</button></>}>
      {!made ? <>
        <p className="small muted" style={{ marginTop: 0 }}>One teacher per line: <b>Name, Phone, Subject</b>. Only the name is needed. More details (salary, qualification…) can be filled later in HR → Faculty / Staff.</p>
        <textarea className="input" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Anita Sharma, 9876543210, Maths\nRahul Verma, 9811122233, English\nPooja Negi'} />
        <label className="check mt"><input type="checkbox" checked={logins} onChange={(e) => setLogins(e.target.checked)} /> Make a teacher login for each (they can then see their time table, mark attendance, enter marks)</label>
      </> : <>
        <div className="notice ok mb" style={{ display: 'block' }}><CircleCheck size={15} /> <b>{made.length} teacher(s) added.</b> {made.some((m) => m.password) && 'Download the logins now: the passwords are shown only once.'}</div>
        <div className="table-wrap"><table className="table"><thead><tr><th>Teacher</th><th>Staff No</th><th>Username</th><th>Password</th></tr></thead>
          <tbody>{made.map((m, i) => <tr key={i}><td>{m.name}</td><td>{m.staff_no}</td><td className="mono">{m.username || '—'}</td><td className="mono">{m.password || '—'}</td></tr>)}</tbody></table></div>
      </>}
    </Modal>
  );
}

function TeacherGrid({ courses, value, onChange, tick }) {
  const { can, moduleOn } = useAuth();
  const canAdd = moduleOn('hr') && can('hr', true);
  const [adding, setAdding] = useState(false);
  const [staffTick, setStaffTick] = useState(0);
  // every active staff member can teach a subject; those without a login are marked
  const [teachers, teachersLoaded] = useLookupState('staff', { _t: staffTick || undefined });
  const { data, loading, reload } = useFetch(value ? '/r/subjects' : null, { course_id: value, limit: 200 }, [tick]);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setRows((data?.rows || []).map((s) => ({ ...s }))); }, [data]);
  const upd = (id, k, v) => setRows(rows.map((r) => (r.id === id ? { ...r, [k]: v, _dirty: true } : r)));
  const save = async () => {
    const dirty = rows.filter((r) => r._dirty).map((r) => ({ id: r.id, teacher_id: r.teacher_id || null, periods_per_week: r.periods_per_week === '' ? null : r.periods_per_week, max_marks: r.max_marks }));
    if (!dirty.length) return toast.info('Nothing changed');
    setBusy(true);
    try { const r = await api.put('/setup/subjects', { rows: dirty }); toast.success(`${r.saved} subjects saved`); reload(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <div className="table-tools"><h3 style={{ margin: 0 }}>Teachers & periods of a class's subjects</h3><div className="grow" />
        {canAdd && <button className="btn" onClick={() => setAdding(true)}><UserPlus size={15} /> Add teachers</button>}
        <select className="input" value={value} onChange={(e) => onChange(e.target.value)}><option value="">Choose a class…</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
        <button className="btn btn-primary" disabled={busy || !rows.some((r) => r._dirty)} onClick={save}><Save size={15} /> Save</button></div>
      {adding && <AddTeachers onClose={() => setAdding(false)} onDone={() => setStaffTick(Date.now())} />}
      {teachersLoaded && !teachers.length && <div className="card-pad" style={{ paddingTop: 0 }}><div className="notice info" style={{ display: 'block' }}>
        <b>No teachers yet.</b> {canAdd ? <>Press <b>Add teachers</b> to add them here (one per line), or add them in <Link to="/app/hr/staff">HR → Faculty / Staff</Link>.</> : 'Ask the administrator to add the staff first (HR → Faculty / Staff).'}
      </div></div>}
      {!value ? <Empty text="Choose a class to give its subjects a teacher and periods per week (the time table generator uses these)" icon={BookOpen} />
        : loading ? <Loading /> : !rows.length ? <Empty text="This class has no subjects yet" /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Subject</th><th>Teacher</th><th style={{ width: 140 }}>Periods / week</th><th style={{ width: 120 }}>Max marks</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id}>
            <td><b>{r.name}</b> <span className="tiny faint">{r.code}</span></td>
            <td><select className="input input-sm" value={r.teacher_id || ''} onChange={(e) => upd(r.id, 'teacher_id', e.target.value ? +e.target.value : null)}><option value="">— none —</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.label}{t.user_id ? '' : ' – no login yet'}</option>)}</select></td>
            <td><input className="input input-sm" type="number" min="0" max="60" value={r.periods_per_week ?? ''} onChange={(e) => upd(r.id, 'periods_per_week', e.target.value)} /></td>
            <td><input className="input input-sm" type="number" min="1" max="1000" value={r.max_marks ?? ''} onChange={(e) => upd(r.id, 'max_marks', e.target.value)} /></td>
          </tr>)}</tbody>
        </table></div>)}
    </div>
  );
}

/* ---------- 3. fees grid ---------- */
function FeesStep({ refresh }) {
  const { data, loading, reload } = useFetch('/setup/fees', null, [refresh]);
  const [cols, setCols] = useState([]);
  const [vals, setVals] = useState({});
  const [orig, setOrig] = useState({});
  const [newCol, setNewCol] = useState({ fee_type: '', frequency: 'Monthly' });
  const [same, setSame] = useState({});
  const [busy, setBusy] = useState(false);
  const k = (cid, ft) => `${cid}|${ft.toLowerCase()}`;
  useEffect(() => {
    if (!data) return;
    setCols(data.columns.map((c) => ({ ...c })));
    const v = {}; data.cells.forEach((x) => { v[k(x.course_id, x.fee_type)] = String(+x.amount); });
    setVals(v); setOrig(v);
  }, [data]);
  if (loading && !data) return <Loading />;
  if (!data?.classes.length) return <div className="card"><Empty text="Make the classes first (step 1)" icon={Layers} /></div>;
  const addCol = () => {
    const ft = newCol.fee_type.trim();
    if (!ft) return toast.error('Write the fee name, e.g. Tuition Fee');
    if (cols.some((c) => c.fee_type.toLowerCase() === ft.toLowerCase())) return toast.error('That fee is already a column');
    setCols([...cols, { fee_type: ft, frequency: newCol.frequency, refundable: false, isNew: true }]); setNewCol({ fee_type: '', frequency: 'Monthly' });
  };
  const fillAll = (ft) => { const a = same[ft]; if (a === undefined || a === '') return; const v = { ...vals }; data.classes.forEach((c) => { v[k(c.id, ft)] = a; }); setVals(v); };
  const changed = Object.keys(vals).filter((key) => vals[key] !== '' && vals[key] !== orig[key]);
  const save = async () => {
    const cells = changed.map((key) => { const [cid] = key.split('|'); const col = cols.find((c) => k(cid, c.fee_type) === key); return { course_id: +cid, fee_type: col.fee_type, amount: vals[key] }; });
    setBusy(true);
    try {
      const r = await api.put('/setup/fees', { columns: cols.map(({ fee_type, frequency, refundable }) => ({ fee_type, frequency, refundable })), cells });
      toast.success(`Saved: ${r.created} new, ${r.updated} changed`); reload();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <div className="table-tools"><h3 style={{ margin: 0 }}>Fee structure of every class</h3><div className="grow" />
        <input className="input" placeholder="New fee, e.g. Transport Fee" value={newCol.fee_type} onChange={(e) => setNewCol({ ...newCol, fee_type: e.target.value })} />
        <select className="input" value={newCol.frequency} onChange={(e) => setNewCol({ ...newCol, frequency: e.target.value })}>{FREQS.map((f) => <option key={f}>{f}</option>)}</select>
        <button className="btn" onClick={addCol}>Add column</button>
        <button className="btn btn-primary" disabled={busy || !changed.length} onClick={save}><Save size={15} /> Save {changed.length ? `(${changed.length})` : ''}</button></div>
      <div className="card-pad small muted" style={{ paddingTop: 0 }}>Type the amount for each class. An empty box changes nothing (no fee is deleted here; use Fee Structure for that). "Same for all" fills the whole column.</div>
      {!cols.length ? <Empty text="Add a fee column, e.g. Tuition Fee (Monthly)" icon={IndianRupee} /> : (
        <div className="table-wrap"><table className="table">
          <thead>
            <tr><th>Class</th>{cols.map((c) => <th key={c.fee_type}>{c.fee_type} {c.isNew
              ? <select className="input input-sm" style={{ width: 'auto' }} value={c.frequency} onChange={(e) => setCols(cols.map((x) => (x === c ? { ...x, frequency: e.target.value } : x)))}>{FREQS.map((f) => <option key={f}>{f}</option>)}</select>
              : <Badge color="gray" plain>{c.frequency}</Badge>}</th>)}</tr>
            <tr><td className="small muted">Same for all</td>{cols.map((c) => <td key={c.fee_type}><div className="row" style={{ gap: 4 }}><input className="input input-sm" type="number" min="0" style={{ width: 90 }} value={same[c.fee_type] ?? ''} onChange={(e) => setSame({ ...same, [c.fee_type]: e.target.value })} /><button className="btn btn-sm" onClick={() => fillAll(c.fee_type)}>Fill</button></div></td>)}</tr>
          </thead>
          <tbody>{data.classes.map((cl) => <tr key={cl.id}><td><b>{cl.name}</b></td>{cols.map((c) => {
            const key = k(cl.id, c.fee_type); const dirty = vals[key] !== undefined && vals[key] !== '' && vals[key] !== orig[key];
            return <td key={c.fee_type}><input className="input input-sm" type="number" min="0" style={{ width: 110, ...(dirty ? { borderColor: 'var(--primary)' } : {}) }} value={vals[key] ?? ''} onChange={(e) => setVals({ ...vals, [key]: e.target.value })} /></td>;
          })}</tr>)}</tbody>
        </table></div>)}
    </div>
  );
}

/* ---------- 4. periods of the day ---------- */
function PeriodsStep({ onDone }) {
  const { data: have, reload } = useFetch('/r/periods', { limit: 50 });
  const [v, setV] = useState({ start: '08:00', minutes: 40, count: 8, b1: 4, b1m: 30, b1l: 'Lunch', b2: '', b2m: 10, b2l: 'Short break', replace: false });
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => { setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }); setPreview(null); };
  const body = (dry) => ({ start: v.start, minutes: +v.minutes, count: +v.count, replace: v.replace, dry_run: dry,
    breaks: [v.b1 && { after: +v.b1, minutes: +v.b1m, label: v.b1l }, v.b2 && { after: +v.b2, minutes: +v.b2m, label: v.b2l }].filter(Boolean) });
  const send = async (dry) => {
    setBusy(true);
    try { const r = await api.post('/setup/periods', body(dry)); setPreview(r); if (!dry) { toast.success('Periods saved'); reload(); onDone?.(); } } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const n = have?.total ?? have?.rows?.length ?? 0;
  const num = (k, w = 80, extra = {}) => <input className="input input-sm" type="number" style={{ width: w }} value={v[k]} onChange={set(k)} {...extra} />;
  return (
    <div className="card card-pad">
      <h3 style={{ marginTop: 0 }}>Periods of the school day</h3>
      <p className="small muted">The time table uses these. Fill a normal day here in one go; single periods can still be changed later in Time Table → Periods & timings.</p>
      {n > 0 && <div className="notice info mb" style={{ display: 'block' }}>This school already has <b>{n}</b> periods. <label className="check small" style={{ display: 'inline-flex', marginLeft: 8 }}><input type="checkbox" checked={v.replace} onChange={(e) => setV({ ...v, replace: e.target.checked })} /> Replace them (only while the time table is empty)</label></div>}
      <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
        <span className="small">School starts at</span><input className="input input-sm" type="time" style={{ width: 120 }} value={v.start} onChange={set('start')} />
        <span className="small">Periods a day</span>{num('count', 70, { min: 1, max: 15 })}
        <span className="small">Each period (minutes)</span>{num('minutes', 70, { min: 10, max: 120 })}
      </div>
      <div className="row mt" style={{ flexWrap: 'wrap', gap: 10 }}>
        <span className="small">Break after period</span>{num('b1', 60, { min: 1, placeholder: '—' })}<span className="small">for</span>{num('b1m', 60)}<span className="small">min, called</span>
        <input className="input input-sm" style={{ width: 130 }} value={v.b1l} onChange={set('b1l')} />
      </div>
      <div className="row mt" style={{ flexWrap: 'wrap', gap: 10 }}>
        <span className="small">Another break after period</span>{num('b2', 60, { min: 1, placeholder: '—' })}<span className="small">for</span>{num('b2m', 60)}<span className="small">min, called</span>
        <input className="input input-sm" style={{ width: 130 }} value={v.b2l} onChange={set('b2l')} /><span className="tiny faint">(leave the period empty for no second break)</span>
      </div>
      <div className="row mt">
        <button className="btn" disabled={busy} onClick={() => send(true)}>Preview</button>
        <button className="btn btn-primary" disabled={busy || !preview?.dry_run || (preview.needs_replace && !v.replace)} onClick={() => send(false)}><Save size={15} /> Save periods</button>
        {preview?.needs_replace && !v.replace && <span className="small" style={{ color: 'var(--warning, #b45309)' }}>Tick "Replace them" above to save</span>}
      </div>
      {preview && <div className="table-wrap mt"><table className="table">
        <thead><tr><th>#</th><th>Name</th><th>From</th><th>To</th></tr></thead>
        <tbody>{preview.periods.map((p) => <tr key={p.period_no} style={p.is_break ? { background: 'var(--surface-2, #f6f6f6)' } : undefined}><td>{p.period_no}</td><td>{p.is_break ? <i>{p.label}</i> : p.label}</td><td>{p.start_time}</td><td>{p.end_time}</td></tr>)}</tbody>
      </table><div className="small mt">{preview.dry_run ? 'Preview. ' : 'Saved. '}The day ends at <b>{preview.ends_at}</b>.</div></div>}
    </div>
  );
}

/* ---------- 5. the whole structure from one Excel file ---------- */
const feeHead = (h) => { const m = String(h).match(/^(.+?)\s*\((monthly|quarterly|yearly|one[- ]?time|annual)\)\s*$/i); if (!m) return null; const f = m[2].toLowerCase(); return { fee_type: m[1].trim(), frequency: f.startsWith('one') ? 'One-time' : f === 'annual' ? 'Yearly' : f[0].toUpperCase() + f.slice(1) }; };
function ExcelStep({ onDone }) {
  const { can, moduleOn } = useAuth();
  const fees = moduleOn('fees') && can('fees', true);
  const [file, setFile] = useState(null);
  const [rows, setRows] = useState(null);
  const [feeCols, setFeeCols] = useState([]);
  const [check, setCheck] = useState(null);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState([]);
  const template = () => exportCSV('school-structure-template', [
    { key: 'class', label: 'Class' }, { key: 'sections', label: 'Sections' }, { key: 'capacity', label: 'Capacity' }, { key: 'subjects', label: 'Subjects' },
    { key: 't', label: 'Tuition Fee (Monthly)' }, { key: 'a', label: 'Admission Fee (One-time)' }, { key: 'e', label: 'Exam Fee (Quarterly)' },
  ], [
    { class: 'Nursery', sections: 'A', capacity: 30, subjects: LEVELS[0].subjects, t: 1200, a: 3000, e: 300 },
    { class: 'Class 1', sections: 'A, B', capacity: 40, subjects: LEVELS[1].subjects, t: 1500, a: 3000, e: 400 },
    { class: 'Class 11 Science', sections: 'A', capacity: 40, subjects: STREAMS.Science, t: 2800, a: 5000, e: 600 },
  ]);
  const read = async (f) => {
    setFile(f); setRows(null); setCheck(null); setLog([]);
    try {
      let table;
      if (/\.xlsx$/i.test(f.name)) { const { readSheet } = await import('read-excel-file/browser'); table = await readSheet(f); }
      else if (/\.(csv|txt)$/i.test(f.name)) table = parseCSV((await f.text()).replace(/^\uFEFF/, ''));
      else return toast.error('Choose an Excel (.xlsx) or CSV file');
      table = table.filter((r) => r && r.some((v) => cell(v) !== ''));
      if (table.length < 2) return toast.error('The file needs a heading row and at least one class');
      const heads = table[0].map(cell); const lower = heads.map((h) => h.toLowerCase().replace(/[^a-z]/g, ''));
      const at = (n) => lower.findIndex((h) => n.includes(h));
      const ci = at(['class', 'classname', 'course', 'standard', 'grade']);
      if (ci < 0) return toast.error('A "Class" column is needed');
      const si = at(['sections', 'section']); const pi = at(['capacity', 'seats']); const bi = at(['subjects', 'subject']);
      const fc = heads.map((h, i) => ({ i, ...feeHead(h) })).filter((x) => x.fee_type);
      setFeeCols(fc);
      setRows(table.slice(1).map((r) => ({ name: cell(r[ci]), sections: si >= 0 ? list(cell(r[si])) : [], capacity: pi >= 0 ? cell(r[pi]) : '', subjects: bi >= 0 ? list(cell(r[bi])) : [], fees: fc.map((x) => cell(r[x.i])) })).filter((x) => x.name));
    } catch (e) { toast.error('Could not read the file: ' + (e.message || e)); }
  };
  const items = () => rows.map((r) => ({ name: r.name, sections: r.sections, capacity: r.capacity }));
  const runCheck = async () => {
    setBusy(true);
    try { setCheck(await api.post('/setup/structure', { items: items(), dry_run: true })); } catch (e) { setCheck(null); toast.error(e); } finally { setBusy(false); }
  };
  const create = async () => {
    if (!(await confirmDialog('Create the classes, sections, subjects' + (fees && feeCols.length ? ' and fees' : '') + ' from this file?', { danger: false, okText: 'Create' }))) return;
    setBusy(true); const out = [];
    try {
      const s = await api.post('/setup/structure', { items: items(), dry_run: false });
      out.push(`${s.classes_created.length} classes and ${s.sections_created.length} sections made`);
      const courses = await api.get('/lookup/courses');
      const idOf = (n) => (courses.find((c) => c.label.toLowerCase() === n.toLowerCase()) || {}).id;
      const groups = new Map(); // the same subject list → one call
      rows.forEach((r) => { if (r.subjects.length && idOf(r.name)) { const key = r.subjects.join(','); groups.set(key, [...(groups.get(key) || []), idOf(r.name)]); } });
      let subs = 0;
      for (const [names, ids] of groups) subs += (await api.post('/setup/subjects', { course_ids: ids, names, dry_run: false })).created.length;
      if (groups.size) out.push(`${subs} subjects added`);
      if (fees && feeCols.length) {
        const cells = rows.flatMap((r) => feeCols.map((c, j) => ({ course_id: idOf(r.name), fee_type: c.fee_type, amount: r.fees[j] }))).filter((x) => x.course_id && x.amount !== '');
        const f = await api.put('/setup/fees', { columns: feeCols.map(({ fee_type, frequency }) => ({ fee_type, frequency })), cells });
        out.push(`fees: ${f.created} new, ${f.updated} changed`);
      }
      clearLookupCache(); setLog(out); setCheck(null); toast.success('Done'); onDone?.();
    } catch (e) { out.push('Stopped: ' + (e.message || e) + '. What was made so far is kept; fix the file and run it again (nothing is made twice).'); setLog(out); toast.error(e); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="grid g2 mb">
        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>1. Get the file ready</h3>
          <p className="small muted">One class per row: <b>Class</b>, <b>Sections</b> (A, B, C), <b>Capacity</b>, <b>Subjects</b> (comma separated) and one column per fee, titled like <b>Tuition Fee (Monthly)</b>. Only Class is required.</p>
          <button className="btn" onClick={template}><Download size={16} /> Download template</button>
          {!fees && <div className="tiny faint mt">Fee columns are skipped: the Fees module is off for your school or you cannot change them.</div>}
        </div>
        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>2. Choose the file</h3>
          <label className="btn btn-primary"><Upload size={16} /> {file ? 'Choose another file' : 'Choose Excel / CSV file'}
            <input type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => e.target.files[0] && read(e.target.files[0])} /></label>
          {file && <div className="small mt"><FileSpreadsheet size={14} /> {file.name} {rows && <b>· {rows.length} classes found</b>}</div>}
          {!!feeCols.length && <div className="tiny mt">Fee columns: {feeCols.map((c) => `${c.fee_type} (${c.frequency})`).join(', ')}</div>}
        </div>
      </div>
      {rows && (
        <div className="card">
          <div className="table-tools"><h3 style={{ margin: 0 }}>3. Check & create</h3><div className="grow" />
            <button className="btn" disabled={busy} onClick={runCheck}>Check the file</button>
            <button className="btn btn-primary" disabled={busy || !check} onClick={create}><Wand2 size={15} /> Create</button></div>
          <div className="card-pad" style={{ paddingTop: 0 }}>
            <Result r={check} />
            {!!log.length && <div className="notice ok mt" style={{ display: 'block' }}>{log.map((l, i) => <div key={i}>{i === log.length - 1 && l.startsWith('Stopped') ? <CircleAlert size={14} /> : <CircleCheck size={14} />} {l}</div>)}</div>}
          </div>
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Class</th><th>Sections</th><th>Seats</th><th>Subjects</th>{feeCols.map((c) => <th key={c.i}>{c.fee_type}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i}><td><b>{r.name}</b></td><td>{r.sections.join(', ')}</td><td>{r.capacity}</td><td className="small">{r.subjects.join(', ')}</td>{r.fees.map((f, j) => <td key={j}>{f}</td>)}</tr>)}</tbody>
          </table></div>
        </div>
      )}
      {!rows && <div className="card"><Empty text="Choose a file to see its classes here" icon={FileSpreadsheet} /></div>}
    </>
  );
}

// what is done and what is left, each with the place to do it
function Checklist({ s, feesOk, go }) {
  const { moduleOn } = useAuth();
  const items = [
    { done: s.classes > 0, text: `${s.classes} classes, ${s.sections} sections`, todo: 'Make the classes', tab: 'classes' },
    { done: s.subjects > 0, text: `${s.subjects} subjects`, todo: 'Add the subjects', tab: 'subjects' },
    moduleOn('hr') && { done: s.staff > 0, text: `${s.staff} staff`, todo: 'Add the teachers', tab: 'subjects' },
    moduleOn('hr') && s.subjects > 0 && { done: !s.subjects_without_teacher, text: 'every subject has a teacher', todo: `${s.subjects_without_teacher} subject(s) without a teacher`, tab: 'subjects' },
    feesOk && { done: s.fees > 0, text: `${s.fees} fees`, todo: 'Set the fees', tab: 'fees' },
    moduleOn('timetable') && { done: s.periods > 0, text: `${s.periods} periods a day`, todo: 'Set the periods', tab: 'periods' },
    { done: s.students > 0, text: `${s.students} students`, todo: 'Add the students', link: '/app/students/import' },
  ].filter(Boolean);
  const left = items.filter((x) => !x.done).length;
  return (
    <div className="card card-pad mb">
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <b className="small" style={{ marginRight: 4 }}>{left ? `${left} step(s) left:` : <><CircleCheck size={15} /> The school is set up</>}</b>
        {items.map((x, i) => x.done
          ? <Badge key={i} color="green" plain>✓ {x.text}</Badge>
          : x.link ? <Link key={i} className="btn btn-xs" to={x.link}>{x.todo} →</Link>
            : <button key={i} className="btn btn-xs" onClick={() => go(x.tab)}>{x.todo} →</button>)}
      </div>
      {moduleOn('timetable') && s.periods > 0 && s.subjects > 0 && <div className="tiny faint mt" style={{ marginTop: 6 }}>Ready for the time table: Time Table → <b>Make automatically</b> builds it from the subjects, teachers and periods.</div>}
    </div>
  );
}

export function QuickSetup() {
  const { can, moduleOn } = useAuth();
  const [tab, setTab] = useState('classes');
  const [refresh, setRefresh] = useState(0);
  const status = useFetch('/setup/status', null, [refresh, tab]).data;
  const feesOk = moduleOn('fees') && can('fees', true);
  const ttOk = moduleOn('timetable') && can('timetable', true);
  const tabs = [
    { key: 'classes', label: '1. Classes & sections', icon: Layers },
    { key: 'subjects', label: '2. Subjects & teachers', icon: BookOpen },
    ...(feesOk ? [{ key: 'fees', label: '3. Fees', icon: IndianRupee }] : []),
    ...(ttOk ? [{ key: 'periods', label: `${feesOk ? 4 : 3}. Periods`, icon: Clock }] : []),
    { key: 'excel', label: 'From Excel', icon: FileSpreadsheet },
  ];
  const done = () => setRefresh(refresh + 1);
  return (
    <>
      <PageHeader title="Quick Setup" subtitle="Make all classes, sections, subjects and fees of the school in a few minutes. Nothing that already exists is changed or made twice." />
      {status && <Checklist s={status} feesOk={feesOk} go={setTab} />}
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div className="mt">
        {tab === 'classes' && <StructureStep onDone={done} />}
        {tab === 'subjects' && <SubjectsStep />}
        {tab === 'fees' && feesOk && <FeesStep refresh={refresh} />}
        {tab === 'periods' && ttOk && <PeriodsStep onDone={done} />}
        {tab === 'excel' && <ExcelStep onDone={done} />}
      </div>
    </>
  );
}
