// School calendar, homework, substitute teachers, exams & datesheet, admit cards, report cards, grading
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Plus, CalendarClock, IdCard, FileText, Eye, EyeOff, ClipboardCheck, Printer, Save, Paperclip, X, Wand2 } from 'lucide-react';
import { api, fmtDate, fmtTime, today, DAYS, classLabel } from '../lib/api';
import { useAuth } from '../lib/auth';
import { CrudPage, CrudTable } from '../lib/CrudPage';
import { FormFields, LookupSelect, SectionSelect, validate } from '../lib/Form';
import { Badge, Empty, Loading, Modal, PageHeader, toast, useFetch, confirmDialog, Stat } from '../lib/ui';
import { AdmitCard, ReportCard } from '../components/Printables';

const EVENT_TYPES = ['Holiday', 'Event', 'Exam', 'Meeting', 'Other'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dowOf = (isoDate) => new Date(isoDate + 'T00:00:00').getDay() || 7;

/* ======================= SCHOOL CALENDAR ======================= */
export function CalendarPage() {
  const { can, user } = useAuth();
  const editable = can('calendar', true);
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [form, setForm] = useState(null);
  const [view, setView] = useState(null);
  const first = new Date(month + '-01T00:00:00');
  const gridStart = new Date(first); gridStart.setDate(1 - ((first.getDay() || 7) - 1)); // Monday on or before the 1st
  const gridEnd = new Date(gridStart); gridEnd.setDate(gridStart.getDate() + 41);
  const { data, reload } = useFetch('/calendar', { from: iso(gridStart), to: iso(gridEnd) });
  const days = useMemo(() => Array.from({ length: 42 }, (_, i) => { const d = new Date(gridStart); d.setDate(gridStart.getDate() + i); return iso(d); }), [month]); // eslint-disable-line
  const shift = (n) => { const d = new Date(first); d.setMonth(d.getMonth() + n); setMonth(iso(d).slice(0, 7)); };
  const eventsOn = (d) => (data?.events || []).filter((e) => d >= e.start_date && d <= e.end_date);
  const fields = [
    { name: 'title', label: 'Title', required: true, full: true },
    { name: 'event_type', label: 'Type', type: 'select', options: EVENT_TYPES, required: true },
    { name: 'audience', label: 'For', type: 'select', options: [{ value: 'All', label: 'Everyone' }, { value: 'Students', label: 'Students only (staff work)' }, { value: 'Staff', label: 'Staff only' }], required: true },
    { name: 'start_date', label: 'From', type: 'date', required: true }, { name: 'end_date', label: 'To (leave empty for one day)', type: 'date' },
    { name: 'description', label: 'Details', type: 'textarea' },
  ];
  const save = async () => {
    const err = validate(fields, form); if (err) return toast.error(err);
    try {
      const body = Object.fromEntries(fields.map((f) => [f.name, form[f.name] ?? null]));
      if (form.id) await api.put('/r/calendar_events/' + form.id, body); else await api.post('/r/calendar_events', body);
      toast.success('Saved'); setForm(null); reload();
    } catch (e) { toast.error(e); }
  };
  const remove = async (ev) => {
    if (!(await confirmDialog(`Delete "${ev.title}"?`, { okText: 'Delete' }))) return;
    try { await api.del('/r/calendar_events/' + ev.id); toast.success('Deleted'); setView(null); reload(); } catch (e) { toast.error(e); }
  };
  const upcoming = (data?.events || []).filter((e) => e.end_date >= today()).slice(0, 8);
  return (
    <>
      <PageHeader title="School Calendar" subtitle={`Holidays, events, exams and meetings. ${user.role === 'admin' ? 'A holiday closes attendance for that day.' : ''}`}>
        <button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button>
        {editable && <button className="btn btn-primary" onClick={() => setForm({ event_type: 'Holiday', audience: 'All', start_date: today() })}><Plus size={16} /> Add holiday / event</button>}
      </PageHeader>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr)', gap: 16 }}>
        <div className="card card-pad print-area">
          <div className="row mb" style={{ justifyContent: 'space-between' }}>
            <h3 style={{ margin: 0 }}>{first.toLocaleString('en-IN', { month: 'long', year: 'numeric' })}</h3>
            <div className="row no-print">
              <button className="btn btn-sm" onClick={() => shift(-1)}><ChevronLeft size={15} /></button>
              <button className="btn btn-sm" onClick={() => setMonth(today().slice(0, 7))}>Today</button>
              <button className="btn btn-sm" onClick={() => shift(1)}><ChevronRight size={15} /></button>
            </div>
          </div>
          {!data ? <Loading /> : (
            <div className="cal">
              {DAYS.slice(1).map((d) => <div key={d} className="dow">{d.slice(0, 3)}</div>)}
              {days.map((d) => {
                const off = data.weekly_off.includes(dowOf(d));
                return (
                  <div key={d} className={`day ${d.slice(0, 7) !== month ? 'other' : ''} ${off ? 'off' : ''} ${d === today() ? 'today' : ''}`}
                    onDoubleClick={() => editable && setForm({ event_type: 'Holiday', audience: 'All', start_date: d })}>
                    <span className="num">{+d.slice(8)}</span>
                    {off && <span className="tiny faint">Weekly off</span>}
                    {eventsOn(d).map((e) => <div key={e.id} className={`ev ev-${e.event_type}`} title={e.title} onClick={() => setView(e)}>{e.title}</div>)}
                  </div>
                );
              })}
            </div>
          )}
          <div className="row mt small muted no-print" style={{ flexWrap: 'wrap', gap: 10 }}>{EVENT_TYPES.map((t) => <span key={t} className={`ev ev-${t}`} style={{ borderRadius: 6, padding: '2px 8px' }}>{t}</span>)}{editable && <span>· Double-click a day to add</span>}</div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Coming up</h3></div>
          {!upcoming.length ? <Empty text="Nothing planned in these weeks" /> : (
            <table className="table"><tbody>{upcoming.map((e) => (
              <tr key={e.id} onClick={() => setView(e)} style={{ cursor: 'pointer' }}>
                <td style={{ width: 170 }}><b>{fmtDate(e.start_date)}</b>{e.end_date !== e.start_date && <span className="muted"> – {fmtDate(e.end_date)}</span>}</td>
                <td><span className={`ev ev-${e.event_type}`} style={{ borderRadius: 6, padding: '2px 8px', marginRight: 8 }}>{e.event_type}</span>{e.title}</td>
                <td className="hide-sm muted small">{e.audience === 'All' ? 'Everyone' : e.audience}</td>
              </tr>))}</tbody></table>
          )}
        </div>
      </div>
      <Modal open={!!view} onClose={() => setView(null)} title={view?.title} size="sm"
        footer={editable && view ? <><button className="btn btn-danger" onClick={() => remove(view)}>Delete</button><button className="btn btn-primary" onClick={() => { setForm({ ...view }); setView(null); }}>Edit</button></> : null}>
        {view && <div className="grid" style={{ gap: 8 }}>
          <div><Badge plain>{view.event_type}</Badge> <span className="muted small">for {view.audience === 'All' ? 'everyone' : view.audience.toLowerCase()}</span></div>
          <div><b>{fmtDate(view.start_date)}</b>{view.end_date !== view.start_date && <> – <b>{fmtDate(view.end_date)}</b> ({view.days} days)</>}</div>
          {view.description && <div style={{ whiteSpace: 'pre-wrap' }}>{view.description}</div>}
          {view.event_type === 'Holiday' && <div className="notice info small">{view.audience === 'Staff' ? 'Staff holiday.' : 'School is closed for students: attendance cannot be marked on these days.'}</div>}
        </div>}
      </Modal>
      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Edit' : 'Add holiday / event'}
        footer={<><button className="btn" onClick={() => setForm(null)}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></>}>
        {form && <FormFields fields={fields} values={form} setValues={setForm} />}
      </Modal>
    </>
  );
}

