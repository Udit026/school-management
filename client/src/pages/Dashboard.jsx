import { useNavigate, Link } from 'react-router-dom';
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { Users, Briefcase, Wallet, CalendarCheck, Library, Mail, Package, TriangleAlert, Receipt, Clock, Ticket, BookMarked, HelpCircle, Megaphone, CircleDollarSign, CalendarRange, NotebookPen } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { fmtDate, inr, inrShort, fmtTime, timeAgo, classLabel } from '../lib/api';
import { Badge, Loading, Stat, useFetch, Empty, Progress, Avatar } from '../lib/ui';
import { TodaySummary } from './Automation';

const tip = { contentStyle: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12.5 } };

function Notices({ list }) {
  return (
    <div className="card">
      <div className="card-head"><h3 className="row"><Megaphone size={16} /> Notices</h3></div>
      <div className="card-body" style={{ paddingTop: 4 }}>
        {list?.length ? list.map((n) => (
          <div key={n.id} className="list-item" style={{ alignItems: 'flex-start' }}>
            <div className="grow"><div className="bold small">{n.title}</div><div className="small muted">{n.body}</div></div>
            <span className="tiny faint nowrap">{timeAgo(n.created_at)}</span>
          </div>
        )) : <Empty text="No notices" />}
      </div>
    </div>
  );
}

function TodayTable({ rows, showClass }) {
  return (
    <div className="card">
      <div className="card-head"><h3 className="row"><Clock size={16} /> Today's Schedule</h3><span className="small muted">{new Date().toLocaleDateString('en-IN', { weekday: 'long' })}</span></div>
      {rows?.length ? (
        <table className="table"><tbody>
          {rows.map((r) => (
            <tr key={r.period_no}><td style={{ width: 70 }}><Badge color="purple" plain>P{r.period_no}</Badge></td>
              <td><div className="bold">{r.subject_name} {r.substitute && <Badge color="amber" plain>{showClass ? 'Substitution' : 'Substitute teacher'}</Badge>}</div><div className="tiny faint">{showClass ? classLabel(r.course_name, r.section) : r.teacher_name}{r.room ? ` · ${r.room}` : ''}</div></td>
              <td className="right small muted nowrap">{fmtTime(r.start_time)} – {fmtTime(r.end_time)}</td></tr>
          ))}
        </tbody></table>
      ) : <Empty text="No classes scheduled today" />}
    </div>
  );
}

// holidays & events of the coming weeks (School Calendar)
function Upcoming({ list }) {
  return (
    <div className="card">
      <div className="card-head"><h3 className="row"><CalendarRange size={16} /> Coming up</h3><Link to="/app/calendar" className="small">Calendar →</Link></div>
      {list?.length ? <table className="table"><tbody>{list.map((e) => (
        <tr key={e.id}><td style={{ width: 120 }}><b className="small">{fmtDate(e.start_date)}</b>{e.end_date !== e.start_date && <div className="tiny faint">to {fmtDate(e.end_date)}</div>}</td>
          <td><span className={`ev ev-${e.event_type}`} style={{ borderRadius: 6, padding: '1px 7px', fontSize: 11 }}>{e.event_type}</span> <span className="small">{e.title}</span></td></tr>))}</tbody></table>
        : <Empty text="Nothing planned for the next 30 days" />}
    </div>
  );
}

