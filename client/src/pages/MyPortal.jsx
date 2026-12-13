import { useState } from 'react';
import { Printer, ShoppingCart, Plus, Minus, Trash2, Search, Ticket, Bus, Award, BookOpen, Briefcase, CalendarCheck, Wallet, Receipt } from 'lucide-react';
import { api, fmtDate, inr, today, fmtDateTime, classLabel } from '../lib/api';
import { useAuth } from '../lib/auth';
import { DataTable } from '../lib/DataTable';
import { FormFields } from '../lib/Form';
import { Badge, Empty, Loading, Modal, PageHeader, Stat, Tabs, toast, useFetch, useDebounce, Pills, confirmDialog } from '../lib/ui';
import { TimetableGrid, StudentAttendanceView, StudentReportView } from './Academics';
import { FeeReceipt, PaymentSlip, TransportPass, CertificateDoc, Payslip } from '../components/Printables';

export function MyTimetable() {
  const { data, loading } = useFetch('/me/timetable');
  const { user } = useAuth();
  return (
    <>
      <PageHeader title={user.role === 'teacher' ? 'My Time Table' : 'Class Time Table'}><button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button></PageHeader>
      <div className="card card-pad print-area">{loading || !data ? <Loading /> : !data.entries.length ? <Empty text="No time table assigned" /> : <TimetableGrid periods={data.periods} entries={data.entries} weeklyOff={data.weekly_off} mode={user.role === 'teacher' ? 'teacher' : 'class'} />}</div>
      {user.role === 'teacher' && <MySubstitutions />}
    </>
  );
}

// periods a teacher takes in place of an absent colleague
function MySubstitutions() {
  const { data } = useFetch('/substitutions/mine');
  if (!data || !data.length) return null;
  return (
    <div className="card mt"><div className="card-head"><h3>Extra periods (substitution)</h3></div>
      <table className="table"><tbody>{data.map((z) => <tr key={z.id}><td><b>{fmtDate(z.sub_date)}</b></td><td>P{z.period_no} <span className="tiny faint">{z.start_time?.slice(0, 5)}–{z.end_time?.slice(0, 5)}</span></td><td>{classLabel(z.course_name, z.section)}</td><td>{z.subject_name}</td></tr>)}</tbody></table></div>
  );
}

export function MyAttendance() {
  const { data, loading } = useFetch('/me/attendance');
  return <><PageHeader title="My Attendance" subtitle="Minimum 75% attendance is required." />{loading || !data ? <Loading /> : <StudentAttendanceView d={data} />}</>;
}

export function MyReports() {
  const { data, loading } = useFetch('/me/reports');
  return <><PageHeader title="Reports & Marks" subtitle="Performance by exam, subject and topic."><button className="btn" onClick={() => window.print()}><Printer size={16} /> Print</button></PageHeader><div className="print-area">{loading || !data ? <Loading /> : <StudentReportView list={data} />}</div></>;
}

export function MyFees() {
  const { data: s, loading } = useFetch('/me/student');
  const [print, setPrint] = useState(null);
  if (loading || !s) return <Loading />;
  return (
    <>
      <PageHeader title="Fees" subtitle="Invoices, payments and receipts."><button className="btn btn-primary" onClick={() => setPrint('slip')}><Printer size={16} /> Payment Slip</button></PageHeader>
      <div className="grid g3 mb">
        <Stat icon={Wallet} label="Total fees" value={inr(s.dues.fee_total)} /><Stat icon={Receipt} label="Paid" value={inr(s.dues.fee_paid)} tone="success" /><Stat icon={Wallet} label="Due" value={inr(s.dues.fees)} hint={s.dues.late_fee ? `+ late fee ${inr(s.dues.late_fee)} so far` : undefined} tone={s.dues.fees ? 'danger' : 'success'} />
      </div>
      {s.concessions?.some((c) => c.is_active) && <div className="notice ok mb small">Concession: {s.concessions.filter((c) => c.is_active).map((c) => `${c.category} ${c.kind === 'Percent' ? c.value + '%' : inr(c.value)} on ${c.fee_type || 'all fees'}`).join(' · ')}</div>}
      <div className="grid g2">
        <div className="card"><div className="card-head"><h3>Invoices</h3></div><table className="table"><tbody>{s.invoices.map((i) => <tr key={i.id}><td><b>{i.description}</b><div className="tiny faint">{i.invoice_no} · due {fmtDate(i.due_date)}{+i.concession > 0 && ` · concession ${inr(i.concession)}`}{+i.late_fee > 0 && ` · late fee ${inr(i.late_fee)}`}</div></td><td className="num">{inr(i.amount)}</td><td><Badge>{i.overdue ? 'Overdue' : i.status}</Badge></td></tr>)}</tbody></table></div>
        <div className="card"><div className="card-head"><h3>Payments</h3></div>{s.payments.length ? <table className="table"><tbody>{s.payments.map((p) => <tr key={p.id}><td><b>{p.fee_type}</b><div className="tiny faint">{p.receipt_no} · {fmtDate(p.payment_date)} · {p.payment_mode}</div></td><td className="num">{inr(p.amount)}</td><td><button className="btn btn-xs" onClick={() => setPrint(p.receipt_no)}>Receipt</button></td></tr>)}</tbody></table> : <Empty text="No payments" />}</div>
      </div>
      <Modal open={!!print} onClose={() => setPrint(null)} title="Print" size="lg" printable>{print === 'slip' ? <PaymentSlip s={s} /> : print && <FeeReceipt no={print} mine />}</Modal>
    </>
  );
}