/* ======================= HOMEWORK (staff) ======================= */
export function HomeworkPage() {
  const [check, setCheck] = useState(null);
  return (
    <>
      <CrudPage heading="Homework / Daily Diary" subtitle="Give homework to a class or one section. Students and parents see it in their login and get a notification. Tick who did not do it." resource="homework" module="homework" title="Homework"
        filters={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses' }, { name: 'section', type: 'section' }, { name: 'from', label: 'Due from', type: 'date' }]}
        columns={[
          { label: 'Due', key: 'due_date', render: (r) => <><b>{fmtDate(r.due_date)}</b><div className="tiny faint">given {fmtDate(r.assigned_date)}</div></> },
          { label: 'Class', key: 'course_name', render: (r) => r.section ? classLabel(r.course_name, r.section) : <>{r.course_name} <span className="tiny faint">(all sections)</span></>, csv: (r) => classLabel(r.course_name, r.section) },
          { label: 'Subject', key: 'subject_name' },
          { label: 'Homework', key: 'title', render: (r) => <><b>{r.title}</b>{r.description && <div className="tiny muted" style={{ maxWidth: 360, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.description}</div>}{r.attachment_url && <a className="tiny" href={r.attachment_url} target="_blank" rel="noreferrer"><Paperclip size={11} /> attachment</a>}</> },
          { label: 'Teacher', key: 'teacher_name' },
          { label: 'Checked', num: true, render: (r) => <>{r.checked}/{r.students}{r.not_done ? <div className="tiny" style={{ color: 'var(--danger)' }}>{r.not_done} not done</div> : null}</>, csv: (r) => r.checked },
        ]}
        fields={[
          { name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses', required: true, onChangeSet: () => ({ section: '', subject_id: '' }) },
          { name: 'section', label: 'Section', type: 'section', allowAll: true, hint: '"All sections" = the whole class' },
          { name: 'subject_id', label: 'Subject', type: 'lookup', lookup: 'subjects', lookupParams: (v) => ({ course_id: v.course_id || 0 }) },
          { name: 'due_date', label: 'Due date', type: 'date', required: true },
          { name: 'title', label: 'Homework', required: true, full: true, placeholder: 'e.g. Exercise 4.2, questions 1-10' },
          { name: 'description', label: 'Details', type: 'textarea' },
          { name: 'attachment_url', label: 'Attachment (photo of the page / worksheet, optional)', type: 'image', full: true },
          { name: 'assigned_date', label: 'Given on', type: 'date' },
        ]}
        initial={{ assigned_date: today() }}
        rowActions={(r) => <button className="btn btn-ghost btn-xs" title="Tick who did it" onClick={() => setCheck(r)}><ClipboardCheck size={14} /> Check</button>} />
      {check && <HomeworkCheck hw={check} onClose={() => setCheck(null)} />}
    </>
  );
}

function HomeworkCheck({ hw, onClose }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { api.get(`/homework/${hw.id}/status`).then((d) => setRows(d.rows.map((r) => ({ ...r, status: r.status || '' })))).catch(toast.error); }, [hw.id]);
  const setAll = (st) => setRows(rows.map((r) => ({ ...r, status: st })));
  const save = async () => {
    try { await api.put(`/homework/${hw.id}/status`, { records: rows.map((r) => ({ student_id: r.student_id, status: r.status || null, remarks: r.remarks })) }); toast.success('Saved. Parents of children who did not do it are told.'); onClose(); } catch (e) { toast.error(e); }
  };
  return (
    <Modal open onClose={onClose} title={`${hw.title} · ${classLabel(hw.course_name, hw.section)}`} size="lg"
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}><Save size={15} /> Save</button></>}>
      {!rows ? <Loading /> : !rows.length ? <Empty text="No students" /> : <>
        <div className="row mb"><button className="btn btn-sm btn-success" onClick={() => setAll('Done')}>Everyone did it</button><span className="small muted">then change the few who did not</span></div>
        <table className="table"><thead><tr><th>Roll</th><th>Student</th><th>Status</th><th className="hide-sm">Remark</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={r.student_id}><td>{r.section && !hw.section ? `${r.section}-` : ''}{r.roll_no}</td><td><b>{r.student_name}</b></td>
            <td><div className="seg">{['Done', 'Not Done', 'Late', 'Excused'].map((s) => <button key={s} className={r.status === s ? 'on-' + (s === 'Done' ? 'Present' : s === 'Not Done' ? 'Absent' : s === 'Late' ? 'Late' : 'Leave') : ''} onClick={() => { const x = [...rows]; x[i] = { ...r, status: r.status === s ? '' : s }; setRows(x); }}>{s}</button>)}</div></td>
            <td className="hide-sm"><input className="input input-sm" value={r.remarks || ''} onChange={(e) => { const x = [...rows]; x[i] = { ...r, remarks: e.target.value }; setRows(x); }} /></td></tr>)}</tbody></table>
      </>}
    </Modal>
  );
}

