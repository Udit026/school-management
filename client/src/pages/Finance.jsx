import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { Wallet, Receipt, TriangleAlert, Undo2, IndianRupee, Printer, Landmark, TrendingUp, TrendingDown, Building2, Wrench, ShieldCheck, PiggyBank, FilePlus2 } from 'lucide-react';
import { api, fmtDate, inr, inrShort, today, classLabel } from '../lib/api';
import { useAuth } from '../lib/auth';
import { CrudTable, CrudPage } from '../lib/CrudPage';
import { DataTable, exportCSV } from '../lib/DataTable';
import { LookupSelect, FormFields } from '../lib/Form';
import { Badge, Empty, Loading, Modal, PageHeader, Stat, Tabs, toast, useFetch, Avatar } from '../lib/ui';
import { FeeReceipt, PaymentSlip } from '../components/Printables';

const COLORS = ['#6366f1', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b'];
const tip = { contentStyle: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12.5 } };
const MODES = ['Cash', 'UPI', 'Card', 'Cheque', 'Bank Transfer', 'Online'];

/* ======================= COLLECT FEES ======================= */
export function CollectFees() {
  const [sp] = useSearchParams();
  const [sid, setSid] = useState(sp.get('student') || '');
  const [d, setD] = useState(null);
  const [alloc, setAlloc] = useState({});
  const [pay, setPay] = useState({ payment_mode: 'Cash', fine: 0, discount: 0, payment_date: today() });
  const [receipt, setReceipt] = useState(null);
  const [slip, setSlip] = useState(false);
  const [refund, setRefund] = useState(null);
  const [fineTouched, setFineTouched] = useState(false);
  const load = () => { if (!sid) { setD(null); return; } api.get('/fees/student/' + sid).then((x) => { setD(x); setAlloc({}); setFineTouched(false); }).catch(toast.error); };
  useEffect(load, [sid]);
  const pending = d ? d.invoices.filter((i) => ['Unpaid', 'Partial'].includes(i.status)) : [];
  const total = Object.values(alloc).reduce((a, v) => a + (+v || 0), 0);
  // late fee of the selected invoices (school's rule, Fees → Late Fee Rule); the counter can still change it
  const lateFee = pending.filter((i) => alloc[i.id] != null).reduce((a, i) => a + (+i.late_fee || 0), 0);
  useEffect(() => { if (!fineTouched) setPay((p) => ({ ...p, fine: Math.round(lateFee * 100) / 100 })); }, [lateFee, fineTouched]);
  const selectAll = () => setAlloc(Object.fromEntries(pending.map((i) => [i.id, i.balance])));
  const collect = async () => {
    if ((+pay.fine || 0) < 0 || (+pay.discount || 0) < 0) return toast.error('Fine and discount cannot be negative');
    if (Object.values(alloc).some((v) => +v < 0)) return toast.error('Amounts cannot be negative');
    if ((+pay.discount || 0) > total + (+pay.fine || 0)) return toast.error('Discount cannot be more than the amount being paid');
    try {
      const r = await api.post('/fees/collect', { student_id: sid, allocations: Object.entries(alloc).map(([invoice_id, amount]) => ({ invoice_id, amount })), ...pay });
      toast.success('Payment recorded · ' + r.receipt_no); setReceipt(r.receipt_no); load();
    } catch (e) { toast.error(e); }
  };
  const doRefund = async () => { try { const r = await api.post('/fees/refund', refund); toast.success('Refund processed'); setRefund(null); setReceipt(r.receipt_no); load(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Collect Fees" subtitle="Search a student, select dues and collect payment. A printable receipt is generated instantly." />
      <div className="card card-pad mb"><div className="field" style={{ maxWidth: 520 }}><label>Student</label><LookupSelect lookup="students" value={sid} onChange={setSid} placeholder="Search by name or admission no…" /></div></div>
      {!d ? <div className="card"><Empty text="Select a student to view dues" icon={Wallet} /></div> : (
        <div className="grid g-2-1">
          <div className="grid">
            <div className="card card-pad row wrap" style={{ gap: 16 }}>
              <Avatar name={d.student.first_name + ' ' + d.student.last_name} src={d.student.photo_url} size="lg" />
              <div className="grow"><h2>{d.student.first_name} {d.student.last_name}</h2><div className="muted">{classLabel(d.student.course_name, d.student.section)} · {d.student.admission_no}{d.student.status !== 'Active' && <> · <Badge>{d.student.status}</Badge></>}</div><div className="small faint">Father: {d.student.father_name} · {d.student.father_phone}</div>
                {d.student.concessions?.some((c) => c.is_active) && <div className="small mt">{d.student.concessions.filter((c) => c.is_active).map((c) => <Badge key={c.id} color="green" plain>{c.category}: {c.kind === 'Percent' ? `${c.value}%` : inr(c.value)} off {c.fee_type || 'all fees'}</Badge>)}</div>}</div>
              <div className="right"><div className="small muted">Total dues</div><div style={{ fontSize: 26, fontWeight: 800, color: d.dues.fees ? 'var(--danger)' : 'var(--success)' }}>{inr(d.dues.fees)}</div><button className="btn btn-xs" onClick={() => setSlip(true)}><Printer size={12} /> Payment slip</button></div>
            </div>
            <div className="card">
              <div className="card-head"><h3>Pending invoices ({pending.length})</h3>{pending.length > 0 && <button className="btn btn-sm" onClick={selectAll}>Select all</button>}</div>
              {!pending.length ? <Empty text="No pending dues 🎉" /> : (
                <table className="table"><thead><tr><th /><th>Description</th><th>Due</th><th className="num">Balance</th><th style={{ width: 140 }}>Pay now</th></tr></thead>
                  <tbody>{pending.map((i) => (
                    <tr key={i.id}><td><input type="checkbox" checked={alloc[i.id] != null} onChange={(e) => { const a = { ...alloc }; if (e.target.checked) a[i.id] = i.balance; else delete a[i.id]; setAlloc(a); }} /></td>
                      <td><b>{i.description}</b><div className="tiny faint">{i.invoice_no} {i.status === 'Partial' && `· paid ${inr(i.paid_amount)}`}{+i.concession > 0 && ` · concession ${inr(i.concession)}`}</div></td>
                      <td><span style={{ color: i.overdue ? 'var(--danger)' : undefined }}>{fmtDate(i.due_date)}</span>{i.overdue && <div><Badge>Overdue</Badge></div>}{+i.late_fee > 0 && <div className="tiny" style={{ color: 'var(--danger)' }}>late fee {inr(i.late_fee)}</div>}</td>
                      <td className="num bold">{inr(i.balance)}</td>
                      <td>{alloc[i.id] != null && <input type="number" className="input input-sm" max={i.balance} value={alloc[i.id]} onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value })} />}</td></tr>
                  ))}</tbody></table>
              )}
            </div>
            <div className="card">
              <div className="card-head"><h3>Payment history</h3></div>
              {!d.payments.length ? <Empty text="No payments yet" /> : (
                <table className="table"><thead><tr><th>Receipt</th><th>Date</th><th>Fee</th><th>Mode</th><th className="num">Amount</th><th /></tr></thead>
                  <tbody>{d.payments.map((p) => <tr key={p.id}><td className="mono">{p.receipt_no}</td><td>{fmtDate(p.payment_date)}</td><td>{p.fee_type} {p.is_refund && <Badge>Refunded</Badge>}</td><td>{p.payment_mode}</td><td className="num">{inr(p.amount)}</td><td className="right"><button className="btn btn-xs" onClick={() => setReceipt(p.receipt_no)}><Printer size={12} /></button></td></tr>)}</tbody></table>
              )}
            </div>
            {d.invoices.some((i) => i.refundable && i.paid_amount > 0 && i.status !== 'Refunded') && (
              <div className="card"><div className="card-head"><h3>Refundable deposits</h3></div>
                <table className="table"><tbody>{d.invoices.filter((i) => i.refundable && i.paid_amount > 0 && i.status !== 'Refunded').map((i) => <tr key={i.id}><td>{i.description}</td><td className="num">{inr(i.paid_amount)}</td><td className="right"><button className="btn btn-xs" onClick={() => setRefund({ invoice_id: i.id, amount: i.paid_amount, payment_mode: 'Bank Transfer', remarks: 'Refund' })}><Undo2 size={12} /> Refund</button></td></tr>)}</tbody></table></div>
            )}
          </div>
          <div>
            <div className="card card-pad" style={{ position: 'sticky', top: 84 }}>
              <h3 className="mb">Payment</h3>
              <div className="grid" style={{ gap: 12 }}>
                <div className="field"><label>Payment mode</label><div className="row wrap" style={{ gap: 6 }}>{MODES.map((m) => <button key={m} className={`chip-btn ${pay.payment_mode === m ? 'active' : ''}`} onClick={() => setPay({ ...pay, payment_mode: m })}>{m}</button>)}</div></div>
                {pay.payment_mode !== 'Cash' && <div className="field"><label>Reference / Txn / Cheque no</label><input className="input" value={pay.reference_no || ''} onChange={(e) => setPay({ ...pay, reference_no: e.target.value })} /></div>}
                <div className="form-grid"><div className="field"><label>Late fine{lateFee > 0 && !fineTouched ? ' (auto)' : ''}</label><input type="number" min={0} className="input" value={pay.fine} onChange={(e) => { setFineTouched(true); setPay({ ...pay, fine: e.target.value }); }} /></div><div className="field"><label>Discount</label><input type="number" min={0} className="input" value={pay.discount} onChange={(e) => setPay({ ...pay, discount: e.target.value })} /></div></div>
                <div className="field"><label>Date</label><input type="date" className="input" max={today()} value={pay.payment_date} onChange={(e) => setPay({ ...pay, payment_date: e.target.value })} /></div>
                <div className="field"><label>Remarks</label><input className="input" value={pay.remarks || ''} onChange={(e) => setPay({ ...pay, remarks: e.target.value })} /></div>
                <div className="divider" style={{ margin: '4px 0' }} />
                <div className="row between"><span className="muted">Fee amount</span><b>{inr(total)}</b></div>
                <div className="row between"><span className="muted">Fine − Discount</span><b>{inr((+pay.fine || 0) - (+pay.discount || 0))}</b></div>
                <div className="row between" style={{ fontSize: 18 }}><b>Total</b><b style={{ color: 'var(--primary)' }}>{inr(total + (+pay.fine || 0) - (+pay.discount || 0))}</b></div>
                <button className="btn btn-primary btn-lg" disabled={!total} onClick={collect}><Receipt size={18} /> Collect & Print Receipt</button>
              </div>
            </div>
          </div>
        </div>
      )}
      <Modal open={!!receipt} onClose={() => setReceipt(null)} title="Fee Receipt" size="lg" printable>{receipt && <FeeReceipt no={receipt} />}</Modal>
      <Modal open={slip} onClose={() => setSlip(false)} title="Payment Slip" size="lg" printable>{slip && d && <PaymentSlip s={{ ...d.student, invoices: d.invoices }} />}</Modal>
      <Modal open={!!refund} onClose={() => setRefund(null)} title="Refund deposit" size="sm" footer={<><button className="btn" onClick={() => setRefund(null)}>Cancel</button><button className="btn btn-danger" onClick={doRefund}>Refund</button></>}>
        {refund && <FormFields values={refund} setValues={setRefund} fields={[{ name: 'amount', label: 'Amount', type: 'number' }, { name: 'payment_mode', label: 'Mode', type: 'select', options: MODES }, { name: 'reference_no', label: 'Reference' }, { name: 'remarks', label: 'Remarks' }]} />}
      </Modal>
    </>
  );
}