function Catalogue({ forSale, setCart }) {
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [type, setType] = useState('');
  const { data, loading } = useFetch('/me/catalogue', { q: dq, for_sale: forSale ? 'true' : '', item_type: type });
  const hue = (t) => [...t].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  return (
    <>
      <div className="filters mb"><div style={{ position: 'relative', flex: 1, maxWidth: 420 }}><Search size={16} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--text-3)' }} /><input className="input" style={{ paddingLeft: 36 }} placeholder="Search books by title, author, category, ISBN…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {!forSale && <Pills value={type} onChange={setType} options={[{ value: '', label: 'All' }, 'Book', 'Magazine', 'Newspaper', 'CD']} />}</div>
      {loading || !data ? <Loading /> : !data.length ? <Empty text="No matching items" /> : (
        <div className="grid g4">{data.map((b) => (
          <div key={b.id} className="card book">
            <div className="book-cover" style={{ background: `linear-gradient(135deg, hsl(${hue(b.title)} 65% 50%), hsl(${(hue(b.title) + 50) % 360} 65% 38%))` }}>{b.title}</div>
            <b className="small">{b.title}</b>
            <div className="tiny muted">{b.author_name || b.publisher_name} · {b.category_name}</div>
            <div className="row between"><Badge color={b.available_copies ? 'green' : 'red'} plain>{b.available_copies ? `${b.available_copies} available` : 'Not available'}</Badge><span className="tiny faint">{b.rack}</span></div>
            {forSale && <div className="row between"><b style={{ color: 'var(--primary)' }}>{inr(b.sale_price)}</b>
              <button className="btn btn-sm btn-primary" disabled={!b.available_copies} onClick={() => { setCart((c) => { const ex = c.find((x) => x.id === b.id); return ex ? c.map((x) => (x.id === b.id ? { ...x, qty: x.qty + 1 } : x)) : [...c, { ...b, qty: 1 }]; }); toast.success('Added to cart'); }}><ShoppingCart size={14} /> Add</button></div>}
          </div>
        ))}</div>
      )}
    </>
  );
}

export function MyLibrary() {
  const { data: s, loading } = useFetch('/me/student');
  const [tab, setTab] = useState('issued');
  return (
    <>
      <PageHeader title="Library" subtitle="Your issued books, history and the library search engine." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'issued', label: 'My Books' }, { key: 'search', label: 'Search Catalogue' }]} />
      {tab === 'issued' && (loading || !s ? <Loading /> : <>
        <div className="grid g3 mb"><Stat icon={BookOpen} label="Currently issued" value={s.issues.filter((i) => i.status === 'Issued').length} /><Stat icon={BookOpen} label="Books read" value={s.issues.filter((i) => i.status !== 'Issued').length} tone="success" /><Stat icon={Wallet} label="Library dues" value={inr(s.dues.library)} tone={s.dues.library ? 'danger' : 'success'} /></div>
        <DataTable rows={s.issues} empty="No books issued" columns={[{ label: 'Book', render: (i) => <><b>{i.title}</b><div className="tiny faint">{i.accession_no}</div></> }, { label: 'Issued', render: (i) => fmtDate(i.issue_date) }, { label: 'Due', render: (i) => fmtDate(i.due_date) }, { label: 'Returned', render: (i) => fmtDate(i.return_date) }, { label: 'Fine', num: true, render: (i) => inr(i.status === 'Issued' ? i.current_fine : i.fine - i.fine_discount) }, { label: 'Status', render: (i) => <Badge>{i.status === 'Issued' && i.current_fine ? 'Overdue' : i.status}</Badge> }]} />
      </>)}
      {tab === 'search' && <Catalogue />}
    </>
  );
}

