import { useEffect, useState } from 'react';
import { useNavigate, useParams, Link, useSearchParams } from 'react-router-dom';
import { UserPlus, Eye, Pencil, Trash2, IdCard, FileText, Receipt, KeyRound, Upload, Check, ArrowLeft, ArrowRight, CircleCheck, Download } from 'lucide-react';
import { api, fmtDate, inr, today, classLabel } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DataTable, SearchBox, exportCSV } from '../lib/DataTable';
import { LookupSelect, SectionSelect } from '../lib/Form';
import { Avatar, Badge, Loading, Modal, PageHeader, Tabs, toast, confirmDialog, useDebounce, Empty, Stat, useFetch, clearLookupCache } from '../lib/ui';
import { IdCard as IdCardDoc, RegistrationSummary, PaymentSlip, FeeReceipt, TransportPass } from '../components/Printables';
import { CalendarCheck, Wallet, Library, Bus } from 'lucide-react';
import { useBulkDelete, fetchAll } from '../lib/bulk';

export function StudentList() {
  const nav = useNavigate();
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [course, setCourse] = useState('');
  const [section, setSection] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [d, setD] = useState({ rows: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const params = { q: dq, course_id: course, section, status, page, limit: 25 };
  const load = () => { setLoading(true); api.get('/students', params).then(setD).catch(toast.error).finally(() => setLoading(false)); };
  useEffect(load, [JSON.stringify(params)]); // eslint-disable-line
  const bulk = useBulkDelete({
    title: 'Student', verb: 'Deactivate', total: d.total,
    allowed: (s) => s.status === 'Active',
    remove: (ids) => api.post('/students/bulk-deactivate', { ids }),
    allIds: () => fetchAll('/students', { q: dq, course_id: course, section, status }),
    reload: load, label: (s) => `${s.full_name} (${s.admission_no})`,
  });
  useEffect(() => { setPage(1); bulk.clear(); }, [dq, course, section, status]); // eslint-disable-line
  const del = async (s) => {
    if (!(await confirmDialog(`Deactivate ${s.full_name}? (status will be set to Inactive and login disabled)`, { okText: 'Deactivate' }))) return;
    try { await api.del('/students/' + s.id); toast.success('Student deactivated'); load(); } catch (e) { toast.error(e); }
  };
  const cols = [
    { label: 'Student', key: 'full_name', render: (s) => <div className="row"><Avatar name={s.full_name} src={s.photo_url} size="sm" /><div><div className="bold">{s.full_name}</div><div className="tiny faint">{s.email || s.username}</div></div></div> },
    { label: 'Admission No', key: 'admission_no', render: (s) => <span className="mono">{s.admission_no}</span> },
    { label: 'Class', key: 'course_name', render: (s) => classLabel(s.course_name, s.section), csv: (s) => classLabel(s.course_name, s.section) },
    { label: 'Roll', key: 'roll_no' },
    { label: 'Father', key: 'father_name', render: (s) => <div>{s.father_name}<div className="tiny faint">{s.father_phone}</div></div> },
    { label: 'Gender', key: 'gender' },
    { label: 'Status', key: 'status', render: (s) => <Badge>{s.status}</Badge> },
  ];
  return (
    <>
      <PageHeader title="Students" subtitle="View, search and manage all students course-wise and ID-wise.">
        {can('students', true) && <button className="btn" onClick={() => nav('/app/students/import')}><Upload size={16} /> Import from Excel</button>}
        {can('students', true) && <button className="btn btn-primary" onClick={() => nav('/app/students/new')}><UserPlus size={16} /> New Admission</button>}
      </PageHeader>
      {can('students', true) && bulk.modal}
      <DataTable columns={cols} rows={d.rows} loading={loading} page={page} total={d.total} limit={25} onPage={setPage} onRowClick={(s) => nav('/app/students/' + s.id)}
        select={can('students', true) ? bulk.select : undefined}
        tools={<>
          <SearchBox value={q} onChange={setQ} placeholder="Search name, admission no, phone…" />
          <div style={{ minWidth: 170 }}><LookupSelect small lookup="courses" value={course} onChange={setCourse} placeholder="All classes" /></div>
          {course && <div style={{ minWidth: 130 }}><SectionSelect small allowAll includeClosed courseId={course} value={section} onChange={setSection} /></div>}
          <select className="input input-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Active students</option><option value="all">All statuses</option>{['Inactive', 'Transferred', 'Alumni'].map((s) => <option key={s}>{s}</option>)}
          </select>
          <div className="grow" />
          {can('students', true) && bulk.bar}
          <button className="btn btn-sm" onClick={async () => { const all = await api.get('/students', { ...params, page: 1, limit: 2000 }); exportCSV('students', cols.concat([{ label: 'Phone', key: 'father_phone' }, { label: 'DOB', key: 'dob' }, { label: 'City', key: 'city' }]), all.rows); }}><Download size={15} /> Export</button>
        </>}
        actions={(s) => (
          <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}>
            <button className="btn btn-ghost btn-xs" title="View" onClick={() => nav('/app/students/' + s.id)}><Eye size={14} /></button>
            {can('students', true) && <button className="btn btn-ghost btn-xs" title="Edit" onClick={() => nav(`/app/students/${s.id}/edit`)}><Pencil size={14} /></button>}
            {can('students', true) && s.status === 'Active' && <button className="btn btn-ghost btn-xs" title="Deactivate" style={{ color: 'var(--danger)' }} onClick={() => del(s)}><Trash2 size={14} /></button>}
          </div>
        )} />
    </>
  );
}

const STEPS = ['Student Profile', 'Parent Info', 'Address', 'Siblings', 'Academic'];

export function StudentForm() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const inquiryId = !id && sp.get('inquiry');
  const nav = useNavigate();
  const { academicYear, moduleOn } = useAuth();
  const [step, setStep] = useState(0);
  const [f, setF] = useState({ gender: 'M', section: '', admission_date: today(), academic_year: academicYear, siblings: [], generate_fees: true, create_parent: true });
  const [loaded, setLoaded] = useState(!id);
  const [done, setDone] = useState(null);
  const [saving, setSaving] = useState(false);
  const [print, setPrint] = useState(null);
  useEffect(() => { if (id) api.get('/students/' + id).then((s) => { setF({ ...s, section: s.section || '', siblings: s.siblings || [] }); setLoaded(true); }).catch(toast.error); }, [id]);
  // admission from an inquiry: fill what the inquiry already has
  useEffect(() => {
    if (!inquiryId) return;
    api.get('/r/inquiries/' + inquiryId).then((q) => {
      const [first, ...rest] = String(q.name || '').split(' ');
      setF((x) => ({ ...x, first_name: x.first_name || first, last_name: x.last_name || rest.join(' '), course_id: x.course_id || q.course_id || '', father_phone: x.father_phone || q.phone || '', father_email: x.father_email || q.email || '',
        father_name: x.father_name || q.parent_name || '', dob: x.dob || q.dob || '', gender: q.gender || x.gender, address_line: x.address_line || q.address || '', prev_school: x.prev_school || q.prev_school || '' }));
    }).catch(() => {});
  }, [inquiryId]);
  if (!loaded) return <Loading />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const I = (k, label, props = {}) => <div className={`field ${props.full ? 'full' : ''}`}><label>{label}{props.required && <span className="req"> *</span>}</label><input className="input" value={f[k] ?? ''} onChange={set(k)} {...props} full={undefined} /></div>;
  const S = (k, label, opts) => <div className="field"><label>{label}</label><select className="input" value={f[k] ?? ''} onChange={set(k)}><option value="">Select…</option>{opts.map((o) => <option key={o.value ?? o} value={o.value ?? o}>{o.label ?? o}</option>)}</select></div>;

  const save = async () => {
    if (!f.first_name || !f.course_id) { setStep(0); return toast.error('First name and class are required'); }
    if (f.dob && f.dob >= today()) { setStep(0); return toast.error('Date of birth must be in the past'); }
    setSaving(true);
    try {
      const body = { ...f, section: f.section || null };
      if (id) {
        for (const k of ['siblings', 'parents', 'movements', 'invoices', 'payments', 'issues', 'transport', 'certificates', 'attendance', 'coupons', 'dues']) delete body[k];
        await api.put('/students/' + id, body); clearLookupCache(); toast.success('Student updated'); nav('/app/students/' + id);
      } else {
        const r = await api.post('/students', body); clearLookupCache(); setDone(r); toast.success('Student registered successfully');
        if (inquiryId) api.put('/r/inquiries/' + inquiryId, { status: 'Closed', response: `Admitted · ${r.student.admission_no}` }).catch(() => {});
      }
    } catch (e) { toast.error(e); } finally { setSaving(false); }
  };

  if (done) {
    return <RegistrationDone done={done} print={print} setPrint={setPrint} nav={nav} />;
  }

  return (
    <>
      <PageHeader title={id ? 'Edit Student' : 'New Admission'} subtitle={id ? `${f.first_name} ${f.last_name || ''} · ${f.admission_no}` : 'Register a new student. Login credentials, ID card and fee invoices are generated automatically.'}>
        <button className="btn" onClick={() => nav(-1)}><ArrowLeft size={16} /> Back</button>
      </PageHeader>
      <div className="steps">
        {STEPS.map((s, i) => <div key={s} className={`step ${i === step ? 'active' : i < step ? 'done' : ''}`} onClick={() => setStep(i)}><span className="n">{i < step ? <Check size={14} /> : i + 1}</span>{s}</div>)}
      </div>
      <div className="card card-pad">
        {step === 0 && (
          <div className="form-grid cols-3">
            {I('first_name', 'First name', { required: true })}{I('last_name', 'Last name')}{I('dob', 'Date of birth', { type: 'date' })}
            {S('gender', 'Gender', [{ value: 'M', label: 'Male' }, { value: 'F', label: 'Female' }, { value: 'O', label: 'Other' }])}
            {S('blood_group', 'Blood group', ['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'])}
            {S('category', 'Category', ['General', 'OBC', 'SC', 'ST', 'EWS'])}
            {I('religion', 'Religion')}{I('email', 'Email', { type: 'email' })}{I('phone', 'Phone')}
            <div className="field"><label>Class / Course <span className="req">*</span></label><LookupSelect lookup="courses" value={f.course_id} onChange={(v) => setF((x) => ({ ...x, course_id: v }))} /></div>
            <div className="field"><label>Section</label><SectionSelect courseId={f.course_id} value={f.section} onChange={(v) => setF((x) => ({ ...x, section: v }))} />{id && <span className="field-hint">Changing class / section here is saved in the student's history.</span>}</div>
            {I('roll_no', id ? 'Roll no' : 'Roll no (auto if blank)', { type: 'number', min: 1 })}
            {I('admission_date', 'Admission date', { type: 'date', max: today() })}{I('academic_year', 'Academic year', { placeholder: academicYear })}
            {!id && I('admission_no', 'Admission no (auto if blank)')}
            {id && S('status', 'Status', ['Active', 'Inactive', 'Transferred', 'Alumni'])}
          </div>
        )}
        {step === 1 && (
          <div className="form-grid cols-3">
            {I('father_name', "Father's name")}{I('father_phone', "Father's phone")}{I('father_occupation', "Father's occupation")}{I('father_email', 'Parent email', { type: 'email' })}
            {I('mother_name', "Mother's name")}{I('mother_phone', "Mother's phone")}{I('mother_occupation', "Mother's occupation")}
            {I('guardian_name', 'Guardian name')}{I('guardian_relation', 'Relation')}{I('guardian_phone', 'Guardian phone')}
          </div>
        )}
        {step === 2 && (
          <div className="form-grid cols-3">
            {I('address_line', 'Current address', { full: true })}{I('city', 'City')}{I('state', 'State')}{I('pincode', 'PIN code')}
            {I('perm_address', 'Permanent address', { full: true })}
          </div>
        )}
        {step === 3 && (
          <>
            <div className="row between mb"><h3>Sibling Information</h3><button className="btn btn-sm" onClick={() => setF({ ...f, siblings: [...f.siblings, {}] })}>+ Add sibling</button></div>
            {f.siblings.map((s, i) => (
              <div key={i} className="row mb" style={{ alignItems: 'flex-end' }}>
                {[['name', 'Name'], ['age', 'Age'], ['class_name', 'Class'], ['school', 'School']].map(([k, l]) => (
                  <div key={k} className="field grow"><label>{l}</label><input className="input" value={s[k] || ''} onChange={(e) => { const sb = [...f.siblings]; sb[i] = { ...sb[i], [k]: e.target.value }; setF({ ...f, siblings: sb }); }} /></div>
                ))}
                <button className="btn btn-ghost btn-icon" onClick={() => setF({ ...f, siblings: f.siblings.filter((_, j) => j !== i) })}><Trash2 size={15} /></button>
              </div>
            ))}
            {!f.siblings.length && <Empty text="No siblings added" />}
          </>
        )}
        {step === 4 && (
          <>
            <div className="form-grid cols-3">{I('prev_school', 'Previous school')}{I('prev_class', 'Previous class')}{I('prev_percentage', 'Previous %', { type: 'number', step: 'any' })}{I('prev_board', 'Board')}</div>
            {!id && (
              <div className="notice info mt" style={{ flexDirection: 'column', gap: 8 }}>
                {moduleOn('fees') && <label className="check"><input type="checkbox" checked={f.generate_fees} onChange={set('generate_fees')} /> Generate fee invoices from the class fee structure</label>}
                <label className="check"><input type="checkbox" checked={f.create_parent} onChange={set('create_parent')} /> Create parent login account</label>
                <div className="field" style={{ maxWidth: 300 }}><label>Student password (auto-generated if blank)</label><input className="input" value={f.password || ''} onChange={set('password')} /></div>
              </div>
            )}
          </>
        )}
        <div className="row between mt">
          <button className="btn" disabled={step === 0} onClick={() => setStep(step - 1)}><ArrowLeft size={16} /> Previous</button>
          <div className="row">
            {step < STEPS.length - 1 && <button className="btn" onClick={() => setStep(step + 1)}>Next <ArrowRight size={16} /></button>}
            {(step === STEPS.length - 1 || id) && <button className="btn btn-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : id ? 'Save Changes' : 'Complete Registration'}</button>}
          </div>
        </div>
      </div>
    </>
  );
}

function RegistrationDone({ done, print, setPrint, nav }) {
  const [full, setFull] = useState(null);
  useEffect(() => { api.get('/students/' + done.student.id).then(setFull); }, [done]);
  return (
    <>
      <div className="card card-pad center" style={{ maxWidth: 720, margin: '0 auto' }}>
        <CircleCheck size={56} color="var(--success)" />
        <h2>Registration successful!</h2>
        <p className="muted">{done.student.first_name} has been admitted to <b>{classLabel(full?.course_name, done.student.section)}</b> (roll {done.student.roll_no}) with admission no <b className="mono">{done.student.admission_no}</b>. {done.invoices} fee invoice(s) generated.</p>
        <div className="grid g2" style={{ textAlign: 'left', margin: '18px 0' }}>
          <div className="card card-pad"><div className="small faint bold">STUDENT LOGIN</div><div className="mono">Username: <b>{done.credentials.student.username}</b></div><div className="mono">Password: <b>{done.credentials.student.password}</b></div></div>
          {done.credentials.parent && <div className="card card-pad"><div className="small faint bold">PARENT LOGIN</div><div className="mono">Username: <b>{done.credentials.parent.username}</b></div>{done.credentials.parent.existing ? <div className="small muted">Linked to the parent's existing login (same phone number) — password unchanged.</div> : <div className="mono">Password: <b>{done.credentials.parent.password}</b></div>}</div>}
        </div>
        <div className="row wrap" style={{ justifyContent: 'center' }}>
          <button className="btn btn-primary" disabled={!full} onClick={() => setPrint('id')}><IdCard size={16} /> Print ID Card</button>
          <button className="btn" disabled={!full} onClick={() => setPrint('summary')}><FileText size={16} /> Registration Summary</button>
          <button className="btn" disabled={!full} onClick={() => setPrint('slip')}><Receipt size={16} /> Payment Slip</button>
          <button className="btn" onClick={() => nav('/app/students/' + done.student.id)}>View Profile</button>
          <button className="btn" onClick={() => location.reload()}>New Admission</button>
        </div>
      </div>
      <Modal open={!!print} onClose={() => setPrint(null)} title="Print preview" size="lg" printable>
        {full && print === 'id' && <IdCardDoc s={full} />}
        {full && print === 'summary' && <RegistrationSummary s={full} credentials={done.credentials} />}
        {full && print === 'slip' && <PaymentSlip s={full} />}
      </Modal>
    </>
  );
}

export function StudentProfile({ self }) {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const url = self ? '/me/student' : '/students/' + id;
  const { data: s, loading, reload } = useFetch(url);
  const [tab, setTab] = useState('overview');
  const [print, setPrint] = useState(null);
  const [creds, setCreds] = useState(null);
  const [editContact, setEditContact] = useState(null);
  if (loading || !s) return <Loading />;
  const name = `${s.first_name} ${s.last_name || ''}`;
  const editable = !self && can('students', true);

  const resetPwd = async () => {
    if (!(await confirmDialog('Generate a new password for this student?', { danger: false, okText: 'Generate' }))) return;
    try { setCreds(await api.post(`/students/${s.id}/reset-password`, {})); } catch (e) { toast.error(e); }
  };
  const uploadPhoto = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try { await api.upload(`/students/${s.id}/photo`, file, 'photo'); toast.success('Photo updated'); reload(); } catch (er) { toast.error(er); }
  };
  const saveContact = async () => {
    try { await api.put('/me/student', editContact); toast.success('Profile updated'); setEditContact(null); reload(); } catch (e) { toast.error(e); }
  };

  return (
    <>
      <PageHeader title={self ? 'My Profile' : name} crumbs={self ? null : <Link to="/app/students">Students</Link>}>
        <button className="btn" onClick={() => setPrint('id')}><IdCard size={16} /> ID Card</button>
        <button className="btn" onClick={() => setPrint('summary')}><FileText size={16} /> Summary</button>
        <button className="btn" onClick={() => setPrint('slip')}><Receipt size={16} /> Payment Slip</button>
        {self && <button className="btn btn-primary" onClick={() => setEditContact({ email: s.email, phone: s.phone, address_line: s.address_line, city: s.city, state: s.state, pincode: s.pincode, father_phone: s.father_phone, mother_phone: s.mother_phone, blood_group: s.blood_group })}><Pencil size={16} /> Update Contact</button>}
        {editable && <button className="btn" onClick={resetPwd}><KeyRound size={16} /> Reset Login</button>}
        {editable && <button className="btn btn-primary" onClick={() => nav(`/app/students/${s.id}/edit`)}><Pencil size={16} /> Edit</button>}
      </PageHeader>
      <div className="card card-pad mb row wrap" style={{ gap: 20 }}>
        <div style={{ position: 'relative' }}>
          <Avatar name={name} src={s.photo_url} size="lg" />
          {editable && <label className="btn btn-xs" style={{ position: 'absolute', bottom: -6, right: -6 }} title="Upload photo"><Upload size={12} /><input hidden type="file" accept="image/*" onChange={uploadPhoto} /></label>}
        </div>
        <div className="grow">
          <h2>{name} <Badge>{s.status}</Badge></h2>
          <div className="muted">{s.section ? `${s.course_name} – Section ${s.section}` : s.course_name} · Roll {s.roll_no} · <span className="mono">{s.admission_no}</span></div>
          {(s.class_teacher || s.section_room) && <div className="small faint">{s.class_teacher && <>Class teacher: {s.class_teacher}</>}{s.class_teacher && s.section_room && ' · '}{s.section_room && <>Room {s.section_room}</>}</div>}
          <div className="small faint">Login: {s.username || 'not created'} · Admitted {fmtDate(s.admission_date)} · AY {s.academic_year}</div>
        </div>
        <div className="grid g4" style={{ gap: 10, minWidth: 'min(100%, 560px)' }}>
          <Stat icon={CalendarCheck} label="Attendance" value={`${s.attendance.percentage}%`} tone={s.attendance.percentage >= 75 ? 'success' : 'danger'} />
          <Stat icon={Wallet} label="Fee dues" value={inr(s.dues.fees)} tone={s.dues.fees ? 'warning' : 'success'} />
          <Stat icon={Library} label="Library dues" value={inr(s.dues.library)} tone="info" />
          <Stat icon={Bus} label="Transport" value={s.transport[0]?.status || 'None'} tone="accent" />
        </div>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Overview' }, { key: 'fees', label: 'Fees', count: s.invoices.length }, { key: 'library', label: 'Library', count: s.issues.length }, { key: 'transport', label: 'Transport' }, { key: 'certificates', label: 'Certificates', count: s.certificates.length }, { key: 'movements', label: 'Transfers / Promotions', count: s.movements.length }]} />
      {tab === 'overview' && (
        <div className="grid g2">
          <div className="card card-pad"><h3 className="mb">Student Profile</h3><dl className="kv">
            <dt>Date of birth</dt><dd>{fmtDate(s.dob)}</dd><dt>Gender</dt><dd>{{ M: 'Male', F: 'Female' }[s.gender] || s.gender}</dd><dt>Blood group</dt><dd>{s.blood_group || '—'}</dd>
            <dt>Category</dt><dd>{s.category || '—'}</dd><dt>Email</dt><dd>{s.email || '—'}</dd><dt>Phone</dt><dd>{s.phone || '—'}</dd>
            <dt>Address</dt><dd>{[s.address_line, s.city, s.state, s.pincode].filter(Boolean).join(', ') || '—'}</dd>
          </dl></div>
          <div className="card card-pad"><h3 className="mb">Parent Information</h3><dl className="kv">
            <dt>Father</dt><dd>{s.father_name || '—'} <span className="faint">{s.father_phone}</span></dd><dt>Occupation</dt><dd>{s.father_occupation || '—'}</dd>
            <dt>Mother</dt><dd>{s.mother_name || '—'} <span className="faint">{s.mother_phone}</span></dd><dt>Guardian</dt><dd>{s.guardian_name || '—'} {s.guardian_relation && `(${s.guardian_relation})`}</dd>
            <dt>Parent logins</dt><dd>{s.parents.map((p) => p.username).join(', ') || '—'}</dd>
          </dl></div>
          <div className="card card-pad"><h3 className="mb">Academic Information</h3><dl className="kv">
            <dt>Previous school</dt><dd>{s.prev_school || '—'}</dd><dt>Previous class</dt><dd>{s.prev_class || '—'}</dd><dt>Percentage</dt><dd>{s.prev_percentage ? s.prev_percentage + '%' : '—'}</dd><dt>Board</dt><dd>{s.prev_board || '—'}</dd>
          </dl></div>
          <div className="card card-pad"><h3 className="mb">Siblings</h3>{s.siblings.length ? s.siblings.map((x) => <div key={x.id} className="list-item"><Avatar name={x.name} size="sm" /><div><div className="bold small">{x.name}</div><div className="tiny faint">{x.class_name} · {x.school}</div></div></div>) : <Empty text="No siblings" />}</div>
        </div>
      )}
      {tab === 'fees' && (
        <div className="grid">
          <div className="card"><div className="card-head"><h3>Invoices</h3><span className="small">Total {inr(s.dues.fee_total)} · Paid {inr(s.dues.fee_paid)} · <b>Due {inr(s.dues.fees)}</b></span></div>
            <div className="table-wrap"><table className="table"><thead><tr><th>Invoice</th><th>Description</th><th>Due</th><th className="num">Amount</th><th className="num">Paid</th><th>Status</th></tr></thead>
              <tbody>{s.invoices.map((i) => <tr key={i.id}><td className="mono">{i.invoice_no}</td><td>{i.description}</td><td>{fmtDate(i.due_date)}</td><td className="num">{inr(i.amount)}</td><td className="num">{inr(i.paid_amount)}</td><td><Badge>{i.overdue ? 'Overdue' : i.status}</Badge></td></tr>)}</tbody></table></div></div>
          <div className="card"><div className="card-head"><h3>Payments</h3></div>
            {s.payments.length ? <table className="table"><thead><tr><th>Receipt</th><th>Date</th><th>Fee</th><th>Mode</th><th className="num">Amount</th><th /></tr></thead>
              <tbody>{s.payments.map((p) => <tr key={p.id}><td className="mono">{p.receipt_no}</td><td>{fmtDate(p.payment_date)}</td><td>{p.fee_type} {p.is_refund && <Badge>Refunded</Badge>}</td><td>{p.payment_mode}</td><td className="num">{inr(p.amount)}</td><td className="right"><button className="btn btn-xs" onClick={() => setPrint('rcp:' + p.receipt_no)}>Receipt</button></td></tr>)}</tbody></table> : <Empty text="No payments" />}
          </div>
        </div>
      )}
      {tab === 'library' && (
        <div className="card">{s.issues.length ? <table className="table"><thead><tr><th>Book</th><th>Issued</th><th>Due</th><th>Returned</th><th className="num">Fine</th><th>Status</th></tr></thead>
          <tbody>{s.issues.map((i) => <tr key={i.id}><td><div className="bold">{i.title}</div><div className="tiny faint">{i.accession_no}</div></td><td>{fmtDate(i.issue_date)}</td><td>{fmtDate(i.due_date)}</td><td>{fmtDate(i.return_date)}</td><td className="num">{inr(i.status === 'Issued' ? i.current_fine : i.fine - i.fine_discount)}</td><td><Badge>{i.status === 'Issued' && i.current_fine > 0 ? 'Overdue' : i.status}</Badge></td></tr>)}</tbody></table> : <Empty text="No library history" />}</div>
      )}
      {tab === 'transport' && (
        <div className="card">{s.transport.length ? <table className="table"><thead><tr><th>Pass</th><th>Route</th><th>Pickup</th><th>Valid</th><th className="num">Paid</th><th>Status</th><th /></tr></thead>
          <tbody>{s.transport.map((e) => <tr key={e.id}><td className="mono">{e.pass_no}</td><td>{e.route_name}<div className="tiny faint">{e.vehicle_no} · {e.driver_name} {e.driver_phone}</div></td><td>{e.pickup_point}</td><td>{fmtDate(e.start_date)} – {fmtDate(e.valid_till)}</td><td className="num">{inr(e.fee_paid)}</td><td><Badge>{e.valid_till < today() ? 'Expired' : e.status}</Badge></td>
            <td><button className="btn btn-xs" onClick={() => setPrint({ pass: { ...e, student_name: name, course_name: s.course_name, section: s.section, admission_no: s.admission_no } })}>Pass</button></td></tr>)}</tbody></table> : <Empty text="Not enrolled in transport" />}</div>
      )}
      {tab === 'certificates' && (
        <div className="card">{s.certificates.length ? <table className="table"><thead><tr><th>Certificate</th><th>No</th><th>Date</th><th>Remarks</th></tr></thead><tbody>{s.certificates.map((c) => <tr key={c.id}><td className="bold">{c.certificate_name}</td><td className="mono">{c.certificate_no}</td><td>{fmtDate(c.award_date)}</td><td>{c.remarks}</td></tr>)}</tbody></table> : <Empty text="No certificates" />}</div>
      )}
      {tab === 'movements' && (
        <div className="card">{s.movements.length ? <table className="table"><thead><tr><th>Date</th><th>Type</th><th>From</th><th>To</th><th>Remarks</th></tr></thead><tbody>{s.movements.map((m) => <tr key={m.id}><td>{fmtDate(m.movement_date)}</td><td><Badge>{m.movement_type}</Badge></td><td>{m.from_course ? classLabel(m.from_course, m.from_section) : '—'}</td><td>{m.to_course ? classLabel(m.to_course, m.to_section) : '—'}</td><td>{m.remarks}</td></tr>)}</tbody></table> : <Empty text="No transfers or promotions" />}</div>
      )}
      <Modal open={!!print} onClose={() => setPrint(null)} title="Print preview" size="lg" printable>
        {print === 'id' && <IdCardDoc s={s} />}
        {print === 'summary' && <RegistrationSummary s={s} />}
        {print === 'slip' && <PaymentSlip s={s} />}
        {typeof print === 'string' && print.startsWith('rcp:') && <FeeReceipt no={print.slice(4)} mine={self} />}
        {print?.pass && <TransportPass e={print.pass} />}
      </Modal>
      <Modal open={!!creds} onClose={() => setCreds(null)} title="New login credentials" size="sm">
        {creds && <div className="mono">Username: <b>{creds.username}</b><br />Password: <b>{creds.password}</b></div>}
      </Modal>
      <Modal open={!!editContact} onClose={() => setEditContact(null)} title="Update contact details" footer={<><button className="btn" onClick={() => setEditContact(null)}>Cancel</button><button className="btn btn-primary" onClick={saveContact}>Save</button></>}>
        {editContact && (
          <>
            <div className="notice info mb small">Class, fees and admission ID can only be changed by the school office.</div>
            <div className="form-grid">{Object.keys(editContact).map((k) => <div key={k} className="field"><label>{k.replace(/_/g, ' ')}</label><input className="input" value={editContact[k] || ''} onChange={(e) => setEditContact({ ...editContact, [k]: e.target.value })} /></div>)}</div>
          </>
        )}
      </Modal>
    </>
  );
}
