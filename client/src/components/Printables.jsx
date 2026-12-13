import { useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { api, fmtDate, inr, fmtTime, initials, classLabel } from '../lib/api';
import { Loading } from '../lib/ui';

// institute name / logo / address for the header of every printout (Institute Profile)
let schoolCache = null;
export function useSchool() {
  const [s, setS] = useState(schoolCache);
  useEffect(() => { if (!schoolCache) api.get('/public/tenant').then((d) => { schoolCache = d; setS(d); }).catch(() => {}); }, []);
  return s || {};
}
export const clearSchoolCache = () => { schoolCache = null; };

const Logo = ({ school, size = 52 }) => (
  <div className="brand-logo" style={{ width: size, height: size, flexShrink: 0 }}>
    {school.logo_url ? <img src={school.logo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' }} /> : <GraduationCap size={Math.round(size * 0.54)} />}
  </div>
);

const DocHead = ({ school, title, subtitle }) => (
  <div className="head">
    <Logo school={school} />
    <div style={{ flex: 1 }}>
      <h2 style={{ fontSize: 20 }}>{school.name}</h2>
      <div style={{ fontSize: 12, color: '#64748b' }}>{[school.address, school.phone, school.email].filter(Boolean).join(' · ')}</div>
    </div>
    <div style={{ textAlign: 'right' }}><h3 style={{ color: '#4f46e5' }}>{title}</h3>{subtitle && <div style={{ fontSize: 12, color: '#64748b' }}>{subtitle}</div>}</div>
  </div>
);

export function IdCard({ s }) {
  const school = useSchool();
  return (
    <div className="idcard" style={{ margin: '0 auto' }}>
      <div className="top"><h4>{school.name}</h4><div style={{ fontSize: 11, opacity: .85 }}>STUDENT IDENTITY CARD · {s.academic_year}</div></div>
      <div className="photo">{s.photo_url ? <img src={s.photo_url} alt="" /> : initials(`${s.first_name} ${s.last_name || ''}`)}</div>
      <div className="body">
        <div style={{ fontWeight: 800, fontSize: 17 }}>{s.first_name} {s.last_name}</div>
        <div style={{ color: '#4f46e5', fontWeight: 700, fontSize: 12.5 }}>{s.section ? `${s.course_name} – Section ${s.section}` : s.course_name}</div>
        <table><tbody>
          <tr><td>Admission No</td><td><b>{s.admission_no}</b></td></tr>
          <tr><td>Roll No</td><td>{s.roll_no}</td></tr>
          <tr><td>Date of Birth</td><td>{fmtDate(s.dob)}</td></tr>
          <tr><td>Blood Group</td><td>{s.blood_group || '—'}</td></tr>
          <tr><td>Father</td><td>{s.father_name}</td></tr>
          <tr><td>Contact</td><td>{s.father_phone || s.phone}</td></tr>
          <tr><td>Address</td><td style={{ fontSize: 11 }}>{[s.address_line, s.city].filter(Boolean).join(', ')}</td></tr>
        </tbody></table>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14, fontSize: 10.5, color: '#64748b' }}>
          <span>{s.academic_year ? `Valid till: Mar ${String(s.academic_year).slice(0, 2)}${String(s.academic_year).slice(-2)}` : ''}</span><span style={{ borderTop: '1px solid #94a3b8', paddingTop: 2 }}>Principal</span>
        </div>
      </div>
      <div className="foot">{[school.phone, school.website].filter(Boolean).join(' · ')}</div>
    </div>
  );
}

export function RegistrationSummary({ s, credentials }) {
  const school = useSchool();
  return (
    <div className="doc">
      <DocHead school={school} title="Registration Summary" subtitle={`Date: ${fmtDate(s.admission_date)}`} />
      <table><tbody>
        <tr><th style={{ width: '25%' }}>Admission No</th><td>{s.admission_no}</td><th style={{ width: '20%' }}>Class / Section</th><td>{classLabel(s.course_name, s.section)} (Roll {s.roll_no})</td></tr>
        <tr><th>Student Name</th><td>{s.first_name} {s.last_name}</td><th>Date of Birth</th><td>{fmtDate(s.dob)}</td></tr>
        <tr><th>Gender</th><td>{{ M: 'Male', F: 'Female' }[s.gender] || s.gender}</td><th>Blood Group</th><td>{s.blood_group}</td></tr>
        <tr><th>Email / Phone</th><td>{s.email} {s.phone}</td><th>Academic Year</th><td>{s.academic_year}</td></tr>
      </tbody></table>
      <h4 style={{ marginTop: 16 }}>Parent Information</h4>
      <table><tbody>
        <tr><th style={{ width: '25%' }}>Father</th><td>{s.father_name} · {s.father_phone} · {s.father_occupation}</td></tr>
        <tr><th>Mother</th><td>{s.mother_name} · {s.mother_phone} · {s.mother_occupation}</td></tr>
        <tr><th>Address</th><td>{[s.address_line, s.city, s.state, s.pincode].filter(Boolean).join(', ')}</td></tr>
      </tbody></table>
      {s.siblings?.length > 0 && (<><h4>Siblings</h4><table><thead><tr><th>Name</th><th>Age</th><th>Class</th><th>School</th></tr></thead><tbody>{s.siblings.map((x) => <tr key={x.id || x.name}><td>{x.name}</td><td>{x.age}</td><td>{x.class_name}</td><td>{x.school}</td></tr>)}</tbody></table></>)}
      <h4>Academic Information</h4>
      <table><tbody><tr><th style={{ width: '25%' }}>Previous School</th><td>{s.prev_school || '—'}</td><th>Class / %</th><td>{s.prev_class} {s.prev_percentage ? `· ${s.prev_percentage}%` : ''}</td></tr></tbody></table>
      {credentials && (
        <><h4>Portal Login Credentials</h4>
          <table><tbody>
            <tr><th style={{ width: '25%' }}>Student</th><td>Username: <b>{credentials.student?.username}</b> &nbsp; Password: <b>{credentials.student?.password}</b></td></tr>
            {credentials.parent && <tr><th>Parent</th><td>Username: <b>{credentials.parent.username}</b> &nbsp; Password: <b>{credentials.parent.password}</b></td></tr>}
          </tbody></table>
          <div style={{ fontSize: 11.5, color: '#64748b' }}>Please change your password after first login.</div></>
      )}
      <div className="sig"><span>Parent's Signature</span><span>Admission Officer</span><span>Principal</span></div>
    </div>
  );
}

export function PaymentSlip({ s }) {
  const school = useSchool();
  const due = (s.invoices || []).filter((i) => ['Unpaid', 'Partial'].includes(i.status));
  const total = due.reduce((a, i) => a + i.amount - i.paid_amount, 0);
  return (
    <div className="doc">
      <DocHead school={school} title="Fee Payment Slip" subtitle={`Generated: ${fmtDate(new Date())}`} />
      <table><tbody>
        <tr><th style={{ width: '22%' }}>Student</th><td>{s.first_name} {s.last_name}</td><th style={{ width: '18%' }}>Admission No</th><td>{s.admission_no}</td></tr>
        <tr><th>Class</th><td>{classLabel(s.course_name, s.section)}</td><th>Father</th><td>{s.father_name}</td></tr>
      </tbody></table>
      <table>
        <thead><tr><th>Invoice</th><th>Description</th><th>Due Date</th><th style={{ textAlign: 'right' }}>Amount</th><th style={{ textAlign: 'right' }}>Paid</th><th style={{ textAlign: 'right' }}>Balance</th></tr></thead>
        <tbody>
          {due.map((i) => <tr key={i.id}><td>{i.invoice_no}</td><td>{i.description}</td><td>{fmtDate(i.due_date)}</td><td style={{ textAlign: 'right' }}>{inr(i.amount)}</td><td style={{ textAlign: 'right' }}>{inr(i.paid_amount)}</td><td style={{ textAlign: 'right' }}><b>{inr(i.amount - i.paid_amount)}</b></td></tr>)}
          {!due.length && <tr><td colSpan={6} style={{ textAlign: 'center' }}>No pending dues 🎉</td></tr>}
        </tbody>
        <tfoot><tr><th colSpan={5} style={{ textAlign: 'right' }}>Total Payable</th><th style={{ textAlign: 'right' }}>{inr(total)}</th></tr></tfoot>
      </table>
      <div style={{ fontSize: 12, color: '#475569' }}>Pay at the school accounts office (Cash / Card / UPI / Cheque) or via bank transfer quoting the admission number.</div>
      <div className="sig"><span>Depositor</span><span>Cashier</span><span>Accounts Officer</span></div>
    </div>
  );
}

export function FeeReceipt({ no, mine }) {
  const [d, setD] = useState(null);
  useEffect(() => { api.get(mine ? `/me/receipt/${no}` : `/fees/receipt/${no}`).then(setD); }, [no, mine]);
  if (!d) return <Loading />;
  const s = d.student;
  return (
    <div className="doc">
      <DocHead school={d.school} title={d.is_refund ? 'Refund Voucher' : 'Fee Receipt'} subtitle={`No. ${d.receipt_no} · ${fmtDate(d.payment_date)}`} />
      <table><tbody>
        <tr><th style={{ width: '22%' }}>Student</th><td>{s.first_name} {s.last_name}</td><th style={{ width: '18%' }}>Admission No</th><td>{s.admission_no}</td></tr>
        <tr><th>Class</th><td>{classLabel(s.course_name, s.section)}</td><th>Payment Mode</th><td>{d.payment_mode}{d.reference_no ? ` (${d.reference_no})` : ''}</td></tr>
      </tbody></table>
      <table>
        <thead><tr><th>#</th><th>Particulars</th><th>Invoice</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
        <tbody>
          {d.lines.map((l, i) => <tr key={l.id}><td>{i + 1}</td><td>{l.description || l.fee_type}</td><td>{l.invoice_no}</td><td style={{ textAlign: 'right' }}>{inr(l.amount)}</td></tr>)}
          {+d.fine > 0 && <tr><td /><td>Late fine</td><td /><td style={{ textAlign: 'right' }}>{inr(d.fine)}</td></tr>}
          {+d.discount > 0 && <tr><td /><td>Discount</td><td /><td style={{ textAlign: 'right' }}>-{inr(d.discount)}</td></tr>}
        </tbody>
        <tfoot><tr><th colSpan={3} style={{ textAlign: 'right' }}>Total {d.is_refund ? 'Refunded' : 'Received'}</th><th style={{ textAlign: 'right' }}>{inr(d.total)}</th></tr></tfoot>
      </table>
      <div style={{ fontSize: 12 }}>Received by: {d.lines[0].collected_by_name || '—'}</div>
      <div className="sig"><span>Parent / Student</span><span>Cashier</span><span>Authorized Signatory</span></div>
    </div>
  );
}

export function TransportPass({ e }) {
  const school = useSchool();
  return (
    <div className="idcard" style={{ margin: '0 auto' }}>
      <div className="top" style={{ background: 'linear-gradient(135deg,#f59e0b,#ef4444)', paddingBottom: 18 }}><h4>{school.name}</h4><div style={{ fontSize: 11, opacity: .9 }}>TRANSPORT BUS PASS</div></div>
      <div className="body" style={{ paddingTop: 14 }}>
        <div style={{ fontWeight: 800, fontSize: 17 }}>{e.student_name}</div>
        <div style={{ color: '#b45309', fontWeight: 700, fontSize: 12.5 }}>{classLabel(e.course_name, e.section)} · {e.admission_no}</div>
        <table><tbody>
          <tr><td>Pass No</td><td><b>{e.pass_no}</b></td></tr>
          <tr><td>Route</td><td>{e.route_name}</td></tr>
          <tr><td>Vehicle</td><td>{e.vehicle_no}</td></tr>
          <tr><td>Pickup Point</td><td>{e.pickup_point}</td></tr>
          <tr><td>Timing</td><td>{fmtTime(e.pickup_time)} / {fmtTime(e.drop_time)}</td></tr>
          <tr><td>Valid From</td><td>{fmtDate(e.start_date)}</td></tr>
          <tr><td>Valid Till</td><td><b>{fmtDate(e.valid_till)}</b></td></tr>
        </tbody></table>
      </div>
      <div className="foot">Transport In-charge{school.phone ? ` · ${school.phone}` : ''}</div>
    </div>
  );
}

export function Payslip({ id }) {
  const [p, setP] = useState(null);
  useEffect(() => { api.get(`/hr/payroll/${id}/slip`).then(setP); }, [id]);
  if (!p) return <Loading />;
  const gross = +p.basic + +p.allowances + +(p.bonus || 0);
  const ded = +p.leave_deduction + +p.advance_deduction + +(p.other_deduction || 0);
  const mon = new Date(p.pay_month + '-01').toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  return (
    <div className="doc">
      <DocHead school={p.school} title="Salary Slip" subtitle={mon} />
      <table><tbody>
        <tr><th style={{ width: '22%' }}>Employee</th><td>{p.staff_name}</td><th style={{ width: '20%' }}>Employee No</th><td>{p.staff_no}</td></tr>
        <tr><th>Designation</th><td>{p.designation}</td><th>Department</th><td>{p.department}</td></tr>
        <tr><th>Bank A/c</th><td>{p.bank_account || '—'}</td><th>IC Number</th><td>{p.ic_number || '—'}</td></tr>
        <tr><th>Working Days</th><td>{p.working_days}</td><th>Paid Days / LOP</th><td>{p.present_days} / {p.unpaid_leave_days}</td></tr>
      </tbody></table>
      <div className="grid g2" style={{ gap: 10 }}>
        <table><thead><tr><th>Earnings</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead><tbody>
          <tr><td>Basic Salary</td><td style={{ textAlign: 'right' }}>{inr(p.basic)}</td></tr><tr><td>Allowances</td><td style={{ textAlign: 'right' }}>{inr(p.allowances)}</td></tr><tr><td>Bonus</td><td style={{ textAlign: 'right' }}>{inr(p.bonus)}</td></tr>
          <tr><th>Gross</th><th style={{ textAlign: 'right' }}>{inr(gross)}</th></tr></tbody></table>
        <table><thead><tr><th>Deductions</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead><tbody>
          <tr><td>Leave (LOP)</td><td style={{ textAlign: 'right' }}>{inr(p.leave_deduction)}</td></tr><tr><td>Advance Recovery</td><td style={{ textAlign: 'right' }}>{inr(p.advance_deduction)}</td></tr><tr><td>Other</td><td style={{ textAlign: 'right' }}>{inr(p.other_deduction)}</td></tr>
          <tr><th>Total</th><th style={{ textAlign: 'right' }}>{inr(ded)}</th></tr></tbody></table>
      </div>
      <table><tbody><tr><th style={{ width: '50%', fontSize: 15 }}>NET PAY</th><th style={{ textAlign: 'right', fontSize: 18, color: '#4f46e5' }}>{inr(p.net_salary)}</th></tr></tbody></table>
      <div style={{ fontSize: 12 }}>Status: <b>{p.status}</b>{p.paid_date ? ` on ${fmtDate(p.paid_date)}` : ''}{p.transfer_ref ? ` · Ref ${p.transfer_ref}` : ''}</div>
      <div className="sig"><span>Employee</span><span>Accounts</span><span>Principal</span></div>
    </div>
  );
}

export function CertificateDoc({ c }) {
  const school = useSchool();
  return (
    <div className="doc" style={{ border: '10px double #4f46e5', textAlign: 'center', padding: 50 }}>
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 10 }}><Logo school={school} size={60} /></div>
      <h2>{school.name}</h2>
      <div style={{ color: '#64748b', fontSize: 12 }}>{school.address}</div>
      <h1 style={{ margin: '30px 0 10px', color: '#4f46e5', fontSize: 34, fontFamily: 'Georgia, serif' }}>{c.certificate_name}</h1>
      <p style={{ fontSize: 15 }}>This is to certify that</p>
      <h2 style={{ fontFamily: 'Georgia, serif', fontSize: 28, borderBottom: '1px solid #cbd5e1', display: 'inline-block', padding: '0 30px 6px' }}>{c.student_name}</h2>
      <p style={{ fontSize: 15 }}>({c.admission_no}, {c.course_name}) has been awarded this certificate{c.remarks ? ` for ${c.remarks}` : ''}.</p>
      <div className="sig" style={{ marginTop: 60 }}><span>Date: {fmtDate(c.award_date)}<br />No: {c.certificate_no}</span><span>Class Teacher</span><span>Principal</span></div>
    </div>
  );
}