export function MyShop() {
  const [cart, setCart] = useState([]);
  const [tab, setTab] = useState('shop');
  const [checkout, setCheckout] = useState(null);
  const orders = useFetch(tab === 'orders' ? '/me/orders' : null);
  const total = cart.reduce((a, c) => a + c.qty * c.sale_price, 0);
  const place = async () => {
    try { const o = await api.post('/me/orders', { ...checkout, items: cart.map((c) => ({ book_id: c.id, quantity: c.qty })) }); toast.success(`Order ${o.order_no} placed!`); setCart([]); setCheckout(null); setTab('orders'); } catch (e) { toast.error(e); }
  };
  const cancel = async (o) => { if (await confirmDialog('Cancel this order?')) { try { await api.put(`/me/orders/${o.id}/cancel`); orders.reload(); } catch (e) { toast.error(e); } } };
  return (
    <>
      <PageHeader title="Book Shop" subtitle="Buy books online from the school library.">
        <button className="btn btn-primary" disabled={!cart.length} onClick={() => setTab('cart')}><ShoppingCart size={16} /> Cart ({cart.reduce((a, c) => a + c.qty, 0)}) · {inr(total)}</button>
      </PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'shop', label: 'Shop' }, { key: 'cart', label: 'Cart', count: cart.length }, { key: 'orders', label: 'My Orders' }]} />
      {tab === 'shop' && <Catalogue forSale setCart={setCart} />}
      {tab === 'cart' && (!cart.length ? <div className="card"><Empty text="Your cart is empty" icon={ShoppingCart} /></div> : (
        <div className="grid g-2-1">
          <div className="card"><table className="table"><tbody>{cart.map((c) => (
            <tr key={c.id}><td><b>{c.title}</b><div className="tiny faint">{c.author_name}</div></td><td>{inr(c.sale_price)}</td>
              <td><div className="row" style={{ gap: 4 }}><button className="btn btn-xs" onClick={() => setCart(cart.map((x) => x.id === c.id ? { ...x, qty: Math.max(1, x.qty - 1) } : x))}><Minus size={12} /></button><b style={{ width: 24, textAlign: 'center' }}>{c.qty}</b><button className="btn btn-xs" onClick={() => setCart(cart.map((x) => x.id === c.id ? { ...x, qty: Math.min(x.available_copies, x.qty + 1) } : x))}><Plus size={12} /></button></div></td>
              <td className="num bold">{inr(c.qty * c.sale_price)}</td><td><button className="btn btn-ghost btn-xs" onClick={() => setCart(cart.filter((x) => x.id !== c.id))}><Trash2 size={14} /></button></td></tr>
          ))}</tbody></table></div>
          <div className="card card-pad"><h3>Order summary</h3><div className="row between mt"><span>Items</span><b>{cart.reduce((a, c) => a + c.qty, 0)}</b></div><div className="row between" style={{ fontSize: 20, margin: '10px 0 16px' }}><b>Total</b><b style={{ color: 'var(--primary)' }}>{inr(total)}</b></div>
            <button className="btn btn-primary btn-lg" style={{ width: '100%' }} onClick={() => setCheckout({ payment_mode: 'Cash on Delivery' })}>Proceed to Checkout</button></div>
        </div>
      ))}
      {tab === 'orders' && <DataTable loading={orders.loading} rows={orders.data} empty="No orders yet" columns={[{ label: 'Order', render: (o) => <><b className="mono">{o.order_no}</b><div className="tiny faint">{fmtDateTime(o.created_at)}</div></> }, { label: 'Items', render: (o) => <span className="small">{o.items.map((i) => `${i.quantity}× ${i.title}`).join(', ')}</span> }, { label: 'Payment', key: 'payment_mode' }, { label: 'Total', num: true, render: (o) => <b>{inr(o.total)}</b> }, { label: 'Status', render: (o) => <Badge>{o.status}</Badge> }]}
        actions={(o) => o.status === 'Pending' && <button className="btn btn-xs" onClick={() => cancel(o)}>Cancel</button>} />}
      <Modal open={!!checkout} onClose={() => setCheckout(null)} title="Order form" footer={<><button className="btn" onClick={() => setCheckout(null)}>Back</button><button className="btn btn-primary" onClick={place}>Place Order · {inr(total)}</button></>}>
        {checkout && <FormFields values={checkout} setValues={setCheckout} fields={[{ name: 'contact_name', label: 'Contact name', required: true }, { name: 'contact_phone', label: 'Contact phone', required: true }, { name: 'payment_mode', label: 'Payment', type: 'select', options: ['Cash on Delivery', 'Pay at Accounts Office', 'UPI on Delivery'] }, { name: 'notes', label: 'Notes / delivery instructions', type: 'textarea' }]} />}
      </Modal>
    </>
  );
}

