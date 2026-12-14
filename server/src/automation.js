// Automatic jobs of every school. Each job is off until the school switches it on in System Management → Settings.
// On a normal server startScheduler() (backup.js) runs runAutomation() every hour; on Vercel a Cron Job calls
// /api/cron/automation every hour. Each job remembers when it last ran (settings: *_last), so running it often is safe.
const { one, many, query, pmany, runInSchool } = require('./db');
const { todayISO, addDaysISO, closedReason, notify } = require('./services');

const MONTH = (ym) => new Date(ym + '-01T00:00:00').toLocaleString('en-IN', { month: 'long', year: 'numeric' });
const prevMonthOf = (ym) => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

async function settingsMap() {
  const { SETTING_DEFAULTS } = require('./routes/system');
  const rows = await many('SELECT key, value FROM settings');
  return { ...SETTING_DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.value])) };
}
const setMarker = (key, value) => query('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [key, String(value)]);

// people told about what the automatic jobs did
async function notifyRoles(roles, title, message, link) {
  const users = await many('SELECT id FROM users WHERE role = ANY($1::text[]) AND is_active', [roles]);
  for (const u of users) await notify(u.id, title, message, link);
}

// Fee types that are due in a month: monthly ones every month, quarterly ones at the start of each quarter of the
// Indian school year (April, July, October, January), yearly ones in April
function feeTypesDueIn(structures, month) {
  const m = +month.slice(5, 7);
  const types = new Set();
  for (const f of structures) {
    if (f.frequency === 'Monthly') types.add(f.fee_type);
    else if (f.frequency === 'Quarterly' && [4, 7, 10, 1].includes(m)) types.add(f.fee_type);
    else if (f.frequency === 'Yearly' && m === 4) types.add(f.fee_type);
  }
  return [...types];
}

const { tenant } = require('./db');
const { moduleOn } = require('./modules');
const hasModule = (m) => { const t = tenant(); return moduleOn(m, t && t.modules); };

async function autoInvoices(s, today) {
  if (s.auto_invoices !== 'true' || !hasModule('fees')) return null;
  const month = today.slice(0, 7);
  if (s.auto_invoice_last === month || +today.slice(8, 10) < +s.auto_invoice_day) return null;
  const { generateFeeInvoices } = require('./routes/finance');
  const structures = await many('SELECT DISTINCT fee_type, frequency FROM fee_structures');
  const due = addDaysISO(`${month}-${String(s.auto_invoice_day).padStart(2, '0')}`, +s.auto_invoice_due_days || 0);
  const out = { month, created: 0, skipped: 0, fee_types: [] };
  for (const fee_type of feeTypesDueIn(structures, month)) {
    try {
      const r = await generateFeeInvoices({ fee_type, due_date: due, onlyNewThisMonth: true });
      out.created += r.created; out.skipped += r.skipped; out.fee_types.push(fee_type);
    } catch (e) { if (e.status !== 400) throw e; } // e.g. no active students
  }
  await setMarker('auto_invoice_last', month);
  if (out.created) await notifyRoles(['admin', 'accountant'], 'Fee invoices made', `${out.created} invoice(s) for ${MONTH(month)} were made automatically (${out.fee_types.join(', ')}), due on ${due}.`, '/app/fees/invoices');
  return out;
}

async function autoPayroll(s, today) {
  if (s.auto_payroll !== 'true' || !hasModule('hr')) return null;
  const month = prevMonthOf(today.slice(0, 7));
  if (s.auto_payroll_last === month || +today.slice(8, 10) < +s.auto_payroll_day) return null;
  // a month that HR already worked on is never changed by the automatic run
  const done = await one('SELECT COUNT(*)::int AS n FROM payroll WHERE pay_month=$1', [month]);
  let out = { month, generated: 0, already: done.n > 0 };
  if (!done.n) {
    const { generatePayroll } = require('./routes/finance');
    out = { month, ...(await generatePayroll(month)) };
    if (out.generated) await notifyRoles(['admin', 'accountant'], 'Payroll ready', `Payroll of ${MONTH(month)} was made automatically for ${out.generated} staff. Check it and mark salaries paid.`, '/app/hr/payroll');
  }
  await setMarker('auto_payroll_last', month);
  return out;
}

// Today in numbers, for the principal: attendance, staff away, fees, and what is waiting for a decision
async function dailySummary(date = todayISO()) {
  const closed = await closedReason(date, 'Students');
  const students = (await one(`SELECT COUNT(*)::int AS n FROM students WHERE status='Active'`)).n;
  const att = await one(`SELECT COUNT(DISTINCT a.student_id)::int AS marked,
      COUNT(DISTINCT a.student_id) FILTER (WHERE a.status='Present')::int AS present,
      COUNT(DISTINCT a.student_id) FILTER (WHERE a.status='Absent')::int AS absent,
      COUNT(DISTINCT a.student_id) FILTER (WHERE a.status='Late')::int AS late,
      COUNT(DISTINCT a.student_id) FILTER (WHERE a.status='Leave')::int AS on_leave
    FROM attendance a JOIN students s ON s.id=a.student_id AND s.status='Active' WHERE a.att_date=$1 AND a.subject_id IS NULL`, [date]);
  // classes / sections with students whose attendance is not marked yet
  const notMarked = closed ? [] : await many(`SELECT c.name AS course_name, s.section, COUNT(*)::int AS students FROM students s JOIN courses c ON c.id=s.course_id
      WHERE s.status='Active' AND NOT EXISTS (SELECT 1 FROM attendance a JOIN students x ON x.id=a.student_id WHERE a.att_date=$1 AND a.subject_id IS NULL
        AND x.course_id=s.course_id AND x.section IS NOT DISTINCT FROM s.section)
      GROUP BY c.name, c.sort_order, s.section ORDER BY c.sort_order, s.section NULLS FIRST`, [date]);
  const staff = await one(`SELECT COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM staff_attendance a WHERE a.staff_id=st.id AND a.att_date=$1 AND a.status IN ('Absent','On Leave','Attending Course'))
        OR EXISTS (SELECT 1 FROM leaves l WHERE l.staff_id=st.id AND l.status='Approved' AND $1::date BETWEEN l.start_date AND l.end_date))::int AS away
    FROM staff st WHERE st.status='Active'`, [date]);
  const fees = await one(`SELECT COALESCE(SUM(amount + COALESCE(fine,0)) FILTER (WHERE NOT is_refund),0)::numeric AS collected,
      COALESCE(SUM(amount) FILTER (WHERE is_refund),0)::numeric AS refunded, COUNT(DISTINCT receipt_no) FILTER (WHERE NOT is_refund)::int AS receipts
    FROM fee_payments WHERE payment_date=$1`, [date]);
  const dues = await one(`SELECT COALESCE(SUM(amount - COALESCE(paid_amount,0)),0)::numeric AS overdue, COUNT(DISTINCT student_id)::int AS students
    FROM fee_invoices WHERE status IN ('Unpaid','Partial') AND due_date < $1`, [date]);
  const pending = await one(`SELECT
      (SELECT COUNT(*) FROM inquiries WHERE status='New')::int AS new_inquiries,
      (SELECT COUNT(*) FROM inquiries WHERE created_at::date=$1)::int AS inquiries_today,
      (SELECT COUNT(*) FROM leaves WHERE status='Pending')::int AS staff_leaves,
      (SELECT COUNT(*) FROM student_leaves WHERE status='Pending')::int AS student_leaves,
      (SELECT COUNT(*) FROM document_requests WHERE status='Pending')::int AS document_requests,
      (SELECT COUNT(*) FROM homework WHERE assigned_date=$1)::int AS homework_today`, [date]);
  return { date, closed, students, attendance: { ...att, not_marked: notMarked }, staff, fees: { ...fees, overdue: dues.overdue, overdue_students: dues.students }, pending };
}

const rupees = (n) => '₹' + Math.round(+n || 0).toLocaleString('en-IN');
function summaryText(d) {
  const parts = [];
  if (d.closed) parts.push(`School closed (${d.closed}).`);
  else {
    const pct = d.students ? Math.round((d.attendance.present + d.attendance.late) * 100 / Math.max(1, d.attendance.marked)) : 0;
    parts.push(`Attendance: ${d.attendance.marked}/${d.students} marked, ${pct}% present, ${d.attendance.absent} absent.`);
    if (d.attendance.not_marked.length) parts.push(`Not marked: ${d.attendance.not_marked.map((x) => x.course_name + (x.section ? '-' + x.section : '')).join(', ')}.`);
  }
  parts.push(`Staff away: ${d.staff.away}/${d.staff.total}.`);
  parts.push(`Fees today: ${rupees(d.fees.collected)} (${d.fees.receipts} receipt${d.fees.receipts === 1 ? '' : 's'}). Overdue: ${rupees(d.fees.overdue)} from ${d.fees.overdue_students} student(s).`);
  const waiting = [];
  if (d.pending.staff_leaves) waiting.push(`${d.pending.staff_leaves} staff leave`);
  if (d.pending.student_leaves) waiting.push(`${d.pending.student_leaves} student leave`);
  if (d.pending.document_requests) waiting.push(`${d.pending.document_requests} document request`);
  if (d.pending.new_inquiries) waiting.push(`${d.pending.new_inquiries} new inquiry`);
  if (waiting.length) parts.push(`Waiting: ${waiting.join(', ')}.`);
  return parts.join(' ');
}

async function autoSummary(s, today, hour) {
  if (s.daily_summary !== 'true' || s.daily_summary_last === today || hour < +s.daily_summary_hour) return null;
  const d = await dailySummary(today);
  await setMarker('daily_summary_last', today);
  await notifyRoles(['admin'], `Today at school (${today})`, summaryText(d), '/app');
  return { sent: true };
}

// the audit log keeps a little over a year
async function pruneAudit(s, today) {
  if (s.audit_prune_last === today) return null;
  const r = await query(`DELETE FROM audit_log WHERE at < NOW() - INTERVAL '400 days'`);
  await setMarker('audit_prune_last', today);
  return r.rowCount;
}

async function tickSchool() {
  const s = await settingsMap();
  const today = todayISO();
  const hour = new Date().getHours();
  const out = {};
  for (const [name, job] of [['invoices', () => autoInvoices(s, today)], ['payroll', () => autoPayroll(s, today)], ['summary', () => autoSummary(s, today, hour)], ['audit', () => pruneAudit(s, today)]]) {
    try { const r = await job(); if (r) out[name] = r; } catch (e) { out[name] = { error: e.message }; console.error(`[automation] ${name} failed:`, e.message); }
  }
  return out;
}

async function runAutomation() {
  const result = { schools: 0, ran: {} };
  const schools = await pmany(`SELECT code, name, schema_name, modules FROM platform.schools WHERE status='active' ORDER BY id`);
  for (const sc of schools) {
    result.schools++;
    try {
      const r = await runInSchool({ code: sc.code, name: sc.name, schema: sc.schema_name, modules: sc.modules }, tickSchool);
      if (Object.keys(r).length) result.ran[sc.code] = r;
    } catch (e) { result.ran[sc.code] = { error: e.message }; console.error(`[automation:${sc.code}] failed:`, e.message); }
  }
  return result;
}

module.exports = { runAutomation, tickSchool, dailySummary, summaryText, feeTypesDueIn, prevMonthOf };
