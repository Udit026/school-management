import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, Plus, LogOut, KeyRound, Users, GraduationCap, PauseCircle, PlayCircle, ExternalLink, LogIn, Trash2, Pencil, Copy, ShieldCheck, CalendarClock, RefreshCw } from 'lucide-react';
import { papi, getSuperToken, setSuperToken, setTokenFor, fmtDate, fmtDateTime } from '../lib/api';
import { Modal, Badge, Stat, Loading, toast, confirmDialog } from '../lib/ui';
import { DataTable, SearchBox } from '../lib/DataTable';

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^[0-9]+/, '').slice(0, 24);
const mb = (b) => (b == null ? '—' : b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');
const siteUrl = (code) => `/login?school=${code}`;

/* ---------------- Modules of a school (what the school has bought) ---------------- */
function ModulePicker({ value, onChange }) {
  const [info, setInfo] = useState(null);
  useEffect(() => { papi.get('/modules').then(setInfo).catch(toast.error); }, []);
  if (!info) return <Loading />;
  const optional = info.modules.filter((m) => !info.core.includes(m.key));
  const full = value == null;
  const chosen = new Set(full ? optional.map((m) => m.key) : value);
  const toggle = (k) => {
    const next = new Set(chosen);
    if (next.has(k)) {
      next.delete(k);
      // a module that another chosen module needs stays
      for (const [m, needs] of Object.entries(info.needs)) if (next.has(m) && needs.includes(k)) next.add(k);
    } else { next.add(k); for (const n of info.needs[k] || []) next.add(n); }
    onChange(optional.map((m) => m.key).filter((x) => next.has(x)));
  };
  const needsOf = (k) => Object.entries(info.needs).filter(([m, n]) => n.includes(k) && chosen.has(m)).map(([m]) => info.modules.find((x) => x.key === m)?.label);
  return (
    <div>
      <div className="row wrap" style={{ gap: 6, marginBottom: 10 }}>
        {Object.entries(info.packs).map(([k, p]) => <button type="button" key={k} className={`chip-btn ${(p.modules == null ? full : !full && p.modules.length === value.length && p.modules.every((x) => chosen.has(x))) ? 'active' : ''}`}
          onClick={() => onChange(p.modules == null ? null : [...p.modules])}>{p.label}</button>)}
      </div>
      <div className="grid g2" style={{ gap: 4 }}>
        {info.modules.filter((m) => info.core.includes(m.key)).map((m) => <label key={m.key} className="row small faint" style={{ gap: 8 }}><input type="checkbox" checked disabled /> {m.label} <span className="tiny">(always)</span></label>)}
        {optional.map((m) => {
          const needed = needsOf(m.key);
          return <label key={m.key} className="row small" style={{ gap: 8, cursor: 'pointer' }} title={needed.length ? `Needed by ${needed.join(', ')}` : ''}>
            <input type="checkbox" checked={chosen.has(m.key)} disabled={!!needed.length} onChange={() => toggle(m.key)} /> {m.label}{needed.length ? <span className="tiny faint"> (needed by {needed.join(', ')})</span> : null}</label>;
        })}
      </div>
      <div className="tiny muted mt">{full ? 'Full system: every module, now and in future.' : `${value.length} of ${optional.length} modules. Menus, pages and data of other modules stay hidden and closed for this school; nothing is deleted, so a module can be given later.`}</div>
    </div>
  );
}

/* ---------------- Login ---------------- */
export function SuperLogin() {
  const nav = useNavigate();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [busy, setBusy] = useState(false);
  const expired = new URLSearchParams(location.search).get('expired');
  useEffect(() => { if (getSuperToken()) nav('/super', { replace: true }); }, [nav]);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try { const r = await papi.login(u, p); setSuperToken(r.token); nav('/super'); } catch (er) { toast.error(er); } finally { setBusy(false); }
  };
  return (
    <div className="auth-wrap" style={{ gridTemplateColumns: '1fr' }}>
      <div className="auth-form">
        <div style={{ width: '100%', maxWidth: 400 }}>
          <div className="brand-logo" style={{ width: 54, height: 54, marginBottom: 16 }}><ShieldCheck size={28} /></div>
          <h2 style={{ fontSize: 28 }}>Super Admin</h2>
          <p className="muted">Platform control panel. Manage every school from here.</p>
          {expired && <div className="notice warn mb">Your session expired. Please login again.</div>}
          <form onSubmit={submit} className="grid" style={{ gap: 14, marginTop: 20 }}>
            <div className="field"><label>Username</label><input className="input" style={{ height: 46 }} autoFocus value={u} onChange={(e) => setU(e.target.value)} /></div>
            <div className="field"><label>Password</label><input className="input" style={{ height: 46 }} type="password" value={p} onChange={(e) => setP(e.target.value)} /></div>
            <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </form>
        </div>
      </div>
    </div>
  );
}