export function MyTransport() {
  const { data: s, loading } = useFetch('/me/student');
  if (loading || !s) return <Loading />;
  const e = s.transport[0];
  return (
    <>
      <PageHeader title="Transport Pass" subtitle="Your bus pass, route and validity.">{e && <button className="btn" onClick={() => window.print()}><Printer size={16} /> Print Pass</button>}</PageHeader>
      {!e ? <div className="card"><Empty text="You are not enrolled for school transport" icon={Bus} /></div> : (
        <div className="grid g2">
          <div className="print-area"><TransportPass e={{ ...e, student_name: `${s.first_name} ${s.last_name || ''}`, course_name: s.course_name, section: s.section, admission_no: s.admission_no }} /></div>
          <div className="card card-pad"><h3 className="mb">Route details</h3><dl className="kv">
            <dt>Route</dt><dd>{e.route_name}</dd><dt>Stops</dt><dd>{e.stops}</dd><dt>Vehicle</dt><dd>{e.vehicle_no}</dd><dt>Driver</dt><dd>{e.driver_name} · {e.driver_phone}</dd>
            <dt>Monthly fee</dt><dd>{inr(e.monthly_fee)}</dd><dt>Fees paid</dt><dd>{inr(e.fee_paid)}</dd><dt>Valid till</dt><dd><Badge>{e.valid_till < today() ? 'Expired' : 'Active'}</Badge> {fmtDate(e.valid_till)}</dd>
          </dl></div>
        </div>
      )}
    </>
  );
}

export function MyCertificates() {
  const { data: s, loading } = useFetch('/me/student');
  const [print, setPrint] = useState(null);
  if (loading || !s) return <Loading />;
  return (
    <>
      <PageHeader title="Certificates" subtitle="Certificates awarded to you." />
      {!s.certificates.length ? <div className="card"><Empty text="No certificates yet" icon={Award} /></div> : (
        <div className="grid g3">{s.certificates.map((c) => (
          <div key={c.id} className="card card-pad"><Award size={30} color="var(--warning)" /><h3 style={{ marginTop: 8 }}>{c.certificate_name}</h3><div className="small muted">{c.remarks}</div><div className="row between mt"><span className="small faint">{fmtDate(c.award_date)} · {c.certificate_no}</span>
            <button className="btn btn-xs" onClick={() => setPrint({ ...c, student_name: `${s.first_name} ${s.last_name || ''}`, admission_no: s.admission_no, course_name: s.course_name })}><Printer size={12} /> View</button></div></div>
        ))}</div>
      )}
      <Modal open={!!print} onClose={() => setPrint(null)} title="Certificate" size="lg" printable>{print && <CertificateDoc c={print} />}</Modal>
    </>
  );
}

export function MyCoupons() {
  const { data: s, loading } = useFetch('/me/student');
  if (loading || !s) return <Loading />;
  const unused = s.coupons.filter((c) => c.status === 'Issued');
  return (
    <>
      <PageHeader title="Canteen Coupons" subtitle="Show the coupon code at the canteen counter." />
      <div className="grid g3 mb"><Stat icon={Ticket} label="Unused coupons" value={unused.length} hint={inr(unused.reduce((a, c) => a + c.value, 0))} tone="success" /><Stat icon={Ticket} label="Used" value={s.coupons.filter((c) => c.status === 'Consumed').length} tone="info" /></div>
      <div className="grid g4">{s.coupons.map((c) => (
        <div key={c.id} className="card card-pad" style={{ borderStyle: 'dashed', borderWidth: 2, opacity: c.status === 'Consumed' ? 0.55 : 1 }}>
          <div className="row between"><Ticket size={22} color="var(--primary)" /><Badge>{c.status === 'Issued' ? 'Available' : c.status}</Badge></div>
          <div className="mono bold" style={{ fontSize: 20, margin: '10px 0 2px' }}>{c.code}</div><div style={{ fontSize: 22, fontWeight: 800, color: 'var(--primary)' }}>{inr(c.value)}</div>
          <div className="tiny faint">Issued {fmtDate(c.issued_date)}{c.consumed_date && ` · used ${fmtDate(c.consumed_date)}`}</div>
        </div>
      ))}</div>
      {!s.coupons.length && <div className="card"><Empty text="No coupons issued" /></div>}
    </>
  );
}