export function FeeInvoices() {
  const { can, academicYear } = useAuth();
  const [gen, setGen] = useState(null);
  const [rk, setRk] = useState(0);
  const generate = async () => { try { const r = await api.post('/fees/generate', gen); toast.success(`${r.created} invoices created, ${r.skipped} skipped${r.concessions ? `, ${r.concessions} with concession` : ''}`); setGen(null); setRk((k) => k + 1); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Invoices / Dues" subtitle="All fee invoices raised to students.">{can('fees', true) && <button className="btn btn-primary" onClick={() => setGen({ due_date: today() })}><FilePlus2 size={16} /> Generate Invoices</button>}</PageHeader>
      <CrudTable resource="fee_invoices" module="fees" title="Invoice" reloadKey={rk} canDelete
        filters={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses' }, { name: 'section', label: 'Section', type: 'section' }, { name: 'status', label: 'Status', options: ['Unpaid', 'Partial', 'Paid', 'Refunded'] }, { name: 'fee_type', label: 'Fee type', type: 'lookup', lookup: 'fee_types' }, { name: 'overdue', label: 'Overdue', options: [{ value: 'true', label: 'Overdue only' }] }]}
        columns={[{ label: 'Invoice', key: 'invoice_no', render: (r) => <span className="mono">{r.invoice_no}</span> }, { label: 'Student', key: 'student_name', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.admission_no} · {classLabel(r.course_name, r.section)}</div></> }, { label: 'Description', key: 'description' }, { label: 'Due', key: 'due_date', render: (r) => fmtDate(r.due_date) },
          { label: 'Amount', key: 'amount', num: true, render: (r) => <>{inr(r.amount)}{+r.concession > 0 && <div className="tiny faint">−{inr(r.concession)} concession</div>}</> }, { label: 'Paid', key: 'paid_amount', num: true, render: (r) => inr(r.paid_amount) }, { label: 'Balance', key: 'balance', num: true, render: (r) => <b>{inr(r.status === 'Refunded' ? 0 : r.balance)}</b> }, { label: 'Status', key: 'status', render: (r) => <Badge>{r.overdue ? 'Overdue' : r.status}</Badge> }]}
        fields={[{ name: 'student_id', label: 'Student', type: 'lookup', lookup: 'students', required: true, full: true, showIf: (v) => !v.id }, { name: 'fee_type', label: 'Fee type', type: 'lookup', lookup: 'fee_types', required: true }, { name: 'description', label: 'Description', required: true }, { name: 'amount', label: 'Amount', type: 'number', required: true }, { name: 'due_date', label: 'Due date', type: 'date', required: true }, { name: 'academic_year', label: 'Academic year' }, { name: 'refundable', label: 'Refundable', type: 'checkbox' }]}
        initial={{ due_date: today(), academic_year: academicYear }} canEditRow={(r) => r.status === 'Unpaid' && !r.paid_amount} canDeleteRow={(r) => r.status === 'Unpaid' && !r.paid_amount}
        rowActions={(r) => can('fees', true) && ['Unpaid', 'Partial'].includes(r.status) && <a className="btn btn-xs btn-primary" href={`/app/fees/collect?student=${r.student_id}`}>Collect</a>} />
      <Modal open={!!gen} onClose={() => setGen(null)} title="Generate invoices" footer={<><button className="btn" onClick={() => setGen(null)}>Cancel</button><button className="btn btn-primary" onClick={generate}>Generate</button></>}>
        {gen && <><div className="notice info mb small">Creates an invoice for every active student in the class / section (or one student) using the class fee structure amount — or a custom amount. Monthly and quarterly fees get the month of the due date in their name (Tuition Fee - April 2026), so every month has its own invoice. Duplicates (same description in the same academic year) are skipped. Students' concessions are taken off automatically.</div>
          <FormFields values={gen} setValues={setGen} fields={[{ name: 'course_id', label: 'Class (blank = all classes)', type: 'lookup', lookup: 'courses' }, { name: 'section', label: 'Section (blank = all)', type: 'section', showIf: (v) => !!v.course_id }, { name: 'student_id', label: 'Or single student', type: 'lookup', lookup: 'students' }, { name: 'fee_type', label: 'Fee type', type: 'lookup', lookup: 'fee_types', required: true }, { name: 'description', label: 'Description (optional)', placeholder: 'automatic, e.g. Tuition Fee - January 2027' }, { name: 'amount', label: 'Custom amount (optional)', type: 'number' }, { name: 'due_date', label: 'Due date', type: 'date', required: true }]} /></>}
      </Modal>
    </>
  );
}

export function FeePayments() {
  const [receipt, setReceipt] = useState(null);
  return (
    <>
      <PageHeader title="Payments" subtitle="All fee collections and refunds." />
      <CrudTable resource="fee_payments" module="fees" title="Payment" canCreate={false} canDelete={false}
        filters={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses' }, { name: 'section', label: 'Section', type: 'section' }, { name: 'payment_mode', label: 'Mode', options: MODES }, { name: 'is_refund', label: 'Type', options: [{ value: 'false', label: 'Collections' }, { value: 'true', label: 'Refunds' }] }, { name: 'from', label: 'From', type: 'date' }, { name: 'to', label: 'To', type: 'date' }]}
        columns={[{ label: 'Receipt', key: 'receipt_no', render: (r) => <span className="mono">{r.receipt_no}</span> }, { label: 'Date', key: 'payment_date', render: (r) => fmtDate(r.payment_date) }, { label: 'Student', key: 'student_name', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.admission_no} · {classLabel(r.course_name, r.section)}</div></> }, { label: 'Particulars', key: 'invoice_desc', render: (r) => r.invoice_desc || r.fee_type },
          { label: 'Mode', key: 'payment_mode', render: (r) => <>{r.payment_mode}<div className="tiny faint">{r.reference_no}</div></> }, { label: 'Amount', key: 'amount', num: true, render: (r) => <b style={{ color: r.is_refund ? 'var(--danger)' : undefined }}>{r.is_refund ? '−' : ''}{inr(r.amount)}</b> }, { label: 'By', key: 'collected_by_name' }]}
        rowActions={(r) => <button className="btn btn-xs" onClick={() => setReceipt(r.receipt_no)}><Printer size={12} /> Receipt</button>} />
      <Modal open={!!receipt} onClose={() => setReceipt(null)} title="Receipt" size="lg" printable>{receipt && <FeeReceipt no={receipt} />}</Modal>
    </>
  );
}

export function FeeReports() {
  const [tab, setTab] = useState('summary');
  const [from, setFrom] = useState(today().slice(0, 4) + '-04-01');
  const [to, setTo] = useState(today());
  const [course, setCourse] = useState('');
  const s = useFetch(tab === 'summary' ? '/fees/reports/summary' : null, { from, to });
  const p = useFetch(tab === 'pending' ? '/fees/reports/pending' : null, { course_id: course });
  const dep = useFetch(tab === 'deposits' ? '/fees/reports/deposits' : null);
  return (
    <>
      <PageHeader title="Fee Reports" subtitle="Total collection, course-wise, pending, project fee, refundable, fixed fees, security deposits, mode of collection and summaries."><button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button></PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'summary', label: 'Collection Summary' }, { key: 'pending', label: 'Pending Fees' }, { key: 'deposits', label: 'Security Deposits & Refundable' }]} />
      <div className="print-area">
        {tab === 'summary' && <>
          <div className="filters mb no-print"><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="muted">to</span><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          {s.loading || !s.data ? <Loading /> : (
            <div className="grid">
              <div className="grid g4">
                <Stat icon={Wallet} label="Total collected" value={inrShort(s.data.totals.collected)} hint={`${s.data.totals.receipts} receipts`} tone="success" />
                <Stat icon={TriangleAlert} label="Pending" value={inrShort(s.data.pending.pending)} hint={`Overdue ${inrShort(s.data.pending.overdue)} · ${s.data.pending.students} students`} tone="danger" />
                <Stat icon={ShieldCheck} label="Security deposits held" value={inrShort(s.data.deposits.security_held)} hint={`Refundable ${inrShort(s.data.deposits.refundable_held)}`} tone="info" />
                <Stat icon={Undo2} label="Refunded" value={inr(s.data.totals.refunded)} hint={`Fines ${inr(s.data.totals.fines)} · Discounts ${inr(s.data.totals.discounts)}`} tone="warning" />
                <Stat icon={PiggyBank} label="Fixed (non-refundable) fees" value={inrShort(s.data.deposits.fixed_collected)} tone="primary" />
                <Stat icon={Receipt} label="Project / Lab fees" value={inrShort(s.data.deposits.project_collected)} hint={`of ${inrShort(s.data.deposits.project_billed)} billed`} tone="accent" />
              </div>
              <div className="grid g2">
                <div className="card"><div className="card-head"><h3>Monthly collection</h3></div><div className="card-body" style={{ height: 270 }}>
                  <ResponsiveContainer><BarChart data={s.data.monthly}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} /><XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tickFormatter={inrShort} tick={{ fontSize: 11 }} width={64} /><Tooltip formatter={(v) => inr(v)} {...tip} /><Bar dataKey="collected" name="Collected" fill="#6366f1" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></div>
                <div className="card"><div className="card-head"><h3>Mode of collection</h3></div><div className="card-body" style={{ height: 270 }}>
                  <ResponsiveContainer><PieChart><Pie data={s.data.byMode} dataKey="amount" nameKey="payment_mode" innerRadius={55} outerRadius={95} paddingAngle={2}>{s.data.byMode.map((_, i) => <Cell key={i} fill={COLORS[i]} />)}</Pie><Tooltip formatter={(v) => inr(v)} {...tip} /><Legend wrapperStyle={{ fontSize: 12 }} /></PieChart></ResponsiveContainer></div></div>
              </div>
              <div className="grid g2">
                <div className="card"><div className="card-head"><h3>Course-wise</h3><button className="btn btn-xs no-print" onClick={() => exportCSV('fees-course-wise', [{ label: 'Course', key: 'course_name' }, { label: 'Collected', key: 'collected' }, { label: 'Pending', key: 'pending' }, { label: 'Overdue', key: 'overdue' }], s.data.byCourse)}>CSV</button></div>
                  <table className="table"><thead><tr><th>Course</th><th className="num">Collected</th><th className="num">Pending</th><th className="num">Overdue</th></tr></thead><tbody>{s.data.byCourse.map((c) => <tr key={c.course_id}><td className="bold">{c.course_name}</td><td className="num">{inr(c.collected)}</td><td className="num">{inr(c.pending)}</td><td className="num" style={{ color: 'var(--danger)' }}>{inr(c.overdue)}</td></tr>)}</tbody>
                    <tfoot><tr><th>Total</th><th className="num">{inr(s.data.byCourse.reduce((a, c) => a + c.collected, 0))}</th><th className="num">{inr(s.data.byCourse.reduce((a, c) => a + c.pending, 0))}</th><th className="num">{inr(s.data.byCourse.reduce((a, c) => a + c.overdue, 0))}</th></tr></tfoot></table></div>
                <div className="card"><div className="card-head"><h3>Fee-type wise</h3></div>
                  <table className="table"><tbody>{s.data.byType.map((t) => <tr key={t.fee_type}><td>{t.fee_type}</td><td className="num bold">{inr(t.amount)}</td></tr>)}</tbody></table>
                  <div className="card-head" style={{ borderTop: '1px solid var(--border)' }}><h3>Mode-wise</h3></div>
                  <table className="table"><tbody>{s.data.byMode.map((t) => <tr key={t.payment_mode}><td>{t.payment_mode}</td><td className="num">{t.count} txns</td><td className="num bold">{inr(t.amount)}</td></tr>)}</tbody></table></div>
              </div>
            </div>
          )}
        </>}
        {tab === 'pending' && <>
          <div className="filters mb no-print"><div style={{ minWidth: 220 }}><LookupSelect lookup="courses" value={course} onChange={setCourse} placeholder="All classes" /></div>
            {p.data && <button className="btn btn-sm" onClick={() => exportCSV('pending-fees', [{ label: 'Admission', key: 'admission_no' }, { label: 'Student', key: 'student_name' }, { label: 'Class', key: 'course_name' }, { label: 'Father', key: 'father_name' }, { label: 'Phone', key: 'father_phone' }, { label: 'Pending', key: 'pending' }, { label: 'Overdue', key: 'overdue' }], p.data)}>Export CSV</button>}</div>
          <DataTable loading={p.loading} rows={p.data} rowKey="student_id" columns={[{ label: 'Student', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.admission_no}</div></> }, { label: 'Class', render: (r) => classLabel(r.course_name, r.section) }, { label: 'Parent', render: (r) => <>{r.father_name}<div className="tiny faint">{r.father_phone}</div></> }, { label: 'Invoices', key: 'invoices', num: true }, { label: 'Oldest due', render: (r) => fmtDate(r.oldest_due) }, { label: 'Overdue', num: true, render: (r) => <span style={{ color: 'var(--danger)' }}>{inr(r.overdue)}</span> }, { label: 'Pending', num: true, render: (r) => <b>{inr(r.pending)}</b> }]}
            actions={(r) => <a className="btn btn-xs btn-primary no-print" href={`/app/fees/collect?student=${r.student_id}`}>Collect</a>} />
        </>}
        {tab === 'deposits' && <DataTable loading={dep.loading} rows={dep.data} columns={[{ label: 'Student', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.admission_no} · {r.course_name}</div></> }, { label: 'Student status', render: (r) => <Badge>{r.student_status}</Badge> }, { label: 'Deposit', key: 'description' }, { label: 'Amount held', num: true, render: (r) => inr(r.paid_amount) }, { label: 'Status', render: (r) => <Badge>{r.status === 'Refunded' ? 'Refunded' : 'Held'}</Badge> }]} />}
      </div>
    </>
  );
}