/* ======================= HOMEWORK (student / parent) ======================= */
export function MyHomework() {
  const [days, setDays] = useState(30);
  const { data } = useFetch('/homework/mine', { days });
  const t = today();
  const groups = data ? [['Due today', data.filter((h) => h.due_date === t)], ['Coming up', data.filter((h) => h.due_date > t).reverse()], ['Earlier', data.filter((h) => h.due_date < t)]] : [];
  return (
    <>
      <PageHeader title="Homework" subtitle="Homework given to the class, and what the teacher noted.">
        <select className="input" value={days} onChange={(e) => setDays(+e.target.value)}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 3 months</option></select>
      </PageHeader>
      {!data ? <Loading /> : !data.length ? <div className="card"><Empty text="No homework right now" /></div> : groups.filter(([, l]) => l.length).map(([label, list]) => (
        <div key={label} className="card mb">
          <div className="card-head"><h3>{label}</h3><Badge plain>{list.length}</Badge></div>
          <table className="table"><tbody>{list.map((h) => (
            <tr key={h.id}>
              <td style={{ width: 130 }}><b>{fmtDate(h.due_date)}</b><div className="tiny faint">given {fmtDate(h.assigned_date)}</div></td>
              <td><Badge color="purple" plain>{h.subject_name || 'General'}</Badge> <b>{h.title}</b>{h.description && <div className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{h.description}</div>}
                {h.attachment_url && <a className="small" href={h.attachment_url} target="_blank" rel="noreferrer"><Paperclip size={12} /> Open attachment</a>}
                <div className="tiny faint">{h.teacher_name}</div></td>
              <td style={{ width: 140 }}>{h.my_status ? <Badge color={h.my_status === 'Done' ? 'green' : h.my_status === 'Not Done' ? 'red' : 'amber'}>{h.my_status}</Badge> : <span className="faint small">Not checked yet</span>}
                {h.my_remarks && <div className="tiny muted">{h.my_remarks}</div>}</td>
            </tr>))}</tbody></table>
        </div>
      ))}
    </>
  );
}