export function MyStaff() {
  const { data, loading, reload } = useFetch('/me/staff');
  const [tab, setTab] = useState('leaves');
  const [apply, setApply] = useState(null);
  const [slip, setSlip] = useState(null);
  if (loading || !data) return <Loading />;
  const submit = async () => { try { await api.post('/me/leaves', apply); toast.success('Leave request submitted'); setApply(null); reload(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Leaves & Payslips" subtitle={`${data.first_name} ${data.last_name || ''} · ${data.staff_no} · ${data.designation}`}><button className="btn btn-primary" onClick={() => setApply({ leave_type: 'Casual', start_date: today(), end_date: today() })}><Plus size={16} /> Apply Leave</button></PageHeader>
      <div className="grid g4 mb">
        <Stat icon={CalendarCheck} label="Present (30 days)" value={data.attendance.present} tone="success" /><Stat icon={CalendarCheck} label="On leave (30 days)" value={data.attendance.on_leave} tone="info" />
        <Stat icon={Briefcase} label="Pending leave requests" value={data.leaves.filter((l) => l.status === 'Pending').length} tone="warning" /><Stat icon={Wallet} label="Last salary" value={data.payslips[0] ? inr(data.payslips[0].net_salary) : '—'} hint={data.payslips[0]?.pay_month} />
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'leaves', label: 'My Leaves' }, { key: 'payslips', label: 'Payslips' }, { key: 'dev', label: 'Development' }]} />
      {tab === 'leaves' && <DataTable rows={data.leaves} empty="No leave requests" columns={[{ label: 'Type', key: 'leave_type' }, { label: 'From', render: (l) => fmtDate(l.start_date) }, { label: 'To', render: (l) => fmtDate(l.end_date) }, { label: 'Days', key: 'days', num: true }, { label: 'Reason', key: 'reason' }, { label: 'Status', render: (l) => <Badge>{l.status}</Badge> }]} />}
      {tab === 'payslips' && <DataTable rows={data.payslips} empty="No payslips" columns={[{ label: 'Month', key: 'pay_month' }, { label: 'Gross', num: true, render: (p) => inr(+p.basic + +p.allowances) }, { label: 'Deductions', num: true, render: (p) => inr(+p.leave_deduction + +p.advance_deduction) }, { label: 'Net', num: true, render: (p) => <b>{inr(p.net_salary)}</b> }, { label: 'Status', render: (p) => <Badge>{p.status}</Badge> }]} actions={(p) => <button className="btn btn-xs" onClick={() => setSlip(p.id)}><Printer size={12} /> Slip</button>} />}
      {tab === 'dev' && <DataTable rows={data.development} empty="No records" columns={[{ label: 'Type', key: 'dev_type' }, { label: 'Title', key: 'title' }, { label: 'Institute', key: 'institute' }, { label: 'Period', render: (d) => `${fmtDate(d.start_date)} – ${fmtDate(d.end_date)}` }, { label: 'Status', render: (d) => <Badge>{d.status}</Badge> }]} />}
      <Modal open={!!apply} onClose={() => setApply(null)} title="Apply for leave" footer={<><button className="btn" onClick={() => setApply(null)}>Cancel</button><button className="btn btn-primary" onClick={submit}>Submit</button></>}>
        {apply && <FormFields values={apply} setValues={setApply} fields={[{ name: 'leave_type', label: 'Leave type', type: 'select', options: ['Casual', 'Sick', 'Earned', 'Maternity', 'Unpaid', 'Duty'], full: true }, { name: 'start_date', label: 'From', type: 'date' }, { name: 'end_date', label: 'To', type: 'date' }, { name: 'reason', label: 'Reason', type: 'textarea' }]} />}
      </Modal>
      <Modal open={!!slip} onClose={() => setSlip(null)} title="Salary slip" size="lg" printable>{slip && <Payslip id={slip} />}</Modal>
    </>
  );
}
