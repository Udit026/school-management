// Automation: settings block, time table generator, audit log, leave / document requests, online admission form, principal's summary
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Wand2, Play, Save, Eye, Send, X, Check, FileText, CalendarX, ClipboardCheck, ExternalLink, Copy, GraduationCap, Sun } from 'lucide-react';
import { api, fmtDate, fmtDateTime, inr, today, classLabel, timeAgo, hostSchool, getSchoolCode } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useSchool } from '../lib/school';
import { DataTable, SearchBox } from '../lib/DataTable';
import { FormFields } from '../lib/Form';
import { Badge, Empty, Loading, Modal, PageHeader, Pills, toast, useFetch, useLookup, confirmDialog } from '../lib/ui';
import { TimetableGrid } from './Academics';

const yesNo = [{ value: 'true', label: 'On' }, { value: 'false', label: 'Off' }];
const monthName = (ym) => (ym ? new Date(ym + '-01T00:00:00').toLocaleString('en-IN', { month: 'long', year: 'numeric' }) : '');
export const admissionLink = () => `${location.origin}/apply${hostSchool() ? '' : '?school=' + getSchoolCode()}`;

/* ======================= Settings → Automation ======================= */
export function AutomationSettings({ data, setData }) {
  const { user, moduleOn } = useAuth();
  const [running, setRunning] = useState(false);
  const st = data.automation_status || {};
  const run = async () => {
    setRunning(true);
    try {
      const r = await api.post('/system/automation/run');
      const done = [];
      if (r.invoices) done.push(`${r.invoices.created} invoice(s) for ${monthName(r.invoices.month)}`);
      if (r.payroll) done.push(r.payroll.already ? `payroll of ${monthName(r.payroll.month)} was already made` : `payroll of ${monthName(r.payroll.month)} for ${r.payroll.generated} staff`);
      if (r.summary) done.push('today\'s summary sent');
      toast.success(done.length ? 'Done: ' + done.join(', ') : 'Nothing was due now (switched off, not the day yet, or already done)');
    } catch (e) { toast.error(e); } finally { setRunning(false); }
  };
  const copy = () => { navigator.clipboard?.writeText(admissionLink()); toast.success('Link copied'); };
  return (
    <div className="mt">
      <h3 className="row" style={{ marginBottom: 4 }}><Wand2 size={17} /> Automation</h3>
      <p className="small muted" style={{ marginTop: 0 }}>Work the system can do by itself. Everything here is off until you switch it on. The jobs run every hour and each one only once per month / day.</p>
      <FormFields values={data} setValues={setData} fields={[
        { name: 'auto_invoices', label: 'Monthly fee invoices', type: 'select', options: yesNo, showIf: () => moduleOn('fees'), hint: 'Monthly fees every month; quarterly fees in April, July, October, January; yearly fees in April. A student never gets the same month twice.' },
        { name: 'auto_invoice_day', label: 'Make them on date', type: 'number', min: 1, max: 28, showIf: (v) => moduleOn('fees') && v.auto_invoices === 'true' },
        { name: 'auto_invoice_due_days', label: 'Due after (days)', type: 'number', min: 0, max: 60, showIf: (v) => moduleOn('fees') && v.auto_invoices === 'true', hint: 'e.g. made on the 1st, due 10 days later' },
        { name: 'auto_payroll', label: 'Payroll of last month', type: 'select', options: yesNo, showIf: () => moduleOn('hr'), hint: 'Made from staff attendance and approved leave. A month you already worked on is never changed. You still mark salaries paid.' },
        { name: 'auto_payroll_day', label: 'Make it on date', type: 'number', min: 1, max: 28, showIf: (v) => moduleOn('hr') && v.auto_payroll === 'true' },
        { name: 'auto_substitute', label: 'Substitute teachers on leave approval', type: 'select', options: yesNo, showIf: () => moduleOn('timetable'), hint: 'When a teacher\'s leave is approved, each of their periods gets a free teacher (one who knows the class first). You can still change them in Substitute Teachers.' },
        { name: 'daily_summary', label: 'Evening summary to the principal', type: 'select', options: yesNo, hint: 'Attendance, classes not marked, staff away, fees collected, overdue fees and pending requests, as a notification to administrators.' },
        { name: 'daily_summary_hour', label: 'Send at (hour, 24h)', type: 'number', min: 12, max: 22, showIf: (v) => v.daily_summary === 'true' },
        { name: 'online_admission', label: 'Online admission form', type: 'select', options: yesNo, hint: 'Parents fill a form on the school\'s link; it comes into Inquiries as an admission inquiry.' },
      ]} />
      {data.online_admission === 'true' && <div className="notice info mt small row wrap" style={{ gap: 8 }}>Admission form link: <b style={{ wordBreak: 'break-all' }}>{admissionLink()}</b>
        <button type="button" className="btn btn-xs" onClick={copy}><Copy size={13} /> Copy</button><a className="btn btn-xs" href={admissionLink()} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Open</a></div>}
      <div className="small muted mt">
        Last run: invoices {st.auto_invoice_last ? monthName(st.auto_invoice_last) : '—'} · payroll {st.auto_payroll_last ? monthName(st.auto_payroll_last) : '—'} · summary {st.daily_summary_last ? fmtDate(st.daily_summary_last) : '—'}
      </div>
      {user.role === 'admin' && <button type="button" className="btn mt" disabled={running} onClick={run}><Play size={15} /> {running ? 'Running…' : 'Run due jobs now'}</button>}
      <span className="field-hint" style={{ display: 'block' }}>Save the settings first, then "Run due jobs now" if you do not want to wait for the next hour.</span>
    </div>
  );
}

