import { useState } from 'react';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend } from 'recharts';
import { BookOpen, BookMarked, TriangleAlert, Wallet, Undo2, ArrowDownToLine, ArrowUpFromLine, Printer, Bus, Route, Users, IndianRupee, Ticket, Plus, Package, Boxes, Save, ShoppingCart, Library as LibraryIcon } from 'lucide-react';
import { api, fmtDate, inr, inrShort, today, fmtTime, fmtDateTime, classLabel } from '../lib/api';
import { useAuth } from '../lib/auth';
import { CrudTable } from '../lib/CrudPage';
import { DataTable, SearchBox } from '../lib/DataTable';
import { LookupSelect, FormFields, validate } from '../lib/Form';
import { Badge, Empty, Loading, Modal, PageHeader, Pills, Stat, Tabs, toast, useFetch, confirmDialog, useDebounce, clearLookupCache } from '../lib/ui';
import { TransportPass } from '../components/Printables';
import { useBulkDelete, oneByOne } from '../lib/bulk';

const COLORS = ['#6366f1', '#06b6d4', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b'];
const tip = { contentStyle: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 12.5 } };

/* ======================= LIBRARY ======================= */
const BOOK_FIELDS = [
  { name: 'title', label: 'Title', required: true, full: true },
  { name: 'item_type', label: 'Item type', type: 'select', options: ['Book', 'Magazine', 'Newspaper', 'CD'], required: true },
  { name: 'accession_no', label: 'Accession no (auto)' },
  { name: 'author_id', label: 'Author', type: 'lookup', lookup: 'authors', showIf: (v) => v.item_type === 'Book' || v.item_type === 'CD' },
  { name: 'category_id', label: 'Category', type: 'lookup', lookup: 'book_categories' },
  { name: 'publisher_id', label: 'Publisher', type: 'lookup', lookup: 'publishers' },
  { name: 'isbn', label: 'ISBN', showIf: (v) => v.item_type === 'Book' },
  { name: 'edition', label: 'Edition', showIf: (v) => v.item_type === 'Book' },
  { name: 'pub_year', label: 'Year', type: 'number' },
  { name: 'frequency', label: 'Frequency', type: 'select', options: ['Daily', 'Weekly', 'Fortnightly', 'Monthly', 'Quarterly'], showIf: (v) => v.item_type === 'Magazine' || v.item_type === 'Newspaper' },
  { name: 'issue_info', label: 'Issue / Format', showIf: (v) => v.item_type !== 'Book' },
  { name: 'language', label: 'Language' },
  { name: 'price', label: 'Price (₹)', type: 'number' },
  { name: 'total_copies', label: 'Total copies', type: 'number', required: true },
  { name: 'rack', label: 'Rack / Shelf' },
  { name: 'for_sale', label: 'Shop', type: 'checkbox', checkLabel: 'Available for sale in student shop' },
  { name: 'sale_price', label: 'Sale price (₹)', type: 'number', showIf: (v) => v.for_sale },
  { name: 'description', label: 'Description', type: 'textarea' },
];

export function LibraryBooks() {
  const [type, setType] = useState('');
  const { data: stats } = useFetch('/library/stats');
  return (
    <>
      <PageHeader title="Library Catalogue" subtitle="Books, magazines, newspapers and compact disks with live stock and the library search engine." />
      {stats && <div className="grid g4 mb">
        <Stat icon={BookOpen} label="Titles" value={stats.titles} hint={`${stats.copies} copies`} />
        <Stat icon={BookMarked} label="Issued" value={stats.issued} hint={`${stats.available} available`} tone="info" />
        <Stat icon={TriangleAlert} label="Overdue" value={stats.overdue} hint={`Pending fines ${inr(stats.pending_fines)}`} tone="danger" />
        <Stat icon={Wallet} label="Fines Collected" value={inr(stats.fines_collected)} hint={`Purchases ${inrShort(stats.purchase_value)}`} tone="success" />
      </div>}
      <div className="mb"><Pills value={type} onChange={setType} options={[{ value: '', label: 'All' }, 'Book', 'Magazine', 'Newspaper', 'CD']} /></div>
      <CrudTable resource="books" module="library" title="Item" formSize="lg" baseParams={{ item_type: type }} searchPlaceholder="Search title, author, ISBN, accession…"
        filters={[{ name: 'category_id', label: 'Category', type: 'lookup', lookup: 'book_categories' }, { name: 'author_id', label: 'Author', type: 'lookup', lookup: 'authors' }]}
        columns={[{ label: 'Acc. No', key: 'accession_no', render: (r) => <span className="mono">{r.accession_no}</span> }, { label: 'Title', key: 'title', render: (r) => <><b>{r.title}</b><div className="tiny faint">{r.author_name || r.issue_info} {r.isbn && `· ISBN ${r.isbn}`}</div></> },
          { label: 'Type', key: 'item_type', render: (r) => <Badge color="purple" plain>{r.item_type}</Badge> }, { label: 'Category', key: 'category_name' }, { label: 'Publisher', key: 'publisher_name' }, { label: 'Rack', key: 'rack' },
          { label: 'Stock', render: (r) => <><b style={{ color: r.available_copies ? 'var(--success)' : 'var(--danger)' }}>{r.available_copies}</b> / {r.total_copies}</>, csv: (r) => `${r.available_copies}/${r.total_copies}` }, { label: 'Price', key: 'price', num: true, render: (r) => inr(r.price) }]}
        fields={BOOK_FIELDS} initial={{ item_type: type || 'Book', total_copies: 1, language: 'English' }} />
    </>
  );
}