function StudentDash({ d }) {
  const nav = useNavigate();
  const { moduleOn: on } = useAuth();
  const s = d.student;
  if (!s) return <Empty text="No student linked to this account" />;
  return (
    <>
      <div className="card card-pad mb row wrap" style={{ gap: 18, background: 'linear-gradient(120deg, var(--primary-50), transparent)' }}>
        <Avatar name={s.name} src={s.photo_url} size="lg" />
        <div className="grow"><div className="faint small bold">Welcome{d.role === 'parent' ? ', parent of' : ' back,'}</div><h1>{s.name}</h1><div className="muted">{s.section ? `${s.course_name} – Section ${s.section}` : s.course_name} · Roll {s.roll_no} · {s.admission_no}</div></div>
        <Link to="/app/my/profile" className="btn">View ID Card</Link>
      </div>
      <div className="grid g4">
        {on('attendance') && <Stat icon={CalendarCheck} label="Attendance" value={`${d.attendance.percentage}%`} hint={`${d.attendance.present + d.attendance.late}/${d.attendance.total} days`} tone={d.attendance.percentage >= 75 ? 'success' : 'danger'} onClick={() => nav('/app/my/attendance')} />}
        {on('fees') && <Stat icon={Wallet} label="Fee Dues" value={inr(d.dues.fees)} hint={`Paid ${inr(d.dues.fee_paid)}`} tone={d.dues.fees > 0 ? 'warning' : 'success'} onClick={() => nav('/app/my/fees')} />}
        {on('library') && <Stat icon={Library} label="Books Issued" value={d.issues.length} hint={d.dues.library ? `Fine ${inr(d.dues.library)}` : 'No fines'} tone="info" onClick={() => nav('/app/my/library')} />}
        {on('canteen') && <Stat icon={Ticket} label="Canteen Coupons" value={d.coupons} hint="Unused coupons" tone="accent" onClick={() => nav('/app/my/coupons')} />}
      </div>
      <div className="grid g2 mt">
        {on('timetable') && <TodayTable rows={d.today} />}
        {on('exams') && <div className="card">
          <div className="card-head"><h3>Recent Marks</h3><Link to="/app/my/reports" className="small">All reports →</Link></div>
          <div className="card-body">
            {d.recentMarks.map((m, i) => (
              <div key={i} className="list-item"><div className="grow"><div className="bold small">{m.subject}</div><div className="tiny faint">{m.exam_name}</div></div>
                <div style={{ width: 120 }}><Progress value={(m.obtained / m.max_marks) * 100} /></div><b className="small" style={{ width: 60, textAlign: 'right' }}>{m.obtained}/{m.max_marks}</b></div>
            ))}
            {!d.recentMarks.length && <Empty text="No marks yet" />}
          </div>
        </div>}
      </div>
      <div className="grid g2 mt">
        {on('homework') && <div className="card">
          <div className="card-head"><h3 className="row"><NotebookPen size={16} /> Homework</h3><Link to="/app/my/homework" className="small">All homework →</Link></div>
          {d.homework?.length ? <table className="table"><tbody>{d.homework.map((h) => <tr key={h.id}><td><b className="small">{h.title}</b><div className="tiny faint">{h.subject_name || 'General'}</div></td><td className="small nowrap">due {fmtDate(h.due_date)}</td><td>{h.my_status ? <Badge color={h.my_status === 'Done' ? 'green' : h.my_status === 'Not Done' ? 'red' : 'amber'}>{h.my_status}</Badge> : null}</td></tr>)}</tbody></table> : <Empty text="No homework due" />}
        </div>}
        {on('calendar') && <Upcoming list={d.upcoming} />}
      </div>
      <div className="grid g2 mt">
        {on('fees') && <div className="card">
          <div className="card-head"><h3>Pending Fees</h3><Link to="/app/my/fees" className="small">View all →</Link></div>
          {d.upcomingFees.length ? <table className="table"><tbody>{d.upcomingFees.map((i) => <tr key={i.id}><td>{i.description}<div className="tiny faint">Due {fmtDate(i.due_date)}</div></td><td><Badge>{i.overdue ? 'Overdue' : i.status}</Badge></td><td className="num bold">{inr(i.balance)}</td></tr>)}</tbody></table> : <Empty text="No pending fees 🎉" />}
        </div>}
        {on('communication') && <Notices list={d.notices} />}
      </div>
    </>
  );
}