/* ======================= FINANCIAL ACCOUNTING ======================= */
export function FinancePage() {
  const [tab, setTab] = useState('summary');
  const [from, setFrom] = useState(today().slice(0, 4) + '-04-01');
  const [to, setTo] = useState(today());
  const [src, setSrc] = useState('');
  const [type, setType] = useState('');
  const s = useFetch(tab === 'summary' ? '/finance/summary' : null, { from, to });
  const l = useFetch(tab === 'ledger' ? '/finance/ledger' : null, { from, to, source: src, type });
  return (
    <>
      <PageHeader title="Financial Accounting" subtitle="Reports on all financial transactions across fees, canteen, library, payroll, assets, inventory and journal entries."><button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button></PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'summary', label: 'Income & Expenditure' }, { key: 'ledger', label: 'Transactions Ledger' }, { key: 'journal', label: 'Journal Entries' }]} />
      {tab !== 'journal' && <div className="filters mb no-print"><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="muted">to</span><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
        {tab === 'ledger' && <><select className="input" value={type} onChange={(e) => setType(e.target.value)}><option value="">Income & Expense</option><option>Income</option><option>Expense</option></select>
          <select className="input" value={src} onChange={(e) => setSrc(e.target.value)}><option value="">All sources</option>{['Fees', 'Canteen', 'Library', 'Payroll', 'Inventory', 'Assets', 'Journal'].map((x) => <option key={x}>{x}</option>)}</select>
          {l.data && <button className="btn btn-sm" onClick={() => exportCSV('ledger', [{ label: 'Date', key: 'date' }, { label: 'Type', key: 'type' }, { label: 'Category', key: 'category' }, { label: 'Source', key: 'source' }, { label: 'Mode', key: 'mode' }, { label: 'Reference', key: 'reference' }, { label: 'Amount', key: 'amount' }], l.data)}>Export CSV</button>}</>}
      </div>}
      <div className="print-area">
        {tab === 'summary' && (s.loading || !s.data ? <Loading /> : (
          <div className="grid">
            <div className="grid g3">
              <Stat icon={TrendingUp} label="Total income" value={inrShort(s.data.totals.income)} tone="success" />
              <Stat icon={TrendingDown} label="Total expenditure" value={inrShort(s.data.totals.expense)} tone="danger" />
              <Stat icon={Landmark} label={s.data.totals.net >= 0 ? 'Surplus' : 'Deficit'} value={inrShort(s.data.totals.net)} tone={s.data.totals.net >= 0 ? 'primary' : 'warning'} />
            </div>
            <div className="card"><div className="card-head"><h3>Monthly income vs expense</h3></div><div className="card-body" style={{ height: 290 }}>
              <ResponsiveContainer><BarChart data={s.data.monthly}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} /><XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tickFormatter={inrShort} tick={{ fontSize: 11 }} width={64} /><Tooltip formatter={(v) => inr(v)} {...tip} /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="income" name="Income" fill="#10b981" radius={[6, 6, 0, 0]} /><Bar dataKey="expense" name="Expense" fill="#ef4444" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></div>
            <div className="grid g2">
              {['Income', 'Expense'].map((t) => (
                <div key={t} className="card"><div className="card-head"><h3>{t} by category</h3></div>
                  <table className="table"><tbody>{s.data.byCategory.filter((c) => c.type === t).map((c) => <tr key={c.category}><td>{c.category}<div className="tiny faint">{c.count} entries</div></td><td className="num bold">{inr(c.amount)}</td></tr>)}</tbody></table></div>
              ))}
            </div>
            <div className="card"><div className="card-head"><h3>By source module</h3></div>
              <table className="table"><thead><tr><th>Source</th><th className="num">Income</th><th className="num">Expense</th><th className="num">Net</th></tr></thead><tbody>{s.data.bySource.map((r) => <tr key={r.source}><td className="bold">{r.source}</td><td className="num">{inr(r.income)}</td><td className="num">{inr(r.expense)}</td><td className="num bold">{inr((r.income || 0) - (r.expense || 0))}</td></tr>)}</tbody></table></div>
          </div>
        ))}
        {tab === 'ledger' && <DataTable loading={l.loading} rows={l.data} rowKey="__i" columns={[{ label: 'Date', render: (r) => fmtDate(r.date) }, { label: 'Type', render: (r) => <Badge>{r.type}</Badge> }, { label: 'Category', key: 'category' }, { label: 'Source', render: (r) => <Badge color="gray" plain>{r.source}</Badge> }, { label: 'Mode', key: 'mode' }, { label: 'Reference', render: (r) => <span className="mono small">{r.reference}</span> }, { label: 'Amount', num: true, render: (r) => <b style={{ color: r.type === 'Income' ? 'var(--success)' : 'var(--danger)' }}>{inr(r.amount)}</b> }]} />}
        {tab === 'journal' && <CrudTable resource="journal_entries" module="finance" title="Journal Entry"
          filters={[{ name: 'entry_type', label: 'Type', options: ['Income', 'Expense'] }, { name: 'from', label: 'From', type: 'date' }, { name: 'to', label: 'To', type: 'date' }]}
          columns={[{ label: 'Date', key: 'entry_date', render: (r) => fmtDate(r.entry_date) }, { label: 'Type', key: 'entry_type', render: (r) => <Badge>{r.entry_type}</Badge> }, { label: 'Category', key: 'category' }, { label: 'Description', key: 'description' }, { label: 'Mode', key: 'payment_mode' }, { label: 'Ref', key: 'reference' }, { label: 'Amount', key: 'amount', num: true, render: (r) => <b>{inr(r.amount)}</b> }]}
          fields={[{ name: 'entry_date', label: 'Date', type: 'date', required: true }, { name: 'entry_type', label: 'Type', type: 'select', options: ['Income', 'Expense'], required: true }, { name: 'category', label: 'Category', required: true, placeholder: 'Electricity, Donation…' }, { name: 'amount', label: 'Amount', type: 'number', required: true }, { name: 'payment_mode', label: 'Mode', type: 'select', options: ['Cash', 'Bank Transfer', 'Cheque', 'UPI', 'Card'] }, { name: 'reference', label: 'Reference' }, { name: 'description', label: 'Description', type: 'textarea' }]}
          initial={{ entry_date: today(), entry_type: 'Expense', payment_mode: 'Bank Transfer' }} />}
      </div>
    </>
  );
}

