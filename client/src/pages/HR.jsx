import { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, PieChart, Pie, Cell, Legend } from 'recharts';
import { KeyRound, Save, CheckCheck, Printer, Calculator, IndianRupee, Users, CalendarCheck, Banknote } from 'lucide-react';
import { api, fmtDate, inr, inrShort, today } from '../lib/api';
import { useAuth } from '../lib/auth';
import { CrudTable } from '../lib/CrudPage';
import { DataTable } from '../lib/DataTable';
import { FormFields } from '../lib/Form';
import { Badge, Loading, Modal, PageHeader, Stat, toast, useFetch, confirmDialog, Avatar, Empty } from '../lib/ui';
import { Payslip } from '../components/Printables';

const COLORS = ['#6366f1', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b', '#0ea5e9', '#84cc16', '#f97316'];
const tip = { contentStyle: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12.5 } };
const STATUSES = ['Present', 'Absent', 'On Leave', 'Attending Course', 'Half Day'];

export function Staff() {
  const { can } = useAuth();
  const [acct, setAcct] = useState(null);
  const [creds, setCreds] = useState(null);
  const [rk, setRk] = useState(0);
  const create = async () => { try { setCreds(await api.post(`/hr/staff/${acct.id}/account`, acct.form)); setAcct(null); setRk((k) => k + 1); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Faculty & Staff" subtitle="Faculty and guest faculty details with profile, mobility and development information." />
      <CrudTable resource="staff" module="hr" title="Staff Member" formSize="lg" reloadKey={rk}
        filters={[{ name: 'staff_type', label: 'Type', options: ['Permanent', 'Guest', 'Contract'] }, { name: 'status', label: 'Status', options: ['Active', 'Inactive', 'On Leave'] }]}
        columns={[{ label: 'Staff', key: 'full_name', render: (r) => <div className="row"><Avatar name={r.full_name} size="sm" /><div><b>{r.full_name}</b><div className="tiny faint">{r.email}</div></div></div> }, { label: 'Staff No', key: 'staff_no', render: (r) => <span className="mono">{r.staff_no}</span> }, { label: 'IC No', key: 'ic_number' },
          { label: 'Designation', key: 'designation', render: (r) => <>{r.designation}<div className="tiny faint">{r.department}</div></> }, { label: 'Type', key: 'staff_type', render: (r) => <Badge color={r.staff_type === 'Guest' ? 'amber' : 'purple'} plain>{r.staff_type}</Badge> },
          { label: 'Qualification', key: 'qualification', render: (r) => <>{r.qualification}<div className="tiny faint">{r.university}</div></> }, { label: 'Service', key: 'years_of_service', render: (r) => `${r.years_of_service} yrs` }, { label: 'Salary', key: 'basic_salary', num: true, render: (r) => inr(+r.basic_salary + +r.allowances) },
          { label: 'Login', key: 'username', render: (r) => r.username ? <Badge color="green" plain>{r.username}</Badge> : <span className="faint">—</span> }, { label: 'Status', key: 'status', render: (r) => <Badge>{r.status}</Badge> }]}
        fields={[{ name: 'first_name', label: 'First name', required: true }, { name: 'last_name', label: 'Last name' }, { name: 'staff_no', label: 'Staff no (auto)' }, { name: 'ic_number', label: 'IC number' }, { name: 'email', label: 'Email' }, { name: 'phone', label: 'Phone' },
          { name: 'gender', label: 'Gender', type: 'select', options: ['M', 'F'] }, { name: 'dob', label: 'Date of birth', type: 'date' }, { name: 'designation', label: 'Designation' }, { name: 'department', label: 'Department' },
          { name: 'staff_type', label: 'Type', type: 'select', options: ['Permanent', 'Guest', 'Contract'] }, { name: 'status', label: 'Status', type: 'select', options: ['Active', 'Inactive', 'On Leave'] },
          { name: 'qualification', label: 'Qualification level' }, { name: 'university', label: 'Institute / University' }, { name: 'years_of_service', label: 'Years of service', type: 'number' }, { name: 'joining_date', label: 'Joining date (new appointment)', type: 'date' },
          { name: 'basic_salary', label: 'Basic salary', type: 'number' }, { name: 'allowances', label: 'Allowances', type: 'number' }, { name: 'bank_account', label: 'Bank account' }, { name: 'address', label: 'Address', type: 'textarea' }]}
        initial={{ staff_type: 'Permanent', status: 'Active', joining_date: today(), years_of_service: 0 }}
        rowActions={(r) => can('hr', true) && <button className="btn btn-xs" title="Create / reset login" onClick={() => setAcct({ ...r, form: { role: r.user_role || 'teacher', username: r.username || r.staff_no.toLowerCase() } })}><KeyRound size={13} /></button>} />
      <Modal open={!!acct} onClose={() => setAcct(null)} title={acct?.username ? 'Reset login' : 'Create login'} size="sm" footer={<><button className="btn" onClick={() => setAcct(null)}>Cancel</button><button className="btn btn-primary" onClick={create}>Save</button></>}>
        {acct && <FormFields values={acct.form} setValues={(fn) => setAcct((a) => ({ ...a, form: typeof fn === 'function' ? fn(a.form) : fn }))} fields={[{ name: 'username', label: 'Username', full: true }, { name: 'role', label: 'Role', type: 'select', options: ['teacher', 'accountant', 'librarian', 'admin'] }, { name: 'password', label: 'Password (auto if blank)' }]} />}
      </Modal>
      <Modal open={!!creds} onClose={() => setCreds(null)} title="Login credentials" size="sm">{creds && <div className="mono">Username: <b>{creds.username}</b><br />Password: <b>{creds.password}</b></div>}</Modal>
    </>
  );
}

export function StaffAttendance() {
  const { can } = useAuth();
  const [date, setDate] = useState(today());
  const [rows, setRows] = useState(null);
  const [view, setView] = useState('sheet');
  useEffect(() => { api.get('/hr/attendance/sheet', { date }).then(setRows); }, [date]);
  const save = async () => { try { await api.post('/hr/attendance/bulk', { date, records: rows }); toast.success('Staff attendance saved'); } catch (e) { toast.error(e); } };
  const upd = (i, k, v) => { const x = [...rows]; x[i] = { ...x[i], [k]: v }; setRows(x); };
  return (
    <>
      <PageHeader title="Staff Attendance & Mobility" subtitle="Daily attendance with time in / out and mobility (on leave, attending courses).">
        <button className={`btn ${view === 'sheet' ? 'btn-primary' : ''}`} onClick={() => setView('sheet')}>Daily Sheet</button><button className={`btn ${view === 'log' ? 'btn-primary' : ''}`} onClick={() => setView('log')}>Records</button>
      </PageHeader>
      {view === 'sheet' ? (
        <div className="card">
          <div className="table-tools"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
            {can('hr', true) && <button className="btn btn-sm btn-success" onClick={() => setRows(rows.map((r) => ({ ...r, status: r.status || 'Present', time_in: r.time_in || '07:45', time_out: r.time_out || '14:30' })))}><CheckCheck size={15} /> All present</button>}
            <div className="grow" />{can('hr', true) && <button className="btn btn-primary btn-sm" onClick={save}><Save size={15} /> Save</button>}</div>
          {!rows ? <Loading /> : (
            <div className="table-wrap"><table className="table"><thead><tr><th>Staff</th><th>Status</th><th>Time in</th><th>Time out</th><th>Remarks</th></tr></thead>
              <tbody>{rows.map((r, i) => <tr key={r.staff_id}><td><b>{r.staff_name}</b><div className="tiny faint">{r.staff_no} · {r.designation}</div></td>
                <td><select className="input input-sm" value={r.status || ''} onChange={(e) => upd(i, 'status', e.target.value)}><option value="">—</option>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></td>
                <td><input type="time" className="input input-sm" value={r.time_in?.slice(0, 5) || ''} onChange={(e) => upd(i, 'time_in', e.target.value)} /></td>
                <td><input type="time" className="input input-sm" value={r.time_out?.slice(0, 5) || ''} onChange={(e) => upd(i, 'time_out', e.target.value)} /></td>
                <td><input className="input input-sm" value={r.remarks || ''} onChange={(e) => upd(i, 'remarks', e.target.value)} /></td></tr>)}</tbody></table></div>
          )}
        </div>
      ) : (
        <CrudTable resource="staff_attendance" module="hr" title="Attendance" canCreate={false}
          filters={[{ name: 'staff_id', label: 'Staff', type: 'lookup', lookup: 'staff' }, { name: 'status', label: 'Status', options: STATUSES }, { name: 'from', label: 'From', type: 'date' }, { name: 'to', label: 'To', type: 'date' }]}
          columns={[{ label: 'Date', key: 'att_date', render: (r) => fmtDate(r.att_date) }, { label: 'Staff', key: 'staff_name', render: (r) => <><b>{r.staff_name}</b><div className="tiny faint">{r.staff_no}</div></> }, { label: 'Status', key: 'status', render: (r) => <Badge>{r.status}</Badge> }, { label: 'In', key: 'time_in' }, { label: 'Out', key: 'time_out' }, { label: 'Remarks', key: 'remarks' }]}
          fields={[{ name: 'status', label: 'Status', type: 'select', options: STATUSES }, { name: 'time_in', label: 'Time in', type: 'time' }, { name: 'time_out', label: 'Time out', type: 'time' }, { name: 'remarks', label: 'Remarks' }]} />
      )}
    </>
  );
}

export function Leaves() {
  const { can } = useAuth();
  const [rk, setRk] = useState(0);
  const decide = async (r, status) => { try { await api.put(`/hr/leaves/${r.id}/decision`, { status }); toast.success('Leave ' + status); setRk((k) => k + 1); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Leave Tracking" subtitle="Type of leave, number of days, start and end date with approval workflow." />
      <CrudTable resource="leaves" module="hr" title="Leave" reloadKey={rk}
        filters={[{ name: 'status', label: 'Status', options: ['Pending', 'Approved', 'Rejected'] }, { name: 'leave_type', label: 'Type', options: ['Casual', 'Sick', 'Earned', 'Maternity', 'Unpaid', 'Duty'] }, { name: 'staff_id', label: 'Staff', type: 'lookup', lookup: 'staff' }]}
        columns={[{ label: 'Staff', key: 'staff_name', render: (r) => <><b>{r.staff_name}</b><div className="tiny faint">{r.staff_no} · {r.department}</div></> }, { label: 'Type', key: 'leave_type', render: (r) => <Badge color="purple" plain>{r.leave_type}</Badge> }, { label: 'From', key: 'start_date', render: (r) => fmtDate(r.start_date) }, { label: 'To', key: 'end_date', render: (r) => fmtDate(r.end_date) }, { label: 'Days', key: 'days', num: true }, { label: 'Reason', key: 'reason' }, { label: 'Status', key: 'status', render: (r) => <Badge>{r.status}</Badge> }, { label: 'By', key: 'approved_by_name' }]}
        fields={[{ name: 'staff_id', label: 'Staff', type: 'lookup', lookup: 'staff', required: true, full: true, showIf: (v) => !v.id }, { name: 'leave_type', label: 'Leave type', type: 'select', options: ['Casual', 'Sick', 'Earned', 'Maternity', 'Unpaid', 'Duty'], required: true }, { name: 'start_date', label: 'Start date', type: 'date', required: true }, { name: 'end_date', label: 'End date', type: 'date', required: true }, { name: 'reason', label: 'Reason', type: 'textarea' }]}
        initial={{ leave_type: 'Casual', start_date: today(), end_date: today() }} canEditRow={(r) => r.status === 'Pending'} canDeleteRow={(r) => r.status !== 'Approved'}
        rowActions={(r) => can('hr', true) && r.status === 'Pending' && <><button className="btn btn-xs btn-success" onClick={() => decide(r, 'Approved')}>Approve</button><button className="btn btn-xs" onClick={() => decide(r, 'Rejected')}>Reject</button></>} />
    </>
  );
}

export const Development = () => (
  <>
    <PageHeader title="Faculty Development" subtitle="Qualification upgrades, skill development, courses and further study records." />
    <CrudTable resource="staff_development" module="hr" title="Development Record"
      filters={[{ name: 'staff_id', label: 'Staff', type: 'lookup', lookup: 'staff' }, { name: 'dev_type', label: 'Type', options: ['Skill Development', 'Course', 'Further Study', 'Workshop'] }]}
      columns={[{ label: 'Staff', key: 'staff_name', render: (r) => <><b>{r.staff_name}</b><div className="tiny faint">{r.staff_no}</div></> }, { label: 'Type', key: 'dev_type', render: (r) => <Badge color="blue" plain>{r.dev_type}</Badge> }, { label: 'Title', key: 'title' }, { label: 'Institute', key: 'institute' }, { label: 'Period', render: (r) => `${fmtDate(r.start_date)} – ${fmtDate(r.end_date)}` }, { label: 'Status', key: 'status', render: (r) => <Badge>{r.status}</Badge> }]}
      fields={[{ name: 'staff_id', label: 'Staff', type: 'lookup', lookup: 'staff', required: true, full: true }, { name: 'dev_type', label: 'Type', type: 'select', options: ['Skill Development', 'Course', 'Further Study', 'Workshop'] }, { name: 'title', label: 'Title', required: true }, { name: 'institute', label: 'Institute / University' }, { name: 'status', label: 'Status', type: 'select', options: ['Completed', 'In Progress', 'Planned'] }, { name: 'start_date', label: 'Start', type: 'date' }, { name: 'end_date', label: 'End', type: 'date' }, { name: 'notes', label: 'Notes', type: 'textarea' }]}
      initial={{ dev_type: 'Workshop', status: 'Completed' }} />
  </>
);

export const Advances = () => (
  <>
    <PageHeader title="Salary Advances" subtitle="Advances are recovered automatically from payroll (max 25% of gross per month)." />
    <CrudTable resource="salary_advances" module="hr" title="Advance"
      filters={[{ name: 'status', label: 'Status', options: ['Open', 'Recovered'] }]}
      columns={[{ label: 'Date', key: 'advance_date', render: (r) => fmtDate(r.advance_date) }, { label: 'Staff', key: 'staff_name', render: (r) => <><b>{r.staff_name}</b><div className="tiny faint">{r.staff_no}</div></> }, { label: 'Reason', key: 'reason' }, { label: 'Amount', key: 'amount', num: true, render: (r) => inr(r.amount) }, { label: 'Recovered', key: 'recovered', num: true, render: (r) => inr(r.recovered) }, { label: 'Outstanding', key: 'outstanding', num: true, render: (r) => <b>{inr(r.outstanding)}</b> }, { label: 'Status', key: 'status', render: (r) => <Badge>{r.status}</Badge> }]}
      fields={[{ name: 'staff_id', label: 'Staff', type: 'lookup', lookup: 'staff', required: true, full: true, showIf: (v) => !v.id }, { name: 'amount', label: 'Amount', type: 'number', required: true, min: 1 }, { name: 'advance_date', label: 'Date', type: 'date', max: today() }, { name: 'reason', label: 'Reason', type: 'textarea' }]}
      initial={{ advance_date: today() }} canDeleteRow={(r) => !+r.recovered} />
  </>
);

export function Payroll() {
  const { can } = useAuth();
  const [month, setMonth] = useState(today().slice(0, 7));
  const [rk, setRk] = useState(0);
  const [slip, setSlip] = useState(null);
  const generate = async () => {
    if (!(await confirmDialog(`Generate payroll for ${month}? Salary is calculated from basic + allowances minus unpaid leave / absent days and advance recovery.`, { danger: false, okText: 'Generate' }))) return;
    try { const r = await api.post('/hr/payroll/generate', { month }); toast.success(`${r.generated} payslips generated (${r.working_days} working days)`); setRk((k) => k + 1); } catch (e) { toast.error(e); }
  };
  const [payRow, setPayRow] = useState(null);
  const pay = (r) => setPayRow({ ...r, transfer_ref: 'NEFT' + Math.floor(Math.random() * 900000 + 100000), paid_date: today() });
  const confirmPay = async () => {
    try { await api.post(`/hr/payroll/${payRow.id}/pay`, { transfer_ref: payRow.transfer_ref, paid_date: payRow.paid_date }); toast.success('Salary marked as transferred'); setPayRow(null); setRk((k) => k + 1); } catch (e) { toast.error(e); }
  };
  return (
    <>
      <PageHeader title="Payroll" subtitle="New appointments, salary transfer records, attendance-based salary calculation and advance salary.">
        <input type="month" className="input" style={{ width: 170 }} value={month} onChange={(e) => setMonth(e.target.value)} />
        {can('hr', true) && <button className="btn btn-primary" onClick={generate}><Calculator size={16} /> Generate Payroll</button>}
      </PageHeader>
      <CrudTable resource="payroll" module="hr" title="Payslip" canCreate={false} reloadKey={rk} baseParams={{ pay_month: month }} limit={50}
        filters={[{ name: 'status', label: 'Status', options: ['Generated', 'Paid'] }]}
        columns={[{ label: 'Staff', key: 'staff_name', render: (r) => <><b>{r.staff_name}</b><div className="tiny faint">{r.staff_no} · {r.designation}</div></> }, { label: 'Days', render: (r) => <span className="small">{r.present_days}/{r.working_days}{r.unpaid_leave_days > 0 && <div className="tiny" style={{ color: 'var(--danger)' }}>LOP {r.unpaid_leave_days}</div>}</span> },
          { label: 'Gross', num: true, render: (r) => inr(+r.basic + +r.allowances + +(r.bonus || 0)) }, { label: 'Leave ded.', num: true, render: (r) => inr(r.leave_deduction) }, { label: 'Advance', num: true, render: (r) => inr(r.advance_deduction) }, { label: 'Net', key: 'net_salary', num: true, render: (r) => <b>{inr(r.net_salary)}</b> },
          { label: 'Status', key: 'status', render: (r) => <><Badge>{r.status}</Badge>{r.transfer_ref && <div className="tiny faint">{r.transfer_ref}</div>}</> }]}
        fields={[{ name: 'bonus', label: 'Bonus', type: 'number' }, { name: 'other_deduction', label: 'Other deduction', type: 'number' }]}
        canEditRow={(r) => r.status !== 'Paid'} canDeleteRow={(r) => r.status !== 'Paid'}
        rowActions={(r) => <><button className="btn btn-xs" onClick={() => setSlip(r.id)}><Printer size={12} /> Slip</button>{can('hr', true) && r.status !== 'Paid' && <button className="btn btn-xs btn-success" onClick={() => pay(r)}>Pay</button>}</>} />
      <Modal open={!!slip} onClose={() => setSlip(null)} title="Salary slip" size="lg" printable>{slip && <Payslip id={slip} />}</Modal>
      <Modal open={!!payRow} onClose={() => setPayRow(null)} title="Salary transfer" size="sm" footer={<><button className="btn" onClick={() => setPayRow(null)}>Cancel</button><button className="btn btn-success" onClick={confirmPay}>Confirm {payRow && inr(payRow.net_salary)}</button></>}>
        {payRow && <><p className="small muted" style={{ marginTop: 0 }}>{payRow.staff_name} · A/c {payRow.bank_account || '—'}. This records the transfer made by the admin (not linked to any bank).</p>
          <FormFields values={payRow} setValues={setPayRow} fields={[{ name: 'transfer_ref', label: 'Transfer reference (NEFT/UTR)' }, { name: 'paid_date', label: 'Paid on', type: 'date' }]} /></>}
      </Modal>
    </>
  );
}

export function HRReports() {
  const [month, setMonth] = useState(today().slice(0, 7));
  const { data, loading } = useFetch('/hr/reports', { month });
  if (loading || !data) return <Loading />;
  return (
    <>
      <PageHeader title="HR Reports" subtitle="Staff strength, attendance, leave and payroll summaries."><input type="month" className="input" style={{ width: 170 }} value={month} onChange={(e) => setMonth(e.target.value)} /><button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button></PageHeader>
      <div className="print-area grid">
        <div className="grid g4">
          <Stat icon={Users} label="Active staff" value={data.byDept.reduce((a, d) => a + d.count, 0)} hint={data.byType.map((t) => `${t.count} ${t.staff_type}`).join(' · ')} />
          <Stat icon={IndianRupee} label="Monthly salary cost" value={inrShort(data.byDept.reduce((a, d) => a + d.monthly_cost, 0))} tone="success" />
          <Stat icon={CalendarCheck} label="Leaves pending" value={data.leaves.filter((l) => l.status === 'Pending').reduce((a, l) => a + l.count, 0)} tone="warning" />
          <Stat icon={Banknote} label="Last payroll" value={data.payroll[0] ? inrShort(data.payroll[0].net) : '—'} hint={data.payroll[0]?.pay_month} tone="info" />
        </div>
        <div className="grid g2">
          <div className="card"><div className="card-head"><h3>Staff by department</h3></div><div className="card-body" style={{ height: 280 }}>
            <ResponsiveContainer><PieChart><Pie data={data.byDept} dataKey="count" nameKey="department" outerRadius={100} innerRadius={50}>{data.byDept.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip {...tip} /><Legend wrapperStyle={{ fontSize: 11 }} /></PieChart></ResponsiveContainer></div></div>
          <div className="card"><div className="card-head"><h3>Payroll history</h3></div><div className="card-body" style={{ height: 280 }}>
            <ResponsiveContainer><BarChart data={[...data.payroll].reverse()}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} /><XAxis dataKey="pay_month" tick={{ fontSize: 11 }} /><YAxis tickFormatter={inrShort} width={60} tick={{ fontSize: 11 }} /><Tooltip formatter={(v) => inr(v)} {...tip} /><Bar dataKey="net" name="Net salary" fill="#6366f1" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></div>
        </div>
        <DataTable rows={data.attendance} columns={[{ label: 'Staff', render: (r) => <><b>{r.staff_name}</b><div className="tiny faint">{r.staff_no} · {r.department}</div></> }, { label: 'Present', key: 'present', num: true }, { label: 'Absent', key: 'absent', num: true }, { label: 'On leave', key: 'on_leave', num: true }, { label: 'Courses', key: 'on_course', num: true }, { label: 'Half day', key: 'half_day', num: true }]} />
        <div className="card"><div className="card-head"><h3>Leave summary</h3></div><table className="table"><thead><tr><th>Type</th><th>Status</th><th className="num">Requests</th><th className="num">Days</th></tr></thead><tbody>{data.leaves.map((l, i) => <tr key={i}><td>{l.leave_type}</td><td><Badge>{l.status}</Badge></td><td className="num">{l.count}</td><td className="num">{l.days}</td></tr>)}</tbody></table></div>
      </div>
    </>
  );
}

export { Empty };
