// Self-service portal for students, parents and staff
const express = require('express');
const { one, many, query, tx } = require('../db');
const { resolveStudentId, studentFull, staffForUser, notify, todayISO, workingDays } = require('../services');
const { studentAttendance, studentMarksReport } = require('./academics');
const { receiptData } = require('./finance');
const { nextCode, LEAVE_TYPES, assertLeaveOk } = require('../resources');

const r = express.Router();

const needStudent = async (req, res, next) => {
  if (!['student', 'parent'].includes(req.user.role)) return res.status(403).json({ error: 'Student/parent portal only' });
  const sid = await resolveStudentId(req);
  if (!sid) return res.status(404).json({ error: 'No linked student found' });
  req.studentId = sid;
  next();
};

r.get('/student', needStudent, async (req, res, next) => {
  try { res.json(await studentFull(req.studentId)); } catch (e) { next(e); }
});

// Students/parents can update contact details only (course, fees, ID are restricted)
r.put('/student', needStudent, async (req, res, next) => {
  try {
    const allowed = ['email', 'phone', 'blood_group', 'address_line', 'city', 'state', 'pincode', 'perm_address', 'father_phone', 'father_email', 'father_occupation', 'mother_phone', 'mother_occupation', 'guardian_name', 'guardian_relation', 'guardian_phone'];
    const d = {}; for (const k of allowed) if (k in req.body) d[k] = req.body[k] === '' || req.body[k] == null ? null : String(req.body[k]).trim().slice(0, 300);
    for (const k of ['email', 'father_email']) if (d[k] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d[k])) return res.status(400).json({ error: 'Email address is not valid' });
    const keys = Object.keys(d);
    if (!keys.length) return res.status(400).json({ error: 'Nothing to update' });
    await query(`UPDATE students SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(',')} WHERE id=$${keys.length + 1}`, [...keys.map((k) => d[k]), req.studentId]);
    res.json(await studentFull(req.studentId));
  } catch (e) { next(e); }
});

r.get('/timetable', async (req, res, next) => {
  try {
    const periods = await many('SELECT * FROM periods ORDER BY period_no');
    let where, params;
    if (['student', 'parent'].includes(req.user.role)) {
      const sid = await resolveStudentId(req);
      const s = await one('SELECT course_id, section FROM students WHERE id=$1', [sid || 0]);
      where = 't.course_id=$1 AND t.section IS NOT DISTINCT FROM $2'; params = [s ? s.course_id : 0, s ? s.section : null];
    } else {
      const st = await staffForUser(req.user.id);
      where = 't.staff_id=$1'; params = [st ? st.id : 0];
    }
    const entries = await many(`SELECT t.*, x.name AS subject_name, st.first_name || ' ' || COALESCE(st.last_name,'') AS teacher_name, c.name AS course_name
      FROM timetable t LEFT JOIN subjects x ON x.id=t.subject_id LEFT JOIN staff st ON st.id=t.staff_id LEFT JOIN courses c ON c.id=t.course_id WHERE ${where} ORDER BY t.day_of_week, t.period_no`, params);
    res.json({ periods, entries, weekly_off: await require('../services').weeklyOff() });
  } catch (e) { next(e); }
});

r.get('/attendance', needStudent, async (req, res, next) => {
  try { res.json(await studentAttendance(req.studentId, req.query)); } catch (e) { next(e); }
});
r.get('/reports', needStudent, async (req, res, next) => {
  try { res.json(await studentMarksReport(req.studentId, { publishedOnly: true })); } catch (e) { next(e); }
});
r.get('/receipt/:no', needStudent, async (req, res, next) => {
  try {
    const d = await receiptData(req.params.no);
    if (!d || d.student.id !== req.studentId) return res.status(404).json({ error: 'Receipt not found' });
    res.json(d);
  } catch (e) { next(e); }
});

// Library catalogue search (students)
r.get('/catalogue', async (req, res, next) => {
  try {
    const q = `%${req.query.q || ''}%`;
    const params = [q]; let extra = '';
    if (req.query.for_sale === 'true') extra = ' AND b.for_sale';
    if (req.query.item_type) { params.push(req.query.item_type); extra += ` AND b.item_type=$${params.length}`; }
    res.json(await many(`SELECT b.id, b.title, b.item_type, b.isbn, b.accession_no, b.edition, b.pub_year, b.available_copies, b.total_copies, b.rack, b.for_sale, b.sale_price, b.price,
      a.name AS author_name, c.name AS category_name, p.name AS publisher_name FROM books b LEFT JOIN authors a ON a.id=b.author_id LEFT JOIN book_categories c ON c.id=b.category_id LEFT JOIN publishers p ON p.id=b.publisher_id
      WHERE (b.title ILIKE $1 OR a.name ILIKE $1 OR c.name ILIKE $1 OR b.isbn ILIKE $1) ${extra} ORDER BY b.title LIMIT 200`, params));
  } catch (e) { next(e); }
});