function TeacherDash({ d }) {
  const nav = useNavigate();
  const { moduleOn: on } = useAuth();
  return (
    <>
      <div className="grid g4">
        {on('timetable') && <Stat icon={Clock} label="Classes Today" value={d.today.length} tone="primary" onClick={() => nav('/app/my/timetable')} />}
        <Stat icon={Users} label="My Classes" value={d.myClasses.length} hint={`${d.myClasses.reduce((a, c) => a + c.students, 0)} students`} tone="info" />
        {on('communication') && <Stat icon={HelpCircle} label="Open Questions" value={d.openQuestions} tone="warning" onClick={() => nav('/app/comm/qa')} />}
        {on('attendance') && <Stat icon={CalendarCheck} label="Attendance Pending" value={d.myClasses.filter((c) => !c.marked_today).length} hint="classes not marked today" tone="danger" onClick={() => nav('/app/attendance')} />}
      </div>
      <div className="grid g-2-1 mt">
        {on('timetable') && <TodayTable rows={d.today} showClass />}
        <div className="card">
          <div className="card-head"><h3>My Classes</h3></div>
          <div className="card-body" style={{ paddingTop: 4 }}>
            {d.myClasses.map((c) => (
              <div key={c.id} className="list-item"><div className="grow"><div className="bold small">{c.name}</div><div className="tiny faint">{c.students} students</div></div>
                {c.marked_today ? <Badge>Present</Badge> : <button className="btn btn-xs btn-primary" onClick={() => nav(`/app/attendance?course_id=${c.id}`)}>Mark</button>}</div>
            ))}
          </div>
        </div>
      </div>
      {d.classTeacherOf?.length > 0 && (
        <div className="card mt">
          <div className="card-head"><h3>My sections (class teacher)</h3></div>
          <div className="card-body" style={{ paddingTop: 4 }}>
            {d.classTeacherOf.map((c) => (
              <div key={c.course_id + c.section} className="list-item"><div className="grow"><div className="bold small">{classLabel(c.course_name, c.section)}</div><div className="tiny faint">{c.students} students</div></div>
                {c.marked_today ? <Badge>Present</Badge> : <button className="btn btn-xs btn-primary" onClick={() => nav(`/app/attendance?course_id=${c.course_id}&section=${encodeURIComponent(c.section)}`)}>Mark attendance</button>}</div>
            ))}
          </div>
        </div>
      )}
      <div className="grid g2 mt">
        {on('calendar') && <Upcoming list={d.upcoming} />}
        {on('homework') && <div className="card"><div className="card-head"><h3 className="row"><NotebookPen size={16} /> Homework</h3><Link to="/app/homework" className="small">Give homework →</Link></div>
          <div className="card-pad small muted">Give homework to your classes and tick who did it; parents are told.</div></div>}
      </div>
      <div className="grid g2 mt">
        {on('hr') && <div className="card"><div className="card-head"><h3>My Leave Requests</h3><Link to="/app/my/staff" className="small">Apply →</Link></div>
          {d.myLeaves.length ? <table className="table"><tbody>{d.myLeaves.map((l) => <tr key={l.id}><td>{l.leave_type}<div className="tiny faint">{fmtDate(l.start_date)} – {fmtDate(l.end_date)}</div></td><td>{l.days} d</td><td><Badge>{l.status}</Badge></td></tr>)}</tbody></table> : <Empty text="No leave requests" />}
        </div>}
        {on('communication') && <Notices list={d.notices} />}
      </div>
    </>
  );
}