/* ======================= SUBSTITUTE TEACHERS ======================= */
export function Substitutions() {
  const { can } = useAuth();
  const editable = can('timetable', true);
  const [date, setDate] = useState(today());
  const [extra, setExtra] = useState([]);
  const { data, loading, reload } = useFetch('/substitutions', { date, staff_ids: extra.join(',') });
  const [pick, setPick] = useState({});
  const teachers = (useFetch(editable ? '/lookup/teachers' : null).data) || [];
  useEffect(() => { setPick({}); }, [date]);
  const assign = async (t, s, staffId) => {
    try {
      await api.post('/substitutions', { date, course_id: s.course_id, section: s.section, period_no: s.period_no, substitute_staff_id: staffId || null, reason: t.reason });
      toast.success(staffId ? 'Substitute arranged; the teacher is notified' : 'Cleared'); reload();
    } catch (e) { toast.error(e); }
  };
  const open = data ? data.teachers.reduce((a, t) => a + t.slots.filter((s) => !s.substitute_staff_id).length, 0) : 0;
  const autoArrange = async () => {
    try {
      const r = await api.post('/substitutions/auto', { date, staff_ids: extra });
      toast.success(`${r.arranged.length} period(s) arranged${r.unfilled.length ? ` · ${r.unfilled.length} still need a teacher (nobody free)` : ''}; the teachers are notified`); reload();
    } catch (e) { toast.error(e); }
  };
  return (
    <>
      <PageHeader title="Substitute Teachers" subtitle="When a teacher is absent or on leave, give each of their periods to a free teacher for that day. Only teachers free in that period are offered.">
        <button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button>
      </PageHeader>
      <div className="card card-pad mb no-print"><div className="filters">
        <input type="date" className="input" value={date} min={today()} onChange={(e) => setDate(e.target.value)} />
        {editable && <div style={{ minWidth: 260 }}><select className="input" value="" onChange={(e) => e.target.value && setExtra([...new Set([...extra, +e.target.value])])}>
          <option value="">+ Add a teacher who is away (duty, training…)</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>}
        {data && <span className="small muted">{data.day} · {open ? `${open} period(s) still need a teacher` : 'all periods covered'}</span>}
        {editable && data && !data.closed && open > 0 && <button className="btn btn-primary btn-sm" onClick={autoArrange}><Wand2 size={15} /> Arrange automatically</button>}
      </div></div>
      {loading || !data ? <Loading /> : data.closed ? <div className="card"><Empty text={`School is closed: ${data.closed}`} /></div> : (
        <div className="print-area">
          {!data.teachers.length ? <div className="card"><Empty text="Nobody is marked absent or on leave for this day. Mark staff attendance / approve leave first, or add a teacher above." /></div> : data.teachers.map((t) => (
            <div key={t.id} className="card mb">
              <div className="card-head"><h3>{t.name} <Badge>{t.reason}</Badge></h3>
                {extra.includes(t.id) && <button className="btn btn-ghost btn-xs no-print" onClick={() => setExtra(extra.filter((x) => x !== t.id))}><X size={14} /></button>}</div>
              {!t.slots.length ? <div className="card-pad muted small">No periods on {data.day}.</div> : (
                <table className="table"><thead><tr><th>Period</th><th>Class</th><th>Subject</th><th>Substitute</th></tr></thead>
                  <tbody>{t.slots.map((s) => {
                    const key = `${s.course_id}|${s.section}|${s.period_no}`;
                    return (
                      <tr key={key}><td><b>P{s.period_no}</b> <span className="tiny faint">{fmtTime(s.start_time)}–{fmtTime(s.end_time)}</span></td><td>{s.class_label}</td><td>{s.subject_name}</td>
                        <td>{editable ? <div className="row">
                          <select className="input input-sm" style={{ minWidth: 220 }} value={pick[key] ?? s.substitute_staff_id ?? ''} onChange={(e) => setPick({ ...pick, [key]: e.target.value })}>
                            <option value="">— Choose a free teacher —</option>{s.free.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select>
                          <button className="btn btn-primary btn-xs" disabled={!pick[key] || String(pick[key]) === String(s.substitute_staff_id)} onClick={() => assign(t, s, pick[key])}>Save</button>
                          {s.substitute_staff_id && <button className="btn btn-ghost btn-xs" onClick={() => assign(t, s, null)}>Clear</button>}
                        </div> : s.substitute_name || <span className="faint">Not arranged</span>}
                        {!s.free.length && !s.substitute_staff_id && <div className="tiny" style={{ color: 'var(--danger)' }}>No teacher is free in this period</div>}</td></tr>
                    );
                  })}</tbody></table>
              )}
            </div>
          ))}
          {!!data.arranged.length && <div className="card"><div className="card-head"><h3>Arranged for {fmtDate(date)}</h3></div>
            <table className="table"><thead><tr><th>Period</th><th>Class</th><th>Subject</th><th>Usual teacher</th><th>Substitute</th></tr></thead>
              <tbody>{data.arranged.map((a) => <tr key={a.id}><td>P{a.period_no}</td><td>{classLabel(a.course_name, a.section)}</td><td>{a.subject_name}</td><td>{a.original_name}</td><td><b>{a.substitute_name}</b></td></tr>)}</tbody></table></div>}
        </div>
      )}
    </>
  );
}

/* ======================= EXAMS (list + datesheet + admit cards + publish) ======================= */
export function ExamsPage() {
  const { academicYear, user } = useAuth();
  const nav = useNavigate();
  const [sheet, setSheet] = useState(null);
  const [admit, setAdmit] = useState(null);
  const [rk, setRk] = useState(0);
  const manager = user.role !== 'teacher';
  const publish = async (e, on) => {
    if (on && !(await confirmDialog(`Publish the result of "${e.name}" (${e.course_name})? Students and parents will see their marks and report card.`, { danger: false, okText: 'Publish' }))) return;
    try { await api.put(`/exams/${e.id}/publish`, { published: on }); toast.success(on ? 'Result published; students and parents are notified' : 'Result hidden again'); setRk((k) => k + 1); } catch (er) { toast.error(er); }
  };
  return (
    <>
      <CrudPage heading="Exams & Datesheet" subtitle="Create an exam, set its datesheet (paper dates, timings, maximum & pass marks), print admit cards, then publish the result when marks are ready." resource="exams" module="exams" title="Exam" reloadKey={rk}
        filters={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses' }, { name: 'results_published', label: 'Result', options: [{ value: 'true', label: 'Published' }, { value: 'false', label: 'Not published' }] }]}
        columns={[
          { label: 'Exam', key: 'name', render: (r) => <b>{r.name}</b> }, { label: 'Class', key: 'course_name' }, { label: 'Year', key: 'academic_year' },
          { label: 'Papers', key: 'papers', render: (r) => r.papers ? <>{r.papers} · {fmtDate(r.first_paper)}{r.last_paper !== r.first_paper ? ` – ${fmtDate(r.last_paper)}` : ''}</> : <span className="faint">No datesheet</span>, csv: (r) => r.papers },
          { label: 'Result', key: 'results_published', render: (r) => r.results_published ? <Badge color="green">Published</Badge> : <Badge color="gray">{r.marks_count ? 'Marks being entered' : 'Not started'}</Badge>, csv: (r) => (r.results_published ? 'Published' : 'Not published') },
        ]}
        fields={[{ name: 'name', label: 'Exam name', required: true }, { name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses', required: true }, { name: 'academic_year', label: 'Academic year', placeholder: academicYear },
          { name: 'exam_date', label: 'Start date (set by the datesheet)', type: 'date' }, { name: 'instructions', label: 'Instructions printed on the admit card', type: 'textarea' }]}
        initial={{ academic_year: academicYear }}
        canDeleteRow={(r) => !r.marks_count}
        rowActions={(r) => <>
          <button className="btn btn-ghost btn-xs" title="Datesheet" onClick={() => setSheet(r)}><CalendarClock size={14} /> Datesheet</button>
          {!!r.papers && <button className="btn btn-ghost btn-xs" title="Admit cards" onClick={() => setAdmit(r)}><IdCard size={14} /></button>}
          {!!r.marks_count && <button className="btn btn-ghost btn-xs" title="Report cards" onClick={() => nav(`/app/exams/report-cards?exam=${r.id}`)}><FileText size={14} /></button>}
          {manager && (r.results_published
            ? <button className="btn btn-ghost btn-xs" title="Hide result" onClick={() => publish(r, false)}><EyeOff size={14} /></button>
            : !!r.marks_count && <button className="btn btn-ghost btn-xs" title="Publish result" style={{ color: 'var(--success)' }} onClick={() => publish(r, true)}><Eye size={14} /> Publish</button>)}
        </>} />
      {sheet && <Datesheet exam={sheet} editable={manager} onClose={() => { setSheet(null); setRk((k) => k + 1); }} />}
      {admit && <AdmitCards exam={admit} onClose={() => setAdmit(null)} />}
    </>
  );
}

function Datesheet({ exam, editable, onClose }) {
  const [rows, setRows] = useState(null);
  const [allowHol, setAllowHol] = useState(false);
  useEffect(() => {
    api.get(`/exams/${exam.id}/schedule`).then((d) => setRows(d.subjects.map((s) => ({ ...s, max_marks: s.max_marks ?? s.default_max ?? 100, pass_marks: s.pass_marks ?? '', start_time: s.start_time?.slice(0, 5) || '', end_time: s.end_time?.slice(0, 5) || '', exam_date: s.exam_date || '', room: s.room || '' })))).catch(toast.error);
  }, [exam.id]);
  const set = (i, k, v) => { const x = [...rows]; x[i] = { ...x[i], [k]: v }; setRows(x); };
  const save = async () => {
    try { await api.put(`/exams/${exam.id}/schedule`, { allow_holidays: allowHol, papers: rows.filter((r) => r.exam_date).map((r) => ({ subject_id: r.subject_id, exam_date: r.exam_date, start_time: r.start_time || null, end_time: r.end_time || null, room: r.room, max_marks: r.max_marks, pass_marks: r.pass_marks })) }); toast.success('Datesheet saved'); onClose(); } catch (e) { toast.error(e); }
  };
  return (
    <Modal open onClose={onClose} title={`Datesheet · ${exam.name} · ${exam.course_name}`} size="lg" printable={!editable}
      footer={editable ? <><label className="check small" style={{ marginRight: 'auto' }}><input type="checkbox" checked={allowHol} onChange={(e) => setAllowHol(e.target.checked)} /> Allow papers on holidays</label><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}><Save size={15} /> Save datesheet</button></> : null}>
      {!rows ? <Loading /> : !rows.length ? <Empty text="This class has no subjects yet" /> : <>
        <p className="small muted" style={{ marginTop: 0 }}>Leave the date empty for subjects that are not part of this exam. Pass marks empty = the school's pass percentage (Exams → Grading).</p>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Subject</th><th>Date</th><th>Start</th><th>End</th><th>Room</th><th>Max</th><th>Pass</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={r.subject_id}><td><b>{r.subject_name}</b></td>
            <td><input type="date" className="input input-sm" disabled={!editable} value={r.exam_date} onChange={(e) => set(i, 'exam_date', e.target.value)} />{r.exam_date && <div className="tiny faint">{DAYS[dowOf(r.exam_date)]}</div>}</td>
            <td><input type="time" className="input input-sm" disabled={!editable} value={r.start_time} onChange={(e) => set(i, 'start_time', e.target.value)} /></td>
            <td><input type="time" className="input input-sm" disabled={!editable} value={r.end_time} onChange={(e) => set(i, 'end_time', e.target.value)} /></td>
            <td><input className="input input-sm" style={{ width: 90 }} disabled={!editable} value={r.room} onChange={(e) => set(i, 'room', e.target.value)} /></td>
            <td><input type="number" min={1} className="input input-sm" style={{ width: 75 }} disabled={!editable} value={r.max_marks} onChange={(e) => set(i, 'max_marks', e.target.value)} /></td>
            <td><input type="number" min={0} className="input input-sm" style={{ width: 75 }} disabled={!editable} value={r.pass_marks} onChange={(e) => set(i, 'pass_marks', e.target.value)} /></td></tr>)}</tbody>
        </table></div>
      </>}
    </Modal>
  );
}