/* ---------------- helpers ---------------- */
function Field({ label, hint, children, wide }) {
  return <div className="field" style={wide ? { gridColumn: '1 / -1' } : undefined}><label>{label}</label>{children}{hint && <div className="field-hint">{hint}</div>}</div>;
}

function CopyRow({ label, value }) {
  return (
    <div className="row" style={{ justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px dashed var(--border)' }}>
      <span className="muted small">{label}</span>
      <span className="row"><b style={{ fontFamily: 'monospace' }}>{value}</b>
        <button className="btn btn-xs" onClick={() => { navigator.clipboard?.writeText(String(value)); toast.success('Copied'); }}><Copy size={12} /></button></span>
    </div>
  );
}

function Credentials({ data, onClose }) {
  if (!data) return null;
  const origin = location.origin;
  return (
    <Modal open onClose={onClose} title={data.title || 'School ready'} size="sm" footer={<button className="btn btn-primary" onClick={onClose}>Done</button>}>
      <div className="notice warn mb">Save these now. The password is shown only once (you can reset it later).</div>
      {data.code && <CopyRow label="School code" value={data.code} />}
      {data.code && <CopyRow label="School login (testing)" value={`${origin}/login?school=${data.code}`} />}
      {data.code && <CopyRow label="Subdomain address" value={`http://${data.code}.localhost:${location.port || 80}`} />}
      <CopyRow label="Admin username" value={data.username} />
      <CopyRow label="Admin password" value={data.password} />
    </Modal>
  );
}

/* ---------------- Add / Edit school ---------------- */
const EMPTY = { copy_from: '', modules: null, name: '', code: '', admin_name: '', admin_username: 'admin', admin_password: '', admin_email: '', plan: 'Standard', max_students: '', expires_at: '', custom_domain: '', contact_name: '', contact_email: '', contact_phone: '', notes: '', demo_data: false };

function SchoolForm({ school, schools = [], onClose, onSaved }) {
  const editing = !!school;
  const [v, setV] = useState(editing ? { ...EMPTY, ...school, expires_at: school.expires_at || '', max_students: school.max_students || '', custom_domain: school.custom_domain || '' } : EMPTY);
  const [codeTouched, setCodeTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV((o) => ({ ...o, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const setName = (e) => { const name = e.target.value; setV((o) => ({ ...o, name, code: editing || codeTouched ? o.code : slug(name) })); };

  const save = async () => {
    setBusy(true);
    try {
      if (editing) { await papi.put('/schools/' + school.id, v); toast.success('School updated'); onSaved(); }
      else {
        const r = await papi.post('/schools', { ...v, copy_from: v.copy_from || undefined });
        if (r.copied?.error) toast.error(r.copied.error);
        else if (r.copied) toast.success(`Copied ${r.copied.classes} classes, ${r.copied.sections} sections, ${r.copied.subjects} subjects and ${r.copied.fees} fees`);
        onSaved({ title: 'School created', code: r.school.code, username: r.admin.username, password: r.admin.password });
      }
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} size="lg" title={editing ? `Edit ${school.name}` : 'Add new school'}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !v.name || (!editing && !v.code)} onClick={save}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Create school'}</button></>}>
      <div className="form-grid">
        <Field label="School name *"><input className="input" autoFocus value={v.name} onChange={setName} placeholder="e.g. Delhi Public School" /></Field>
        <Field label="School code *" hint={editing ? 'Cannot be changed' : 'Lowercase letters/digits, e.g. dps. Used in the school web address.'}>
          <input className="input" disabled={editing} value={v.code} onChange={(e) => { setCodeTouched(true); setV((o) => ({ ...o, code: slug(e.target.value) })); }} placeholder="dps" />
        </Field>
        {!editing && (
          <>
            <Field label="Admin name"><input className="input" value={v.admin_name} onChange={set('admin_name')} placeholder="Principal / IT head" /></Field>
            <Field label="Admin email"><input className="input" value={v.admin_email} onChange={set('admin_email')} /></Field>
            <Field label="Admin username *"><input className="input" value={v.admin_username} onChange={set('admin_username')} /></Field>
            <Field label="Admin password" hint="Leave empty to generate a strong password"><input className="input" value={v.admin_password} onChange={set('admin_password')} placeholder="auto-generate" /></Field>
          </>
        )}
        <Field label="Plan"><select className="input" value={v.plan} onChange={set('plan')}>{['Trial', 'Starter', 'Standard', 'Premium', 'Demo'].map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Max students" hint="Empty = unlimited"><input className="input" type="number" min="1" value={v.max_students} onChange={set('max_students')} /></Field>
        <Field label="Subscription valid till" hint="Empty = never expires. After this date the school is blocked."><input className="input" type="date" value={v.expires_at} onChange={set('expires_at')} /></Field>
        <Field label="Own domain (optional)" hint="e.g. portal.dpsschool.com (point it to this server)"><input className="input" value={v.custom_domain} onChange={set('custom_domain')} placeholder="portal.school.com" /></Field>
        <Field label="Contact person"><input className="input" value={v.contact_name} onChange={set('contact_name')} /></Field>
        <Field label="Contact phone"><input className="input" value={v.contact_phone} onChange={set('contact_phone')} /></Field>
        <Field label="Contact email"><input className="input" value={v.contact_email} onChange={set('contact_email')} /></Field>
        <Field label="Notes"><input className="input" value={v.notes || ''} onChange={set('notes')} /></Field>
        <Field wide label="Modules" hint="What this school has bought. Choose a ready-made set or tick the modules.">
          <ModulePicker value={v.modules ?? null} onChange={(m) => setV((o) => ({ ...o, modules: m }))} />
        </Field>
        {!editing && (
          <Field wide label="Starting data">
            <label className="row" style={{ cursor: 'pointer', gap: 10 }}>
              <input type="checkbox" checked={v.demo_data} onChange={set('demo_data')} />
              <span>Fill with <b>demo data</b> (students, staff, fees, library…) for testing. Leave unchecked for a clean, empty school.</span>
            </label>
            {!v.demo_data && !!schools.length && (
              <div className="row" style={{ gap: 10, marginTop: 10, flexWrap: 'wrap' }}>
                <span>Or start with the <b>classes, sections, subjects, fees, periods and grading</b> of</span>
                <select className="input" style={{ width: 'auto' }} value={v.copy_from || ''} onChange={set('copy_from')}>
                  <option value="">— nothing, start empty —</option>
                  {schools.map((x) => <option key={x.id} value={x.id}>{x.name} ({x.code})</option>)}
                </select>
                {v.copy_from && <div className="tiny faint" style={{ width: '100%' }}>Students, staff, logins and money are never copied. Subject and class teachers are left empty.</div>}
              </div>)}
            {v.demo_data && <div className="notice warn" style={{ marginTop: 8 }}>Demo data includes sample logins with default passwords (teacher / student / parent …). Use it only for testing.</div>}
          </Field>
        )}
      </div>
    </Modal>
  );
}

function DeleteSchool({ school, onClose, onDone }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const del = async () => {
    setBusy(true);
    try { await papi.del('/schools/' + school.id, { confirm_code: code }); toast.success('School deleted'); onDone(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} size="sm" title="Delete school permanently"
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-danger" disabled={busy || code !== school.code} onClick={del}>Delete everything</button></>}>
      <div className="notice warn mb">This permanently deletes <b>{school.name}</b> with ALL its students, fees, attendance, users, files and backups. This cannot be undone.</div>
      <Field label={<>Type the school code <b>{school.code}</b> to confirm</>}><input className="input" autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></Field>
    </Modal>
  );
}

function ChangePassword({ onClose }) {
  const [v, setV] = useState({ current_password: '', new_password: '' });
  const save = async () => { try { await papi.put('/password', v); toast.success('Password changed'); onClose(); } catch (e) { toast.error(e); } };
  return (
    <Modal open onClose={onClose} size="sm" title="Change Super Admin password" footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Change</button></>}>
      <div className="grid" style={{ gap: 12 }}>
        <Field label="Current password"><input className="input" type="password" value={v.current_password} onChange={(e) => setV({ ...v, current_password: e.target.value })} /></Field>
        <Field label="New password" hint="At least 8 characters"><input className="input" type="password" value={v.new_password} onChange={(e) => setV({ ...v, new_password: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

/* ---------------- Dashboard ---------------- */
export function SuperPanel() {
  const nav = useNavigate();
  const [rows, setRows] = useState(null);
  const [over, setOver] = useState(null);
  const [q, setQ] = useState('');
  const [modal, setModal] = useState(null); // {type:'add'|'edit'|'delete'|'pwd', school}
  const [creds, setCreds] = useState(null);

  const load = useCallback(async () => {
    try { const [s, o] = await Promise.all([papi.get('/schools' + (q ? '?q=' + encodeURIComponent(q) : '')), papi.get('/overview')]); setRows(s); setOver(o); } catch (e) { toast.error(e); }
  }, [q]);
  useEffect(() => { if (!getSuperToken()) { nav('/super/login', { replace: true }); return undefined; } const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, nav, q]);

  const logout = () => { setSuperToken(null); nav('/super/login'); };
  const setStatus = async (s, status) => {
    if (status === 'suspended' && !(await confirmDialog(`Suspend ${s.name}? Nobody from this school will be able to login until you activate it again.`, { okText: 'Suspend' }))) return;
    try { await papi.post(`/schools/${s.id}/status`, { status }); toast.success(status === 'active' ? 'School activated' : 'School suspended'); load(); } catch (e) { toast.error(e); }
  };
  const resetAdmin = async (s) => {
    if (!(await confirmDialog(`Generate a new password for the admin of ${s.name}?`, { okText: 'Reset password', danger: false }))) return;
    try { const r = await papi.post(`/schools/${s.id}/reset-admin`, {}); setCreds({ title: 'Admin password reset', code: s.code, username: r.username, password: r.password }); } catch (e) { toast.error(e); }
  };
  const openAsAdmin = async (s) => {
    try { const r = await papi.post(`/schools/${s.id}/impersonate`); setTokenFor(r.code, r.token); localStorage.setItem('sms_school', r.code); window.open('/app?school=' + r.code, '_blank'); } catch (e) { toast.error(e); }
  };

  const columns = [
    { key: 'name', label: 'School', render: (s) => <div><b>{s.name}</b><div className="tiny faint">code: <b>{s.code}</b>{s.custom_domain ? ` · ${s.custom_domain}` : ''}</div></div> },
    { key: 'status', label: 'Status', render: (s) => (s.status !== 'active' ? <Badge color="red">Suspended</Badge> : s.expired ? <Badge color="red">Expired</Badge> : <Badge color="green">Active</Badge>) },
    { key: 'plan', label: 'Plan', render: (s) => <div>{s.plan || '—'} <Badge plain color={s.modules ? 'orange' : 'green'}>{s.modules ? `${s.modules.length} modules` : 'Full'}</Badge><div className="tiny faint">{s.expires_at ? 'till ' + fmtDate(s.expires_at) : 'no expiry'}</div></div> },
    { key: 'students', label: 'Students', num: true, render: (s) => <span>{s.stats.students ?? '—'}{s.max_students ? <span className="faint"> / {s.max_students}</span> : ''}</span> },
    { key: 'staff', label: 'Staff', num: true, render: (s) => s.stats.staff ?? '—' },
    { key: 'size', label: 'Data', num: true, render: (s) => mb(s.stats.bytes) },
    { key: 'last', label: 'Last login', render: (s) => (s.stats.last_login ? fmtDateTime(s.stats.last_login) : <span className="faint">never</span>) },
  ];

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)' }}>
      <div className="topbar">
        <div className="brand-logo"><ShieldCheck size={22} /></div>
        <div><b>Super Admin</b><div className="tiny faint">Platform control panel</div></div>
        <div style={{ flex: 1 }} />
        <button className="btn btn-sm" onClick={() => setModal({ type: 'pwd' })}><KeyRound size={14} /> Password</button>
        <button className="btn btn-sm" onClick={logout}><LogOut size={14} /> Logout</button>
      </div>
      <div className="content" style={{ margin: '0 auto' }}>
        <div className="page-head">
          <div><h1>Schools</h1><p className="muted">Add schools, set plans, suspend or open any school.</p></div>
          <button className="btn btn-primary" onClick={() => setModal({ type: 'add' })}><Plus size={16} /> Add school</button>
        </div>
        {!over ? <Loading /> : (
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', marginBottom: 20 }}>
            <Stat icon={Building2} label="Schools" value={over.schools} hint={`${over.active} active`} />
            <Stat icon={PauseCircle} label="Suspended" value={over.suspended} tone="danger" />
            <Stat icon={CalendarClock} label="Expiring in 30 days" value={over.expiring_30d} tone="warning" />
            <Stat icon={GraduationCap} label="Total students" value={over.students} tone="success" />
            <Stat icon={Users} label="Total staff" value={over.staff} tone="info" />
          </div>
        )}
        <DataTable columns={columns} rows={rows || []} loading={!rows} empty="No schools yet. Click “Add school”."
          tools={<><SearchBox value={q} onChange={setQ} placeholder="Search school or code…" /><button className="btn btn-sm" onClick={load}><RefreshCw size={14} /> Refresh</button></>}
          actions={(s) => (
            <div className="row" style={{ gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button className="btn btn-xs" title="Open as school admin" onClick={() => openAsAdmin(s)}><LogIn size={12} /> Admin</button>
              <a className="btn btn-xs" title="Open school login page" href={siteUrl(s.code)} target="_blank" rel="noreferrer"><ExternalLink size={12} /> Open</a>
              <button className="btn btn-xs" title="Edit" onClick={() => setModal({ type: 'edit', school: s })}><Pencil size={12} /></button>
              <button className="btn btn-xs" title="Reset admin password" onClick={() => resetAdmin(s)}><KeyRound size={12} /></button>
              {s.status === 'active'
                ? <button className="btn btn-xs" title="Suspend" onClick={() => setStatus(s, 'suspended')}><PauseCircle size={12} /></button>
                : <button className="btn btn-xs btn-success" title="Activate" onClick={() => setStatus(s, 'active')}><PlayCircle size={12} /></button>}
              <button className="btn btn-xs btn-danger" title="Delete school" onClick={() => setModal({ type: 'delete', school: s })}><Trash2 size={12} /></button>
            </div>
          )} />
      </div>

      {modal?.type === 'add' && <SchoolForm schools={rows || []} onClose={() => setModal(null)} onSaved={(c) => { setModal(null); setCreds(c); load(); }} />}
      {modal?.type === 'edit' && <SchoolForm school={modal.school} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      {modal?.type === 'delete' && <DeleteSchool school={modal.school} onClose={() => setModal(null)} onDone={() => { setModal(null); load(); }} />}
      {modal?.type === 'pwd' && <ChangePassword onClose={() => setModal(null)} />}
      <Credentials data={creds} onClose={() => setCreds(null)} />
    </div>
  );
}