/* ---------- Exam admit card (one per student; the datesheet comes with it) ---------- */
export function AdmitCard({ exam, school, papers, s }) {
  return (
    <div className="doc page-break">
      <DocHead school={school || {}} title="Admit Card" subtitle={`${exam.name}${exam.academic_year ? ' · ' + exam.academic_year : ''}`} />
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        <table style={{ flex: 1, margin: 0 }}><tbody>
          <tr><th style={{ width: '26%' }}>Student</th><td><b>{s.student_name}</b></td></tr>
          <tr><th>Class</th><td>{classLabel(exam.course_name, s.section)}</td></tr>
          <tr><th>Roll No</th><td><b>{s.roll_no ?? '—'}</b></td></tr>
          <tr><th>Admission No</th><td>{s.admission_no}</td></tr>
          <tr><th>Father</th><td>{s.father_name || '—'}</td></tr>
        </tbody></table>
        <div style={{ width: 110, height: 130, border: '1px solid #cbd5e1', borderRadius: 6, overflow: 'hidden', display: 'grid', placeItems: 'center', color: '#94a3b8', fontSize: 11, flexShrink: 0 }}>
          {s.photo_url ? <img src={s.photo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : 'Photo'}
        </div>
      </div>
      <table>
        <thead><tr><th>Date</th><th>Day</th><th>Subject</th><th>Time</th><th>Room</th><th>Invigilator sign</th></tr></thead>
        <tbody>{papers.map((p) => (
          <tr key={p.subject_id}><td>{fmtDate(p.exam_date)}</td><td>{new Date(p.exam_date + 'T00:00').toLocaleDateString('en-IN', { weekday: 'short' })}</td><td><b>{p.subject_name}</b></td>
            <td>{p.start_time ? `${fmtTime(p.start_time)} – ${fmtTime(p.end_time)}` : '—'}</td><td>{p.room || '—'}</td><td style={{ width: 110 }} /></tr>
        ))}</tbody>
      </table>
      {exam.instructions && <div style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}><b>Instructions:</b> {exam.instructions}</div>}
      <div className="sig"><span>Student's signature</span><span>Class Teacher</span><span>Principal</span></div>
    </div>
  );
}