export function Circulation() {
  const { can } = useAuth();
  const [status, setStatus] = useState('Issued');
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [overdue, setOverdue] = useState(false);
  const { data, loading, reload } = useFetch('/library/issues', { status: overdue ? '' : status, overdue: overdue ? 'true' : '', q: dq });
  const { data: settings } = useFetch('/library/settings');
  const [issue, setIssue] = useState(null);
  const [ret, setRet] = useState(null);
  const doIssue = async () => {
    try { await api.post('/library/issue', issue); toast.success('Book issued'); setIssue(null); clearLookupCache(); reload(); } catch (e) { toast.error(e); }
  };
  const doReturn = async () => {
    try { const r = await api.post(`/library/return/${ret.id}`, ret.form); toast.success(`Returned${r.fine ? ` · Fine ${inr(r.fine - r.fine_discount)}` : ''}`); setRet(null); clearLookupCache(); reload(); } catch (e) { toast.error(e); }
  };
  const payFine = async (r) => { try { await api.post(`/library/fine-paid/${r.id}`, {}); toast.success('Fine marked as paid'); reload(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Issue & Return" subtitle={settings ? `Loan: ${settings.loan_days_student} days (students), ${settings.loan_days_staff} days (staff) · Fine ₹${settings.fine_per_day}/day · Limits ${settings.max_books_student}/${settings.max_books_staff}` : ''}>
        {can('library', true) && <button className="btn btn-primary" onClick={() => setIssue({ borrower_type: 'Student' })}><ArrowUpFromLine size={16} /> Issue Book</button>}
      </PageHeader>
      <DataTable loading={loading} rows={data} empty="No records"
        tools={<><SearchBox value={q} onChange={setQ} placeholder="Search book, borrower, accession…" />
          <Pills value={overdue ? 'Overdue' : status} onChange={(v) => { if (v === 'Overdue') setOverdue(true); else { setOverdue(false); setStatus(v); } }} options={['Issued', 'Overdue', 'Returned', 'Lost', { value: '', label: 'All' }]} /></>}
        columns={[{ label: 'Book', render: (r) => <><b>{r.title}</b><div className="tiny faint">{r.accession_no} · {r.item_type}</div></> },
          { label: 'Borrower', render: (r) => <><b>{r.borrower_name}</b><div className="tiny faint">{r.borrower_type} · {r.borrower_code} {r.course_name && `· ${r.course_name}`}</div></> },
          { label: 'Issued', render: (r) => fmtDate(r.issue_date) }, { label: 'Due', render: (r) => <span style={{ color: r.overdue ? 'var(--danger)' : undefined, fontWeight: r.overdue ? 700 : 400 }}>{fmtDate(r.due_date)}</span> },
          { label: 'Returned', render: (r) => fmtDate(r.return_date) },
          { label: 'Fine', num: true, render: (r) => r.current_fine ? <>{inr(r.status === 'Issued' ? r.current_fine : r.fine - r.fine_discount)}{r.fine_discount > 0 && <div className="tiny faint">disc {inr(r.fine_discount)}</div>}</> : '—' },
          { label: 'Status', render: (r) => <Badge>{r.overdue ? 'Overdue' : r.status}</Badge> }]}
        actions={can('library', true) ? (r) => r.status === 'Issued'
          ? <button className="btn btn-xs btn-primary" onClick={() => setRet({ ...r, form: { fine_discount: 0, fine_paid: true, lost: false } })}><Undo2 size={13} /> Return</button>
          : r.fine - r.fine_discount > 0 && !r.fine_paid ? <button className="btn btn-xs" onClick={() => payFine(r)}>Fine paid</button> : null : null} />
      <Modal open={!!issue} onClose={() => setIssue(null)} title="Issue Book" footer={<><button className="btn" onClick={() => setIssue(null)}>Cancel</button><button className="btn btn-primary" disabled={!issue?.book_id || !(issue?.student_id || issue?.staff_id)} onClick={doIssue}>Issue</button></>}>
        {issue && <div className="grid" style={{ gap: 14 }}>
          <div className="field"><label>Book / Item</label><LookupSelect lookup="books" value={issue.book_id} onChange={(v) => setIssue({ ...issue, book_id: v })} /></div>
          <div className="field"><label>Borrower type</label><Pills value={issue.borrower_type} onChange={(v) => setIssue({ ...issue, borrower_type: v, student_id: '', staff_id: '' })} options={['Student', 'Staff']} /></div>
          <div className="field"><label>{issue.borrower_type}</label>{issue.borrower_type === 'Student' ? <LookupSelect lookup="students" value={issue.student_id} onChange={(v) => setIssue({ ...issue, student_id: v })} /> : <LookupSelect lookup="staff" value={issue.staff_id} onChange={(v) => setIssue({ ...issue, staff_id: v })} />}</div>
          <div className="field"><label>Due date (default by settings)</label><input type="date" className="input" value={issue.due_date || ''} onChange={(e) => setIssue({ ...issue, due_date: e.target.value })} /></div>
        </div>}
      </Modal>
      <Modal open={!!ret} onClose={() => setRet(null)} title="Return Book" size="sm" footer={<><button className="btn" onClick={() => setRet(null)}>Cancel</button><button className="btn btn-primary" onClick={doReturn}>Confirm Return</button></>}>
        {ret && <div className="grid" style={{ gap: 12 }}>
          <div><b>{ret.title}</b><div className="small muted">{ret.borrower_name} · due {fmtDate(ret.due_date)}</div></div>
          <div className="notice info">Current fine: <b>{inr(ret.current_fine)}</b>{ret.form.lost && ' + book price (lost)'}</div>
          <label className="check"><input type="checkbox" checked={ret.form.lost} onChange={(e) => setRet({ ...ret, form: { ...ret.form, lost: e.target.checked } })} /> Book lost / damaged</label>
          <div className="field"><label>Fine discount (₹)</label><input type="number" className="input" value={ret.form.fine_discount} onChange={(e) => setRet({ ...ret, form: { ...ret.form, fine_discount: e.target.value } })} /></div>
          <label className="check"><input type="checkbox" checked={ret.form.fine_paid} onChange={(e) => setRet({ ...ret, form: { ...ret.form, fine_paid: e.target.checked } })} /> Fine collected now</label>
        </div>}
      </Modal>
    </>
  );
}

export function LibraryMembers() {
  const [type, setType] = useState('Student');
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const { data, loading } = useFetch('/library/members', { type, q: dq });
  const [view, setView] = useState(null);
  const hist = useFetch(view ? '/library/issues' : null, view ? (type === 'Student' ? { student_id: view.id } : { staff_id: view.id }) : null);
  return (
    <>
      <PageHeader title="Members & Dues" subtitle="Students, teachers and employees with books issued, history, limits, dues, fines and discounts." />
      <DataTable loading={loading} rows={data} tools={<><Pills value={type} onChange={setType} options={['Student', 'Staff']} /><SearchBox value={q} onChange={setQ} /></>} onRowClick={setView}
        columns={[{ label: 'Member', render: (r) => <><b>{r.name}</b><div className="tiny faint">{r.code}</div></> }, { label: type === 'Student' ? 'Class' : 'Department', render: (r) => (type === 'Student' ? classLabel(r.course_name, r.section) : r.course_name || '—') },
          { label: 'Issued / Limit', render: (r) => <><b>{r.issued}</b> / {r.limit}</> }, { label: 'Earlier issued', key: 'returned', num: true }, { label: 'Running fine', num: true, render: (r) => inr(r.current_fine) }, { label: 'Unpaid fine', num: true, render: (r) => inr(r.unpaid_fine) },
          { label: 'Discounts', num: true, render: (r) => inr(r.discounts) }, { label: 'Total dues', num: true, render: (r) => <b style={{ color: r.total_dues ? 'var(--danger)' : undefined }}>{inr(r.total_dues)}</b> }]} />
      <Modal open={!!view} onClose={() => setView(null)} title={view ? `${view.name} · Library history` : ''} size="lg">
        {hist.loading || !hist.data ? <Loading /> : !hist.data.length ? <Empty text="No books issued yet" /> : (
          <table className="table"><thead><tr><th>Book</th><th>Issued</th><th>Due</th><th>Returned</th><th className="num">Fine</th><th>Status</th></tr></thead>
            <tbody>{hist.data.map((i) => <tr key={i.id}><td>{i.title}</td><td>{fmtDate(i.issue_date)}</td><td>{fmtDate(i.due_date)}</td><td>{fmtDate(i.return_date)}</td><td className="num">{inr(i.current_fine)}</td><td><Badge>{i.overdue ? 'Overdue' : i.status}</Badge></td></tr>)}</tbody></table>
        )}
      </Modal>
    </>
  );
}

export function LibraryPurchases() {
  const { can } = useAuth();
  const { data, loading, reload } = useFetch('/library/purchases');
  const [f, setF] = useState(null);
  const fields = [{ name: 'book_id', label: 'Book', type: 'lookup', lookup: 'books', required: true, full: true }, { name: 'vendor', label: 'Vendor' }, { name: 'invoice_no', label: 'Invoice no' }, { name: 'quantity', label: 'Quantity', type: 'number', required: true }, { name: 'unit_price', label: 'Unit price', type: 'number', required: true }, { name: 'purchase_date', label: 'Date', type: 'date' }];
  const save = async () => { const e = validate(fields, f); if (e) return toast.error(e); try { await api.post('/library/purchases', f); toast.success('Purchase recorded & stock updated'); setF(null); clearLookupCache(); reload(); } catch (er) { toast.error(er); } };
  const del = async (r) => { if (!(await confirmDialog('Delete this purchase? Stock will be reduced.'))) return; try { await api.del('/library/purchases/' + r.id); reload(); } catch (e) { toast.error(e); } };
  const bulk = useBulkDelete({ title: 'Purchase', total: data?.length ?? 0, remove: oneByOne((id) => '/library/purchases/' + id), allIds: async () => data || [], reload, label: (r) => `${r.title} (${r.quantity})` });
  return (
    <>
      <PageHeader title="Book Purchases" subtitle="Purchases automatically increase book stock.">{can('library', true) && <button className="btn btn-primary" onClick={() => setF({ purchase_date: today(), quantity: 1 })}><Plus size={16} /> Record Purchase</button>}</PageHeader>
      {can('library', true) && bulk.modal}
      <DataTable loading={loading} rows={data} select={can('library', true) ? bulk.select : undefined}
        tools={can('library', true) && data?.length ? <><span className="small muted">Deleting a purchase also takes its books out of stock.</span><div className="grow" />{bulk.bar}</> : null}
        columns={[{ label: 'Date', render: (r) => fmtDate(r.purchase_date) }, { label: 'Book', render: (r) => <><b>{r.title}</b><div className="tiny faint">{r.accession_no}</div></> }, { label: 'Vendor', key: 'vendor' }, { label: 'Invoice', key: 'invoice_no' }, { label: 'Qty', key: 'quantity', num: true }, { label: 'Unit', num: true, render: (r) => inr(r.unit_price) }, { label: 'Total', num: true, render: (r) => <b>{inr(r.total)}</b> }]}
        actions={can('library', true) ? (r) => <button className="btn btn-ghost btn-xs" style={{ color: 'var(--danger)' }} onClick={() => del(r)}>Delete</button> : null} />
      <Modal open={!!f} onClose={() => setF(null)} title="Record Purchase" footer={<><button className="btn" onClick={() => setF(null)}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></>}>{f && <FormFields fields={fields} values={f} setValues={setF} />}</Modal>
    </>
  );
}

export function LibraryOrders() {
  const { can } = useAuth();
  const { data, loading, reload } = useFetch('/library/orders');
  const setStatus = async (o, status) => { try { await api.put(`/library/orders/${o.id}/status`, { status }); toast.success('Order ' + status); reload(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Book Shop Orders" subtitle="Orders placed by students from the online shopping cart (school library only)." />
      <DataTable loading={loading} rows={data} empty="No orders yet" columns={[{ label: 'Order', render: (o) => <><span className="mono bold">{o.order_no}</span><div className="tiny faint">{fmtDateTime(o.created_at)}</div></> }, { label: 'Student', render: (o) => <><b>{o.student_name}</b><div className="tiny faint">{o.admission_no} · {o.course_name}</div></> },
        { label: 'Items', render: (o) => <div className="small">{o.items.map((i) => <div key={i.id}>{i.quantity} × {i.title}</div>)}</div> }, { label: 'Contact', render: (o) => <span className="small">{o.contact_name}<br />{o.contact_phone}</span> }, { label: 'Payment', key: 'payment_mode' },
        { label: 'Total', num: true, render: (o) => <b>{inr(o.total)}</b> }, { label: 'Status', render: (o) => <Badge>{o.status}</Badge> }]}
        actions={can('library', true) ? (o) => o.status === 'Pending' ? <div className="row" style={{ gap: 4, justifyContent: 'flex-end' }}><button className="btn btn-xs btn-primary" onClick={() => setStatus(o, 'Approved')}>Approve</button><button className="btn btn-xs" onClick={() => setStatus(o, 'Cancelled')}>Cancel</button></div>
          : o.status === 'Approved' ? <button className="btn btn-xs btn-success" onClick={() => setStatus(o, 'Delivered')}>Mark Delivered</button> : null : null} />
    </>
  );
}

export function LibraryMasters() {
  const [tab, setTab] = useState('authors');
  return (
    <>
      <PageHeader title="Library Masters" subtitle="Authors, categories and publisher information." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'authors', label: 'Authors' }, { key: 'categories', label: 'Categories' }, { key: 'publishers', label: 'Publishers' }]} />
      {tab === 'authors' && <CrudTable resource="authors" module="library" title="Author" columns={[{ label: 'Name', key: 'name', render: (r) => <b>{r.name}</b> }, { label: 'Country', key: 'country' }, { label: 'Books', key: 'book_count', num: true }]} fields={[{ name: 'name', label: 'Name', required: true }, { name: 'country', label: 'Country' }, { name: 'bio', label: 'Bio', type: 'textarea' }]} />}
      {tab === 'categories' && <CrudTable resource="book_categories" module="library" title="Category" columns={[{ label: 'Name', key: 'name', render: (r) => <b>{r.name}</b> }, { label: 'Description', key: 'description' }, { label: 'Items', key: 'book_count', num: true }]} fields={[{ name: 'name', label: 'Name', required: true }, { name: 'description', label: 'Description', type: 'textarea' }]} />}
      {tab === 'publishers' && <CrudTable resource="publishers" module="library" title="Publisher" columns={[{ label: 'Name', key: 'name', render: (r) => <b>{r.name}</b> }, { label: 'Address', key: 'address' }, { label: 'Phone', key: 'phone' }, { label: 'Email', key: 'email' }, { label: 'Items', key: 'book_count', num: true }]} fields={[{ name: 'name', label: 'Name', required: true }, { name: 'phone', label: 'Phone' }, { name: 'email', label: 'Email' }, { name: 'address', label: 'Address', type: 'textarea' }]} />}
    </>
  );
}

export function LibrarySettings() {
  const { can } = useAuth();
  const { data, setData } = useFetch('/library/settings');
  if (!data) return <Loading />;
  const fields = [{ name: 'max_books_student', label: 'Max books per student', type: 'number' }, { name: 'max_books_staff', label: 'Max books per staff', type: 'number' }, { name: 'loan_days_student', label: 'Loan period – students (days)', type: 'number' }, { name: 'loan_days_staff', label: 'Loan period – staff (days)', type: 'number' }, { name: 'fine_per_day', label: 'Fine per day (₹)', type: 'number' }, { name: 'max_fine', label: 'Maximum fine per book (₹)', type: 'number' }];
  const save = async () => { try { await api.put('/library/settings', data); toast.success('Fine settings saved'); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Fine Settings" subtitle="Borrowing limits, loan periods and fine rules." />
      <div className="card card-pad" style={{ maxWidth: 700 }}><FormFields fields={fields} values={data} setValues={setData} />{can('library', true) && <button className="btn btn-primary mt" onClick={save}><Save size={16} /> Save Settings</button>}</div>
    </>
  );
}

/* ======================= INVENTORY ======================= */
export function Inventory() {
  const { can } = useAuth();
  const [tab, setTab] = useState('items');
  const [txn, setTxn] = useState(null);
  const [rk, setRk] = useState(0);
  const sum = useFetch(tab === 'summary' ? '/inventory/summary' : null, null, [rk]);
  const tx = useFetch(tab === 'transactions' ? '/inventory/transactions' : null, null, [rk]);
  const saveTxn = async () => { try { await api.post('/inventory/transactions', txn); toast.success('Stock updated'); setTxn(null); setRk((k) => k + 1); clearLookupCache(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Inventory" subtitle="All institute inventory — stationery, labs, sports, canteen, furniture, uniforms — integrated with library stock.">
        {can('inventory', true) && <><button className="btn" onClick={() => setTxn({ txn_type: 'IN' })}><ArrowDownToLine size={16} /> Stock In</button><button className="btn" onClick={() => setTxn({ txn_type: 'OUT' })}><ArrowUpFromLine size={16} /> Stock Out / Issue</button></>}
      </PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'items', label: 'Items' }, { key: 'transactions', label: 'Stock Movements' }, { key: 'summary', label: 'Summary & Library Stock' }]} />
      {tab === 'items' && <CrudTable resource="inventory_items" module="inventory" title="Item" reloadKey={rk}
        filters={[{ name: 'category', label: 'Category', options: ['Stationery', 'Lab', 'Sports', 'Furniture', 'Canteen', 'Library', 'Uniform', 'IT', 'Cleaning'] }, { name: 'low_stock', label: 'Stock', options: [{ value: 'true', label: 'Low stock' }] }]}
        columns={[{ label: 'SKU', key: 'sku', render: (r) => <span className="mono">{r.sku}</span> }, { label: 'Item', key: 'name', render: (r) => <><b>{r.name}</b><div className="tiny faint">{r.supplier}</div></> }, { label: 'Category', key: 'category' }, { label: 'Module', key: 'module' }, { label: 'Location', key: 'location' },
          { label: 'Qty', num: true, render: (r) => <><b style={{ color: r.low_stock ? 'var(--danger)' : undefined }}>{r.quantity}</b> {r.unit}{r.low_stock && <div><Badge color="red">Low</Badge></div>}</>, csv: (r) => r.quantity }, { label: 'Unit price', num: true, render: (r) => inr(r.unit_price) }, { label: 'Value', num: true, render: (r) => inr(r.stock_value) }]}
        fields={[{ name: 'name', label: 'Item name', required: true }, { name: 'sku', label: 'SKU (auto)' }, { name: 'category', label: 'Category', type: 'select', options: ['Stationery', 'Lab', 'Sports', 'Furniture', 'Canteen', 'Library', 'Uniform', 'IT', 'Cleaning'] }, { name: 'module', label: 'Module / Area', type: 'select', options: ['General', 'Library', 'Science Lab', 'Sports', 'Canteen', 'Transport', 'Office', 'Store'] }, { name: 'unit', label: 'Unit' }, { name: 'quantity', label: 'Opening qty', type: 'number', min: 0, showIf: (v) => !v.id, hint: 'Later changes: use Stock In / Issue' }, { name: 'unit_price', label: 'Unit price', type: 'number' }, { name: 'reorder_level', label: 'Reorder level', type: 'number' }, { name: 'location', label: 'Location' }, { name: 'supplier', label: 'Supplier' }]}
        initial={{ unit: 'pcs', quantity: 0, reorder_level: 5, module: 'General' }} rowActions={(r) => can('inventory', true) && <button className="btn btn-xs" onClick={() => setTxn({ txn_type: 'OUT', item_id: r.id })}>Issue</button>} />}
      {tab === 'transactions' && <DataTable loading={tx.loading} rows={tx.data} columns={[{ label: 'Date', render: (r) => fmtDate(r.txn_date) }, { label: 'Item', render: (r) => <><b>{r.item_name}</b><div className="tiny faint">{r.category}</div></> }, { label: 'Type', render: (r) => <Badge color={r.txn_type === 'IN' ? 'green' : 'amber'}>{r.txn_type === 'IN' ? 'Stock In' : 'Stock Out'}</Badge> }, { label: 'Qty', num: true, render: (r) => `${r.quantity} ${r.unit}` }, { label: 'Value', num: true, render: (r) => inr(r.quantity * r.unit_price) }, { label: 'Issued to / Ref', render: (r) => <span className="small">{r.issued_to || r.reference}</span> }, { label: 'By', key: 'created_by_name' }]} />}
      {tab === 'summary' && (sum.loading || !sum.data ? <Loading /> : (
        <div className="grid">
          <div className="grid g4">
            <Stat icon={Package} label="Inventory items" value={sum.data.totals.items} /><Stat icon={IndianRupee} label="Stock value" value={inrShort(sum.data.totals.value)} tone="success" />
            <Stat icon={TriangleAlert} label="Low stock" value={sum.data.totals.low_stock} tone="danger" /><Stat icon={LibraryIcon} label="Library stock" value={`${sum.data.library.copies} copies`} hint={`${sum.data.library.titles} titles · ${inrShort(sum.data.library.value)}`} tone="info" />
          </div>
          <div className="grid g2">
            <div className="card"><div className="card-head"><h3>Value by category</h3></div><div className="card-body" style={{ height: 280 }}>
              <ResponsiveContainer><PieChart><Pie data={sum.data.byCategory} dataKey="value" nameKey="category" innerRadius={60} outerRadius={100} paddingAngle={2}>{sum.data.byCategory.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip formatter={(v) => inr(v)} {...tip} /><Legend wrapperStyle={{ fontSize: 12 }} /></PieChart></ResponsiveContainer></div></div>
            <div className="card"><div className="card-head"><h3>Library stock (integrated)</h3></div>
              <table className="table"><thead><tr><th>Type</th><th className="num">Titles</th><th className="num">Copies</th><th className="num">Available</th><th className="num">Value</th></tr></thead><tbody>{sum.data.libraryByType.map((r) => <tr key={r.item_type}><td><b>{r.item_type}</b></td><td className="num">{r.titles}</td><td className="num">{r.copies}</td><td className="num">{r.available}</td><td className="num">{inr(r.value)}</td></tr>)}</tbody></table>
              <div className="card-head" style={{ borderTop: '1px solid var(--border)' }}><h3>Low stock alerts</h3></div>
              <table className="table"><tbody>{sum.data.lowStock.map((r) => <tr key={r.id}><td>{r.name}</td><td className="num" style={{ color: 'var(--danger)' }}>{r.quantity} {r.unit}</td><td className="small faint">reorder at {r.reorder_level}</td></tr>)}</tbody></table>
            </div>
          </div>
        </div>
      ))}
      <Modal open={!!txn} onClose={() => setTxn(null)} title={txn?.txn_type === 'IN' ? 'Stock In (Purchase / Receive)' : 'Stock Out (Issue / Consume)'} footer={<><button className="btn" onClick={() => setTxn(null)}>Cancel</button><button className="btn btn-primary" onClick={saveTxn}>Save</button></>}>
        {txn && <FormFields values={txn} setValues={setTxn} fields={[{ name: 'item_id', label: 'Item', type: 'lookup', lookup: 'inventory_items', required: true, full: true }, { name: 'quantity', label: 'Quantity', type: 'number', required: true }, ...(txn.txn_type === 'IN' ? [{ name: 'unit_price', label: 'Unit price', type: 'number' }] : [{ name: 'issued_to', label: 'Issued to (dept / person)' }]), { name: 'reference', label: 'Reference / Bill no' }, { name: 'txn_date', label: 'Date', type: 'date' }, { name: 'notes', label: 'Notes', type: 'textarea' }]} />}
      </Modal>
    </>
  );
}

/* ======================= TRANSPORT ======================= */
export function Transport() {
  const { can } = useAuth();
  const [tab, setTab] = useState('enrollments');
  const [rk, setRk] = useState(0);
  const { data: s } = useFetch('/transport/summary', null, [rk]);
  const [pass, setPass] = useState(null);
  const [collect, setCollect] = useState(null);
  const doCollect = async () => { try { await api.post(`/transport/enrollments/${collect.id}/collect`, collect.form); toast.success('Transport fee collected'); setCollect(null); setRk((k) => k + 1); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="Transport Management" subtitle="Vehicles, routes, charges and students enrolled with fees, dues and validity." />
      {s && <div className="grid g4 mb">
        <Stat icon={Bus} label="Vehicles" value={s.vehicles} hint={`${s.insurance_due} insurance due soon`} /><Stat icon={Route} label="Routes" value={s.routes} tone="info" />
        <Stat icon={Users} label="Active passes" value={s.active} hint={`${s.expired} expired`} tone="success" /><Stat icon={IndianRupee} label="Fees collected" value={inrShort(s.collected)} tone="accent" />
      </div>}
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'enrollments', label: 'Students Enrolled' }, { key: 'routes', label: 'Routes & Charges' }, { key: 'vehicles', label: 'Vehicles' }]} />
      {tab === 'enrollments' && <CrudTable resource="transport_enrollments" module="transport" title="Enrollment" reloadKey={rk}
        filters={[{ name: 'route_id', label: 'Route', type: 'lookup', lookup: 'routes' }, { name: 'expired', label: 'Validity', options: [{ value: 'false', label: 'Valid' }, { value: 'true', label: 'Expired' }] }]}
        columns={[{ label: 'Pass', key: 'pass_no', render: (r) => <span className="mono">{r.pass_no}</span> }, { label: 'Student', key: 'student_name', render: (r) => <><b>{r.student_name}</b><div className="tiny faint">{r.admission_no} · {r.course_name}</div></> }, { label: 'Route', key: 'route_name', render: (r) => <>{r.route_name}<div className="tiny faint">{r.pickup_point} · {r.vehicle_no}</div></> },
          { label: 'Enrolled', key: 'start_date', render: (r) => fmtDate(r.start_date) }, { label: 'Valid till', key: 'valid_till', render: (r) => <span style={{ color: r.expired ? 'var(--danger)' : undefined }}>{fmtDate(r.valid_till)}</span> },
          { label: 'Fee/mo', num: true, render: (r) => inr(r.monthly_fee) }, { label: 'Paid', num: true, render: (r) => inr(r.fee_paid) }, { label: 'Dues', num: true, render: (r) => <b style={{ color: r.dues > 0 ? 'var(--danger)' : 'var(--success)' }}>{inr(r.dues)}</b> }, { label: 'Status', render: (r) => <Badge>{r.expired ? 'Expired' : r.status}</Badge> }]}
        fields={[{ name: 'student_id', label: 'Student', type: 'lookup', lookup: 'students', required: true, full: true, showIf: (v) => !v.id }, { name: 'route_id', label: 'Route', type: 'lookup', lookup: 'routes', required: true }, { name: 'pickup_point', label: 'Pickup point' }, { name: 'start_date', label: 'Enrolled on', type: 'date', required: true }, { name: 'valid_till', label: 'Valid till', type: 'date', required: true }, { name: 'monthly_fee', label: 'Monthly fee (blank = route fee)', type: 'number' }, { name: 'status', label: 'Status', type: 'select', options: ['Active', 'Inactive', 'Expired'] }]}
        initial={{ start_date: today(), status: 'Active' }} canDeleteRow={(r) => !+r.fee_paid}
        rowActions={(r) => <><button className="btn btn-xs" onClick={() => setPass(r)}><Printer size={13} /> Pass</button>{can('transport', true) && <button className="btn btn-xs btn-primary" onClick={() => setCollect({ ...r, form: { amount: r.monthly_fee, months: 1, extend: true, payment_mode: 'Cash' } })}>Collect</button>}</>} />}
      {tab === 'routes' && <CrudTable resource="transport_routes" module="transport" title="Route"
        columns={[{ label: 'Route', key: 'name', render: (r) => <b>{r.name}</b> }, { label: 'Stops', key: 'stops', render: (r) => <span className="small">{r.stops}</span> }, { label: 'Vehicle', render: (r) => <>{r.vehicle_no}<div className="tiny faint">{r.driver_name} {r.driver_phone}</div></> }, { label: 'Timing', render: (r) => `${fmtTime(r.pickup_time)} / ${fmtTime(r.drop_time)}` }, { label: 'Students', render: (r) => `${r.students}/${r.capacity || '—'}` }, { label: 'Monthly fee', num: true, render: (r) => <b>{inr(r.monthly_fee)}</b> }]}
        fields={[{ name: 'name', label: 'Route name', required: true }, { name: 'vehicle_id', label: 'Vehicle', type: 'lookup', lookup: 'vehicles' }, { name: 'monthly_fee', label: 'Monthly charge (₹)', type: 'number', required: true }, { name: 'pickup_time', label: 'Pickup time', type: 'time' }, { name: 'drop_time', label: 'Drop time', type: 'time' }, { name: 'stops', label: 'Stops (comma separated)', type: 'textarea' }]} />}
      {tab === 'vehicles' && <CrudTable resource="vehicles" module="transport" title="Vehicle"
        columns={[{ label: 'Vehicle', key: 'vehicle_no', render: (r) => <><b className="mono">{r.vehicle_no}</b><div className="tiny faint">{r.vehicle_type} · {r.model}</div></> }, { label: 'Capacity', key: 'capacity', num: true }, { label: 'Students', key: 'students', num: true }, { label: 'Driver', render: (r) => <>{r.driver_name}<div className="tiny faint">{r.driver_phone} · {r.driver_license}</div></> }, { label: 'Insurance', render: (r) => <span style={{ color: r.insurance_expiry < today() ? 'var(--danger)' : undefined }}>{fmtDate(r.insurance_expiry)}</span> }, { label: 'Fitness', render: (r) => fmtDate(r.fitness_expiry) }, { label: 'Status', render: (r) => <Badge>{r.status}</Badge> }]}
        fields={[{ name: 'vehicle_no', label: 'Vehicle number', required: true }, { name: 'vehicle_type', label: 'Type', type: 'select', options: ['Bus', 'Mini Bus', 'Van', 'Car'] }, { name: 'model', label: 'Model' }, { name: 'capacity', label: 'Capacity', type: 'number' }, { name: 'driver_name', label: 'Driver name' }, { name: 'driver_phone', label: 'Driver phone' }, { name: 'driver_license', label: 'Driver license' }, { name: 'insurance_expiry', label: 'Insurance expiry', type: 'date' }, { name: 'fitness_expiry', label: 'Fitness expiry', type: 'date' }, { name: 'status', label: 'Status', type: 'select', options: ['Active', 'Under Repair', 'Inactive'] }]}
        initial={{ vehicle_type: 'Bus', status: 'Active' }} />}
      <Modal open={!!pass} onClose={() => setPass(null)} title="Transport Pass" printable>{pass && <TransportPass e={pass} />}</Modal>
      <Modal open={!!collect} onClose={() => setCollect(null)} title="Collect Transport Fee" size="sm" footer={<><button className="btn" onClick={() => setCollect(null)}>Cancel</button><button className="btn btn-primary" onClick={doCollect}>Collect {collect && inr(collect.form.amount)}</button></>}>
        {collect && <div className="grid" style={{ gap: 12 }}>
          <div><b>{collect.student_name}</b><div className="small muted">{collect.route_name} · dues {inr(collect.dues)}</div></div>
          <div className="form-grid">
            <div className="field"><label>Months</label><input type="number" className="input" min={1} value={collect.form.months} onChange={(e) => setCollect({ ...collect, form: { ...collect.form, months: e.target.value, amount: e.target.value * collect.monthly_fee } })} /></div>
            <div className="field"><label>Amount</label><input type="number" className="input" value={collect.form.amount} onChange={(e) => setCollect({ ...collect, form: { ...collect.form, amount: e.target.value } })} /></div>
          </div>
          <div className="field"><label>Mode</label><select className="input" value={collect.form.payment_mode} onChange={(e) => setCollect({ ...collect, form: { ...collect.form, payment_mode: e.target.value } })}>{['Cash', 'UPI', 'Card', 'Cheque', 'Bank Transfer'].map((m) => <option key={m}>{m}</option>)}</select></div>
          <label className="check"><input type="checkbox" checked={collect.form.extend} onChange={(e) => setCollect({ ...collect, form: { ...collect.form, extend: e.target.checked } })} /> Extend pass validity by these months</label>
        </div>}
      </Modal>
    </>
  );
}