function AdmitCards({ exam, onClose }) {
  const [section, setSection] = useState('');
  const { data, loading } = useFetch(`/exams/${exam.id}/admit-cards`, { section });
  return (
    <Modal open onClose={onClose} title={`Admit cards · ${exam.name} · ${exam.course_name}`} size="lg" printable>
      <div className="row mb no-print"><div style={{ minWidth: 180 }}><SectionSelect courseId={exam.course_id} value={section} onChange={setSection} allowAll includeClosed /></div>{data && <span className="small muted">{data.students.length} admit card(s) · Print gives one per page</span>}</div>
      {loading || !data ? <Loading /> : !data.students.length ? <Empty text="No students" /> : data.students.map((s) => <AdmitCard key={s.id} exam={data.exam} school={data.school} papers={data.papers} s={s} />)}
    </Modal>
  );
}

/* ======================= REPORT CARDS ======================= */
export function ReportCards() {
  const [sp] = useSearchParams();
  const [exam, setExam] = useState(sp.get('exam') || '');
  const [examObj, setExamObj] = useState(null);
  const exams = useFetch('/lookup/exams').data || [];
  useEffect(() => { if (exam && !examObj && exams.length) setExamObj(exams.find((e) => String(e.id) === String(exam)) || null); }, [exams, exam]); // eslint-disable-line
  const [section, setSection] = useState('');
  const [one, setOne] = useState(null);
  const { data, loading } = useFetch(exam ? `/exams/${exam}/report-cards` : null, { section });
  return (
    <>
      <PageHeader title="Report Cards" subtitle="Printable report card for every student: marks, grade, pass / fail, rank and attendance. Grades come from Exams → Grading.">
        {data && <button className="btn btn-primary" onClick={() => window.print()}><Printer size={16} /> Print all ({data.cards.length})</button>}
      </PageHeader>
      <div className="card card-pad mb no-print"><div className="filters">
        <div style={{ minWidth: 300 }}><LookupSelect lookup="exams" value={exam} onChange={(v, o) => { setExam(v); setExamObj(o); setSection(''); }} placeholder="Select exam" /></div>
        <div style={{ minWidth: 160 }}><SectionSelect courseId={examObj?.course_id} value={section} onChange={setSection} allowAll includeClosed /></div>
      </div></div>
      {!exam ? <div className="card"><Empty text="Select an exam" /></div> : loading || !data ? <Loading /> : <>
        <div className="grid g4 mb no-print">
          <Stat icon={FileText} label="Students" value={data.cards.length} />
          <Stat icon={ClipboardCheck} label="Passed" value={data.cards.filter((c) => c.result === 'Pass').length} tone="success" />
          <Stat icon={X} label="Not passed" value={data.cards.filter((c) => c.result === 'Fail').length} tone="danger" />
          <Stat icon={Eye} label="Result" value={data.exam.results_published ? 'Published' : 'Not published'} tone={data.exam.results_published ? "success" : "warning"} />
        </div>
        <div className="card mb no-print table-wrap"><table className="table">
          <thead><tr><th>Rank</th><th>Student</th><th className="num">Marks</th><th className="num">%</th><th>Grade</th><th>Result</th><th /></tr></thead>
          <tbody>{data.cards.map((c) => <tr key={c.id}><td><b>{c.rank ? '#' + c.rank : '—'}</b></td><td><b>{c.student_name}</b><div className="tiny faint">{c.section ? `Sec ${c.section} · ` : ''}Roll {c.roll_no}</div></td>
            <td className="num">{c.obtained}/{c.max}</td><td className="num">{c.percentage}</td><td><Badge color="purple" plain>{c.grade}</Badge></td><td>{c.result ? <Badge>{c.result}</Badge> : '—'}</td>
            <td><button className="btn btn-ghost btn-xs" onClick={() => setOne(c)}><Printer size={14} /> Print</button></td></tr>)}</tbody>
        </table></div>
        {!one && <><div className="print-area" style={{ display: 'none' }} id="all-cards">{data.cards.map((c) => <ReportCard key={c.id} data={data} c={c} />)}</div>
          <style>{'@media print { #all-cards { display: block !important; } }'}</style></>}
        {one && <Modal open onClose={() => setOne(null)} title={`Report card · ${one.student_name}`} size="lg" printable><ReportCard data={data} c={one} /></Modal>}
      </>}
    </>
  );
}