/* ======================= ASSETS ======================= */
export function Assets() {
  const [tab, setTab] = useState('assets');
  const rep = useFetch(tab === 'reports' ? '/assets/report' : null);
  return (
    <>
      <PageHeader title="Assets Management" subtitle="Asset details, purchase price & current valuation, warranty/maintenance dates & costs, components, cost centers, ownership and maintenance history." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'assets', label: 'All Assets' }, { key: 'maintenance', label: 'Maintenance History' }, { key: 'components', label: 'Components & Attachments' }, { key: 'reports', label: 'Reports' }]} />
      {tab === 'assets' && <CrudTable resource="assets" module="assets" title="Asset" formSize="lg"
        filters={[{ name: 'category', label: 'Category', options: ['IT', 'Furniture', 'Lab Equipment', 'Vehicle', 'Electrical', 'Sports', 'Security', 'Building'] }, { name: 'status', label: 'Status', options: ['In Use', 'Under Repair', 'In Store', 'Disposed'] }]}
        columns={[{ label: 'Code', key: 'asset_code', render: (r) => <span className="mono">{r.asset_code}</span> }, { label: 'Asset', key: 'name', render: (r) => <><b>{r.name}</b><div className="tiny faint">{r.category} · {r.location}</div></> }, { label: 'Cost center / Owner', key: 'cost_center', render: (r) => <>{r.cost_center}<div className="tiny faint">{r.owner}</div></> },
          { label: 'Purchased', key: 'purchase_date', render: (r) => fmtDate(r.purchase_date) }, { label: 'Price', key: 'purchase_price', num: true, render: (r) => inr(r.purchase_price) }, { label: 'Current value', key: 'current_value', num: true, render: (r) => <b>{inr(r.current_value)}</b> },
          { label: 'Warranty', key: 'warranty_expiry', render: (r) => <span style={{ color: r.warranty_expired ? 'var(--danger)' : undefined }}>{fmtDate(r.warranty_expiry)}</span> }, { label: 'Next service', key: 'next_maintenance', render: (r) => <span style={{ color: r.next_maintenance && r.next_maintenance < today() ? 'var(--danger)' : undefined }}>{fmtDate(r.next_maintenance)}</span> },
          { label: 'Maint. cost', key: 'maintenance_cost', num: true, render: (r) => inr(r.maintenance_cost) }, { label: 'Status', key: 'status', render: (r) => <Badge>{r.status}</Badge> }]}
        fields={[{ name: 'name', label: 'Asset name', required: true }, { name: 'asset_code', label: 'Asset code (auto)' }, { name: 'category', label: 'Category', type: 'select', options: ['IT', 'Furniture', 'Lab Equipment', 'Vehicle', 'Electrical', 'Sports', 'Security', 'Building'] }, { name: 'status', label: 'Status', type: 'select', options: ['In Use', 'Under Repair', 'In Store', 'Disposed'] },
          { name: 'location', label: 'Location' }, { name: 'cost_center', label: 'Cost center' }, { name: 'owner', label: 'Owner / Custodian' }, { name: 'vendor', label: 'Vendor' }, { name: 'serial_no', label: 'Serial no' },
          { name: 'purchase_date', label: 'Purchase date', type: 'date' }, { name: 'purchase_price', label: 'Purchase price', type: 'number' }, { name: 'depreciation_rate', label: 'Depreciation % / year', type: 'number' }, { name: 'warranty_expiry', label: 'Warranty expiry', type: 'date' }, { name: 'next_maintenance', label: 'Next maintenance', type: 'date' }, { name: 'notes', label: 'Notes', type: 'textarea' }]}
        initial={{ status: 'In Use', depreciation_rate: 10, purchase_date: today() }} />}
      {tab === 'maintenance' && <CrudTable resource="asset_maintenance" module="assets" title="Maintenance Record"
        filters={[{ name: 'asset_id', label: 'Asset', type: 'lookup', lookup: 'assets' }, { name: 'maint_type', label: 'Type', options: ['Service', 'Repair', 'AMC', 'Inspection'] }]}
        columns={[{ label: 'Date', key: 'maint_date', render: (r) => fmtDate(r.maint_date) }, { label: 'Asset', key: 'asset_name', render: (r) => <><b>{r.asset_name}</b><div className="tiny faint">{r.asset_code}</div></> }, { label: 'Type', key: 'maint_type', render: (r) => <Badge color="blue" plain>{r.maint_type}</Badge> }, { label: 'Description', key: 'description' }, { label: 'Vendor', key: 'vendor' }, { label: 'Next due', key: 'next_due', render: (r) => fmtDate(r.next_due) }, { label: 'Cost', key: 'cost', num: true, render: (r) => <b>{inr(r.cost)}</b> }]}
        fields={[{ name: 'asset_id', label: 'Asset', type: 'lookup', lookup: 'assets', required: true, full: true }, { name: 'maint_date', label: 'Date', type: 'date', required: true }, { name: 'maint_type', label: 'Type', type: 'select', options: ['Service', 'Repair', 'AMC', 'Inspection'] }, { name: 'cost', label: 'Cost', type: 'number' }, { name: 'vendor', label: 'Vendor' }, { name: 'next_due', label: 'Next due', type: 'date' }, { name: 'description', label: 'Description', type: 'textarea' }]}
        initial={{ maint_date: today(), maint_type: 'Service' }} />}
      {tab === 'components' && <CrudTable resource="asset_components" module="assets" title="Component"
        filters={[{ name: 'asset_id', label: 'Asset', type: 'lookup', lookup: 'assets' }]}
        columns={[{ label: 'Asset', key: 'asset_name', render: (r) => <><b>{r.asset_name}</b><div className="tiny faint">{r.asset_code}</div></> }, { label: 'Component', key: 'name' }, { label: 'Serial', key: 'serial_no' }, { label: 'Notes', key: 'notes' }, { label: 'Cost', key: 'cost', num: true, render: (r) => inr(r.cost) }]}
        fields={[{ name: 'asset_id', label: 'Asset', type: 'lookup', lookup: 'assets', required: true, full: true }, { name: 'name', label: 'Component / Attachment', required: true }, { name: 'serial_no', label: 'Serial no' }, { name: 'cost', label: 'Cost', type: 'number' }, { name: 'notes', label: 'Notes', type: 'textarea' }]} />}
      {tab === 'reports' && (rep.loading || !rep.data ? <Loading /> : (
        <div className="grid">
          <div className="grid g4">
            <Stat icon={Building2} label="Assets" value={rep.data.totals.count} /><Stat icon={IndianRupee} label="Purchase value" value={inrShort(rep.data.totals.purchase_value)} tone="info" />
            <Stat icon={TrendingDown} label="Current valuation" value={inrShort(rep.data.totals.current_value)} tone="success" /><Stat icon={Wrench} label="Maintenance + components" value={inrShort(rep.data.totals.maintenance_cost + rep.data.totals.components_cost)} tone="warning" />
          </div>
          <div className="grid g2">
            <div className="card"><div className="card-head"><h3>Purchase vs current value by category</h3></div><div className="card-body" style={{ height: 280 }}>
              <ResponsiveContainer><BarChart data={rep.data.byCategory}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} /><XAxis dataKey="category" tick={{ fontSize: 11 }} /><YAxis tickFormatter={inrShort} tick={{ fontSize: 11 }} width={64} /><Tooltip formatter={(v) => inr(v)} {...tip} /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="purchase_value" name="Purchase" fill="#6366f1" radius={[6, 6, 0, 0]} /><Bar dataKey="current_value" name="Current" fill="#10b981" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></div>
            <div className="card"><div className="card-head"><h3>Cost center & ownership</h3></div>
              <table className="table"><thead><tr><th>Cost center</th><th>Owner</th><th className="num">Assets</th><th className="num">Value</th><th className="num">Maint.</th></tr></thead><tbody>{rep.data.byCostCenter.map((r, i) => <tr key={i}><td className="bold">{r.cost_center}</td><td>{r.owner}</td><td className="num">{r.count}</td><td className="num">{inr(r.purchase_value)}</td><td className="num">{inr(r.maintenance_cost)}</td></tr>)}</tbody></table></div>
          </div>
          <div className="card"><div className="card-head"><h3>Upcoming maintenance & warranty expiry</h3></div>
            {rep.data.upcoming.length ? <table className="table"><thead><tr><th>Asset</th><th>Location</th><th>Next maintenance</th><th>Warranty</th></tr></thead><tbody>{rep.data.upcoming.map((a) => <tr key={a.id}><td><b>{a.name}</b><div className="tiny faint">{a.asset_code}</div></td><td>{a.location}</td><td style={{ color: a.next_maintenance < today() ? 'var(--danger)' : undefined }}>{fmtDate(a.next_maintenance)}</td><td>{fmtDate(a.warranty_expiry)}</td></tr>)}</tbody></table> : <Empty text="Nothing due" />}</div>
        </div>
      ))}
    </>
  );
}


