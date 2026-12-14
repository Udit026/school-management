import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, AreaChart, Area } from 'recharts';
import { Printer, Save, CheckCheck, Award, ArrowRightLeft, GraduationCap, Layers, ListOrdered } from 'lucide-react';
import { api, fmtDate, fmtTime, today, DAYS, monthStart, inr, fmtDateTime, classLabel, nextAcademicYear } from '../lib/api';
import { useAuth } from '../lib/auth';
import { CrudPage, CrudTable } from '../lib/CrudPage';
import { DataTable } from '../lib/DataTable';
import { LookupSelect, SectionSelect } from '../lib/Form';
import { Badge, Empty, Loading, Modal, PageHeader, Pills, Tabs, toast, useFetch, useLookup, Stat, confirmDialog, Avatar, Progress, clearLookupCache } from '../lib/ui';
import { CertificateDoc } from '../components/Printables';
import { CalendarCheck, Users, TriangleAlert, Wand2 } from 'lucide-react';
import { TimetableGenerator } from './Automation';

const tip = { contentStyle: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12.5 } };

/* ---------------- Courses / Sections / Subjects / Syllabus / Fees ---------------- */
export const Courses = () => (
  <CrudPage heading="Courses / Classes" subtitle="Classes / courses offered by the institute. Sections of each class are managed in Sections." resource="courses" module="info" title="Course"
    columns={[{ label: 'Code', key: 'code', render: (r) => r.code ? <Badge color="purple" plain>{r.code}</Badge> : '—' }, { label: 'Name', key: 'name', render: (r) => <b>{r.name}</b> }, { label: 'Sections', key: 'section_names', render: (r) => r.section_names || <span className="faint">No sections</span> }, { label: 'Duration', key: 'duration' }, { label: 'Students / Capacity', num: true, render: (r) => `${r.student_count}${r.capacity ? ' / ' + r.capacity : ''}`, csv: (r) => r.student_count }, { label: 'Subjects', key: 'subject_count', num: true }]}
    fields={[{ name: 'name', label: 'Name', required: true }, { name: 'code', label: 'Code' }, { name: 'duration', label: 'Duration' }, { name: 'capacity', label: 'Capacity (for reference)', type: 'number', min: 1 }, { name: 'sort_order', label: 'Sort order', type: 'number' }, { name: 'description', label: 'Description', type: 'textarea' }]}
    onSaved={clearLookupCache} />
);

export function Sections() {
  const { can } = useAuth();
  const editable = can('info', true);
  const courses = useLookup('courses');
  const [rk, setRk] = useState(0);
  const [bulk, setBulk] = useState(null);
  const [renum, setRenum] = useState(null);
  const reload = () => { clearLookupCache(); setRk((k) => k + 1); };
  const doBulk = async () => {
    try { const r = await api.post('/sections/bulk', bulk); toast.success(`${r.created} section(s) created${r.skipped ? ` · ${r.skipped} already existed` : ''}`); setBulk(null); reload(); } catch (e) { toast.error(e); }
  };
  const doRenum = async () => {
    try { const r = await api.post('/sections/renumber', { course_id: renum.course_id, section: renum.name, order: renum.order }); toast.success(`Roll numbers 1–${r.count} given in ${classLabel(renum.course_name, renum.name)}`); setRenum(null); setRk((k) => k + 1); } catch (e) { toast.error(e); }
  };
  const toggleCourse = (id) => setBulk((b) => ({ ...b, course_ids: b.course_ids.includes(id) ? b.course_ids.filter((x) => x !== id) : [...b.course_ids, id] }));
  return (
    <>
      <PageHeader title="Sections" subtitle="Every school names its sections its own way, per class.">
        {editable && <button className="btn btn-primary" onClick={() => setBulk({ course_ids: [], names: 'A, B', capacity: '' })}><Layers size={16} /> Create for many classes</button>}
      </PageHeader>
      <div className="notice info mb small" style={{ display: 'block' }}>
        A class can have <b>any number of sections with any names</b> — A, B, C · Rose, Lily · Science, Commerce, Arts. A class with no sections simply works as one group.
        Renaming a section renames it for all its students and its time table. <b>Close</b> a section to stop new admissions into it while keeping its history.
        When you add the first section to a class, the students already in that class are placed in it.
      </div>
      <CrudTable resource="sections" module="info" title="Section" reloadKey={rk} limit={100} onSaved={clearLookupCache}
        filters={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses' }, { name: 'is_active', label: 'Status', options: [{ value: 'true', label: 'Open' }, { value: 'false', label: 'Closed' }] }]}
        columns={[{ label: 'Class', key: 'course_name', render: (r) => <b>{r.course_name}</b> }, { label: 'Section', key: 'name', render: (r) => <Badge color="purple" plain>{r.name}</Badge> },
          { label: 'Class teacher', key: 'class_teacher_name', render: (r) => r.class_teacher_name || <span className="faint">—</span> }, { label: 'Room', key: 'room' },
          { label: 'Students', key: 'student_count', num: true, render: (r) => r.capacity ? <div style={{ minWidth: 110 }}><div className="small">{r.student_count} / {r.capacity}</div><Progress value={(r.student_count / r.capacity) * 100} color={r.student_count >= r.capacity ? 'var(--danger)' : undefined} /></div> : r.student_count },
          { label: 'Status', key: 'is_active', render: (r) => <Badge color={r.is_active ? 'green' : 'gray'}>{r.is_active ? 'Open' : 'Closed'}</Badge>, csv: (r) => (r.is_active ? 'Open' : 'Closed') }]}
        fields={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses', required: true, showIf: (v) => !v.id, full: true },
          { name: 'name', label: 'Section name', required: true, placeholder: 'A, Rose, Science…', hint: 'Any name, up to 30 characters' }, { name: 'capacity', label: 'Capacity (blank = no limit)', type: 'number', min: 1 },
          { name: 'class_teacher_id', label: 'Class teacher', type: 'lookup', lookup: 'staff' }, { name: 'room', label: 'Room' },
          { name: 'sort_order', label: 'Display order', type: 'number' }, { name: 'is_active', label: 'Status', type: 'checkbox', checkLabel: 'Open (new students can be placed here)' }]}
        initial={{ is_active: true }}
        canDeleteRow={(r) => !r.student_count}
        rowActions={(r) => can('students', true) && r.student_count > 0 && <button className="btn btn-xs" title="Give roll numbers 1, 2, 3… again" onClick={() => setRenum({ ...r, order: 'name' })}><ListOrdered size={13} /> Roll nos</button>} />
      <Modal open={!!bulk} onClose={() => setBulk(null)} title="Create sections for many classes" footer={<><button className="btn" onClick={() => setBulk(null)}>Cancel</button><button className="btn btn-primary" disabled={!bulk?.course_ids.length || !bulk?.names.trim()} onClick={doBulk}>Create</button></>}>
        {bulk && <div className="grid" style={{ gap: 12 }}>
          <div className="field"><label>Section names (comma separated)</label><input className="input" value={bulk.names} onChange={(e) => setBulk({ ...bulk, names: e.target.value })} placeholder="A, B, C   or   Rose, Lily   or   Science, Commerce" /><span className="field-hint">Sections that already exist in a class are skipped.</span></div>
          <div className="field"><label>Capacity of each (optional)</label><input className="input" type="number" min={1} value={bulk.capacity} onChange={(e) => setBulk({ ...bulk, capacity: e.target.value })} /></div>
          <div className="field"><label className="row between"><span>Classes ({bulk.course_ids.length} selected)</span><a style={{ cursor: 'pointer' }} onClick={() => setBulk({ ...bulk, course_ids: bulk.course_ids.length === courses.length ? [] : courses.map((c) => c.id) })}>{bulk.course_ids.length === courses.length ? 'Clear' : 'Select all'}</a></label>
            <div className="row wrap" style={{ gap: 6, maxHeight: 220, overflowY: 'auto' }}>{courses.map((c) => <label key={c.id} className={`chip-btn ${bulk.course_ids.includes(c.id) ? 'active' : ''}`} style={{ cursor: 'pointer' }}><input type="checkbox" hidden checked={bulk.course_ids.includes(c.id)} onChange={() => toggleCourse(c.id)} />{c.label}{c.sections ? <span className="faint"> · {c.sections}</span> : null}</label>)}</div></div>
        </div>}
      </Modal>
      <Modal open={!!renum} onClose={() => setRenum(null)} title={renum ? `Roll numbers · ${classLabel(renum.course_name, renum.name)}` : ''} size="sm" footer={<><button className="btn" onClick={() => setRenum(null)}>Cancel</button><button className="btn btn-primary" onClick={doRenum}>Renumber</button></>}>
        {renum && <><p className="small muted" style={{ marginTop: 0 }}>Active students of this section get roll numbers 1, 2, 3… in this order:</p>
          <Pills value={renum.order} onChange={(order) => setRenum({ ...renum, order })} options={[{ value: 'name', label: 'Alphabetical' }, { value: 'admission_no', label: 'Admission no' }, { value: 'current', label: 'Current order (close gaps)' }]} /></>}
      </Modal>
    </>
  );
}

