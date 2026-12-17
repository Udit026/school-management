import { useEffect, useState } from 'react';
import { Plus, KeyRound, Save, Download, RotateCcw, Trash2, HardDrive, Pencil, Ban, CircleCheck, ShieldCheck } from 'lucide-react';
import { api, fmtDateTime } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DataTable, SearchBox } from '../lib/DataTable';
import { FormFields, SearchSelect } from '../lib/Form';
import { Badge, Loading, Modal, PageHeader, toast, useFetch, confirmDialog, useDebounce, Avatar, useLookup, Stat } from '../lib/ui';
import { AutomationSettings } from './Automation';
import { useBulkDelete, oneByOne } from '../lib/bulk';

const ROLES = ['admin', 'teacher', 'accountant', 'librarian', 'student', 'parent'];
// student logins are created from the admission form, so they are not offered here
const NEW_USER_ROLES = ['admin', 'teacher', 'accountant', 'librarian', 'parent'];

export function Users() {
  const { can, user: me } = useAuth();
  const editable = can('system', true);
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [role, setRole] = useState('');
  const { data, loading, reload } = useFetch('/system/users', { q: dq, role });
  const [edit, setEdit] = useState(null);
  const [creds, setCreds] = useState(null);
  const students = useLookup('students');
  const { data: stats } = useFetch('/system/stats');
  const openEdit = async (u) => {
    let kids = [];
    if (u.role === 'parent') kids = (await api.get(`/system/users/${u.id}/children`)).map((k) => k.student_id);
    setEdit({ ...u, student_ids: kids });
  };
  const save = async () => {
    try {
      if (edit.id) { await api.put('/system/users/' + edit.id, edit); toast.success('User updated'); }
      else { const r = await api.post('/system/users', edit); setCreds({ username: r.username, password: r.password }); }
      setEdit(null); reload();
    } catch (e) { toast.error(e); }
  };
  const reset = async (u) => { if (await confirmDialog(`Reset password for ${u.username}?`, { danger: false })) { try { setCreds(await api.post(`/system/users/${u.id}/reset-password`, {})); } catch (e) { toast.error(e); } } };
  const toggle = async (u) => { try { await api.put('/system/users/' + u.id, { is_active: !u.is_active }); reload(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Users & Roles" subtitle="Add users, assign roles, activate/deactivate accounts and reset passwords.">{editable && <button className="btn btn-primary" onClick={() => setEdit({ role: 'teacher', student_ids: [] })}><Plus size={16} /> Add User</button>}</PageHeader>
      {stats && <div className="grid g4 mb">{stats.byRole.slice(0, 8).map((r) => <Stat key={r.role} icon={ShieldCheck} label={r.role[0].toUpperCase() + r.role.slice(1) + 's'} value={r.active} hint={`${r.total} total`} tone={{ admin: 'danger', teacher: 'primary', student: 'info', parent: 'success', accountant: 'warning', librarian: 'accent' }[r.role] || 'primary'} />)}</div>}
      <DataTable loading={loading} rows={data}
        tools={<><SearchBox value={q} onChange={setQ} /><select className="input input-sm" value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></>}
        columns={[{ label: 'User', render: (u) => <div className="row"><Avatar name={u.name} size="sm" /><div><b>{u.name}</b><div className="tiny faint">{u.email}</div></div></div> }, { label: 'Username', render: (u) => <span className="mono">{u.username}</span> },
          { label: 'Role', render: (u) => <Badge color={{ admin: 'red', teacher: 'purple', student: 'blue', parent: 'green', accountant: 'amber' }[u.role] || 'gray'} plain>{u.role}</Badge> }, { label: 'Phone', key: 'phone' },
          { label: 'Last login', render: (u) => <span className="small">{u.last_login ? fmtDateTime(u.last_login) : 'Never'}</span> }, { label: 'Status', render: (u) => <Badge>{u.is_active ? 'Active' : 'Inactive'}</Badge> }]}
        actions={editable ? (u) => <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost btn-xs" title="Edit" onClick={() => openEdit(u)}><Pencil size={14} /></button>
          <button className="btn btn-ghost btn-xs" title="Reset password" onClick={() => reset(u)}><KeyRound size={14} /></button>
          {u.id !== me.id && <button className="btn btn-ghost btn-xs" title={u.is_active ? 'Deactivate' : 'Activate'} onClick={() => toggle(u)}>{u.is_active ? <Ban size={14} /> : <CircleCheck size={14} />}</button>}
        </div> : null} />
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit user' : 'Add user'} footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></>}>
        {edit && <>
          <FormFields values={edit} setValues={setEdit} fields={[{ name: 'name', label: 'Full name', required: true }, ...(edit.id ? [] : [{ name: 'username', label: 'Username', required: true }]), { name: 'email', label: 'Email' }, { name: 'phone', label: 'Phone' }, { name: 'role', label: 'Role', type: 'select', options: edit.id ? (edit.role === 'student' ? ['student'] : NEW_USER_ROLES) : NEW_USER_ROLES.filter((r) => r !== 'admin' || me.role === 'admin'), required: true }, ...(edit.id ? [] : [{ name: 'password', label: 'Password (auto if blank)' }])]} />
          {edit.role === 'parent' && <div className="field mt"><label>Linked children</label>
            <div className="row wrap" style={{ gap: 6, marginBottom: 8 }}>{edit.student_ids.map((id) => <Badge key={id} color="blue" plain>{students.find((s) => s.id === id)?.label || id} <a style={{ cursor: 'pointer' }} onClick={() => setEdit({ ...edit, student_ids: edit.student_ids.filter((x) => x !== id) })}>×</a></Badge>)}</div>
            <SearchSelect options={students} value="" onChange={(v) => v && !edit.student_ids.includes(+v) && setEdit({ ...edit, student_ids: [...edit.student_ids, +v] })} placeholder="Add a child…" /></div>}
        </>}
      </Modal>
      <Modal open={!!creds} onClose={() => setCreds(null)} title="Login credentials" size="sm"><div className="mono">Username: <b>{creds?.username}</b><br />Password: <b>{creds?.password}</b></div><p className="small muted">Share these securely. The user should change the password after login.</p></Modal>
    </>
  );
}

export function Permissions() {
  const { user, refresh } = useAuth();
  const { data, loading } = useFetch('/system/permissions');
  const [rows, setRows] = useState([]);
  useEffect(() => { if (data) setRows(data.rows); }, [data]);
  if (loading || !data) return <Loading />;
  const roles = data.roles.filter((r) => r !== 'admin');
  const get = (role, module) => rows.find((r) => r.role === role && r.module === module) || { role, module, can_view: false, can_edit: false };
  const set = (role, module, key, val) => {
    const cur = get(role, module);
    const next = { ...cur, [key]: val };
    if (key === 'can_edit' && val) next.can_view = true;
    if (key === 'can_view' && !val) next.can_edit = false;
    setRows([...rows.filter((r) => !(r.role === role && r.module === module)), next]);
  };
  const save = async () => { try { await api.put('/system/permissions', { rows }); toast.success('Permissions saved'); refresh(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Roles & Permissions" subtitle="Allocate rights (view / edit) for each module to each role. Admin always has full access. Only an administrator can change permissions.">{user.role === 'admin' && <button className="btn btn-primary" onClick={save}><Save size={16} /> Save Permissions</button>}</PageHeader>
      <div className="card table-wrap">
        <table className="table">
          <thead><tr><th>Module</th>{roles.map((r) => <th key={r} className="center" style={{ textTransform: 'capitalize' }}>{r}</th>)}</tr></thead>
          <tbody>{data.modules.map((m) => (
            <tr key={m.key}><td className="bold">{m.label}</td>
              {roles.map((r) => { const p = get(r, m.key); return (
                <td key={r} className="center"><div className="row" style={{ justifyContent: 'center', gap: 10 }}>
                  <label className="check tiny" title="View"><input type="checkbox" checked={p.can_view} onChange={(e) => set(r, m.key, 'can_view', e.target.checked)} />V</label>
                  <label className="check tiny" title="Edit"><input type="checkbox" checked={p.can_edit} onChange={(e) => set(r, m.key, 'can_edit', e.target.checked)} />E</label>
                </div></td>); })}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

export function Backups() {
  const { can, user } = useAuth();
  const { data, loading, reload } = useFetch('/system/backups');
  const [busy, setBusy] = useState(false);
  const create = async () => { setBusy(true); try { await api.post('/system/backups'); toast.success('Backup created'); reload(); } catch (e) { toast.error(e); } finally { setBusy(false); } };
  const restore = async (b) => {
    if (!(await confirmDialog(`Restore "${b.filename}"? ALL current data will be replaced with this backup.`, { okText: 'Restore' }))) return;
    setBusy(true); try { await api.post(`/system/backups/${b.id}/restore`); toast.success('Database restored'); setTimeout(() => location.reload(), 800); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const del = async (b) => { if (await confirmDialog('Delete this backup file?')) { try { await api.del('/system/backups/' + b.id); reload(); } catch (e) { toast.error(e); } } };
  const isAdmin = user.role === 'admin';
  const bulk = useBulkDelete({ title: 'Backup', total: data?.length ?? 0, remove: oneByOne((id) => '/system/backups/' + id), allIds: async () => data || [], reload, label: (b) => b.filename });
  return (
    <>
      <PageHeader title="Backups" subtitle="Regular automated backups (configure frequency in Settings) plus on-demand backup, download and restore.">{can('system', true) && <button className="btn btn-primary" disabled={busy} onClick={create}><HardDrive size={16} /> {busy ? 'Working…' : 'Backup Now'}</button>}</PageHeader>
      {isAdmin && bulk.modal}
      <DataTable loading={loading} rows={data} empty="No backups yet" select={isAdmin ? bulk.select : undefined}
        tools={isAdmin && data?.length ? <><div className="grow" />{bulk.bar}</> : null}
        columns={[{ label: 'File', render: (b) => <span className="mono small">{b.filename}</span> }, { label: 'Type', render: (b) => <Badge color={b.kind === 'auto' ? 'blue' : b.kind === 'manual' ? 'purple' : 'amber'} plain>{{ auto: 'Automatic', manual: 'Manual', 'pre-upgrade': 'Before upgrade' }[b.kind] || b.kind}</Badge> }, { label: 'Size', render: (b) => `${(b.size_bytes / 1024).toFixed(1)} KB` }, { label: 'Created', render: (b) => fmtDateTime(b.created_at) }]}
        actions={(b) => <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
          <button className="btn btn-xs" onClick={() => api.download(`/system/backups/${b.id}/download`, b.filename)}><Download size={13} /></button>
          {user.role === 'admin' && <><button className="btn btn-xs" disabled={busy} onClick={() => restore(b)}><RotateCcw size={13} /> Restore</button><button className="btn btn-ghost btn-xs" style={{ color: 'var(--danger)' }} onClick={() => del(b)}><Trash2 size={13} /></button></>}
        </div>} />
    </>
  );
}

export function Settings() {
  const { can, refresh } = useAuth();
  const { data, setData } = useFetch('/system/settings');
  if (!data) return <Loading />;
  const save = async () => { try { await api.put('/system/settings', data); toast.success('Settings saved'); refresh(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Settings" subtitle="System-wide configuration." />
      <div className="card card-pad" style={{ maxWidth: 760 }}>
        <FormFields values={data} setValues={setData} fields={[
          { name: 'current_academic_year', label: 'Current academic year', placeholder: '2026-27', hint: 'Used for new admissions, fee invoices and exams' },
          { name: 'admission_prefix', label: 'Admission number prefix', placeholder: 'DPS', hint: 'Admission numbers look like PREFIX + year + serial, e.g. DPS2026001' },
          { name: 'auto_backup', label: 'Automatic backup frequency', type: 'select', options: [{ value: 'hourly', label: 'Hourly' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'off', label: 'Off' }] },
          { name: 'sms_on_attendance', label: 'Parent SMS on attendance', type: 'select', options: [{ value: 'true', label: 'Enabled' }, { value: 'false', label: 'Disabled' }] },
          { name: 'restrict_teachers', label: 'Teachers work only with their own classes', type: 'select', options: [{ value: 'true', label: 'Yes (recommended)' }, { value: 'false', label: 'No - any teacher can mark any class' }],
            hint: 'Yes = a teacher marks attendance / enters marks / gives homework only where they are the class teacher, the subject teacher or in the time table. Fill those in first.' },
        ]} />
        <div className="field mt"><label>Weekly off day(s)</label>
          <div className="row wrap" style={{ gap: 6 }}>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) => {
            const list = String(data.weekly_off || '').split(',').filter(Boolean).map(Number);
            const on = list.includes(i + 1);
            return <button key={d} type="button" className={`chip-btn ${on ? 'active' : ''}`} onClick={() => setData({ ...data, weekly_off: (on ? list.filter((x) => x !== i + 1) : [...list, i + 1]).sort().join(',') })}>{d}</button>;
          })}</div>
          <span className="field-hint">The school is closed on these days every week: no attendance, not shown in the time table, not counted in leave / salary days. Holidays go in the School Calendar.</span>
        </div>
        <AutomationSettings data={data} setData={setData} />
        {can('system', true) && <button className="btn btn-primary mt" onClick={save}><Save size={16} /> Save</button>}
      </div>
    </>
  );
}

export function Account() {
  const { user, refresh } = useAuth();
  const [p, setP] = useState({ name: user.name, email: user.email, phone: user.phone });
  const [pw, setPw] = useState({});
  const saveP = async () => { try { await api.put('/auth/profile', p); toast.success('Profile updated'); refresh(); } catch (e) { toast.error(e); } };
  const savePw = async () => {
    if (pw.new_password !== pw.confirm) return toast.error('Passwords do not match');
    try { await api.put('/auth/password', pw); toast.success('Password changed'); setPw({}); } catch (e) { toast.error(e); }
  };
  return (
    <>
      <PageHeader title="My Account" subtitle={`Logged in as ${user.username} (${user.role})`} />
      <div className="grid g2">
        <div className="card card-pad"><h3 className="mb">Profile</h3><FormFields values={p} setValues={setP} fields={[{ name: 'name', label: 'Name', full: true }, { name: 'email', label: 'Email' }, { name: 'phone', label: 'Phone' }]} /><button className="btn btn-primary mt" onClick={saveP}>Save</button></div>
        <div className="card card-pad"><h3 className="mb">Change password</h3><FormFields values={pw} setValues={setPw} fields={[{ name: 'current_password', label: 'Current password', type: 'password', full: true }, { name: 'new_password', label: 'New password', type: 'password' }, { name: 'confirm', label: 'Confirm', type: 'password' }]} /><button className="btn btn-primary mt" onClick={savePw}><KeyRound size={16} /> Update Password</button></div>
      </div>
    </>
  );
}