/* ======================= CONCESSIONS ======================= */
export function Concessions() {
  const { academicYear } = useAuth();
  return (
    <CrudPage heading="Fee Concessions" subtitle="Scholarship, sibling, staff-ward and other concessions. They are taken off the student's open invoices at once, and off every new invoice." resource="fee_concessions" module="fees" title="Concession"
      filters={[{ name: 'course_id', label: 'Class', type: 'lookup', lookup: 'courses' }, { name: 'category', label: 'Category', options: ['Sibling', 'Staff Ward', 'Scholarship', 'Merit', 'Financial Aid', 'Other'] }, { name: 'is_active', label: 'Status', options: [{ value: 'true', label: 'Active' }, { value: 'false', label: 'Stopped' }] }]}
      columns={[{ label: 'Student', key: 'student_name', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.admission_no} · {classLabel(r.course_name, r.section)}</div></> },
        { label: 'Category', key: 'category', render: (r) => <Badge color="purple" plain>{r.category}</Badge> }, { label: 'Concession', key: 'value', render: (r) => <b>{r.kind === 'Percent' ? `${r.value}%` : inr(r.value) + ' per invoice'}</b>, csv: (r) => (r.kind === 'Percent' ? r.value + '%' : r.value) },
        { label: 'On', key: 'fee_type', render: (r) => r.fee_type || 'All fees' }, { label: 'Year', key: 'academic_year', render: (r) => r.academic_year || 'Every year' }, { label: 'Reason', key: 'reason' },
        { label: 'Status', key: 'is_active', render: (r) => <Badge>{r.is_active ? 'Active' : 'Inactive'}</Badge>, csv: (r) => (r.is_active ? 'Active' : 'Stopped') }]}
      fields={[{ name: 'student_id', label: 'Student', type: 'lookup', lookup: 'students', required: true, full: true, showIf: (v) => !v.id },
        { name: 'category', label: 'Category', type: 'select', options: ['Sibling', 'Staff Ward', 'Scholarship', 'Merit', 'Financial Aid', 'Other'], required: true },
        { name: 'kind', label: 'Type', type: 'select', options: [{ value: 'Percent', label: '% of the fee' }, { value: 'Fixed', label: 'Fixed ₹ per invoice' }], required: true },
        { name: 'value', label: 'Value', type: 'number', min: 0, required: true }, { name: 'fee_type', label: 'Only on (blank = all fees)', type: 'lookup', lookup: 'fee_types' },
        { name: 'academic_year', label: 'Academic year (blank = every year)', placeholder: academicYear }, { name: 'is_active', label: 'Active', type: 'checkbox' }, { name: 'reason', label: 'Reason / reference', type: 'textarea' }]}
      initial={{ category: 'Scholarship', kind: 'Percent', is_active: true }} />
  );
}