// Shopping cart orders (school library books only)
r.get('/orders', needStudent, async (req, res, next) => {
  try {
    const orders = await many('SELECT * FROM book_orders WHERE student_id=$1 ORDER BY id DESC', [req.studentId]);
    const items = await many('SELECT i.*, b.title FROM book_order_items i LEFT JOIN books b ON b.id=i.book_id WHERE order_id = ANY($1::int[])', [orders.map((o) => o.id)]);
    orders.forEach((o) => { o.items = items.filter((i) => i.order_id === o.id); });
    res.json(orders);
  } catch (e) { next(e); }
});
r.post('/orders', needStudent, async (req, res, next) => {
  try {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Only students can place orders' });
    const { items = [], contact_name, contact_phone, notes, payment_mode } = req.body;
    if (!Array.isArray(items) || !items.length || !items.every((i) => i && typeof i === 'object')) return res.status(400).json({ error: 'Cart is empty' });
    if (new Set(items.map((i) => String(i.book_id))).size !== items.length) return res.status(400).json({ error: 'The same book is in the cart twice' });
    if (!contact_name || !contact_phone) return res.status(400).json({ error: 'Contact name and phone are required' });
    const order = await tx(async (c) => {
      const no = await nextCode('book_orders', 'order_no', 'ORD', 5, c);
      const o = (await c.query('INSERT INTO book_orders (student_id, order_no, contact_name, contact_phone, notes, payment_mode) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [req.studentId, no, contact_name, contact_phone, notes || null, payment_mode || 'Cash on Delivery'])).rows[0];
      let total = 0;
      for (const it of items) {
        const b = (await c.query('SELECT * FROM books WHERE id=$1', [it.book_id])).rows[0];
        if (!b || !b.for_sale) throw Object.assign(new Error('Book not available for sale'), { status: 400 });
        const qty = +it.quantity || 1;
        if (!Number.isInteger(qty) || qty < 1 || qty > 50) throw Object.assign(new Error('Quantity must be a whole number between 1 and 50'), { status: 400 });
        if (b.available_copies < qty) throw Object.assign(new Error(`Only ${b.available_copies} copies of "${b.title}" in stock`), { status: 400 });
        await c.query('INSERT INTO book_order_items (order_id, book_id, quantity, price) VALUES ($1,$2,$3,$4)', [o.id, b.id, qty, b.sale_price]);
        total += qty * +b.sale_price;
      }
      return (await c.query('UPDATE book_orders SET total=$1 WHERE id=$2 RETURNING *', [total, o.id])).rows[0];
    });
    const libs = await many(`SELECT id FROM users WHERE role IN ('librarian') AND is_active`);
    for (const l of libs) await notify(l.id, 'New book order', `Order ${order.order_no} - ₹${order.total}`, '/library/orders');
    res.status(201).json(order);
  } catch (e) { next(e); }
});
r.put('/orders/:id/cancel', needStudent, async (req, res, next) => {
  try {
    const o = await one(`UPDATE book_orders SET status='Cancelled' WHERE id=$1 AND student_id=$2 AND status='Pending' RETURNING *`, [req.params.id, req.studentId]);
    if (!o) return res.status(400).json({ error: 'Only pending orders can be cancelled' });
    res.json(o);
  } catch (e) { next(e); }
});

/* ---------- Staff self-service ---------- */
r.get('/staff', async (req, res, next) => {
  try {
    const st = await staffForUser(req.user.id);
    if (!st) return res.status(404).json({ error: 'No staff profile linked' });
    const [leaves, payslips, development, attendance] = await Promise.all([
      many('SELECT * FROM leaves WHERE staff_id=$1 ORDER BY start_date DESC', [st.id]),
      many('SELECT * FROM payroll WHERE staff_id=$1 ORDER BY pay_month DESC', [st.id]),
      many('SELECT * FROM staff_development WHERE staff_id=$1 ORDER BY start_date DESC', [st.id]),
      one(`SELECT COUNT(*) FILTER (WHERE status='Present') AS present, COUNT(*) FILTER (WHERE status='Absent') AS absent, COUNT(*) FILTER (WHERE status='On Leave') AS on_leave, COUNT(*) AS total FROM staff_attendance WHERE staff_id=$1 AND att_date >= CURRENT_DATE - 30`, [st.id]),
    ]);
    res.json({ ...st, leaves, payslips, development, attendance });
  } catch (e) { next(e); }
});
r.post('/leaves', async (req, res, next) => {
  try {
    const st = await staffForUser(req.user.id);
    if (!st) return res.status(404).json({ error: 'No staff profile linked' });
    const { leave_type, start_date, end_date, reason } = req.body;
    if (!leave_type || !start_date || !end_date) return res.status(400).json({ error: 'Leave type and dates are required' });
    if (!LEAVE_TYPES.includes(leave_type)) return res.status(400).json({ error: `Leave type must be one of: ${LEAVE_TYPES.join(', ')}` });
    await assertLeaveOk(st.id, start_date, end_date);
    const days = await workingDays(start_date, end_date);
    if (!days) return res.status(400).json({ error: 'All the days of this leave are holidays / weekly off' });
    const l = await one('INSERT INTO leaves (staff_id, leave_type, start_date, end_date, days, reason) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [st.id, leave_type, start_date, end_date, days, reason || null]);
    const admins = await many(`SELECT id FROM users WHERE role='admin' AND is_active`);
    for (const a of admins) await notify(a.id, 'Leave request', `${st.first_name} ${st.last_name || ''} applied for ${days} day(s) ${leave_type} leave`, '/hr/leaves');
    res.status(201).json(l);
  } catch (e) { next(e); }
});

module.exports = r;