/* ======================= Principal's summary (dashboard) ======================= */
export function TodaySummary() {
  const nav = useNavigate();
  const { moduleOn: on } = useAuth();
  const { data } = useFetch('/dashboard/summary');
  if (!data) return null;
  const a = data.attendance;
  const pct = a.marked ? Math.round(((a.present + a.late) * 100) / a.marked) : null;
  const waiting = [
    [data.pending.staff_leaves, 'staff leave', '/app/hr/leaves', 'hr'], [data.pending.student_leaves, 'student leave', '/app/attendance/leaves', 'attendance'],
    [data.pending.document_requests, 'document request', '/app/certificates/requests', 'certificates'], [data.pending.new_inquiries, 'new inquiry', '/app/inquiries', 'info'],
  ].filter((x) => x[0] && on(x[3]));
  return (
    <div className="card mt">
      <div className="card-head"><h3 className="row"><Sun size={16} /> Today at school · {fmtDate(data.date)}</h3></div>
      <div className="card-pad" style={{ paddingTop: 4 }}>
        <>
          <div className="row wrap" style={{ gap: 18 }}>
            {on('attendance') && <div><div className="tiny muted">Attendance</div>{data.closed ? <b>School closed</b> : <><b>{pct == null ? 'Not marked' : `${pct}% present`}</b> <span className="small muted">{a.marked}/{data.students} marked · {a.absent} absent · {a.on_leave} on leave</span></>}</div>}
            {on('hr') && <div><div className="tiny muted">Staff away</div><b>{data.staff.away}</b> <span className="small muted">of {data.staff.total}</span></div>}
            {on('fees') && <><div><div className="tiny muted">Fees today</div><b>{inr(data.fees.collected)}</b> <span className="small muted">{data.fees.receipts} receipt(s)</span></div>
            <div><div className="tiny muted">Overdue fees</div><b>{inr(data.fees.overdue)}</b> <span className="small muted">{data.fees.overdue_students} student(s)</span></div></>}
          </div>
          {on('attendance') && !data.closed && !!a.not_marked.length && <div className="notice warn small mt" style={{ cursor: 'pointer' }} onClick={() => nav('/app/attendance')}>Attendance not marked yet: {a.not_marked.map((x) => classLabel(x.course_name, x.section)).join(', ')}</div>}
        </>
        {!!waiting.length && <div className="row wrap mt" style={{ gap: 8 }}><span className="small muted">Waiting for you:</span>{waiting.map(([n, l, to]) => <button key={l} className="btn btn-xs" onClick={() => nav(to)}>{n} {l}{n > 1 ? 's' : ''}</button>)}</div>}
      </div>
    </div>
  );
}