/* ======================= CANTEEN ======================= */
export function Canteen() {
  const { can } = useAuth();
  const editable = can('canteen', true);
  const [tab, setTab] = useState('consume');
  const [rk, setRk] = useState(0);
  const rep = useFetch(tab === 'reports' ? '/canteen/report' : null, null, [rk]);
  const [gen, setGen] = useState(null);
  const [iss, setIss] = useState(null);
  const [cons, setCons] = useState({ code: '', amount: '', description: '' });
  const [last, setLast] = useState(null);
  const generate = async () => { try { const r = await api.post('/canteen/coupons/generate', gen); toast.success(`${r.created} coupons created (${r.codes[0]} – ${r.codes[r.codes.length - 1]})`); setGen(null); setRk((k) => k + 1); } catch (e) { toast.error(e); } };
  const issue = async () => { try { const r = await api.post('/canteen/coupons/issue', iss); toast.success(`${r.issued} coupons issued`); setIss(null); setRk((k) => k + 1); } catch (e) { toast.error(e); } };
  const consume = async (e) => { e.preventDefault(); try { const r = await api.post('/canteen/coupons/consume', cons); setLast(r); toast.success('Coupon redeemed'); setCons({ code: '', amount: '', description: '' }); setRk((k) => k + 1); } catch (er) { toast.error(er); } };
  return (
    <>
      <PageHeader title="Canteen" subtitle="Food coupons issue & consumption, non-coupon receipts and reports.">
        {editable && <><button className="btn" onClick={() => setGen({ count: 20, value: 50 })}><Plus size={16} /> Add Coupons</button><button className="btn btn-primary" onClick={() => setIss({ count: 5, value: 50 })}><Ticket size={16} /> Issue to Student</button></>}
      </PageHeader>
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'consume', label: 'Redeem Coupon' }, { key: 'coupons', label: 'Coupons' }, { key: 'receipts', label: 'Receipts' }, { key: 'reports', label: 'Reports' }]} />
      {tab === 'consume' && (
        <div className="grid g2">
          <form className="card card-pad" onSubmit={consume}>
            <h3 className="mb">Consumption entry</h3>
            <p className="small muted">Enter the coupon code number and its price value only.</p>
            <div className="grid" style={{ gap: 12 }}>
              <div className="field"><label>Coupon code</label><input className="input mono" style={{ height: 48, fontSize: 18 }} placeholder="CPN00001" value={cons.code} onChange={(e) => setCons({ ...cons, code: e.target.value.toUpperCase() })} required /></div>
              <div className="field"><label>Price value (₹)</label><input className="input" type="number" style={{ height: 48, fontSize: 18 }} value={cons.amount} onChange={(e) => setCons({ ...cons, amount: e.target.value })} required /></div>
              <div className="field"><label>Item (optional)</label><input className="input" value={cons.description} onChange={(e) => setCons({ ...cons, description: e.target.value })} placeholder="Veg Thali" /></div>
              {editable && <button className="btn btn-primary btn-lg">Redeem</button>}
            </div>
          </form>
          <div className="card card-pad">{last ? <div className="center"><Ticket size={48} color="var(--success)" /><h2>Redeemed {inr(last.amount)}</h2><p className="muted">Receipt {last.receipt_no} · {last.description}</p></div> : <Empty text="Last redemption will appear here" icon={Ticket} />}</div>
        </div>
      )}
      {tab === 'coupons' && <CrudTable resource="canteen_coupons" module="canteen" title="Coupon" reloadKey={rk} canCreate={false} canDelete={true} canDeleteRow={(r) => r.status === 'Available'}
        filters={[{ name: 'status', label: 'Status', options: ['Available', 'Issued', 'Consumed'] }]}
        columns={[{ label: 'Code', key: 'code', render: (r) => <span className="mono bold">{r.code}</span> }, { label: 'Value', num: true, render: (r) => inr(r.value) }, { label: 'Student', key: 'student_name', render: (r) => r.student_name ? <>{r.student_name}<div className="tiny faint">{r.admission_no}</div></> : '—' }, { label: 'Issued', render: (r) => fmtDate(r.issued_date) }, { label: 'Consumed', render: (r) => r.consumed_date ? fmtDateTime(r.consumed_date) : '—' }, { label: 'Status', render: (r) => <Badge>{r.status}</Badge> }]} />}
      {tab === 'receipts' && <CrudTable resource="canteen_receipts" module="canteen" title="Non-Coupon Receipt" reloadKey={rk}
        filters={[{ name: 'receipt_type', label: 'Type', options: ['Coupon', 'Non-Coupon'] }, { name: 'from', label: 'From', type: 'date' }, { name: 'to', label: 'To', type: 'date' }]}
        columns={[{ label: 'Receipt', key: 'receipt_no', render: (r) => <span className="mono">{r.receipt_no}</span> }, { label: 'Date', render: (r) => fmtDateTime(r.receipt_date) }, { label: 'Type', render: (r) => <Badge color={r.receipt_type === 'Coupon' ? 'purple' : 'blue'} plain>{r.receipt_type}</Badge> }, { label: 'Description', key: 'description' }, { label: 'Coupon / Student', render: (r) => r.coupon_code ? <span className="small">{r.coupon_code} · {r.student_name}</span> : '—' }, { label: 'Mode', key: 'payment_mode' }, { label: 'Amount', num: true, render: (r) => <b>{inr(r.amount)}</b> }]}
        fields={[{ name: 'description', label: 'Description', required: true }, { name: 'amount', label: 'Amount', type: 'number', required: true }, { name: 'payment_mode', label: 'Mode', type: 'select', options: ['Cash', 'UPI', 'Card'] }]} initial={{ payment_mode: 'Cash' }} canEditRow={() => false} canDeleteRow={(r) => r.receipt_type === 'Non-Coupon'} />}
      {tab === 'reports' && (rep.loading || !rep.data ? <Loading /> : (
        <div className="grid">
          <div className="grid g4">
            <Stat icon={Ticket} label="Total coupons added" value={rep.data.coupons.total_added} hint={inr(rep.data.coupons.total_value)} /><Stat icon={Ticket} label="Issued (unused)" value={rep.data.coupons.issued} hint={inr(rep.data.coupons.issued_value)} tone="warning" />
            <Stat icon={Ticket} label="Consumed" value={rep.data.coupons.consumed} hint={inr(rep.data.coupons.consumed_value)} tone="success" /><Stat icon={IndianRupee} label="Non-coupon receipts" value={inr(rep.data.receipts.non_coupon_amount)} hint={`${rep.data.receipts.non_coupon_count} receipts · All ${inr(rep.data.receipts.amount)}`} tone="info" />
          </div>
          <div className="card"><div className="card-head"><h3>Daily receipts (last 30 days)</h3></div><div className="card-body" style={{ height: 280 }}>
            <ResponsiveContainer><BarChart data={rep.data.daily.map((d) => ({ ...d, day: fmtDate(d.day).slice(0, 6) }))}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} /><XAxis dataKey="day" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} width={50} /><Tooltip formatter={(v) => inr(v)} {...tip} /><Legend wrapperStyle={{ fontSize: 12 }} /><Bar dataKey="coupon" name="Coupon" stackId="a" fill="#6366f1" /><Bar dataKey="non_coupon" name="Non-coupon" stackId="a" fill="#06b6d4" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div></div>
        </div>
      ))}
      <Modal open={!!gen} onClose={() => setGen(null)} title="Add coupon codes" size="sm" footer={<><button className="btn" onClick={() => setGen(null)}>Cancel</button><button className="btn btn-primary" onClick={generate}>Generate</button></>}>
        {gen && <div className="form-grid"><div className="field"><label>Number of coupons</label><input type="number" className="input" value={gen.count} onChange={(e) => setGen({ ...gen, count: e.target.value })} /></div><div className="field"><label>Value each (₹)</label><input type="number" className="input" value={gen.value} onChange={(e) => setGen({ ...gen, value: e.target.value })} /></div></div>}
      </Modal>
      <Modal open={!!iss} onClose={() => setIss(null)} title="Issue coupons to student" size="sm" footer={<><button className="btn" onClick={() => setIss(null)}>Cancel</button><button className="btn btn-primary" disabled={!iss?.student_id} onClick={issue}>Issue</button></>}>
        {iss && <div className="grid" style={{ gap: 12 }}><div className="field"><label>Student</label><LookupSelect lookup="students" value={iss.student_id} onChange={(v) => setIss({ ...iss, student_id: v })} /></div>
          <div className="form-grid"><div className="field"><label>How many</label><input type="number" className="input" value={iss.count} onChange={(e) => setIss({ ...iss, count: e.target.value })} /></div><div className="field"><label>Coupon value</label><select className="input" value={iss.value} onChange={(e) => setIss({ ...iss, value: e.target.value })}>{[20, 50, 100].map((v) => <option key={v} value={v}>₹{v}</option>)}</select></div></div></div>}
      </Modal>
    </>
  );
}

export { Boxes, ShoppingCart };