function AdminDash({ d, role }) {
  const nav = useNavigate();
  const { moduleOn: on } = useAuth();
  const c = d.counts || {};
  const attPct = d.attendanceToday?.marked ? Math.round((d.attendanceToday.present / d.attendanceToday.marked) * 100) : null;
  return (
    <>
      {role === 'admin' && c.courses != null && +c.courses === 0 && (
        <div className="notice info mb" style={{ display: 'flex', alignItems: 'center' }}>
          <div className="grow"><b>New school? Set it up in a few minutes.</b> Quick Setup makes all classes, sections, subjects and fees at once (from a template or an Excel file).</div>
          <button className="btn btn-primary btn-sm" onClick={() => nav('/app/setup')}>Open Quick Setup</button>
        </div>
      )}
      <div className="grid g4">
        {c.students != null && <Stat icon={Users} label="Active Students" value={c.students} hint={`${c.courses} classes · ${c.sections} sections`} tone="primary" onClick={() => nav('/app/students')} />}
        {role === 'admin' && on('hr') && <Stat icon={Briefcase} label="Faculty & Staff" value={c.staff} hint={`${c.pending_leaves} leave requests`} tone="info" onClick={() => nav('/app/hr/staff')} />}
        {d.fees && <Stat icon={Wallet} label="Fees This Month" value={inrShort(d.fees.this_month)} hint={`Today ${inr(d.fees.today)}`} tone="success" onClick={() => nav('/app/fees/reports')} />}
        {d.fees && <Stat icon={TriangleAlert} label="Pending Fees" value={inrShort(d.fees.pending)} hint={`Overdue ${inrShort(d.fees.overdue)}`} tone="danger" onClick={() => nav('/app/fees/invoices')} />}
        {role === 'admin' && on('attendance') && <Stat icon={CalendarCheck} label="Today's Attendance" value={attPct == null ? 'Not marked' : `${attPct}%`} hint={d.attendanceToday?.marked ? `${d.attendanceToday.present}/${d.attendanceToday.marked} present` : 'Mark from Attendance'} tone="accent" onClick={() => nav('/app/attendance/reports')} />}
        {d.library && <Stat icon={BookMarked} label="Books Issued" value={d.library.issued} hint={`${d.library.overdue} overdue`} tone="warning" onClick={() => nav('/app/library/circulation')} />}
        {role === 'admin' && <Stat icon={Mail} label="New Inquiries" value={c.new_inquiries} hint="waiting for a response" tone="primary" onClick={() => nav('/app/inquiries')} />}
        {c.low_stock != null && on('inventory') && (role === 'admin' || role === 'accountant' || role === 'librarian') && <Stat icon={Package} label="Low Stock Items" value={c.low_stock} tone="danger" onClick={() => nav('/app/inventory')} />}
        {role === 'librarian' && d.library && <Stat icon={Library} label="Library Titles" value={d.library.titles} hint={`${d.library.copies} copies`} tone="info" onClick={() => nav('/app/library/books')} />}
        {role === 'librarian' && d.library && <Stat icon={Receipt} label="Pending Shop Orders" value={d.library.pending_orders} tone="accent" onClick={() => nav('/app/library/orders')} />}
        {d.canteen && <Stat icon={CircleDollarSign} label="Canteen Today" value={inr(d.canteen.today)} hint={`${d.canteen.receipts} receipts`} tone="accent" onClick={() => nav('/app/canteen')} />}
      </div>
      {role === 'admin' && <TodaySummary />}

      <div className="grid g-2-1 mt">
        {d.feeTrend && (
          <div className="card">
            <div className="card-head"><h3>Fee Collection Trend</h3><Link to="/app/fees/reports" className="small">Reports →</Link></div>
            <div className="card-body" style={{ height: 290 }}>
              <ResponsiveContainer>
                <AreaChart data={d.feeTrend}>
                  <defs><linearGradient id="g1" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#6366f1" stopOpacity={0.35} /><stop offset="100%" stopColor="#6366f1" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 12, fill: 'var(--text-3)' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={inrShort} tick={{ fontSize: 12, fill: 'var(--text-3)' }} axisLine={false} tickLine={false} width={70} />
                  <Tooltip formatter={(v) => inr(v)} {...tip} />
                  <Area type="monotone" dataKey="amount" name="Collected" stroke="#6366f1" strokeWidth={2.5} fill="url(#g1)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
        {d.recentPayments && (
          <div className="card">
            <div className="card-head"><h3>Recent Payments</h3></div>
            <div className="card-body" style={{ paddingTop: 4 }}>
              {d.recentPayments.map((p) => (
                <div key={p.receipt_no + p.fee_type} className="list-item"><Avatar name={p.student_name} size="sm" /><div className="grow"><div className="bold small">{p.student_name}</div><div className="tiny faint">{p.fee_type} · {p.payment_mode}</div></div><b className="small" style={{ color: 'var(--success)' }}>{inr(p.amount)}</b></div>
              ))}
            </div>
          </div>
        )}
      </div>

      {role === 'admin' && (
        <div className="grid g2 mt">
          {on('attendance') && <div className="card">
            <div className="card-head"><h3>Attendance — last 3 weeks</h3></div>
            <div className="card-body" style={{ height: 260 }}>
              <ResponsiveContainer>
                <AreaChart data={d.attTrend.map((x) => ({ ...x, label: fmtDate(x.att_date).slice(0, 6) }))}>
                  <defs><linearGradient id="g2" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#10b981" stopOpacity={0.3} /><stop offset="100%" stopColor="#10b981" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-3)' }} axisLine={false} tickLine={false} />
                  <YAxis domain={[60, 100]} tick={{ fontSize: 11, fill: 'var(--text-3)' }} axisLine={false} tickLine={false} width={36} unit="%" />
                  <Tooltip {...tip} />
                  <Area dataKey="percentage" name="Attendance %" stroke="#10b981" strokeWidth={2.5} fill="url(#g2)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>}
          <div className="card">
            <div className="card-head"><h3>Class Strength</h3></div>
            <div className="card-body" style={{ height: 260 }}>
              <ResponsiveContainer>
                <BarChart data={d.classStrength}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                  <XAxis dataKey="name" tick={{ fontSize: 11, fill: 'var(--text-3)' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--text-3)' }} axisLine={false} tickLine={false} width={28} allowDecimals={false} />
                  <Tooltip {...tip} cursor={{ fill: 'var(--bg-soft)' }} /><Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="boys" name="Boys" stackId="a" fill="#6366f1" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="girls" name="Girls" stackId="a" fill="#06b6d4" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      <div className="grid g2 mt">
        {role === 'admin' && (
          <div className="card">
            <div className="card-head"><h3 className="row"><Mail size={16} /> Latest Inquiries</h3><Link to="/app/inquiries" className="small">All →</Link></div>
            <table className="table"><tbody>
              {d.recentInquiries.map((i) => <tr key={i.id}><td><div className="bold small">{i.name}</div><div className="tiny faint">{i.inquiry_type} · {i.course_name || 'General'}</div></td><td className="small muted">{timeAgo(i.created_at)}</td><td><Badge>{i.status}</Badge></td></tr>)}
            </tbody></table>
          </div>
        )}
        {d.overdueList && (
          <div className="card">
            <div className="card-head"><h3>Overdue Books</h3></div>
            <table className="table"><tbody>{d.overdueList.map((i) => <tr key={i.id}><td><div className="bold small">{i.title}</div><div className="tiny faint">{i.borrower_name}</div></td><td className="small">Due {fmtDate(i.due_date)}</td><td className="num" style={{ color: 'var(--danger)' }}>{inr(i.current_fine)}</td></tr>)}</tbody></table>
          </div>
        )}
        {on('calendar') && <Upcoming list={d.upcoming} />}
        {on('communication') && <Notices list={d.notices} />}
      </div>
    </>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const { data, loading } = useFetch('/dashboard');
  if (loading || !data) return <Loading />;
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return (
    <>
      {!['student', 'parent'].includes(user.role) && (
        <div className="page-head">
          <div><div className="crumbs">{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div><h1>{greet}, {user.name.split(' ')[0]} 👋</h1><p>Here's what's happening at your school today.</p></div>
        </div>
      )}
      {data.closedToday && <div className="notice warn mb"><CalendarRange size={16} /> <span><b>School is closed today:</b> {data.closedToday}</span></div>}
      {['student', 'parent'].includes(user.role) ? <StudentDash d={data} /> : user.role === 'teacher' ? <TeacherDash d={data} /> : <AdminDash d={data} role={user.role} />}
    </>
  );
}

