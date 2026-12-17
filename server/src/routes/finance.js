// Fees, HR & Payroll, Financial Accounting, Assets reports
const express = require('express');
const bcrypt = require('bcryptjs');
const { one, many, query, tx } = require('../db');
const { perm } = require('../auth');
const { todayISO, studentFull, notify, randomPassword, bad, money, assertNotFuture, isISODate, currentAcademicYear, workingDays: schoolWorkingDays, weeklyOff, isoDow, addDaysISO, concessionFor, lateFeeRule, lateFeeFor, round2, getSetting } = require('../services');
const PAYMENT_MODES = ['Cash', 'UPI', 'Card', 'Cheque', 'Bank Transfer', 'Online'];
const { nextCode, STUDENT_NAME } = require('../resources');

const r = express.Router();

/* ======================= FEES ======================= */
// Makes invoices of one fee type for a class / section / one student / every active student.
// Monthly and quarterly fees get the month in their name, so every month has its own invoice (Tuition Fee - April 2026),
// and an invoice that already exists is never made twice. Used by Fees → Invoices and by the automatic monthly run.
// onlyNewThisMonth: also skip a student who already has an invoice of this fee type due in the same month (automatic run)
async function generateFeeInvoices({ course_id, student_id, fee_type, due_date, description, section, amount: rawAmount, onlyNewThisMonth = false }) {
  if (!fee_type || !due_date) throw bad('Fee type and due date are required');
  if (!isISODate(due_date)) throw bad('Due date is not valid');
  const amount = rawAmount === '' || rawAmount == null ? null : money(rawAmount, 'Amount', { allowZero: false });
  const ay = { value: await currentAcademicYear() };
  const students = student_id ? await many(`SELECT id, course_id, academic_year FROM students WHERE id=$1 AND status='Active'`, [student_id])
    : await many(`SELECT id, course_id, academic_year FROM students WHERE status='Active' AND ($1::int IS NULL OR course_id=$1) AND ($2::text IS NULL OR section=$2)`, [course_id || null, section || null]);
  if (!students.length) throw bad('No active students match this selection');
  const monthLabel = new Date(due_date + 'T00:00:00').toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  const monthStart = due_date.slice(0, 7) + '-01';
  let created = 0, skipped = 0, concessions = 0;
  await tx(async (c) => {
    for (const s of students) {
      let amt = amount; let refundable = false;
      const fs = (await c.query('SELECT * FROM fee_structures WHERE course_id=$1 AND fee_type=$2', [s.course_id, fee_type])).rows[0];
      if (!amt) {
        if (!fs) { skipped++; continue; }
        amt = fs.amount; refundable = fs.refundable;
      }
      const freq = fs ? fs.frequency : null;
      const desc = description || (['Monthly', 'Quarterly'].includes(freq) ? `${fee_type} - ${monthLabel}` : fee_type);
      const year = s.academic_year || (ay && ay.value);
      const dup = await c.query('SELECT 1 FROM fee_invoices WHERE student_id=$1 AND description=$2 AND academic_year=$3', [s.id, desc, year]);
      if (dup.rowCount) { skipped++; continue; }
      if (onlyNewThisMonth && (await c.query(`SELECT 1 FROM fee_invoices WHERE student_id=$1 AND fee_type=$2 AND status<>'Cancelled' AND (due_date >= $3::date OR created_at >= $3::date)`, [s.id, fee_type, monthStart])).rowCount) { skipped++; continue; }
      const conc = await concessionFor(c, s.id, fee_type, year, amt);
      if (conc) concessions++;
      const net = round2(+amt - conc);
      const no = await nextCode('fee_invoices', 'invoice_no', 'INV', 6, c);
      await c.query('INSERT INTO fee_invoices (invoice_no, student_id, fee_type, description, amount, gross_amount, concession, due_date, academic_year, refundable, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [no, s.id, fee_type, desc, net, amt, conc, due_date, year, refundable, net > 0 ? 'Unpaid' : 'Paid']);
      created++;
    }
  });
  return { created, skipped, concessions };
}

r.post('/fees/generate', perm('fees', true), async (req, res, next) => {
  try {
    const b = req.body || {};
    res.json(await generateFeeInvoices({ course_id: b.course_id, student_id: b.student_id, fee_type: b.fee_type, due_date: b.due_date, description: b.description, section: b.section, amount: b.amount }));
  } catch (e) { next(e); }
});

r.post('/fees/collect', perm('fees', true), async (req, res, next) => {
  try {
    const { student_id, allocations = [], payment_mode = 'Cash', reference_no, remarks, payment_date } = req.body;
    if (!Array.isArray(allocations) || !allocations.every((a) => a && typeof a === 'object')) return res.status(400).json({ error: 'Choose the invoices to pay' });
    const lines = allocations.filter((a) => +a.amount > 0);
    if (!student_id || !lines.length) return res.status(400).json({ error: 'Select at least one invoice with amount' });
    if (allocations.some((a) => !(+a.amount >= 0) || !isFinite(+a.amount))) return res.status(400).json({ error: 'Amounts cannot be negative' });
    if (new Set(lines.map((a) => String(a.invoice_id))).size !== lines.length) return res.status(400).json({ error: 'The same invoice is selected twice' });
    if (!PAYMENT_MODES.includes(payment_mode)) return res.status(400).json({ error: `Payment mode must be one of: ${PAYMENT_MODES.join(', ')}` });
    if (payment_mode !== 'Cash' && ['Cheque', 'Bank Transfer'].includes(payment_mode) && !reference_no) return res.status(400).json({ error: `Reference / ${payment_mode === 'Cheque' ? 'cheque' : 'transaction'} number is required for ${payment_mode}` });
    assertNotFuture(payment_date, 'Payment date');
    const discount = money(req.body.discount, 'Discount');
    // late fee: worked out from the school's rule when the counter does not type a fine
    const rule = await lateFeeRule();
    const lineInvoices = await many('SELECT * FROM fee_invoices WHERE id = ANY($1::int[]) AND student_id=$2', [lines.map((l) => +l.invoice_id), student_id]);
    const lateDue = lineInvoices.map((i) => ({ id: i.id, due: lateFeeFor(i, rule, payment_date || todayISO()) }));
    const autoFine = round2(lateDue.reduce((a, x) => a + x.due, 0));
    const fine = req.body.fine === '' || req.body.fine == null ? autoFine : money(req.body.fine, 'Fine');
    const feeTotal = lines.reduce((a, l) => a + +l.amount, 0);
    if (discount > feeTotal + fine) return res.status(400).json({ error: 'Discount cannot be more than the amount being paid' });
    const receipt = await tx(async (c) => {
      const no = await nextCode('fee_payments', 'receipt_no', 'RCP', 6, c);
      let first = true;
      for (const a of lines) {
        const inv = (await c.query('SELECT * FROM fee_invoices WHERE id=$1 AND student_id=$2 FOR UPDATE', [a.invoice_id, student_id])).rows[0];
        if (!inv) throw Object.assign(new Error('Invoice not found'), { status: 404 });
        if (!['Unpaid', 'Partial'].includes(inv.status)) throw bad(`${inv.description} is already ${inv.status}`);
        const bal = +inv.amount - +inv.paid_amount;
        const disc = first ? +discount : 0;
        if (+a.amount > bal + 0.001) throw Object.assign(new Error(`Amount exceeds balance for ${inv.description} (₹${bal})`), { status: 400 });
        await c.query(`INSERT INTO fee_payments (receipt_no, student_id, invoice_id, fee_type, amount, fine, discount, payment_mode, reference_no, payment_date, remarks, collected_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10,CURRENT_DATE),$11,$12)`,
          [no, student_id, inv.id, inv.fee_type, a.amount, first ? fine : 0, disc, payment_mode, reference_no || null, payment_date || null, remarks || null, req.user.id]);
        const paid = +inv.paid_amount + +a.amount;
        await c.query('UPDATE fee_invoices SET paid_amount=$1, status=$2 WHERE id=$3', [paid, paid >= +inv.amount ? 'Paid' : 'Partial', inv.id]);
        first = false;
      }
      // the fine collected settles the late fee of these invoices (so it is not asked again)
      let left = fine;
      for (const x of lateDue) {
        if (left <= 0) break;
        const part = Math.min(left, x.due);
        if (part > 0) await c.query('UPDATE fee_invoices SET late_fee_paid = late_fee_paid + $1 WHERE id=$2', [part, x.id]);
        left = round2(left - part);
      }
      return no;
    });
    const s = await one('SELECT user_id FROM students WHERE id=$1', [student_id]);
    if (s) await notify(s.user_id, 'Fee payment received', `Payment received. Receipt ${receipt}.`, '/my/fees');
    res.status(201).json({ receipt_no: receipt });
  } catch (e) { next(e); }
});

r.post('/fees/refund', perm('fees', true), async (req, res, next) => {
  try {
    const { invoice_id, amount, payment_mode = 'Bank Transfer', reference_no, remarks } = req.body;
    const out = await tx(async (c) => {
      const inv = (await c.query('SELECT * FROM fee_invoices WHERE id=$1 FOR UPDATE', [invoice_id])).rows[0];
      if (!inv) throw Object.assign(new Error('Invoice not found'), { status: 404 });
      if (!inv.refundable) throw Object.assign(new Error('This fee is not refundable'), { status: 400 });
      if (inv.status === 'Refunded') throw Object.assign(new Error('Already refunded'), { status: 400 });
      if (!(+inv.paid_amount > 0)) throw bad('Nothing has been paid on this invoice');
      const amt = amount === '' || amount == null ? +inv.paid_amount : money(amount, 'Refund amount', { allowZero: false });
      if (+amt > +inv.paid_amount) throw Object.assign(new Error('Refund exceeds paid amount'), { status: 400 });
      if (!PAYMENT_MODES.includes(payment_mode)) throw bad('Invalid payment mode');
      const no = await nextCode('fee_payments', 'receipt_no', 'RCP', 6, c);
      await c.query(`INSERT INTO fee_payments (receipt_no, student_id, invoice_id, fee_type, amount, payment_mode, reference_no, is_refund, remarks, collected_by) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8,$9)`,
        [no, inv.student_id, inv.id, inv.fee_type, amt, payment_mode, reference_no || null, remarks || 'Refund', req.user.id]);
      await c.query(`UPDATE fee_invoices SET status='Refunded' WHERE id=$1`, [inv.id]);
      return no;
    });
    res.json({ receipt_no: out });
  } catch (e) { next(e); }
});

// Late fee rule (Fees → Settings)
const LATE_KEYS = ['late_fee_enabled', 'late_fee_mode', 'late_fee_amount', 'late_fee_grace_days', 'late_fee_max'];
r.get('/fees/settings', perm('fees'), async (req, res, next) => {
  try { res.json(await require('./system').readSettings(LATE_KEYS)); } catch (e) { next(e); }
});
r.put('/fees/settings', perm('fees', true), async (req, res, next) => {
  try { await require('./system').saveSettings(req.body, LATE_KEYS); res.json(await require('./system').readSettings(LATE_KEYS)); } catch (e) { next(e); }
});

r.get('/fees/student/:id', perm('fees'), async (req, res, next) => {
  try {
    const s = await studentFull(req.params.id);
    if (!s) return res.status(404).json({ error: 'Not found' });
    res.json({ student: s, invoices: s.invoices, payments: s.payments, dues: s.dues });
  } catch (e) { next(e); }
});

async function receiptData(no) {
  const lines = await many(`SELECT p.*, i.description, i.invoice_no, i.amount AS invoice_amount, i.paid_amount AS invoice_paid, u.name AS collected_by_name FROM fee_payments p LEFT JOIN fee_invoices i ON i.id=p.invoice_id LEFT JOIN users u ON u.id=p.collected_by WHERE p.receipt_no=$1 ORDER BY p.id`, [no]);
  if (!lines.length) return null;
  const student = await one(`SELECT s.*, c.name AS course_name FROM students s LEFT JOIN courses c ON c.id=s.course_id WHERE s.id=$1`, [lines[0].student_id]);
  const school = await one('SELECT * FROM school_info WHERE id=1');
  const total = lines.reduce((a, l) => a + +l.amount, 0) + +lines[0].fine - +lines[0].discount;
  return { receipt_no: no, lines, student, school, total, payment_date: lines[0].payment_date, payment_mode: lines[0].payment_mode, reference_no: lines[0].reference_no, is_refund: lines[0].is_refund, fine: lines[0].fine, discount: lines[0].discount };
}
r.get('/fees/receipt/:no', perm('fees'), async (req, res, next) => {
  try {
    const d = await receiptData(req.params.no);
    if (!d) return res.status(404).json({ error: 'Receipt not found' });
    res.json(d);
  } catch (e) { next(e); }
});

r.get('/fees/reports/summary', perm('fees'), async (req, res, next) => {
  try {
    const from = req.query.from || '1900-01-01', to = req.query.to || todayISO();
    const P = [from, to];
    const totals = await one(`SELECT COALESCE(SUM(amount) FILTER (WHERE NOT is_refund),0) AS collected, COALESCE(SUM(amount) FILTER (WHERE is_refund),0) AS refunded,
      COALESCE(SUM(fine),0) AS fines, COALESCE(SUM(discount),0) AS discounts, COUNT(DISTINCT receipt_no) AS receipts FROM fee_payments WHERE payment_date BETWEEN $1 AND $2`, P);
    const byMode = await many(`SELECT payment_mode, COUNT(*) AS count, SUM(amount) AS amount FROM fee_payments WHERE NOT is_refund AND payment_date BETWEEN $1 AND $2 GROUP BY payment_mode ORDER BY amount DESC`, P);
    const byType = await many(`SELECT fee_type, SUM(amount) AS amount FROM fee_payments WHERE NOT is_refund AND payment_date BETWEEN $1 AND $2 GROUP BY fee_type ORDER BY amount DESC`, P);
    const byCourse = await many(`SELECT c.id AS course_id, c.name AS course_name,
        (SELECT COALESCE(SUM(p.amount),0) FROM fee_payments p JOIN students s ON s.id=p.student_id WHERE s.course_id=c.id AND NOT p.is_refund AND p.payment_date BETWEEN $1 AND $2) AS collected,
        (SELECT COALESCE(SUM(i.amount - i.paid_amount),0) FROM fee_invoices i JOIN students s ON s.id=i.student_id WHERE s.course_id=c.id AND i.status IN ('Unpaid','Partial')) AS pending,
        (SELECT COALESCE(SUM(i.amount - i.paid_amount),0) FROM fee_invoices i JOIN students s ON s.id=i.student_id WHERE s.course_id=c.id AND i.status IN ('Unpaid','Partial') AND i.due_date < CURRENT_DATE) AS overdue
      FROM courses c ORDER BY c.sort_order`, P);
    const pending = await one(`SELECT COALESCE(SUM(amount - paid_amount),0) AS pending, COALESCE(SUM(amount - paid_amount) FILTER (WHERE due_date < CURRENT_DATE),0) AS overdue,
      COUNT(DISTINCT student_id) AS students FROM fee_invoices WHERE status IN ('Unpaid','Partial')`);
    const deposits = await one(`SELECT COALESCE(SUM(paid_amount) FILTER (WHERE fee_type='Security Deposit' AND status<>'Refunded'),0) AS security_held,
      COALESCE(SUM(paid_amount) FILTER (WHERE refundable AND status<>'Refunded'),0) AS refundable_held,
      COALESCE(SUM(paid_amount) FILTER (WHERE NOT refundable),0) AS fixed_collected,
      COALESCE(SUM(paid_amount) FILTER (WHERE fee_type ILIKE 'Project%'),0) AS project_collected,
      COALESCE(SUM(amount) FILTER (WHERE fee_type ILIKE 'Project%'),0) AS project_billed FROM fee_invoices`);
    const monthly = await many(`SELECT TO_CHAR(payment_date,'YYYY-MM') AS month, SUM(amount) FILTER (WHERE NOT is_refund) AS collected, COALESCE(SUM(amount) FILTER (WHERE is_refund),0) AS refunded
      FROM fee_payments WHERE payment_date >= CURRENT_DATE - INTERVAL '12 months' GROUP BY 1 ORDER BY 1`);
    res.json({ totals, byMode, byType, byCourse, pending, deposits, monthly });
  } catch (e) { next(e); }
});

r.get('/fees/reports/pending', perm('fees'), async (req, res, next) => {
  try {
    const params = []; let where = '';
    if (req.query.course_id) { params.push(req.query.course_id); where = `AND s.course_id=$1`; }
    res.json(await many(`SELECT s.id AS student_id, s.admission_no, ${STUDENT_NAME} AS student_name, c.name AS course_name, s.section, s.father_name, s.father_phone,
        COUNT(i.id) AS invoices, SUM(i.amount - i.paid_amount) AS pending, SUM(i.amount - i.paid_amount) FILTER (WHERE i.due_date < CURRENT_DATE) AS overdue, MIN(i.due_date) AS oldest_due
      FROM fee_invoices i JOIN students s ON s.id=i.student_id LEFT JOIN courses c ON c.id=s.course_id
      WHERE i.status IN ('Unpaid','Partial') ${where} GROUP BY s.id, c.name, c.sort_order ORDER BY pending DESC`, params));
  } catch (e) { next(e); }
});

r.get('/fees/reports/deposits', perm('fees'), async (req, res, next) => {
  try {
    res.json(await many(`SELECT i.*, ${STUDENT_NAME} AS student_name, s.admission_no, s.status AS student_status, c.name AS course_name
      FROM fee_invoices i JOIN students s ON s.id=i.student_id LEFT JOIN courses c ON c.id=s.course_id WHERE i.refundable AND i.paid_amount > 0 ORDER BY i.status, s.admission_no`));
  } catch (e) { next(e); }
});

/* ======================= HR ======================= */
r.post('/hr/staff/:id/account', perm('hr', true), async (req, res, next) => {
  try {
    const st = await one('SELECT * FROM staff WHERE id=$1', [req.params.id]);
    if (!st) return res.status(404).json({ error: 'Staff not found' });
    const role = req.body.role || 'teacher';
    if (!['teacher', 'accountant', 'librarian', 'admin'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
    if (st.status === 'Inactive') return res.status(400).json({ error: 'This staff member is inactive' });
    const linked = st.user_id ? await one('SELECT role FROM users WHERE id=$1', [st.user_id]) : null;
    // only an administrator may create / change administrator logins
    if ((role === 'admin' || (linked && linked.role === 'admin')) && req.user.role !== 'admin') return res.status(403).json({ error: 'Only an administrator can give or change administrator access' });
    if (st.user_id === req.user.id) return res.status(400).json({ error: 'Change your own password from My Account' });
    const pwd = req.body.password || randomPassword();
    if (String(pwd).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    const username = String(req.body.username || st.staff_no).trim().toLowerCase();
    if (!/^[a-z0-9._@-]{3,80}$/.test(username)) return res.status(400).json({ error: 'Username must be 3+ characters: letters, digits, . _ - @' });
    if (st.user_id) {
      await query('UPDATE users SET password_hash=$1, role=$2, is_active=TRUE WHERE id=$3', [bcrypt.hashSync(pwd, 8), role, st.user_id]);
      const u = await one('SELECT username FROM users WHERE id=$1', [st.user_id]);
      return res.json({ username: u.username, password: pwd });
    }
    const u = await one(`INSERT INTO users (name, username, email, phone, password_hash, role) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, username`,
      [`${st.first_name} ${st.last_name || ''}`.trim(), username, st.email, st.phone, bcrypt.hashSync(pwd, 8), role]);
    await query('UPDATE staff SET user_id=$1 WHERE id=$2', [u.id, st.id]);
    res.json({ username: u.username, password: pwd });
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ error: 'Username already exists' });
    next(e);
  }
});

r.get('/hr/attendance/sheet', perm('hr'), async (req, res, next) => {
  try {
    const date = req.query.date || todayISO();
    res.json(await many(`SELECT st.id AS staff_id, st.staff_no, st.first_name || ' ' || COALESCE(st.last_name,'') AS staff_name, st.department, st.designation,
      a.status, a.time_in, a.time_out, a.remarks FROM staff st LEFT JOIN staff_attendance a ON a.staff_id=st.id AND a.att_date=$1 WHERE st.status='Active' ORDER BY st.staff_no`, [date]));
  } catch (e) { next(e); }
});
r.post('/hr/attendance/bulk', perm('hr', true), async (req, res, next) => {
  try {
    const { date = todayISO(), records = [] } = req.body;
    if (!Array.isArray(records) || !records.every((x) => x && typeof x === 'object')) return res.status(400).json({ error: 'Attendance list is not valid' });
    assertNotFuture(date, 'Attendance date');
    await tx(async (c) => {
      for (const x of records) {
        if (!x.status) continue;
        if (!['Present', 'Absent', 'On Leave', 'Attending Course', 'Half Day'].includes(x.status)) throw bad(`Invalid status "${x.status}"`);
        if (x.time_in && x.time_out && String(x.time_out) < String(x.time_in)) throw bad('Time out cannot be before time in');
        await c.query(`INSERT INTO staff_attendance (staff_id, att_date, time_in, time_out, status, remarks) VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (staff_id, att_date) DO UPDATE SET time_in=EXCLUDED.time_in, time_out=EXCLUDED.time_out, status=EXCLUDED.status, remarks=EXCLUDED.remarks`,
          [x.staff_id, date, x.time_in || null, x.time_out || null, x.status, x.remarks || null]);
      }
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

r.put('/hr/leaves/:id/decision', perm('hr', true), async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!['Approved', 'Rejected'].includes(status)) return res.status(400).json({ error: 'Status must be Approved or Rejected' });
    const cur = await one('SELECT l.*, st.user_id FROM leaves l JOIN staff st ON st.id=l.staff_id WHERE l.id=$1', [req.params.id]);
    if (!cur) return res.status(404).json({ error: 'Leave not found' });
    if (cur.status !== 'Pending') return res.status(400).json({ error: `This leave is already ${cur.status}` });
    if (cur.user_id && cur.user_id === req.user.id) return res.status(403).json({ error: 'You cannot approve or reject your own leave' });
    const l = await one('UPDATE leaves SET status=$1, approved_by=$2 WHERE id=$3 RETURNING *', [status, req.user.id, req.params.id]);
    if (status === 'Approved') {
      // staff attendance shows "On Leave" on the working days of the leave (weekly off / holidays are left alone)
      const off = await weeklyOff();
      const hol = await many(`SELECT start_date, end_date FROM calendar_events WHERE event_type='Holiday' AND audience IN ('All','Staff') AND start_date <= $2 AND end_date >= $1`, [l.start_date, l.end_date]);
      for (let d = l.start_date; d <= l.end_date; d = addDaysISO(d, 1)) {
        if (off.includes(isoDow(d)) || hol.some((h) => d >= h.start_date && d <= h.end_date)) continue;
        await query(`INSERT INTO staff_attendance (staff_id, att_date, status, remarks) VALUES ($1,$2,'On Leave',$3)
          ON CONFLICT (staff_id, att_date) DO UPDATE SET status='On Leave', remarks=EXCLUDED.remarks`, [l.staff_id, d, l.leave_type + ' leave']);
      }
    }
    const st = await one('SELECT user_id FROM staff WHERE id=$1', [l.staff_id]);
    if (st) await notify(st.user_id, `Leave ${status}`, `Your ${l.leave_type} leave (${l.start_date} to ${l.end_date}) is ${status}.`, '/my/leaves');
    // substitute teachers for the periods of the leave, when the school has switched it on (Settings)
    let substitutes = null;
    if (status === 'Approved' && require('../modules').moduleOn('timetable', req.school.modules) && (await getSetting('auto_substitute', 'false')) === 'true') {
      try { substitutes = await require('./planner').arrangeForLeave(l, req.user.id); } catch (e) { console.error('[auto substitute]', e.message); }
    }
    res.json(substitutes ? { ...l, substitutes } : l);
  } catch (e) { next(e); }
});


// Payroll of all active staff for one month (YYYY-MM). Paid lines are left alone; lines not paid yet are worked out again.
// Used by HR → Payroll and by the automatic monthly run.
async function generatePayroll(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw bad('Month (YYYY-MM) required');
  if (month > todayISO().slice(0, 7)) throw bad('Payroll cannot be generated for a future month');
  const [y, m] = month.split('-').map(Number);
  const start = `${month}-01`;
  const endISO = `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
  // working days of the month: weekly off days and staff holidays (School Calendar) are not counted
  const wd = Math.max(1, await schoolWorkingDays(start, endISO));
  const staff = await many(`SELECT * FROM staff WHERE status='Active'`);
  let generated = 0, skipped = 0;
  await tx(async (c) => {
    for (const s of staff) {
      if (s.joining_date && s.joining_date > endISO) { skipped++; continue; } // joined after this month
      const ex = (await c.query('SELECT * FROM payroll WHERE staff_id=$1 AND pay_month=$2', [s.id, month])).rows[0];
      if (ex && ex.status === 'Paid') { skipped++; continue; }
      // unpaid days = approved Unpaid leave days + Absent days (from staff attendance)
      // unpaid leave: only its working days inside this month
      let unpaidLeave = 0;
      for (const lv of (await c.query(`SELECT start_date, end_date FROM leaves WHERE staff_id=$1 AND status='Approved' AND leave_type='Unpaid' AND start_date <= $3 AND end_date >= $2`, [s.id, start, endISO])).rows) {
        unpaidLeave += await schoolWorkingDays(lv.start_date > start ? lv.start_date : start, lv.end_date < endISO ? lv.end_date : endISO, c);
      }
      // joined during this month: the working days before joining are not paid
      const beforeJoining = s.joining_date && s.joining_date > start ? await schoolWorkingDays(start, addDaysISO(s.joining_date, -1), c) : 0;
      const absent = (await c.query(`SELECT COUNT(*)::int AS d FROM staff_attendance WHERE staff_id=$1 AND att_date BETWEEN $2 AND $3 AND status='Absent'`, [s.id, start, endISO])).rows[0].d;
      const halfDays = (await c.query(`SELECT COUNT(*)::int AS d FROM staff_attendance WHERE staff_id=$1 AND att_date BETWEEN $2 AND $3 AND status='Half Day'`, [s.id, start, endISO])).rows[0].d;
      const unpaidDays = Math.min(wd, +unpaidLeave + absent + halfDays * 0.5 + beforeJoining);
      const gross = +s.basic_salary + +s.allowances;
      const leaveDed = Math.min(gross, Math.round((gross / wd) * unpaidDays));
      // salary advance recovery (max 25% of gross per month, never more than what is left after leave deduction)
      const adv = (await c.query(`SELECT COALESCE(SUM(amount - recovered),0) AS o FROM salary_advances WHERE staff_id=$1 AND status='Open'`, [s.id])).rows[0].o;
      const advDed = Math.max(0, Math.min(+adv, Math.round(gross * 0.25), gross - leaveDed));
      const net = gross - leaveDed - advDed;
      await c.query(`INSERT INTO payroll (staff_id, pay_month, working_days, present_days, unpaid_leave_days, basic, allowances, leave_deduction, advance_deduction, net_salary, status)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Generated')
        ON CONFLICT (staff_id, pay_month) DO UPDATE SET working_days=EXCLUDED.working_days, present_days=EXCLUDED.present_days, unpaid_leave_days=EXCLUDED.unpaid_leave_days,
          basic=EXCLUDED.basic, allowances=EXCLUDED.allowances, leave_deduction=EXCLUDED.leave_deduction, advance_deduction=EXCLUDED.advance_deduction,
          net_salary=EXCLUDED.net_salary + COALESCE(payroll.bonus,0) - COALESCE(payroll.other_deduction,0)`,
        [s.id, month, wd, wd - unpaidDays, unpaidDays, s.basic_salary, s.allowances, leaveDed, advDed, net]);
      generated++;
    }
  });
  return { generated, skipped, working_days: wd };
}

r.post('/hr/payroll/generate', perm('hr', true), async (req, res, next) => {
  try { res.json(await generatePayroll(req.body && req.body.month)); } catch (e) { next(e); }
});

r.post('/hr/payroll/:id/pay', perm('hr', true), async (req, res, next) => {
  try {
    assertNotFuture(req.body.paid_date, 'Paid date');
    const out = await tx(async (c) => {
      const p = (await c.query('SELECT * FROM payroll WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!p) throw Object.assign(new Error('Payroll not found'), { status: 404 });
      if (p.status === 'Paid') throw Object.assign(new Error('Already paid'), { status: 400 });
      // recover advances
      let toRecover = +p.advance_deduction;
      const advs = (await c.query(`SELECT * FROM salary_advances WHERE staff_id=$1 AND status='Open' ORDER BY advance_date`, [p.staff_id])).rows;
      for (const a of advs) {
        if (toRecover <= 0) break;
        const take = Math.min(toRecover, +a.amount - +a.recovered);
        const rec = +a.recovered + take;
        await c.query('UPDATE salary_advances SET recovered=$1, status=$2 WHERE id=$3', [rec, rec >= +a.amount ? 'Recovered' : 'Open', a.id]);
        toRecover -= take;
      }
      return (await c.query(`UPDATE payroll SET status='Paid', paid_date=COALESCE($1,CURRENT_DATE), transfer_ref=$2 WHERE id=$3 RETURNING *`, [req.body.paid_date || null, req.body.transfer_ref || null, p.id])).rows[0];
    });
    const st = await one('SELECT user_id FROM staff WHERE id=$1', [out.staff_id]);
    if (st) await notify(st.user_id, 'Salary credited', `Salary for ${out.pay_month}: ₹${out.net_salary} has been transferred.`, '/my/payslips');
    res.json(out);
  } catch (e) { next(e); }
});

r.get('/hr/payroll/:id/slip', async (req, res, next) => {
  try {
    const p = await one(`SELECT p.*, st.first_name || ' ' || COALESCE(st.last_name,'') AS staff_name, st.staff_no, st.designation, st.department, st.bank_account, st.ic_number, st.joining_date, st.user_id
      FROM payroll p JOIN staff st ON st.id=p.staff_id WHERE p.id=$1`, [req.params.id]);
    if (!p) return res.status(404).json({ error: 'Not found' });
    const { can } = require('../auth');
    if (p.user_id !== req.user.id && !(await can(req.user, 'hr'))) return res.status(403).json({ error: 'Access denied' });
    p.school = await one('SELECT * FROM school_info WHERE id=1');
    res.json(p);
  } catch (e) { next(e); }
});

r.get('/hr/reports', perm('hr'), async (req, res, next) => {
  try {
    const month = req.query.month || todayISO().slice(0, 7);
    const byDept = await many(`SELECT department, COUNT(*) AS count, SUM(basic_salary + allowances) AS monthly_cost FROM staff WHERE status='Active' GROUP BY department ORDER BY count DESC`);
    const byType = await many(`SELECT staff_type, COUNT(*) AS count FROM staff WHERE status='Active' GROUP BY staff_type`);
    const attendance = await many(`SELECT st.id, st.staff_no, st.first_name || ' ' || COALESCE(st.last_name,'') AS staff_name, st.department,
        COUNT(a.id) FILTER (WHERE a.status='Present') AS present, COUNT(a.id) FILTER (WHERE a.status='Absent') AS absent, COUNT(a.id) FILTER (WHERE a.status='On Leave') AS on_leave,
        COUNT(a.id) FILTER (WHERE a.status='Attending Course') AS on_course, COUNT(a.id) FILTER (WHERE a.status='Half Day') AS half_day
      FROM staff st LEFT JOIN staff_attendance a ON a.staff_id=st.id AND TO_CHAR(a.att_date,'YYYY-MM')=$1 WHERE st.status='Active' GROUP BY st.id ORDER BY st.staff_no`, [month]);
    const leaves = await many(`SELECT leave_type, status, COUNT(*) AS count, SUM(days) AS days FROM leaves GROUP BY leave_type, status ORDER BY leave_type`);
    const payroll = await many(`SELECT pay_month, COUNT(*) AS staff, SUM(net_salary) AS net, SUM(leave_deduction) AS leave_deduction, SUM(advance_deduction) AS advance_deduction,
      COUNT(*) FILTER (WHERE status='Paid') AS paid FROM payroll GROUP BY pay_month ORDER BY pay_month DESC LIMIT 12`);
    res.json({ byDept, byType, attendance, leaves, payroll });
  } catch (e) { next(e); }
});

/* ======================= FINANCIAL ACCOUNTING ======================= */
const LEDGER_SQL = `
  SELECT payment_date AS date, CASE WHEN is_refund THEN 'Expense' ELSE 'Income' END AS type, CASE WHEN is_refund THEN 'Fee Refund' ELSE 'Fees - ' || fee_type END AS category, amount, payment_mode AS mode, receipt_no AS reference, 'Fees' AS source FROM fee_payments
  UNION ALL SELECT payment_date, 'Income', 'Fee Fine', fine, payment_mode, receipt_no, 'Fees' FROM fee_payments WHERE fine > 0
  UNION ALL SELECT receipt_date::date, 'Income', 'Canteen - ' || receipt_type, amount, payment_mode, receipt_no, 'Canteen' FROM canteen_receipts WHERE receipt_type='Non-Coupon'
  UNION ALL SELECT issued_date, 'Income', 'Canteen - Coupon Sales', value, 'Cash', code, 'Canteen' FROM canteen_coupons WHERE issued_date IS NOT NULL
  UNION ALL SELECT COALESCE(return_date, issue_date), 'Income', 'Library Fines', fine - fine_discount, 'Cash', 'ISSUE-' || id, 'Library' FROM book_issues WHERE fine_paid AND fine - fine_discount > 0
  UNION ALL SELECT created_at::date, 'Income', 'Book Sales', total, payment_mode, order_no, 'Library' FROM book_orders WHERE status='Delivered'
  UNION ALL SELECT paid_date, 'Expense', 'Salaries', net_salary, 'Bank Transfer', transfer_ref, 'Payroll' FROM payroll WHERE status='Paid'
  UNION ALL SELECT advance_date, 'Expense', 'Salary Advance', amount, 'Cash', 'ADV-' || id, 'Payroll' FROM salary_advances
  UNION ALL SELECT purchase_date, 'Expense', 'Library Book Purchase', total, 'Bank Transfer', invoice_no, 'Library' FROM book_purchases
  UNION ALL SELECT txn_date, 'Expense', 'Inventory Purchase', quantity * unit_price, 'Bank Transfer', reference, 'Inventory' FROM inventory_transactions WHERE txn_type='IN' AND COALESCE(reference,'') <> 'Opening Stock'
  UNION ALL SELECT purchase_date, 'Expense', 'Asset Purchase', purchase_price, 'Bank Transfer', asset_code, 'Assets' FROM assets WHERE purchase_date IS NOT NULL
  UNION ALL SELECT maint_date, 'Expense', 'Asset Maintenance', cost, 'Cash', 'MAINT-' || id, 'Assets' FROM asset_maintenance WHERE cost > 0
  UNION ALL SELECT entry_date, entry_type, category, amount, payment_mode, reference, 'Journal' FROM journal_entries`;

r.get('/finance/ledger', perm('finance'), async (req, res, next) => {
  try {
    const from = req.query.from || '1900-01-01', to = req.query.to || todayISO();
    const params = [from, to]; let extra = '';
    if (req.query.type) { params.push(req.query.type); extra += ` AND type=$${params.length}`; }
    if (req.query.source) { params.push(req.query.source); extra += ` AND source=$${params.length}`; }
    res.json(await many(`SELECT * FROM (${LEDGER_SQL}) l WHERE date BETWEEN $1 AND $2 ${extra} ORDER BY date DESC LIMIT 2000`, params));
  } catch (e) { next(e); }
});
r.get('/finance/summary', perm('finance'), async (req, res, next) => {
  try {
    const from = req.query.from || '1900-01-01', to = req.query.to || todayISO();
    const P = [from, to];
    const totals = await one(`SELECT COALESCE(SUM(amount) FILTER (WHERE type='Income'),0) AS income, COALESCE(SUM(amount) FILTER (WHERE type='Expense'),0) AS expense FROM (${LEDGER_SQL}) l WHERE date BETWEEN $1 AND $2`, P);
    totals.net = totals.income - totals.expense;
    const byCategory = await many(`SELECT type, category, SUM(amount) AS amount, COUNT(*) AS count FROM (${LEDGER_SQL}) l WHERE date BETWEEN $1 AND $2 GROUP BY type, category ORDER BY type DESC, amount DESC`, P);
    const bySource = await many(`SELECT source, SUM(amount) FILTER (WHERE type='Income') AS income, SUM(amount) FILTER (WHERE type='Expense') AS expense FROM (${LEDGER_SQL}) l WHERE date BETWEEN $1 AND $2 GROUP BY source ORDER BY source`, P);
    const monthly = await many(`SELECT TO_CHAR(date,'YYYY-MM') AS month, COALESCE(SUM(amount) FILTER (WHERE type='Income'),0) AS income, COALESCE(SUM(amount) FILTER (WHERE type='Expense'),0) AS expense FROM (${LEDGER_SQL}) l WHERE date >= GREATEST($1::date, CURRENT_DATE - INTERVAL '12 months') AND date <= $2 GROUP BY 1 ORDER BY 1`, P);
    const byMode = await many(`SELECT mode, type, SUM(amount) AS amount FROM (${LEDGER_SQL}) l WHERE date BETWEEN $1 AND $2 GROUP BY mode, type ORDER BY amount DESC`, P);
    res.json({ totals, byCategory, bySource, monthly, byMode });
  } catch (e) { next(e); }
});

/* ======================= ASSETS REPORTS ======================= */
r.get('/assets/report', perm('assets'), async (req, res, next) => {
  try {
    const DEPR = `GREATEST(0, a.purchase_price * (1 - a.depreciation_rate/100.0 * (CURRENT_DATE - COALESCE(a.purchase_date, CURRENT_DATE))/365.0))`;
    const totals = await one(`SELECT COUNT(*) AS count, COALESCE(SUM(purchase_price),0) AS purchase_value, ROUND(COALESCE(SUM(${DEPR}),0)::numeric,2) AS current_value,
      (SELECT COALESCE(SUM(cost),0) FROM asset_maintenance) AS maintenance_cost, (SELECT COALESCE(SUM(cost),0) FROM asset_components) AS components_cost FROM assets a`);
    const byCategory = await many(`SELECT category, COUNT(*) AS count, SUM(purchase_price) AS purchase_value, ROUND(SUM(${DEPR})::numeric,2) AS current_value FROM assets a GROUP BY category ORDER BY purchase_value DESC`);
    const byCostCenter = await many(`SELECT cost_center, owner, COUNT(*) AS count, SUM(purchase_price) AS purchase_value,
      (SELECT COALESCE(SUM(m.cost),0) FROM asset_maintenance m JOIN assets b ON b.id=m.asset_id WHERE b.cost_center=a.cost_center) AS maintenance_cost
      FROM assets a GROUP BY cost_center, owner ORDER BY purchase_value DESC`);
    const upcoming = await many(`SELECT id, asset_code, name, location, next_maintenance, warranty_expiry FROM assets WHERE next_maintenance <= CURRENT_DATE + 30 OR warranty_expiry BETWEEN CURRENT_DATE - 1 AND CURRENT_DATE + 60 ORDER BY next_maintenance`);
    res.json({ totals, byCategory, byCostCenter, upcoming });
  } catch (e) { next(e); }
});

module.exports = { router: r, receiptData, LEDGER_SQL, generateFeeInvoices, generatePayroll };