/* ======================= LATE FEE RULE ======================= */
export function LateFeeSettings() {
  const { can } = useAuth();
  const { data, setData } = useFetch('/fees/settings');
  if (!data) return <Loading />;
  const save = async () => { try { setData(await api.put('/fees/settings', data)); toast.success('Late fee rule saved'); } catch (e) { toast.error(e); } };
  const ex = (() => {
    const amt = +data.late_fee_amount || 0, grace = +data.late_fee_grace_days || 0, max = +data.late_fee_max || 0;
    let fee = data.late_fee_mode === 'Per Day' ? amt * Math.max(0, 15 - grace) : data.late_fee_mode === 'Per Month' ? amt * Math.ceil(Math.max(0, 15 - grace) / 30) : 15 > grace ? amt : 0;
    if (max > 0) fee = Math.min(fee, max);
    return fee;
  })();
  return (
    <>
      <PageHeader title="Late Fee Rule" subtitle="When it is switched on, the late fee is worked out by itself after the due date and filled in at Collect Fees (the counter can still change or waive it)." />
      <div className="card card-pad" style={{ maxWidth: 640 }}>
        <FormFields values={data} setValues={setData} fields={[
          { name: 'late_fee_enabled', label: 'Late fee', type: 'select', options: [{ value: 'true', label: 'On' }, { value: 'false', label: 'Off' }] },
          { name: 'late_fee_mode', label: 'How it is charged', type: 'select', options: [{ value: 'Fixed', label: 'Fixed amount once' }, { value: 'Per Day', label: 'Per day late' }, { value: 'Per Month', label: 'Per month late' }] },
          { name: 'late_fee_amount', label: 'Amount (₹)', type: 'number', min: 0 },
          { name: 'late_fee_grace_days', label: 'Grace days after the due date', type: 'number', min: 0, max: 90 },
          { name: 'late_fee_max', label: 'Maximum late fee per invoice (0 = no limit)', type: 'number', min: 0 },
        ]} />
        <div className="notice info mt small" style={{ display: 'block' }}>Example: an invoice paid 15 days after its due date → late fee <b>{inr(ex)}</b>{data.late_fee_enabled !== 'true' && ' (rule is off)'}.</div>
        {can('fees', true) && <button className="btn btn-primary mt" onClick={save}>Save</button>}
      </div>
    </>
  );
}