/* ---------- Report card of one exam ---------- */
export function ReportCard({ data, c }) {
  const { exam, school } = data;
  return (
    <div className="doc page-break">
      <DocHead school={school || {}} title="Report Card" subtitle={`${exam.name}${exam.academic_year ? ' · ' + exam.academic_year : ''}`} />
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
        <table style={{ flex: 1, margin: 0 }}><tbody>
          <tr><th style={{ width: '20%' }}>Student</th><td><b>{c.student_name}</b></td><th style={{ width: '20%' }}>Class</th><td>{classLabel(exam.course_name, c.section)}</td></tr>
          <tr><th>Admission No</th><td>{c.admission_no}</td><th>Roll No</th><td>{c.roll_no ?? '—'}</td></tr>
          <tr><th>Father</th><td>{c.father_name || '—'}</td><th>Mother</th><td>{c.mother_name || '—'}</td></tr>
          <tr><th>Date of Birth</th><td>{fmtDate(c.dob)}</td><th>Class Teacher</th><td>{c.class_teacher || '—'}</td></tr>
        </tbody></table>
        {c.photo_url && <img src={c.photo_url} alt="" style={{ width: 96, height: 116, objectFit: 'cover', borderRadius: 6, border: '1px solid #cbd5e1' }} />}
      </div>
      <table>
        <thead><tr><th>Subject</th><th style={{ textAlign: 'right' }}>Max</th><th style={{ textAlign: 'right' }}>Obtained</th><th>Grade</th><th>Result</th></tr></thead>
        <tbody>{c.subjects.map((s) => (
          <tr key={s.subject}><td><b>{s.subject}</b></td><td style={{ textAlign: 'right' }}>{s.max ?? '—'}</td><td style={{ textAlign: 'right' }}>{s.obtained ?? '—'}</td><td>{s.grade}</td>
            <td style={{ color: s.obtained == null ? '#94a3b8' : s.pass ? '#15803d' : '#b91c1c' }}>{s.obtained == null ? '—' : s.obtained === 'AB' ? 'Absent' : s.pass ? 'Pass' : 'Fail'}</td></tr>
        ))}</tbody>
        <tfoot><tr><th>Total</th><th style={{ textAlign: 'right' }}>{c.max}</th><th style={{ textAlign: 'right' }}>{c.obtained}</th><th>{c.grade}</th><th>{c.result || '—'}</th></tr></tfoot>
      </table>
      <table><tbody><tr>
        <th>Percentage</th><td><b>{c.percentage}%</b></td>
        <th>Grade</th><td><b>{c.grade}</b>{c.grade_remark ? ` (${c.grade_remark})` : ''}</td>
        {data.show_rank && <><th>Rank</th><td>{c.rank ?? '—'}</td></>}
        <th>Attendance</th><td>{c.attendance && c.attendance.total ? `${c.attendance.present}/${c.attendance.total} (${c.attendance.percentage}%)` : '—'}</td>
      </tr></tbody></table>
      <div style={{ fontSize: 12, marginTop: 6 }}><b>Result:</b> <span style={{ color: c.result === 'Pass' ? '#15803d' : '#b91c1c', fontWeight: 700 }}>{c.result === 'Pass' ? 'PASSED' : c.result === 'Fail' ? 'NOT PASSED' : '—'}</span>
        {data.pass_percent != null && <span style={{ color: '#64748b' }}> · Pass mark {data.pass_percent}% (or the paper's pass marks)</span>}</div>
      {data.scale && <div style={{ fontSize: 10.5, color: '#64748b', marginTop: 8 }}>Grades: {data.scale.map((g) => `${g.grade} ${g.min_percent}%+`).join(' · ')}</div>}
      <div className="sig"><span>Class Teacher</span><span>Parent</span><span>Principal</span></div>
    </div>
  );
}