export const Subjects = () => (
  <CrudPage heading="Subjects" subtitle="Subjects per class with the concerned teacher." resource="subjects" module="info" title="Subject"
    filters={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses' }, { name: 'teacher_id', label: 'Teacher', type: 'lookup', lookup: 'teachers' }]}
    columns={[{ label: 'Subject', key: 'name', render: (r) => <b>{r.name}</b> }, { label: 'Code', key: 'code' }, { label: 'Class', key: 'course_name' }, { label: 'Teacher', key: 'teacher_name' }, { label: 'Max Marks', key: 'max_marks', num: true }, { label: 'Periods / week', key: 'periods_per_week', num: true, render: (r) => r.periods_per_week ?? <span className="faint">auto</span> }]}
    fields={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses', required: true }, { name: 'name', label: 'Subject name', required: true }, { name: 'code', label: 'Code' }, { name: 'teacher_id', label: 'Teacher', type: 'lookup', lookup: 'teachers' }, { name: 'max_marks', label: 'Max marks', type: 'number' },
      { name: 'periods_per_week', label: 'Periods per week', type: 'number', min: 0, max: 60, hint: 'For "Make automatically" in Time Table. Blank = an equal share of the week.' }]} />
);

export const Syllabus = () => (
  <CrudPage heading="Syllabus" subtitle="Unit-wise syllabus for every subject." resource="syllabus" module="info" title="Unit" formSize="lg"
    filters={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses' }]}
    columns={[{ label: 'Class', key: 'course_name' }, { label: 'Subject', key: 'subject_name' }, { label: 'Unit', key: 'unit_no', render: (r) => <Badge color="blue" plain>Unit {r.unit_no}</Badge> }, { label: 'Title', key: 'title', render: (r) => <b>{r.title}</b> }, { label: 'Description', key: 'description', render: (r) => <span className="small muted">{r.description}</span> }, { label: 'Hours', key: 'hours', num: true }]}
    fields={[{ name: 'subject_id', label: 'Subject', type: 'lookup', lookup: 'subjects', required: true }, { name: 'unit_no', label: 'Unit no', type: 'number', required: true }, { name: 'title', label: 'Title', required: true }, { name: 'hours', label: 'Teaching hours', type: 'number' }, { name: 'description', label: 'Description', type: 'textarea' }]} />
);

export const FeeStructure = () => (
  <CrudPage heading="Fee Structure" subtitle="Fee heads for each course individually." resource="fee_structures" module="info" title="Fee Head" limit={100}
    filters={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses' }]}
    columns={[{ label: 'Class', key: 'course_name', render: (r) => <b>{r.course_name}</b> }, { label: 'Fee Type', key: 'fee_type' }, { label: 'Frequency', key: 'frequency', render: (r) => <Badge color="gray" plain>{r.frequency}</Badge> }, { label: 'Refundable', key: 'refundable', render: (r) => r.refundable ? <Badge>Yes</Badge> : <span className="faint">No</span> }, { label: 'Amount', key: 'amount', num: true, render: (r) => <b>{inr(r.amount)}</b> }]}
    fields={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses', required: true }, { name: 'fee_type', label: 'Fee type', required: true, placeholder: 'Tuition Fee' }, { name: 'amount', label: 'Amount (₹)', type: 'number', required: true }, { name: 'frequency', label: 'Frequency', type: 'select', options: ['One-time', 'Monthly', 'Quarterly', 'Yearly'] }, { name: 'refundable', label: 'Refundable', type: 'checkbox', checkLabel: 'Refundable (e.g. security deposit)' }, { name: 'description', label: 'Description', type: 'textarea' }]} initial={{ frequency: 'Yearly' }} />
);

/* ---------------- Time Table ---------------- */
export function TimetableGrid({ periods, entries, mode = 'class', onCell, editable, weeklyOff = [7] }) {
  // the school's working days (Settings → weekly off)
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => !weeklyOff.includes(d));
  const cell = (d, p) => entries.filter((e) => e.day_of_week === d && e.period_no === p);
  return (
    <div className="table-wrap">
      <table className="tt">
        <thead><tr><th />{periods.map((p) => <th key={p.period_no}>P{p.period_no}<div className="tiny" style={{ textTransform: 'none', fontWeight: 500 }}>{fmtTime(p.start_time)}–{fmtTime(p.end_time)}</div></th>)}</tr></thead>
        <tbody>
          {days.map((d) => (
            <tr key={d}><td className="day">{DAYS[d]}</td>
              {periods.map((p) => {
                if (p.is_break) return <td key={p.period_no} className="break">{p.label || 'Break'}</td>;
                const es = cell(d, p.period_no);
                return (
                  <td key={p.period_no} className={`${es.length ? 'filled' : ''} ${editable ? 'editable' : ''}`} onClick={() => editable && onCell?.(d, p.period_no, es[0])}>
                    {es.map((e) => (
                      <div key={e.id}>
                        <div className="sub">{e.subject_name}</div>
                        <div className="tiny muted">{mode === 'teacher' ? classLabel(e.course_name, e.section) : mode === 'subject' ? classLabel(e.course_name, e.section) : e.teacher_name}</div>
                        {e.room && <div className="tiny faint">{e.room}</div>}
                      </div>
                    ))}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// first class of the list once the classes are loaded
function useFirstCourse(initial = '') {
  const courses = useLookup('courses');
  const [course, setCourse] = useState(initial);
  useEffect(() => { if (!course && courses.length) setCourse(String(courses[0].id)); }, [courses]); // eslint-disable-line
  const row = courses.find((c) => String(c.id) === String(course));
  return { courses, course, setCourse, row, hasSections: !!(row && row.sections > 0) };
}

export function Timetable() {
  const { can } = useAuth();
  const editable = can('timetable', true);
  const [mode, setMode] = useState('class');
  const { course, setCourse, row: courseRow, hasSections } = useFirstCourse();
  const [section, setSection] = useState('');
  const [staff, setStaff] = useState('');
  const [subject, setSubject] = useState('');
  const ready = mode === 'class' ? !!courseRow && (!hasSections || !!section) : mode === 'teacher' ? !!staff : !!subject;
  const params = mode === 'class' ? { course_id: course, section } : mode === 'teacher' ? { staff_id: staff } : { subject_id: subject };
  const { data, loading, reload } = useFetch(ready ? '/timetable' : null, params);
  const [edit, setEdit] = useState(null);
  const [showPeriods, setShowPeriods] = useState(false);
  const [showGen, setShowGen] = useState(false);
  const subjects = useLookup('subjects', { course_id: course });
  const teachers = useLookup('teachers');
  const title = mode === 'class' ? classLabel(courseRow?.label, section) : mode === 'teacher' ? teachers.find((t) => String(t.id) === String(staff))?.label : '';
  const saveCell = async () => {
    try { await api.put('/timetable/cell', { course_id: course, section: section || null, ...edit }); toast.success('Time table updated'); setEdit(null); reload(); } catch (e) { toast.error(e); }
  };
  return (
    <>
      <PageHeader title="Time Table" subtitle="Period-wise time table by class & section, teacher or subject. Teacher and room double-booking is blocked.">
        {editable && <button className="btn" onClick={() => setShowPeriods(true)}><ListOrdered size={16} /> Periods & timings</button>}
        {editable && <button className="btn" onClick={() => setShowGen(true)}><Wand2 size={16} /> Make automatically</button>}
        <button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button>
      </PageHeader>
      <div className="card card-pad mb no-print">
        <div className="filters">
          <Pills value={mode} onChange={setMode} options={[{ value: 'class', label: 'Class-wise' }, { value: 'teacher', label: 'Teacher-wise' }, { value: 'subject', label: 'Subject-wise' }]} />
          {mode === 'class' && <><div style={{ minWidth: 200 }}><LookupSelect lookup="courses" value={course} onChange={setCourse} /></div>
            <div style={{ minWidth: 150 }}><SectionSelect courseId={course} value={section} onChange={setSection} includeClosed autoFirst /></div></>}
          {mode === 'teacher' && <div style={{ minWidth: 240 }}><LookupSelect lookup="teachers" value={staff} onChange={setStaff} placeholder="Select teacher" /></div>}
          {mode === 'subject' && <div style={{ minWidth: 260 }}><LookupSelect lookup="subjects" value={subject} onChange={setSubject} placeholder="Select subject" /></div>}
          {editable && mode === 'class' && <span className="small muted">Click any cell to assign subject & teacher</span>}
        </div>
      </div>
      <div className="card card-pad print-area">
        <h3 className="mb">Time Table {title && `· ${title}`}</h3>
        {!ready ? <Empty text={mode === 'class' ? 'Select a class and section' : 'Select a filter to view time table'} /> : loading || !data ? <Loading /> : !data.periods.length ? <Empty text={editable ? 'No periods defined yet — click "Periods & timings" to add the school\'s periods first' : 'No periods defined yet'} /> :
          <TimetableGrid periods={data.periods} entries={data.entries} weeklyOff={data.weekly_off} mode={mode} editable={editable && mode === 'class'} onCell={(d, p, e) => setEdit({ day_of_week: d, period_no: p, subject_id: e?.subject_id || '', staff_id: e?.staff_id || '', room: e?.room || '' })} />}
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit ? `${DAYS[edit.day_of_week]} · Period ${edit.period_no}` : ''} size="sm"
        footer={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn btn-primary" onClick={saveCell}>Save</button></>}>
        {edit && <div className="grid" style={{ gap: 12 }}>
          <div className="field"><label>Subject (leave blank to clear)</label>
            <select className="input" value={edit.subject_id} onChange={(e) => { const s = subjects.find((x) => String(x.id) === e.target.value); setEdit({ ...edit, subject_id: e.target.value, staff_id: s?.teacher_id || '' }); }}>
              <option value="">— Free period —</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div className="field"><label>Teacher</label><LookupSelect lookup="teachers" value={edit.staff_id} onChange={(v) => setEdit({ ...edit, staff_id: v })} /></div>
          <div className="field"><label>Room</label><input className="input" value={edit.room} onChange={(e) => setEdit({ ...edit, room: e.target.value })} /></div>
        </div>}
      </Modal>
      <TimetableGenerator open={showGen} onClose={() => setShowGen(false)} onSaved={() => { if (ready) reload(); }} />
      <Modal open={showPeriods} onClose={() => { setShowPeriods(false); reload(); }} title="Periods & timings" size="lg">
        <div className="notice info mb small" style={{ display: 'block' }}>
          Add the school day's periods once (number, start and end time). They are the columns of every class's time table. Mark lunch / recess as a break.
          The days shown follow the weekly off in Settings.
          A period already used in the time table cannot be deleted or renumbered until those entries are cleared.
        </div>
        <CrudTable resource="periods" module="timetable" title="Period" limit={50}
          columns={[{ label: 'Period', key: 'period_no', num: true, render: (r) => <b>P{r.period_no}</b> }, { label: 'Start', key: 'start_time', render: (r) => fmtTime(r.start_time) }, { label: 'End', key: 'end_time', render: (r) => fmtTime(r.end_time) }, { label: 'Label', key: 'label' }, { label: 'Break', key: 'is_break', render: (r) => (r.is_break ? <Badge color="amber">Break</Badge> : '') }]}
          fields={[{ name: 'period_no', label: 'Period number', type: 'number', min: 1, required: true }, { name: 'label', label: 'Label', placeholder: 'Period 1, Lunch…' },
            { name: 'start_time', label: 'Start time', type: 'time', required: true }, { name: 'end_time', label: 'End time', type: 'time', required: true },
            { name: 'is_break', label: 'Break (lunch / recess)', type: 'checkbox', checkLabel: 'No subject in this period' }]} />
      </Modal>
    </>
  );
}

/* ---------------- Attendance ---------------- */
export function MarkAttendance() {
  const [sp] = useSearchParams();
  const [course, setCourse] = useState(sp.get('course_id') || '');
  const [section, setSection] = useState(sp.get('section') || '');
  const [date, setDate] = useState(today());
  const [subject, setSubject] = useState('');
  const [rows, setRows] = useState(null);
  const [info, setInfo] = useState({});
  const [saving, setSaving] = useState(false);
  const subjects = useLookup('subjects', { course_id: course });
  useEffect(() => {
    if (!course) { setRows(null); return; }
    setRows(null);
    api.get('/attendance/sheet', { course_id: course, section, date, subject_id: subject }).then((d) => { setInfo({ closed: d.closed, allowed: d.allowed }); setRows(d.rows.map((r) => ({ ...r, status: r.status || (r.leave_reason ? 'Leave' : ''), remarks: r.remarks ?? (r.leave_reason && !r.status ? 'Leave: ' + r.leave_reason : r.remarks) }))); }).catch(toast.error);
  }, [course, section, date, subject]);
  const blocked = !!info.closed || info.allowed === false;
  // students with an approved leave stay on "Leave" when everyone is marked at once
  const setAll = (st) => setRows(rows.map((r) => ({ ...r, status: r.leave_reason ? 'Leave' : st })));
  const save = async () => {
    const missing = rows.filter((r) => !r.status).length;
    if (missing === rows.length) return toast.error('Mark at least one student');
    if (missing && !(await confirmDialog(`${missing} student(s) not marked. Save anyway?`, { danger: false }))) return;
    setSaving(true);
    try {
      const r = await api.post('/attendance/mark', { date, subject_id: subject || null, records: rows.filter((x) => x.status).map((x) => ({ student_id: x.student_id, status: x.status, remarks: x.remarks })) });
      toast.success(`Attendance saved${r.sms_sent ? ` · ${r.sms_sent} SMS sent to parents` : ''}`);
    } catch (e) { toast.error(e); } finally { setSaving(false); }
  };
  const counts = rows ? ['Present', 'Absent', 'Late', 'Leave'].map((s) => [s, rows.filter((r) => r.status === s).length]) : [];
  const showSection = rows && !section && rows.some((r) => r.section);
  return (
    <>
      <PageHeader title="Mark Attendance" subtitle="Daily or subject-wise attendance, for one section or the whole class. Parents get an SMS when their ward reaches school." />
      <div className="card card-pad mb">
        <div className="filters">
          <div style={{ minWidth: 200 }}><LookupSelect lookup="courses" value={course} onChange={(v) => { setCourse(v); setSubject(''); }} placeholder="Select class" /></div>
          <div style={{ minWidth: 150 }}><SectionSelect courseId={course} value={section} onChange={setSection} allowAll /></div>
          <input type="date" className="input" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
          <select className="input" value={subject} onChange={(e) => setSubject(e.target.value)}><option value="">Daily (whole day)</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </div>
      </div>
      {!course ? <div className="card"><Empty text="Select a class to start marking attendance" icon={CalendarCheck} /></div> : !rows ? <Loading /> : (
        <div className="card">
          {info.closed && <div className="notice warn" style={{ margin: 12 }}><TriangleAlert size={16} /> School is closed: {info.closed}. Attendance cannot be marked for this day.</div>}
          {!info.closed && info.allowed === false && <div className="notice warn" style={{ margin: 12 }}><TriangleAlert size={16} /> You are not the class teacher of this class / section and do not teach it, so you cannot mark its attendance.</div>}
          <div className="table-tools">
            <button className="btn btn-sm btn-success" onClick={() => setAll('Present')}><CheckCheck size={15} /> Mark all present</button>
            <button className="btn btn-sm" onClick={() => setAll('Absent')}>Mark all absent</button>
            <div className="grow" />
            {counts.map(([s, n]) => <Badge key={s}>{s}: {n}</Badge>)}
            <button className="btn btn-primary btn-sm" disabled={saving || !rows.length || blocked} onClick={save}><Save size={15} /> {saving ? 'Saving…' : 'Save Attendance'}</button>
          </div>
          {!rows.length ? <Empty text="No active students in this class / section" /> : (
            <table className="table"><thead><tr>{showSection && <th>Section</th>}<th>Roll</th><th>Student</th><th>Status</th><th className="hide-sm">Remarks</th></tr></thead>
              <tbody>{rows.map((r, i) => (
                <tr key={r.student_id}>{showSection && <td><Badge color="purple" plain>{r.section || '—'}</Badge></td>}<td>{r.roll_no}</td><td><div className="row"><Avatar name={r.student_name} src={r.photo_url} size="sm" /><div><div className="bold">{r.student_name}{r.leave_reason && <> <Badge color="orange" plain>On leave</Badge></>}</div><div className="tiny faint">{r.admission_no}</div></div></div></td>
                  <td><div className="seg">{['Present', 'Absent', 'Late', 'Leave'].map((s) => <button key={s} className={r.status === s ? 'on-' + s : ''} onClick={() => { const x = [...rows]; x[i] = { ...r, status: s }; setRows(x); }}>{s[0]}<span className="hide-sm">{s.slice(1)}</span></button>)}</div></td>
                  <td className="hide-sm"><input className="input input-sm" value={r.remarks || ''} onChange={(e) => { const x = [...rows]; x[i] = { ...r, remarks: e.target.value }; setRows(x); }} /></td></tr>
              ))}</tbody></table>
          )}
        </div>
      )}
    </>
  );
}

export function AttendanceReports() {
  const [tab, setTab] = useState('summary');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const { course, setCourse } = useFirstCourse();
  const [section, setSection] = useState('');
  const [student, setStudent] = useState('');
  const summary = useFetch(tab === 'summary' ? '/attendance/report/summary' : null, { from, to });
  const cls = useFetch(tab === 'class' && course ? '/attendance/report/class' : null, { course_id: course, section, from, to });
  const stu = useFetch(tab === 'student' && student ? '/attendance/report/student/' + student : null, { from, to });
  return (
    <>
      <PageHeader title="Attendance Reports" subtitle="Class-wise, student-wise and subject-wise attendance summaries."><button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button></PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'summary', label: 'Summary (Class & Subject)' }, { key: 'class', label: 'Class Register' }, { key: 'student', label: 'Student-wise' }]} />
      <div className="filters mb no-print">
        <input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="muted">to</span><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        {tab === 'class' && <><div style={{ minWidth: 200 }}><LookupSelect lookup="courses" value={course} onChange={setCourse} /></div><div style={{ minWidth: 150 }}><SectionSelect courseId={course} value={section} onChange={setSection} allowAll includeClosed /></div></>}
        {tab === 'student' && <div style={{ minWidth: 320 }}><LookupSelect lookup="students" value={student} onChange={setStudent} placeholder="Select student" /></div>}
      </div>
      <div className="print-area">
        {tab === 'summary' && (summary.loading || !summary.data ? <Loading /> : (
          <div className="grid">
            <div className="card"><div className="card-head"><h3>Daily attendance trend</h3></div><div className="card-body" style={{ height: 240 }}>
              <ResponsiveContainer><AreaChart data={summary.data.trend.map((x) => ({ ...x, label: fmtDate(x.att_date).slice(0, 6) }))}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} /><XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis domain={[50, 100]} unit="%" width={40} tick={{ fontSize: 11 }} /><Tooltip {...tip} /><Area dataKey="percentage" stroke="#6366f1" fill="#6366f133" strokeWidth={2} /></AreaChart></ResponsiveContainer>
            </div></div>
            <DataTable rows={summary.data.classWise.map((r, i) => ({ ...r, key: i }))} rowKey="key" columns={[{ label: 'Class', render: (r) => <b>{classLabel(r.course_name, r.section)}</b> }, { label: 'Strength', key: 'strength', num: true }, { label: 'Present', key: 'present', num: true }, { label: 'Absent', key: 'absent', num: true }, { label: 'Late', key: 'late', num: true }, { label: 'Leave', key: 'leave', num: true }, { label: 'Attendance %', num: true, render: (r) => <Badge color={r.percentage >= 85 ? 'green' : r.percentage >= 75 ? 'amber' : 'red'} plain>{r.percentage}%</Badge> }]} />
            <div className="card"><div className="card-head"><h3>Subject-wise attendance</h3></div>
              {summary.data.subjectWise.length ? <table className="table"><thead><tr><th>Class</th><th>Subject</th><th className="num">Attended / Total</th><th className="num">%</th></tr></thead><tbody>{summary.data.subjectWise.map((r, i) => <tr key={i}><td>{r.course_name}</td><td>{r.subject}</td><td className="num">{r.attended}/{r.total}</td><td className="num">{r.percentage}%</td></tr>)}</tbody></table> : <Empty text="No subject-wise attendance in this period. Mark attendance with a subject selected to see it here." />}
            </div>
          </div>
        ))}
        {tab === 'class' && (cls.loading || !cls.data ? <Loading /> : (
          <DataTable rows={cls.data} rowKey="student_id" columns={[...(!section && cls.data.some((r) => r.section) ? [{ label: 'Section', key: 'section' }] : []), { label: 'Roll', key: 'roll_no' }, { label: 'Student', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.admission_no}</div></> }, { label: 'Present', key: 'present', num: true }, { label: 'Absent', key: 'absent', num: true }, { label: 'Late', key: 'late', num: true }, { label: 'Leave', key: 'leave', num: true }, { label: 'Days', key: 'total', num: true }, { label: '%', num: true, render: (r) => <Badge color={r.percentage >= 75 ? 'green' : 'red'} plain>{r.percentage}%</Badge> }]} />
        ))}
        {tab === 'student' && (!student ? <div className="card"><Empty text="Select a student" /></div> : stu.loading || !stu.data ? <Loading /> : <StudentAttendanceView d={stu.data} />)}
      </div>
    </>
  );
}

export function StudentAttendanceView({ d }) {
  const s = d.summary;
  return (
    <div className="grid">
      <div className="grid g4">
        <Stat icon={CalendarCheck} label="Attendance %" value={`${s.percentage}%`} tone={s.percentage >= 75 ? 'success' : 'danger'} />
        <Stat icon={Users} label="Present" value={s.present} tone="success" />
        <Stat icon={TriangleAlert} label="Absent" value={s.absent} tone="danger" />
        <Stat icon={CalendarCheck} label="Late / Leave" value={`${s.late} / ${s.leave}`} tone="warning" />
      </div>
      <div className="grid g2">
        <div className="card"><div className="card-head"><h3>Day-wise</h3></div>
          <div style={{ maxHeight: 420, overflowY: 'auto' }}><table className="table"><tbody>{d.daily.map((x) => <tr key={x.att_date}><td>{fmtDate(x.att_date)}</td><td>{new Date(x.att_date).toLocaleDateString('en-IN', { weekday: 'short' })}</td><td><Badge>{x.status}</Badge></td><td className="small muted">{x.remarks}</td></tr>)}</tbody></table>{!d.daily.length && <Empty />}</div></div>
        <div className="card"><div className="card-head"><h3>Subject-wise</h3></div>{d.subjectWise.length ? <table className="table"><tbody>{d.subjectWise.map((x) => <tr key={x.subject}><td>{x.subject}</td><td className="num">{x.attended}/{x.total}</td></tr>)}</tbody></table> : <Empty text="No subject-wise records" />}</div>
      </div>
    </div>
  );
}

export function SmsLog() {
  const { data, loading } = useFetch('/attendance/sms');
  return (
    <>
      <PageHeader title="Parent SMS Log" subtitle="Messages sent to parents when attendance is marked (connect any SMS gateway like MSG91/Twilio in production)." />
      <DataTable loading={loading} rows={data} columns={[{ label: 'Time', render: (r) => fmtDateTime(r.sent_at) }, { label: 'Student', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.course_name}</div></> }, { label: 'Phone', key: 'phone' }, { label: 'Message', render: (r) => <span className="small">{r.message}</span> }, { label: 'Status', render: (r) => <Badge color="green">{r.status}</Badge> }]} />
    </>
  );
}

/* ---------------- Exams & Instructor Reports ---------------- */
export function MarksEntry() {
  const [exam, setExam] = useState('');
  const [examObj, setExamObj] = useState(null);
  const [subject, setSubject] = useState('');
  const [section, setSection] = useState('');
  const [topic, setTopic] = useState('Overall');
  const [max, setMax] = useState(100);
  const [rows, setRows] = useState(null);
  const [meta, setMeta] = useState({});
  const subjects = useLookup(examObj ? 'subjects' : null, { course_id: examObj?.course_id });
  useEffect(() => {
    if (!exam || !subject) { setRows(null); return; }
    api.get('/exams/marks-sheet', { exam_id: exam, subject_id: subject, topic, section }).then((d) => {
      setRows(d.rows.map((r) => ({ ...r, absent: !!r.is_absent, obtained: r.is_absent ? '' : r.obtained })));
      setMeta({ paper: d.paper, allowed: d.allowed });
      // the datesheet fixes the maximum of the whole paper
      if (topic === 'Overall' && d.paper) setMax(d.paper.max_marks);
      else if (d.rows.find((r) => r.max_marks)) setMax(d.rows.find((r) => r.max_marks).max_marks);
    }).catch(toast.error);
  }, [exam, subject, topic, section]);
  const locked = topic === 'Overall' && !!meta.paper;
  const set = (i, patch) => { const x = [...rows]; x[i] = { ...x[i], ...patch }; setRows(x); };
  const save = async () => {
    if (rows.some((r) => !r.absent && r.obtained !== '' && r.obtained != null && (+r.obtained < 0 || +r.obtained > +max))) return toast.error(`Marks must be between 0 and ${max}`);
    try { const r = await api.post('/exams/marks', { exam_id: exam, subject_id: subject, topic, max_marks: max, records: rows.map((x) => ({ student_id: x.student_id, obtained: x.obtained, absent: x.absent, remarks: x.remarks })) }); toast.success(`Marks saved (${r.saved})`); } catch (e) { toast.error(e); }
  };
  const pass = meta.paper && meta.paper.pass_marks != null ? +meta.paper.pass_marks : null;
  return (
    <>
      <PageHeader title="Marks Entry" subtitle="Enter marks by exam, subject and topic. Tick Absent for a student who missed the paper. Students see marks only after the result is published (Exams & Datesheet)." />
      <div className="card card-pad mb"><div className="filters">
        <div style={{ minWidth: 280 }}><LookupSelect lookup="exams" value={exam} onChange={(v, o) => { setExam(v); setExamObj(o); setSubject(''); }} placeholder="Select exam" /></div>
        <select className="input" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={!exam}><option value="">Select subject</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        <div style={{ minWidth: 150 }}><SectionSelect courseId={examObj?.course_id} value={section} onChange={setSection} allowAll includeClosed /></div>
        <input className="input" style={{ width: 160 }} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic (Overall)" />
        <div className="row"><span className="small muted">Max</span><input className="input" type="number" style={{ width: 90 }} value={max} disabled={locked} title={locked ? 'Set in the datesheet' : ''} onChange={(e) => setMax(e.target.value)} /></div>
        {meta.paper && <span className="small muted">Paper on {fmtDate(meta.paper.exam_date)}{pass != null ? ` · pass ${pass}` : ''}</span>}
      </div></div>
      {!rows ? <div className="card"><Empty text="Select exam and subject" /></div> : (
        <div className="card">
          {meta.allowed === false && <div className="notice warn" style={{ margin: 12 }}><TriangleAlert size={16} /> You do not teach this subject in this class / section, so you cannot enter its marks.</div>}
          <div className="table-tools"><span className="muted small">{rows.length} students · {rows.filter((r) => r.absent).length} absent</span><div className="grow" /><button className="btn btn-primary btn-sm" disabled={meta.allowed === false} onClick={save}><Save size={15} /> Save Marks</button></div>
          <table className="table"><thead><tr><th>Roll</th><th>Student</th><th style={{ width: 130 }}>Marks / {max}</th><th style={{ width: 90 }}>Absent</th><th>Remarks</th></tr></thead>
            <tbody>{rows.map((r, i) => <tr key={r.student_id}><td>{r.section && !section ? `${r.section}-` : ''}{r.roll_no}</td><td><b>{r.student_name}</b><div className="tiny faint">{r.admission_no}</div></td>
              <td><input className="input input-sm" type="number" min={0} max={max} disabled={r.absent} value={r.absent ? '' : r.obtained ?? ''} placeholder={r.absent ? 'AB' : ''}
                style={pass != null && !r.absent && r.obtained !== '' && r.obtained != null && +r.obtained < pass ? { borderColor: 'var(--danger)' } : undefined} onChange={(e) => set(i, { obtained: e.target.value })} /></td>
              <td><label className="check"><input type="checkbox" checked={!!r.absent} onChange={(e) => set(i, { absent: e.target.checked, obtained: e.target.checked ? '' : r.obtained })} /> AB</label></td>
              <td><input className="input input-sm" value={r.remarks || ''} onChange={(e) => set(i, { remarks: e.target.value })} /></td></tr>)}</tbody></table>
        </div>
      )}
    </>
  );
}

export function StudentReportView({ list }) {
  if (!list.length) return <div className="card"><Empty text="No marks recorded yet" /></div>;
  return (
    <div className="grid">
      {list.map((e) => (
        <div key={e.exam_id} className="card">
          <div className="card-head"><h3>{e.exam_name} <span className="faint small">{fmtDate(e.exam_date)}</span>{e.published === false && <Badge color="gray">Not published</Badge>}</h3><div className="row"><Badge color="purple" plain>{e.obtained}/{e.max}</Badge><Badge color={e.percentage >= 60 ? 'green' : 'amber'} plain>{e.percentage}% · {e.grade}</Badge>{e.result && <Badge>{e.result}</Badge>}</div></div>
          <table className="table"><thead><tr><th>Subject</th><th>Topic</th><th className="num">Marks</th><th style={{ width: '30%' }}>Performance</th><th>Remarks</th></tr></thead>
            <tbody>{e.items.map((x, i) => <tr key={i}><td className="bold">{x.subject}</td><td>{x.topic}</td><td className="num">{x.is_absent ? <Badge color="red">Absent</Badge> : `${x.obtained}/${x.max_marks}`}</td><td><div className="progress"><div style={{ width: `${x.is_absent ? 0 : (x.obtained / x.max_marks) * 100}%` }} /></div></td><td className="small muted">{x.grade && x.grade !== 'AB' ? <Badge color="purple" plain>{x.grade}</Badge> : null} {x.remarks}</td></tr>)}</tbody></table>
        </div>
      ))}
    </div>
  );
}

export function InstructorReports() {
  const [tab, setTab] = useState('class');
  const [exam, setExam] = useState('');
  const [examCourse, setExamCourse] = useState('');
  const [section, setSection] = useState('');
  const [student, setStudent] = useState('');
  const rep = useFetch(tab === 'class' && exam ? '/exams/report/class/' + exam : null, { section });
  const stu = useFetch(tab === 'student' && student ? '/exams/report/student/' + student : null);
  return (
    <>
      <PageHeader title="Instructor Reports" subtitle="Student performance by course, subject and topic."><button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button></PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'class', label: 'Class Result Sheet' }, { key: 'student', label: 'Student Report Card' }]} />
      <div className="filters mb no-print">
        {tab === 'class' ? <><div style={{ minWidth: 300 }}><LookupSelect lookup="exams" value={exam} onChange={(v, o) => { setExam(v); setExamCourse(o?.course_id || ''); }} placeholder="Select exam" /></div><div style={{ minWidth: 150 }}><SectionSelect courseId={examCourse} value={section} onChange={setSection} allowAll includeClosed /></div></> : <div style={{ minWidth: 320 }}><LookupSelect lookup="students" value={student} onChange={setStudent} placeholder="Select student" /></div>}
      </div>
      <div className="print-area">
        {tab === 'class' && (!exam ? <div className="card"><Empty text="Select an exam" /></div> : rep.loading || !rep.data ? <Loading /> : (
          <div className="grid">
            <div className="card"><div className="card-head"><h3>Subject averages · {rep.data.exam.name} · {classLabel(rep.data.exam.course_name, rep.data.exam.section)}</h3>{rep.data.summary && <div className="row"><Badge color="green" plain>Passed {rep.data.summary.passed}</Badge><Badge color="red" plain>Not passed {rep.data.summary.failed}</Badge></div>}</div>
              <div className="card-body" style={{ height: 240 }}><ResponsiveContainer><BarChart data={rep.data.subjectStats}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis domain={[0, 100]} unit="%" width={40} tick={{ fontSize: 11 }} /><Tooltip {...tip} /><Bar dataKey="average" name="Average %" fill="#6366f1" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></div>
            <div className="card table-wrap"><table className="table">
              <thead><tr><th>Rank</th><th>Student</th>{rep.data.subjects.map((s) => <th key={s.id} className="num">{s.name}</th>)}<th className="num">Total</th><th className="num">%</th><th>Grade</th><th>Result</th></tr></thead>
              <tbody>{rep.data.rows.map((r) => <tr key={r.id}><td><b>{r.rank ? '#' + r.rank : '—'}</b></td><td><b>{r.student_name}</b><div className="tiny faint">{r.section ? `Sec ${r.section} · ` : ''}Roll {r.roll_no}</div></td>{rep.data.subjects.map((s) => <td key={s.id} className="num" style={r.failed_subjects?.includes(s.id) || r.subjects[s.id] === 'AB' ? { color: 'var(--danger)', fontWeight: 600 } : undefined}>{r.subjects[s.id] ?? '—'}</td>)}<td className="num bold">{r.obtained}/{r.max}</td><td className="num">{r.percentage}</td><td><Badge color="purple" plain>{r.grade}</Badge></td><td>{r.result ? <Badge>{r.result}</Badge> : '—'}</td></tr>)}</tbody>
            </table></div>
          </div>
        ))}
        {tab === 'student' && (!student ? <div className="card"><Empty text="Select a student" /></div> : stu.loading || !stu.data ? <Loading /> : <StudentReportView list={stu.data} />)}
      </div>
    </>
  );
}

/* ---------------- Transfer / Promotion ---------------- */
export function Promotion() {
  const { can, academicYear, moduleOn } = useAuth();
  const editable = can('promotion', true);
  const [tab, setTab] = useState('promote');
  const [from, setFrom] = useState('');
  const [fromSection, setFromSection] = useState('');
  const [to, setTo] = useState('');
  const [toSection, setToSection] = useState('');
  const [keepSection, setKeepSection] = useState(false);
  const [year, setYear] = useState(nextAcademicYear(academicYear));
  const [graduate, setGraduate] = useState(false);
  const [genFees, setGenFees] = useState(false);
  const [list, setList] = useState([]);
  const [sel, setSel] = useState([]);
  const [busy, setBusy] = useState(false);
  const [lk, setLk] = useState(0);
  const hist = useFetch(tab === 'history' ? '/promotion/history' : null);
  const [tf, setTf] = useState({ movement_type: 'Transfer' });
  const [tcBlock, setTcBlock] = useState(null);
  useEffect(() => { if (!year && academicYear) setYear(nextAcademicYear(academicYear)); }, [academicYear]); // eslint-disable-line
  useEffect(() => {
    if (!from) { setList([]); setSel([]); return; }
    api.get('/students', { course_id: from, section: fromSection, limit: 1000 }).then((d) => { setList(d.rows); setSel(d.rows.map((r) => r.id)); }).catch(toast.error);
  }, [from, fromSection, lk]);
  const promote = async () => {
    if (!sel.length) return toast.error('Select students');
    if (!graduate && !year) return toast.error('Enter the new academic year');
    if (!(await confirmDialog(`${graduate ? 'Graduate' : 'Promote'} ${sel.length} student(s)?`, { danger: false }))) return;
    setBusy(true);
    try {
      const r = await api.post('/promotion/promote', { student_ids: sel, to_course_id: to, to_section: toSection || null, keep_section: keepSection, academic_year: year, graduate, generate_fees: genFees });
      toast.success(`${r.count} student(s) ${graduate ? 'graduated' : 'promoted'}${r.skipped ? ` · ${r.skipped} skipped (not active)` : ''}${r.invoices ? ` · ${r.invoices} fee invoices created` : ''}`);
      setLk((k) => k + 1); clearLookupCache();
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const transfer = async (force = false) => {
    try {
      await api.post('/promotion/transfer', { ...tf, to_section: tf.to_section || null, force });
      toast.success(tf.movement_type === 'TC' ? 'Transfer certificate recorded' : 'Saved'); setTf({ movement_type: tf.movement_type }); setTcBlock(null); clearLookupCache();
    } catch (e) {
      if (e.code === 'TC_BLOCKED') setTcBlock(e.message); else toast.error(e);
    }
  };
  const targetCourse = tf.movement_type === 'Section Change' ? tf.current_course : tf.to_course_id;
  return (
    <>
      <PageHeader title="Transfer / Promotion" subtitle="Promote a class (or one section) to the next class, or move / transfer an individual student." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'promote', label: 'Bulk Promotion' }, { key: 'transfer', label: 'Transfer / Section Change / TC' }, { key: 'history', label: 'History' }]} />
      {tab === 'promote' && (
        <div className="grid g-1-2">
          <div className="card card-pad"><h3 className="mb">Promotion settings</h3>
            <div className="grid" style={{ gap: 12 }}>
              <div className="form-grid">
                <div className="field"><label>From class</label><LookupSelect lookup="courses" value={from} onChange={setFrom} /></div>
                <div className="field"><label>From section</label><SectionSelect courseId={from} value={fromSection} onChange={setFromSection} allowAll includeClosed /></div>
              </div>
              <label className="check"><input type="checkbox" checked={graduate} onChange={(e) => setGraduate(e.target.checked)} /> Final year — mark as graduated (Alumni)</label>
              {!graduate && <>
                <div className="field"><label>To class</label><LookupSelect lookup="courses" value={to} onChange={setTo} /></div>
                <label className="check"><input type="checkbox" checked={keepSection} onChange={(e) => setKeepSection(e.target.checked)} /> Keep each student's section name (A → A, B → B)</label>
                {!keepSection && <div className="field"><label>To section</label><SectionSelect courseId={to} value={toSection} onChange={setToSection} /></div>}
                <div className="field"><label>New academic year</label><input className="input" value={year} placeholder="2027-28" onChange={(e) => setYear(e.target.value)} /></div>
                {moduleOn('fees') && <label className="check"><input type="checkbox" checked={genFees} onChange={(e) => setGenFees(e.target.checked)} /> Create fee invoices from the new class fee structure</label>}
                <div className="small faint">Roll numbers are given again in the new class / section. Section capacity is checked.</div>
              </>}
              {editable && <button className="btn btn-primary" disabled={busy || !from || !sel.length || (!to && !graduate)} onClick={promote}><GraduationCap size={16} /> {graduate ? 'Graduate' : 'Promote'} {sel.length} students</button>}
            </div></div>
          <div className="card">
            <div className="card-head"><h3>Students ({list.length})</h3><label className="check small"><input type="checkbox" checked={list.length > 0 && sel.length === list.length} onChange={(e) => setSel(e.target.checked ? list.map((r) => r.id) : [])} /> Select all</label></div>
            {!list.length ? <Empty text={from ? 'No active students' : 'Choose a class'} /> : <table className="table"><tbody>{list.map((s) => <tr key={s.id}><td style={{ width: 40 }}><input type="checkbox" checked={sel.includes(s.id)} onChange={(e) => setSel(e.target.checked ? [...sel, s.id] : sel.filter((x) => x !== s.id))} /></td><td><b>{s.full_name}</b><div className="tiny faint">{s.admission_no}</div></td><td>{classLabel(s.course_name, s.section)}</td><td>Roll {s.roll_no}</td></tr>)}</tbody></table>}
          </div>
        </div>
      )}
      {tab === 'transfer' && (
        <div className="card card-pad" style={{ maxWidth: 640 }}>
          <div className="grid" style={{ gap: 14 }}>
            <div className="field"><label>Student</label><LookupSelect lookup="students" value={tf.student_id} onChange={(v, o) => { setTf({ ...tf, student_id: v, current_course: o?.course_id, current_section: o?.section, to_section: '' }); setTcBlock(null); }} /></div>
            <div className="field"><label>Type</label><Pills value={tf.movement_type} onChange={(v) => { setTf({ ...tf, movement_type: v, to_section: '' }); setTcBlock(null); }} options={['Transfer', 'Section Change', 'TC']} /></div>
            {tf.movement_type !== 'TC' ? <div className="form-grid">
              {tf.movement_type === 'Transfer' && <div className="field"><label>To class</label><LookupSelect lookup="courses" value={tf.to_course_id} onChange={(v) => setTf({ ...tf, to_course_id: v, to_section: '' })} /></div>}
              <div className="field"><label>To section</label><SectionSelect courseId={targetCourse} value={tf.to_section} onChange={(v) => setTf({ ...tf, to_section: v })} /></div>
              {tf.movement_type === 'Section Change' && tf.current_section && <div className="field"><label>Current section</label><input className="input" disabled value={tf.current_section} /></div>}
            </div>
              : <div className="notice warn small">Issuing a Transfer Certificate marks the student as "Transferred", disables their login (and the parent's login if no other child studies here) and stops their transport. Pending dues / library books are checked first.</div>}
            <div className="field"><label>Remarks</label><textarea className="input" value={tf.remarks || ''} onChange={(e) => setTf({ ...tf, remarks: e.target.value })} /></div>
            {tcBlock && <div className="notice warn small" style={{ display: 'block' }}><b>Cannot issue TC yet.</b> {tcBlock}<div className="mt"><button className="btn btn-sm btn-danger" onClick={() => transfer(true)}>Issue anyway</button></div></div>}
            {editable && <button className="btn btn-primary" disabled={!tf.student_id || (tf.movement_type === 'Transfer' && !tf.to_course_id)} onClick={() => transfer(false)}><ArrowRightLeft size={16} /> Save</button>}
          </div>
        </div>
      )}
      {tab === 'history' && <DataTable loading={hist.loading} rows={hist.data} columns={[{ label: 'Date', render: (r) => fmtDate(r.movement_date) }, { label: 'Student', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.admission_no}</div></> }, { label: 'Type', render: (r) => <Badge>{r.movement_type}</Badge> }, { label: 'From', render: (r) => r.from_course ? classLabel(r.from_course, r.from_section) : '—' }, { label: 'To', render: (r) => r.to_course ? classLabel(r.to_course, r.to_section) : '—' }, { label: 'Year', key: 'academic_year' }, { label: 'By', key: 'created_by_name' }, { label: 'Remarks', key: 'remarks' }]} />}
    </>
  );
}

/* ---------------- Certificates ---------------- */
export function Certificates() {
  const [tab, setTab] = useState('awarded');
  const [print, setPrint] = useState(null);
  return (
    <>
      <PageHeader title="Certificates Awarded" subtitle="Certificate types by course and the list of certificates awarded to students with dates." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'awarded', label: 'Awarded', icon: Award }, { key: 'types', label: 'Certificate Types' }]} />
      {tab === 'awarded' ? (
        <CrudTable resource="certificates_awarded" module="certificates" title="Certificate"
          filters={[{ name: 'certificate_type_id', label: 'Type', type: 'lookup', lookup: 'certificate_types' }, { name: 'from', label: 'From', type: 'date' }, { name: 'to', label: 'To', type: 'date' }]}
          columns={[{ label: 'No', key: 'certificate_no', render: (r) => <span className="mono">{r.certificate_no}</span> }, { label: 'Student', key: 'student_name', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.admission_no} · {r.course_name}</div></> }, { label: 'Certificate', key: 'certificate_name' }, { label: 'Date', key: 'award_date', render: (r) => fmtDate(r.award_date) }, { label: 'Remarks', key: 'remarks' }]}
          fields={[{ name: 'student_id', label: 'Student', type: 'lookup', lookup: 'students', required: true }, { name: 'certificate_type_id', label: 'Certificate type', type: 'lookup', lookup: 'certificate_types', required: true }, { name: 'award_date', label: 'Award date', type: 'date', required: true }, { name: 'certificate_no', label: 'Certificate no (auto)' }, { name: 'remarks', label: 'Remarks / Achievement', type: 'textarea' }]}
          initial={{ award_date: today() }} rowActions={(r) => <button className="btn btn-xs" onClick={() => setPrint(r)}><Printer size={13} /></button>} />
      ) : (
        <CrudTable resource="certificate_types" module="certificates" title="Certificate Type"
          columns={[{ label: 'Name', key: 'name', render: (r) => <b>{r.name}</b> }, { label: 'Course', key: 'course_name', render: (r) => r.course_name || 'All courses' }, { label: 'Description', key: 'description' }, { label: 'Awarded', key: 'awarded', num: true }]}
          fields={[{ name: 'name', label: 'Name', required: true }, { name: 'course_id', label: 'Course (optional)', type: 'lookup', lookup: 'courses' }, { name: 'description', label: 'Description', type: 'textarea' }]} />
      )}
      <Modal open={!!print} onClose={() => setPrint(null)} title="Certificate" size="lg" printable>{print && <CertificateDoc c={print} />}</Modal>
    </>
  );
}