/* ======================= GRADING ======================= */
export function Grading() {
  const { user, can } = useAuth();
  const editable = can('exams', true) && user.role !== 'teacher';
  const { data, setData } = useFetch('/exams-settings');
  const save = async () => { try { setData({ ...data, ...(await api.put('/exams-settings', { pass_percent: data.pass_percent, report_show_rank: data.report_show_rank })) }); toast.success('Saved'); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Grading & Result Rules" subtitle="Your school's own grades. A student gets the grade of the highest row whose minimum % they reach." />
      <div className="card card-pad mb" style={{ maxWidth: 640 }}>
        {!data ? <Loading /> : <><FormFields values={data} setValues={setData} fields={[
          { name: 'pass_percent', label: 'Pass percentage', type: 'number', min: 0, max: 100, hint: 'Used for every paper without its own pass marks, and for the overall result' },
          { name: 'report_show_rank', label: 'Show rank on report cards', type: 'select', options: [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] },
        ]} />{editable && <button className="btn btn-primary mt" onClick={save}><Save size={16} /> Save</button>}</>}
      </div>
      <CrudTable resource="grading_scale" module="exams" title="Grade" limit={50} canCreate={editable} canDelete={editable}
        columns={[{ label: 'From %', key: 'min_percent', num: true, render: (r) => <b>{r.min_percent}%</b> }, { label: 'Grade', key: 'grade', render: (r) => <Badge color="purple" plain>{r.grade}</Badge> }, { label: 'Grade point', key: 'grade_point', num: true }, { label: 'Remark', key: 'remark' }]}
        fields={editable ? [{ name: 'min_percent', label: 'Minimum %', type: 'number', min: 0, max: 100, required: true }, { name: 'grade', label: 'Grade', required: true, placeholder: 'A1' }, { name: 'grade_point', label: 'Grade point (optional)', type: 'number', min: 0, max: 10 }, { name: 'remark', label: 'Remark', placeholder: 'Outstanding' }] : null} />
    </>
  );
}

/* ======================= STUDENT / PARENT: EXAMS ======================= */
export function MyExams() {
  const { data } = useFetch('/my-exams');
  const [doc, setDoc] = useState(null);
  const open = async (e, kind) => {
    try { setDoc({ kind, title: `${kind === 'admit' ? 'Admit card' : 'Report card'} · ${e.name}`, data: await api.get(`/my-exams/${e.id}/${kind === 'admit' ? 'admit-card' : 'report-card'}`) }); } catch (er) { toast.error(er); }
  };
  return (
    <>
      <PageHeader title="Exams & Admit Card" subtitle="Datesheet of every exam, your admit card, and the report card once the result is published." />
      {!data ? <Loading /> : !data.length ? <div className="card"><Empty text="No exam datesheet yet" /></div> : data.map((e) => (
        <div key={e.id} className="card mb">
          <div className="card-head"><h3>{e.name} <span className="faint small">{e.academic_year}</span></h3>
            <div className="row"><button className="btn btn-sm" onClick={() => open(e, 'admit')}><IdCard size={15} /> Admit card</button>
              {e.results_published ? <button className="btn btn-sm btn-primary" onClick={() => open(e, 'report')}><FileText size={15} /> Report card</button> : <Badge color="gray">Result not out yet</Badge>}</div></div>
          <table className="table"><thead><tr><th>Date</th><th>Subject</th><th>Time</th><th>Room</th><th className="num">Max</th></tr></thead>
            <tbody>{e.papers.map((p) => <tr key={p.id} style={p.exam_date < today() ? { opacity: 0.6 } : undefined}><td><b>{fmtDate(p.exam_date)}</b> <span className="tiny faint">{DAYS[dowOf(p.exam_date)].slice(0, 3)}</span></td><td>{p.subject_name}</td>
              <td>{p.start_time ? `${fmtTime(p.start_time)} – ${fmtTime(p.end_time)}` : '—'}</td><td>{p.room || '—'}</td><td className="num">{p.max_marks}</td></tr>)}</tbody></table>
        </div>
      ))}
      {doc && <Modal open onClose={() => setDoc(null)} title={doc.title} size="lg" printable>
        {doc.kind === 'admit' ? doc.data.students.map((s) => <AdmitCard key={s.id} exam={doc.data.exam} school={doc.data.school} papers={doc.data.papers} s={s} />) : doc.data.cards.map((c) => <ReportCard key={c.id} data={doc.data} c={c} />)}
      </Modal>}
    </>
  );
}