/* ======================= Time table generator ======================= */
export function TimetableGenerator({ open, onClose, onSaved }) {
  const courses = useLookup('courses');
  const [sections, setSections] = useState([]);
  const [chosen, setChosen] = useState([]);
  const [mode, setMode] = useState('empty');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const [view, setView] = useState(0);
  useEffect(() => { if (open) { setPreview(null); api.get('/lookup/sections').then(setSections).catch(toast.error); } }, [open]);
  const groups = useMemo(() => courses.flatMap((c) => {
    const secs = sections.filter((s) => s.course_id === c.id);
    return secs.length ? secs.map((s) => ({ course_id: c.id, section: s.id, label: classLabel(c.label, s.id) })) : [{ course_id: c.id, section: null, label: c.label }];
  }), [courses, sections]);
  const k = (g) => `${g.course_id}|${g.section || ''}`;
  const toggle = (g) => setChosen((c) => (c.includes(k(g)) ? c.filter((x) => x !== k(g)) : [...c, k(g)]));
  const picked = groups.filter((g) => chosen.includes(k(g)));
  const make = async () => {
    setBusy(true);
    try { const p = await api.post('/timetable/generate', { groups: picked.map((g) => ({ course_id: g.course_id, section: g.section })), mode }); setPreview(p); setView(0); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const save = async () => {
    if (mode === 'replace' && !(await confirmDialog(`The present time table of ${picked.length} class(es) / section(s) will be replaced. Continue?`))) return;
    setBusy(true);
    try {
      const r = await api.post('/timetable/generate/save', { groups: picked.map((g) => ({ course_id: g.course_id, section: g.section })), mode, entries: preview.entries });
      toast.success(`${r.saved} period(s) saved${r.skipped ? ` · ${r.skipped} skipped (changed meanwhile)` : ''}`); onSaved?.(); onClose();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const g = preview && preview.groups[view];
  const { data: tt } = useFetch(preview ? '/timetable' : null, { course_id: -1 });
  const entries = g ? preview.entries.filter((e) => e.course_id === g.course_id && (e.section || null) === (g.section || null)).map((e, i) => ({ ...e, id: i })) : [];
  return (
    <Modal open={open} onClose={onClose} title="Make the time table automatically" size="xl"
      footer={!preview ? <><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!picked.length || busy} onClick={make}><Eye size={15} /> {busy ? 'Working…' : 'Make a preview'}</button></>
        : <><button className="btn" onClick={() => setPreview(null)}>Back</button><button className="btn" disabled={busy} onClick={make}><Wand2 size={15} /> Try again</button><button className="btn btn-primary" disabled={busy} onClick={save}><Save size={15} /> Save time table</button></>}>
      {!preview ? (
        <div className="grid" style={{ gap: 14 }}>
          <div className="notice info small" style={{ display: 'block' }}>
            The time table is made from <b>Subjects</b> (teacher and "periods per week"), the <b>periods</b> (breaks are left free) and the weekly off. A teacher is never put in two classes at the same time, also counting the time tables of classes you do not choose here.
            A subject without "periods per week" gets an equal share of the free periods. Nothing is saved until you look at the preview and press Save.
          </div>
          <div className="field"><label className="row between"><span>Classes / sections ({picked.length} chosen)</span><a style={{ cursor: 'pointer' }} onClick={() => setChosen(chosen.length === groups.length ? [] : groups.map(k))}>{chosen.length === groups.length ? 'Clear' : 'Select all'}</a></label>
            <div className="row wrap" style={{ gap: 6 }}>{groups.map((x) => <button type="button" key={k(x)} className={`chip-btn ${chosen.includes(k(x)) ? 'active' : ''}`} onClick={() => toggle(x)}>{x.label}</button>)}</div></div>
          <div className="field"><label>What to do with periods that are already filled</label>
            <Pills value={mode} onChange={setMode} options={[{ value: 'empty', label: 'Keep them, fill only empty periods' }, { value: 'replace', label: 'Make the whole time table again' }]} /></div>
        </div>
      ) : (
        <div>
          {preview.warnings.map((w) => <div key={w} className="notice warn small mb">{w}</div>)}
          {!!preview.unplaced.length && <div className="notice warn small mb" style={{ display: 'block' }}><b>Could not be placed</b> (the teacher has no free period left, or the subjects need more periods than the week has):
            <div>{preview.unplaced.map((u) => `${u.class_label}: ${u.subject} (${u.short_by} short)`).join(' · ')}</div></div>}
          <div className="row wrap mb" style={{ gap: 6 }}>{preview.groups.map((x, i) => <button key={i} className={`chip-btn ${i === view ? 'active' : ''}`} onClick={() => setView(i)}>{x.class_label} <span className="faint">{x.filled}/{x.slots}</span></button>)}</div>
          {tt && g && <TimetableGrid periods={tt.periods} entries={entries} weeklyOff={tt.weekly_off} mode="class" />}
          <div className="tiny muted mt">Periods that were already filled are kept as they are{mode === 'replace' ? ' (none: the whole time table is made again)' : ''}.</div>
        </div>
      )}
    </Modal>
  );
}

/* ======================= Audit log ======================= */
export function AuditLog() {
  const [f, setF] = useState({ from: '', to: '', entity: '', q: '' });
  const [page, setPage] = useState(1);
  const { data, loading } = useFetch('/system/audit', { ...f, page, limit: 50 });
  const [open, setOpen] = useState(null);
  const set = (k) => (e) => { setPage(1); setF({ ...f, [k]: e.target.value }); };
  return (
    <>
      <PageHeader title="Audit Log" subtitle="Every change made in the system: who, when, what. Edits keep the old and new values, deletions keep the removed record. Passwords are never written. Kept for about a year." />
      <DataTable tools={<>
          <SearchBox value={f.q} onChange={(v) => { setPage(1); setF({ ...f, q: v }); }} placeholder="Search action, person, details…" />
          <select className="input" style={{ width: 'auto' }} value={f.entity} onChange={set('entity')}><option value="">All records</option>{(data?.entities || []).map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}</select>
          <input type="date" className="input" style={{ width: 'auto' }} value={f.from} onChange={set('from')} title="From" />
          <input type="date" className="input" style={{ width: 'auto' }} value={f.to} onChange={set('to')} title="To" />
        </>} loading={loading} rows={data?.rows || []} total={data?.total || 0} page={page} limit={50} onPage={setPage} onRowClick={setOpen}
          columns={[
            { label: 'When', render: (r) => <span className="small nowrap" title={fmtDateTime(r.at)}>{fmtDateTime(r.at)}</span> },
            { label: 'Who', render: (r) => <><b className="small">{r.user_name}</b> <Badge plain>{r.role}</Badge></> },
            { label: 'What', render: (r) => <span className="small">{r.action}</span> },
            { label: 'Record', render: (r) => <span className="small muted">{r.entity ? r.entity.replace(/_/g, ' ') : ''}{r.entity_id ? ' #' + r.entity_id : ''}</span> },
            { label: 'Changes', render: (r) => { const c = r.details?.changes; return c ? <span className="tiny muted">{Object.keys(c).slice(0, 4).join(', ')}{Object.keys(c).length > 4 ? '…' : ''}</span> : r.details?.removed ? <span className="tiny" style={{ color: 'var(--danger)' }}>removed</span> : ''; } },
          ]} />
      <Modal open={!!open} onClose={() => setOpen(null)} title={open ? open.action : ''} size="lg">
        {open && <div className="small">
          <div className="muted mb">{fmtDateTime(open.at)} · {open.user_name} ({open.role}) · {open.method} {open.path}{open.ip ? ' · ' + open.ip : ''}</div>
          {open.details?.changes && Object.keys(open.details.changes).length > 0 && <><h4>Changed</h4>
            <table className="table"><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>
              {Object.entries(open.details.changes).map(([k, [a, b]]) => <tr key={k}><td>{k}</td><td className="muted">{String(a ?? '—')}</td><td><b>{String(b ?? '—')}</b></td></tr>)}</tbody></table></>}
          {open.details?.removed && <><h4>Removed record</h4><pre className="code-box">{JSON.stringify(open.details.removed, null, 2)}</pre></>}
          {open.details?.sent && Object.keys(open.details.sent).length > 0 && <><h4>Sent</h4><pre className="code-box">{JSON.stringify(open.details.sent, null, 2)}</pre></>}
        </div>}
      </Modal>
    </>
  );
}

/* ======================= Leave requests of students (staff side) ======================= */
const ST_COLOR = { Pending: 'orange', Approved: 'green', Rejected: 'red', Cancelled: 'gray', Ready: 'blue', Issued: 'green' };
export function StudentLeaveRequests() {
  const { can } = useAuth();
  const [status, setStatus] = useState('Pending');
  const { data, loading, reload } = useFetch('/student-leaves', { status });
  const decide = async (r, st) => {
    let remarks = '';
    if (st === 'Rejected') { remarks = window.prompt('Reason (shown to the parent):') || ''; }
    try { await api.put(`/student-leaves/${r.id}/decision`, { status: st, remarks }); toast.success(`Leave ${st.toLowerCase()}; the family is told`); reload(); } catch (e) { toast.error(e); }
  };
  return (
    <>
      <PageHeader title="Leave Requests" subtitle="Leave asked for by parents / students from their portal. When approved, the attendance sheet shows those days as leave." />
      <DataTable tools={<Pills value={status} onChange={setStatus} options={['Pending', 'Approved', 'Rejected', { value: '', label: 'All' }]} />} loading={loading} rows={data || []} empty="No leave requests"
          columns={[
            { label: 'Student', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{classLabel(r.course_name, r.section)} · Roll {r.roll_no || '—'}</div></> },
            { label: 'Dates', render: (r) => <span className="small nowrap">{fmtDate(r.from_date)}{r.to_date !== r.from_date ? ' – ' + fmtDate(r.to_date) : ''} <span className="faint">({r.days} day{r.days > 1 ? 's' : ''})</span></span> },
            { label: 'Reason', render: (r) => <span className="small">{r.reason}</span> },
            { label: 'Asked by', render: (r) => <span className="small muted">{r.applied_by_name} · {timeAgo(r.created_at)}</span> },
            { label: 'Status', render: (r) => <><Badge color={ST_COLOR[r.status]}>{r.status}</Badge>{r.decided_by_name && <div className="tiny faint">{r.decided_by_name}{r.remarks ? ': ' + r.remarks : ''}</div>}</> },
          ]}
          actions={(r) => r.status === 'Pending' && can('attendance', true) && <div className="row" style={{ gap: 4 }}>
            <button className="btn btn-xs btn-success" onClick={() => decide(r, 'Approved')}><Check size={13} /> Approve</button>
            <button className="btn btn-xs" onClick={() => decide(r, 'Rejected')}><X size={13} /> Reject</button></div>} />
    </>
  );
}

/* ======================= Document requests (office side) ======================= */
export function DocumentRequests() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [status, setStatus] = useState('Pending');
  const { data, loading, reload } = useFetch('/document-requests', { status });
  const act = async (r, st) => {
    let remarks = '';
    if (st === 'Rejected') { remarks = window.prompt('Why is it rejected? (shown to the parent)') || ''; if (!remarks) return; }
    if (st === 'Ready') remarks = window.prompt('Note for the parent (optional), e.g. "Collect after 2 pm"') || '';
    try { await api.put(`/document-requests/${r.id}`, { status: st, remarks }); toast.success('Updated; the family is told'); reload(); } catch (e) { toast.error(e); }
  };
  return (
    <>
      <PageHeader title="Document Requests" subtitle="TC, bonafide and other documents asked for by parents / students. Make the document (Certificates, or Transfer / Promotion for a TC), then mark it ready and issued." />
      <DataTable tools={<Pills value={status} onChange={setStatus} options={['Pending', 'Ready', 'Issued', 'Rejected', { value: '', label: 'All' }]} />} loading={loading} rows={data || []} empty="No document requests"
          columns={[
            { label: 'Asked on', render: (r) => <span className="small">{fmtDate(r.created_at)}</span> },
            { label: 'Student', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.admission_no} · {classLabel(r.course_name, r.section)}</div></> },
            { label: 'Document', render: (r) => <><b className="small">{r.doc_type}</b>{r.purpose && <div className="tiny muted">{r.purpose}</div>}</> },
            { label: 'Status', render: (r) => <><Badge color={ST_COLOR[r.status]}>{r.status}</Badge>{r.remarks && <div className="tiny faint">{r.remarks}</div>}</> },
          ]}
          actions={(r) => can('certificates', true) && ['Pending', 'Ready'].includes(r.status) && <div className="row" style={{ gap: 4 }}>
            {r.doc_type === 'Transfer Certificate' && <button className="btn btn-xs" onClick={() => nav('/app/promotion')}>Make TC</button>}
            {r.status === 'Pending' && <button className="btn btn-xs" onClick={() => act(r, 'Ready')}>Ready</button>}
            <button className="btn btn-xs btn-success" onClick={() => act(r, 'Issued')}>Issued</button>
            <button className="btn btn-xs" title="Reject" onClick={() => act(r, 'Rejected')}><X size={13} /></button></div>} />
    </>
  );
}

/* ======================= Parent / student portal ======================= */
export function MyLeave() {
  const { data, loading, reload } = useFetch('/me/student-leaves');
  const [f, setF] = useState({ from_date: today(), to_date: today(), reason: '' });
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await api.post('/me/student-leaves', f); toast.success('Leave request sent to the class teacher'); setF({ from_date: today(), to_date: today(), reason: '' }); reload(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const cancel = async (r) => { if (!(await confirmDialog('Cancel this leave request?'))) return; try { await api.del('/me/student-leaves/' + r.id); reload(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Leave Request" subtitle="Tell the class teacher in advance when your child will be away. You get a notification when it is approved." />
      <div className="card card-pad mb" style={{ maxWidth: 640 }}>
        <FormFields values={f} setValues={setF} fields={[
          { name: 'from_date', label: 'From', type: 'date', required: true }, { name: 'to_date', label: 'To', type: 'date', required: true },
          { name: 'reason', label: 'Reason', type: 'textarea', required: true, placeholder: 'e.g. Family wedding in the village' }]} />
        <button className="btn btn-primary mt" disabled={busy || !f.reason.trim()} onClick={send}><Send size={15} /> Send request</button>
      </div>
      <div className="card"><div className="card-head"><h3>My requests</h3></div>
        {loading ? <Loading /> : !data?.length ? <Empty text="No leave requests yet" icon={CalendarX} /> : (
          <table className="table"><thead><tr><th>Dates</th><th>Reason</th><th>Status</th><th /></tr></thead><tbody>
            {data.map((r) => <tr key={r.id}><td className="nowrap">{fmtDate(r.from_date)}{r.to_date !== r.from_date ? ' – ' + fmtDate(r.to_date) : ''}</td><td className="small">{r.reason}</td>
              <td><Badge color={ST_COLOR[r.status]}>{r.status}</Badge>{r.remarks && <div className="tiny faint">{r.remarks}</div>}</td>
              <td>{r.status === 'Pending' && <button className="btn btn-xs" onClick={() => cancel(r)}>Cancel</button>}</td></tr>)}
          </tbody></table>)}
      </div>
    </>
  );
}

export function MyRequests() {
  const { data, loading, reload } = useFetch('/me/document-requests');
  const [f, setF] = useState({ doc_type: '', purpose: '' });
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await api.post('/me/document-requests', f); toast.success('Request sent to the school office'); setF({ doc_type: '', purpose: '' }); reload(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const cancel = async (r) => { if (!(await confirmDialog('Cancel this request?'))) return; try { await api.del('/me/document-requests/' + r.id); reload(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="TC / Documents" subtitle="Ask the school office for a Transfer Certificate, bonafide or another document. You get a notification when it is ready to collect." />
      <div className="card card-pad mb" style={{ maxWidth: 640 }}>
        <FormFields values={f} setValues={setF} fields={[
          { name: 'doc_type', label: 'Document', type: 'select', required: true, options: data?.types || [] },
          { name: 'purpose', label: 'Purpose / details', type: 'textarea', placeholder: 'e.g. Moving to another city / for passport' }]} />
        <button className="btn btn-primary mt" disabled={busy || !f.doc_type} onClick={send}><Send size={15} /> Send request</button>
      </div>
      <div className="card"><div className="card-head"><h3>My requests</h3></div>
        {loading ? <Loading /> : !data?.rows?.length ? <Empty text="No requests yet" icon={FileText} /> : (
          <table className="table"><thead><tr><th>Asked on</th><th>Document</th><th>Status</th><th /></tr></thead><tbody>
            {data.rows.map((r) => <tr key={r.id}><td className="nowrap">{fmtDate(r.created_at)}</td><td><b className="small">{r.doc_type}</b>{r.purpose && <div className="tiny muted">{r.purpose}</div>}</td>
              <td><Badge color={ST_COLOR[r.status]}>{r.status}</Badge>{r.remarks && <div className="tiny faint">{r.remarks}</div>}</td>
              <td>{r.status === 'Pending' && <button className="btn btn-xs" onClick={() => cancel(r)}>Cancel</button>}</td></tr>)}
          </tbody></table>)}
      </div>
    </>
  );
}

/* ======================= Online admission form (public page) ======================= */
export function AdmissionForm() {
  const { school } = useSchool();
  const [info, setInfo] = useState(null);
  const [f, setF] = useState({ child_name: '', gender: '', dob: '', course_id: '', parent_name: '', phone: '', email: '', address: '', prev_school: '', message: '', website: '' });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  useEffect(() => { api.get('/public/admission-form').then(setInfo).catch(toast.error); }, []);
  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { setDone(await api.post('/public/admission-form', f)); } catch (er) { toast.error(er); } finally { setBusy(false); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const I = (k, label, props = {}) => <div className={`field ${props.full ? 'full' : ''}`}><label>{label}{props.required && <span className="req"> *</span>}</label><input className="input" value={f[k]} onChange={set(k)} {...props} full={undefined} /></div>;
  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', padding: '32px 16px' }}>
      <div className="card card-pad" style={{ maxWidth: 760, margin: '0 auto' }}>
        <div className="row mb" style={{ gap: 12 }}>
          <div className="brand-logo" style={{ width: 48, height: 48 }}>{school?.logo_url ? <img src={school.logo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' }} /> : <GraduationCap size={26} />}</div>
          <div><h2 style={{ margin: 0 }}>{school?.name}</h2><div className="small muted">Online admission form</div></div>
        </div>
        {!info ? <Loading /> : !info.open ? <Empty text="The school is not taking admission forms online right now. Please contact the school office." /> : done ? (
          <div className="center" style={{ padding: 30 }}>
            <ClipboardCheck size={48} color="var(--success)" />
            <h2>Thank you!</h2>
            <p className="muted">Your form has reached the school. Your reference number is <b>{done.reference}</b>. The school office will call you on the number you gave.</p>
          </div>
        ) : (
          <form onSubmit={send}>
            <div className="form-grid">
              {I('child_name', "Child's full name", { required: true, full: true })}
              <div className="field"><label>Class applying for<span className="req"> *</span></label><select className="input" value={f.course_id} onChange={set('course_id')} required><option value="">Select…</option>{info.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
              <div className="field"><label>Gender</label><select className="input" value={f.gender} onChange={set('gender')}><option value="">Select…</option><option value="M">Boy</option><option value="F">Girl</option><option value="O">Other</option></select></div>
              {I('dob', 'Date of birth', { type: 'date', max: today() })}
              {I('prev_school', 'Present / previous school')}
              {I('parent_name', "Parent's name", { required: true })}
              {I('phone', 'Mobile number', { required: true, inputMode: 'tel', placeholder: '10-digit mobile' })}
              {I('email', 'Email', { type: 'email' })}
              {I('address', 'Address', { full: true })}
              <div className="field full"><label>Anything else you want to tell the school</label><textarea className="input" rows={3} value={f.message} onChange={set('message')} /></div>
              <input type="text" name="website" value={f.website} onChange={set('website')} tabIndex={-1} autoComplete="off" style={{ position: 'absolute', left: '-9999px' }} aria-hidden="true" />
            </div>
            <button className="btn btn-primary btn-lg mt" disabled={busy}><Send size={16} /> {busy ? 'Sending…' : 'Send form'}</button>
            <p className="tiny muted mt">The school will use these details only to contact you about the admission.</p>
          </form>
        )}
      </div>
    </div>
  );
}
