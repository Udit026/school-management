// Library, Inventory, Transport, Canteen operations
const express = require('express');
const { one, many, query, tx } = require('../db');
const { perm } = require('../auth');
const { todayISO, libSettings, calcFine, notify, bad, money, assertNotFuture, isISODate } = require('../services');
const { nextCode, STUDENT_NAME } = require('../resources');

const r = express.Router();

/* ======================= LIBRARY ======================= */
r.get('/library/settings', perm('library'), async (req, res, next) => {
  try { res.json(await libSettings()); } catch (e) { next(e); }
});
r.put('/library/settings', perm('library', true), async (req, res, next) => {
  try {
    const f = ['max_books_student', 'max_books_staff', 'loan_days_student', 'loan_days_staff', 'fine_per_day', 'max_fine'];
    const d = {}; for (const k of f) if (k in req.body) d[k] = req.body[k];
    for (const k of f.slice(0, 4)) if (k in d && !(Number.isInteger(+d[k]) && +d[k] >= 1)) return res.status(400).json({ error: `${k.replace(/_/g, ' ')} must be a whole number of at least 1` });
    for (const k of ['fine_per_day', 'max_fine']) if (k in d) d[k] = money(d[k], k.replace(/_/g, ' '));
    const keys = Object.keys(d);
    if (!keys.length) return res.status(400).json({ error: 'Nothing to update' });
    res.json(await one(`UPDATE library_settings SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(',')} WHERE id=1 RETURNING *`, keys.map((k) => d[k])));
  } catch (e) { next(e); }
});

const ISSUE_SELECT = `SELECT i.*, b.title, b.accession_no, b.item_type, b.isbn,
  CASE WHEN i.borrower_type='Student' THEN ${STUDENT_NAME} ELSE st.first_name || ' ' || COALESCE(st.last_name,'') END AS borrower_name,
  CASE WHEN i.borrower_type='Student' THEN s.admission_no ELSE st.staff_no END AS borrower_code,
  c.name AS course_name, s.section
  FROM book_issues i JOIN books b ON b.id=i.book_id LEFT JOIN students s ON s.id=i.student_id LEFT JOIN courses c ON c.id=s.course_id LEFT JOIN staff st ON st.id=i.staff_id`;

r.get('/library/issues', perm('library'), async (req, res, next) => {
  try {
    const settings = await libSettings();
    const params = []; const where = [];
    if (req.query.status) { params.push(req.query.status); where.push(`i.status=$${params.length}`); }
    if (req.query.overdue === 'true') where.push(`i.status='Issued' AND i.due_date < CURRENT_DATE`);
    if (req.query.student_id) { params.push(req.query.student_id); where.push(`i.student_id=$${params.length}`); }
    if (req.query.staff_id) { params.push(req.query.staff_id); where.push(`i.staff_id=$${params.length}`); }
    if (req.query.q) { params.push(`%${req.query.q}%`); where.push(`(b.title ILIKE $${params.length} OR s.first_name ILIKE $${params.length} OR s.admission_no ILIKE $${params.length} OR st.first_name ILIKE $${params.length} OR b.accession_no ILIKE $${params.length})`); }
    const rows = await many(`${ISSUE_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.status='Issued' DESC, i.issue_date DESC LIMIT 500`, params);
    rows.forEach((x) => { x.current_fine = x.status === 'Issued' ? calcFine(x, settings) : +x.fine; x.overdue = x.status === 'Issued' && x.due_date < todayISO(); });
    res.json(rows);
  } catch (e) { next(e); }
});

r.post('/library/issue', perm('library', true), async (req, res, next) => {
  try {
    const { book_id, borrower_type, student_id, staff_id, due_date, remarks } = req.body;
    if (!book_id || !borrower_type || !(student_id || staff_id)) return res.status(400).json({ error: 'Book and borrower are required' });
    const settings = await libSettings();
    const isStudent = borrower_type === 'Student';
    const out = await tx(async (c) => {
      if (!['Student', 'Staff'].includes(borrower_type)) throw bad('Borrower type must be Student or Staff');
      const who = isStudent ? (await c.query('SELECT status, first_name FROM students WHERE id=$1', [student_id])).rows[0] : (await c.query('SELECT status, first_name FROM staff WHERE id=$1', [staff_id])).rows[0];
      if (!who) throw bad('Borrower not found', 404);
      if (who.status !== 'Active') throw bad(`${who.first_name} is not active; books can be issued only to active members`);
      if (due_date && (!isISODate(due_date) || due_date < todayISO())) throw bad('Due date must be today or later');
      const book = (await c.query('SELECT * FROM books WHERE id=$1 FOR UPDATE', [book_id])).rows[0];
      if (!book) throw Object.assign(new Error('Book not found'), { status: 404 });
      if (book.available_copies < 1) throw Object.assign(new Error('No copies available for issue'), { status: 400 });
      const cnt = (await c.query(`SELECT COUNT(*)::int AS n FROM book_issues WHERE status='Issued' AND ${isStudent ? 'student_id' : 'staff_id'}=$1`, [isStudent ? student_id : staff_id])).rows[0].n;
      const limit = isStudent ? settings.max_books_student : settings.max_books_staff;
      if (cnt >= limit) throw Object.assign(new Error(`Borrower limit reached (${limit} books)`), { status: 400 });
      const dup = (await c.query(`SELECT 1 FROM book_issues WHERE status='Issued' AND book_id=$1 AND ${isStudent ? 'student_id' : 'staff_id'}=$2`, [book_id, isStudent ? student_id : staff_id])).rowCount;
      if (dup) throw Object.assign(new Error('This borrower already has this book'), { status: 400 });
      const days = isStudent ? settings.loan_days_student : settings.loan_days_staff;
      const due = due_date || new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
      const row = (await c.query(`INSERT INTO book_issues (book_id, borrower_type, student_id, staff_id, due_date, issued_by, remarks) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [book_id, borrower_type, isStudent ? student_id : null, isStudent ? null : staff_id, due, req.user.id, remarks || null])).rows[0];
      await c.query('UPDATE books SET available_copies=available_copies-1 WHERE id=$1', [book_id]);
      return row;
    });
    res.status(201).json(out);
  } catch (e) { next(e); }
});

r.post('/library/return/:id', perm('library', true), async (req, res, next) => {
  try {
    const { fine_discount = 0, fine_paid = true, lost = false, return_date } = req.body;
    const settings = await libSettings();
    const out = await tx(async (c) => {
      const iss = (await c.query('SELECT * FROM book_issues WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!iss) throw Object.assign(new Error('Issue record not found'), { status: 404 });
      if (iss.status !== 'Issued') throw Object.assign(new Error('Already returned'), { status: 400 });
      const rd = return_date || todayISO();
      assertNotFuture(rd, 'Return date');
      if (rd < iss.issue_date) throw bad('Return date cannot be before the issue date');
      if (!(+fine_discount >= 0)) throw bad('Discount cannot be negative');
      let fine = calcFine({ ...iss, return_date: rd }, settings);
      if (lost) { const b = (await c.query('SELECT price FROM books WHERE id=$1', [iss.book_id])).rows[0]; fine += +b.price; }
      if (+fine_discount > fine) throw Object.assign(new Error('Discount cannot exceed fine'), { status: 400 });
      const row = (await c.query(`UPDATE book_issues SET return_date=$1, fine=$2, fine_discount=$3, fine_paid=$4, status=$5 WHERE id=$6 RETURNING *`,
        [rd, fine, fine_discount, fine - fine_discount <= 0 ? true : !!fine_paid, lost ? 'Lost' : 'Returned', iss.id])).rows[0];
      if (lost) await c.query('UPDATE books SET total_copies=GREATEST(total_copies-1,0) WHERE id=$1', [iss.book_id]);
      else await c.query('UPDATE books SET available_copies=available_copies+1 WHERE id=$1', [iss.book_id]);
      return row;
    });
    res.json(out);
  } catch (e) { next(e); }
});

r.post('/library/fine-paid/:id', perm('library', true), async (req, res, next) => {
  try {
    const iss = await one('SELECT * FROM book_issues WHERE id=$1', [req.params.id]);
    if (!iss) return res.status(404).json({ error: 'Issue record not found' });
    if (iss.status === 'Issued') return res.status(400).json({ error: 'Return the book first; the fine is final only then' });
    const disc = req.body.fine_discount != null && req.body.fine_discount !== '' ? money(req.body.fine_discount, 'Discount') : +iss.fine_discount;
    if (disc > +iss.fine) return res.status(400).json({ error: 'Discount cannot exceed the fine' });
    res.json(await one('UPDATE book_issues SET fine_paid=TRUE, fine_discount=$2 WHERE id=$1 RETURNING *', [iss.id, disc]));
  } catch (e) { next(e); }
});

r.get('/library/members', perm('library'), async (req, res, next) => {
  try {
    const settings = await libSettings();
    const type = req.query.type === 'Staff' ? 'Staff' : 'Student';
    const q = req.query.q ? `%${req.query.q}%` : '%';
    let rows;
    if (type === 'Student') {
      rows = await many(`SELECT s.id, ${STUDENT_NAME} AS name, s.admission_no AS code, c.name AS course_name, s.section,
        COUNT(i.id) FILTER (WHERE i.status='Issued') AS issued, COUNT(i.id) FILTER (WHERE i.status<>'Issued') AS returned,
        COALESCE(SUM(GREATEST(i.fine - i.fine_discount,0)) FILTER (WHERE NOT i.fine_paid AND i.status<>'Issued'),0) AS unpaid_fine,
        COALESCE(SUM(i.fine_discount),0) AS discounts
        FROM students s LEFT JOIN courses c ON c.id=s.course_id LEFT JOIN book_issues i ON i.student_id=s.id
        WHERE s.status='Active' AND (${STUDENT_NAME} ILIKE $1 OR s.admission_no ILIKE $1) GROUP BY s.id, c.name ORDER BY issued DESC, name LIMIT 300`, [q]);
    } else {
      rows = await many(`SELECT st.id, st.first_name || ' ' || COALESCE(st.last_name,'') AS name, st.staff_no AS code, st.department AS course_name, '' AS section,
        COUNT(i.id) FILTER (WHERE i.status='Issued') AS issued, COUNT(i.id) FILTER (WHERE i.status<>'Issued') AS returned,
        COALESCE(SUM(GREATEST(i.fine - i.fine_discount,0)) FILTER (WHERE NOT i.fine_paid AND i.status<>'Issued'),0) AS unpaid_fine,
        COALESCE(SUM(i.fine_discount),0) AS discounts
        FROM staff st LEFT JOIN book_issues i ON i.staff_id=st.id WHERE st.status='Active' AND (st.first_name ILIKE $1 OR st.staff_no ILIKE $1) GROUP BY st.id ORDER BY issued DESC, name`, [q]);
    }
    const open = await many(`SELECT * FROM book_issues WHERE status='Issued' AND borrower_type=$1`, [type]);
    rows.forEach((m) => {
      m.limit = type === 'Student' ? settings.max_books_student : settings.max_books_staff;
      m.current_fine = open.filter((i) => (type === 'Student' ? i.student_id : i.staff_id) === m.id).reduce((a, i) => a + calcFine(i, settings), 0);
      m.total_dues = +m.unpaid_fine + m.current_fine;
    });
    res.json(rows);
  } catch (e) { next(e); }
});

r.get('/library/purchases', perm('library'), async (req, res, next) => {
  try { res.json(await many(`SELECT p.*, b.title, b.accession_no FROM book_purchases p JOIN books b ON b.id=p.book_id ORDER BY p.purchase_date DESC, p.id DESC`)); } catch (e) { next(e); }
});
r.post('/library/purchases', perm('library', true), async (req, res, next) => {
  try {
    const { book_id, vendor, invoice_no, quantity, unit_price, purchase_date } = req.body;
    if (!book_id || !Number.isInteger(+quantity) || +quantity < 1) return res.status(400).json({ error: 'Book and a whole-number quantity are required' });
    money(unit_price, 'Unit price');
    assertNotFuture(purchase_date, 'Purchase date');
    const row = await tx(async (c) => {
      const p = (await c.query(`INSERT INTO book_purchases (book_id, vendor, invoice_no, quantity, unit_price, total, purchase_date) VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,CURRENT_DATE)) RETURNING *`,
        [book_id, vendor || null, invoice_no || null, quantity, unit_price || 0, quantity * (unit_price || 0), purchase_date || null])).rows[0];
      await c.query('UPDATE books SET total_copies=total_copies+$1, available_copies=available_copies+$1 WHERE id=$2', [quantity, book_id]);
      return p;
    });
    res.status(201).json(row);
  } catch (e) { next(e); }
});
r.delete('/library/purchases/:id', perm('library', true), async (req, res, next) => {
  try {
    await tx(async (c) => {
      const p = (await c.query('SELECT p.*, b.available_copies FROM book_purchases p JOIN books b ON b.id=p.book_id WHERE p.id=$1 FOR UPDATE OF b', [req.params.id])).rows[0];
      if (!p) throw bad('Purchase not found', 404);
      if (p.available_copies < p.quantity) throw bad(`Only ${p.available_copies} copies are on the shelf (others are issued / sold); this purchase cannot be removed`);
      await c.query('DELETE FROM book_purchases WHERE id=$1', [p.id]);
      await c.query('UPDATE books SET total_copies=total_copies-$1, available_copies=available_copies-$1 WHERE id=$2', [p.quantity, p.book_id]);
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Shop orders (book shopping cart)
r.get('/library/orders', perm('library'), async (req, res, next) => {
  try {
    const orders = await many(`SELECT o.*, ${STUDENT_NAME} AS student_name, s.admission_no, c.name AS course_name FROM book_orders o JOIN students s ON s.id=o.student_id LEFT JOIN courses c ON c.id=s.course_id ORDER BY o.id DESC`);
    const items = await many('SELECT i.*, b.title FROM book_order_items i LEFT JOIN books b ON b.id=i.book_id');
    orders.forEach((o) => { o.items = items.filter((i) => i.order_id === o.id); });
    res.json(orders);
  } catch (e) { next(e); }
});
r.put('/library/orders/:id/status', perm('library', true), async (req, res, next) => {
  try {
    const { status } = req.body;
    if (!['Pending', 'Approved', 'Delivered', 'Cancelled'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
    const out = await tx(async (c) => {
      const o = (await c.query('SELECT * FROM book_orders WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!o) throw Object.assign(new Error('Order not found'), { status: 404 });
      if (o.status === 'Delivered' || o.status === 'Cancelled') throw Object.assign(new Error(`Order already ${o.status}`), { status: 400 });
      if (status === o.status) throw bad(`Order is already ${status}`);
      if (status === 'Pending') throw bad('An order cannot go back to Pending');
      if (status === 'Delivered') {
        const items = (await c.query('SELECT * FROM book_order_items WHERE order_id=$1', [o.id])).rows;
        for (const it of items) {
          const b = (await c.query('SELECT available_copies, title FROM books WHERE id=$1', [it.book_id])).rows[0];
          if (!b || b.available_copies < it.quantity) throw Object.assign(new Error(`Not enough stock for ${b ? b.title : 'book'}`), { status: 400 });
          await c.query('UPDATE books SET available_copies=available_copies-$1, total_copies=total_copies-$1 WHERE id=$2', [it.quantity, it.book_id]);
        }
      }
      const row = (await c.query('UPDATE book_orders SET status=$1 WHERE id=$2 RETURNING *', [status, o.id])).rows[0];
      const s = (await c.query('SELECT user_id FROM students WHERE id=$1', [o.student_id])).rows[0];
      if (s && s.user_id) await c.query('INSERT INTO notifications (user_id,title,message,link) VALUES ($1,$2,$3,$4)', [s.user_id, 'Book order ' + status, `Your order ${o.order_no} is now ${status}.`, '/my/shop']);
      return row;
    });
    res.json(out);
  } catch (e) { next(e); }
});

r.get('/library/stats', perm('library'), async (req, res, next) => {
  try {
    const settings = await libSettings();
    const s = await one(`SELECT (SELECT COUNT(*) FROM books) AS titles, (SELECT COALESCE(SUM(total_copies),0) FROM books) AS copies, (SELECT COALESCE(SUM(available_copies),0) FROM books) AS available,
      (SELECT COUNT(*) FROM book_issues WHERE status='Issued') AS issued, (SELECT COUNT(*) FROM book_issues WHERE status='Issued' AND due_date<CURRENT_DATE) AS overdue,
      (SELECT COALESCE(SUM(fine - fine_discount),0) FROM book_issues WHERE fine_paid) AS fines_collected,
      (SELECT COUNT(*) FROM book_orders WHERE status='Pending') AS pending_orders,
      (SELECT COALESCE(SUM(total),0) FROM book_purchases) AS purchase_value`);
    const byType = await many('SELECT item_type, COUNT(*) AS titles, SUM(total_copies) AS copies FROM books GROUP BY item_type');
    const byCategory = await many('SELECT c.name, COUNT(b.id) AS titles, COALESCE(SUM(b.total_copies),0) AS copies FROM book_categories c LEFT JOIN books b ON b.category_id=c.id GROUP BY c.name ORDER BY copies DESC');
    const open = await many(`SELECT * FROM book_issues WHERE status='Issued'`);
    s.pending_fines = open.reduce((a, i) => a + calcFine(i, settings), 0);
    res.json({ ...s, byType, byCategory });
  } catch (e) { next(e); }
});

/* ======================= INVENTORY ======================= */
r.get('/inventory/transactions', perm('inventory'), async (req, res, next) => {
  try {
    const params = []; let where = '';
    if (req.query.item_id) { params.push(req.query.item_id); where = 'WHERE t.item_id=$1'; }
    res.json(await many(`SELECT t.*, i.name AS item_name, i.unit, i.category, u.name AS created_by_name FROM inventory_transactions t JOIN inventory_items i ON i.id=t.item_id LEFT JOIN users u ON u.id=t.created_by ${where} ORDER BY t.txn_date DESC, t.id DESC LIMIT 500`, params));
  } catch (e) { next(e); }
});
r.post('/inventory/transactions', perm('inventory', true), async (req, res, next) => {
  try {
    const { item_id, txn_type, quantity, unit_price, reference, issued_to, notes, txn_date } = req.body;
    if (!item_id || !['IN', 'OUT'].includes(txn_type) || !(Number.isInteger(+quantity) && +quantity > 0)) return res.status(400).json({ error: 'Item, type (IN/OUT) and a positive whole-number quantity are required' });
    if (unit_price != null && unit_price !== '') money(unit_price, 'Unit price');
    assertNotFuture(txn_date, 'Date');
    const row = await tx(async (c) => {
      const it = (await c.query('SELECT * FROM inventory_items WHERE id=$1 FOR UPDATE', [item_id])).rows[0];
      if (!it) throw Object.assign(new Error('Item not found'), { status: 404 });
      if (txn_type === 'OUT' && it.quantity < quantity) throw Object.assign(new Error(`Only ${it.quantity} ${it.unit} in stock`), { status: 400 });
      const t = (await c.query(`INSERT INTO inventory_transactions (item_id, txn_type, quantity, unit_price, reference, issued_to, notes, txn_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,CURRENT_DATE),$9) RETURNING *`,
        [item_id, txn_type, quantity, unit_price || it.unit_price, reference || null, issued_to || null, notes || null, txn_date || null, req.user.id])).rows[0];
      await c.query(`UPDATE inventory_items SET quantity=quantity ${txn_type === 'IN' ? '+' : '-'} $1 ${txn_type === 'IN' && unit_price ? ', unit_price=$3' : ''} WHERE id=$2`, txn_type === 'IN' && unit_price ? [quantity, item_id, unit_price] : [quantity, item_id]);
      return t;
    });
    res.status(201).json(row);
  } catch (e) { next(e); }
});
r.get('/inventory/summary', perm('inventory'), async (req, res, next) => {
  try {
    const totals = await one(`SELECT COUNT(*) AS items, COALESCE(SUM(quantity*unit_price),0) AS value, COUNT(*) FILTER (WHERE quantity<=reorder_level) AS low_stock FROM inventory_items`);
    const byCategory = await many(`SELECT category, COUNT(*) AS items, SUM(quantity) AS qty, SUM(quantity*unit_price) AS value FROM inventory_items GROUP BY category ORDER BY value DESC`);
    const byModule = await many(`SELECT module, COUNT(*) AS items, SUM(quantity*unit_price) AS value FROM inventory_items GROUP BY module ORDER BY value DESC`);
    const lowStock = await many(`SELECT * FROM inventory_items WHERE quantity<=reorder_level ORDER BY quantity`);
    // Library integration: book stock as part of inventory
    const library = await one(`SELECT COUNT(*) AS titles, COALESCE(SUM(total_copies),0) AS copies, COALESCE(SUM(available_copies),0) AS available, COALESCE(SUM(total_copies*price),0) AS value FROM books`);
    const libraryByType = await many(`SELECT item_type, COUNT(*) AS titles, SUM(total_copies) AS copies, SUM(available_copies) AS available, SUM(total_copies*price) AS value FROM books GROUP BY item_type`);
    res.json({ totals, byCategory, byModule, lowStock, library, libraryByType });
  } catch (e) { next(e); }
});

/* ======================= TRANSPORT ======================= */
r.post('/transport/enrollments/:id/collect', perm('transport', true), async (req, res, next) => {
  try {
    const { amount, payment_mode = 'Cash', reference_no, months, extend } = req.body;
    money(amount, 'Amount', { allowZero: false });
    if (months != null && months !== '' && !(Number.isInteger(+months) && +months >= 1 && +months <= 24)) return res.status(400).json({ error: 'Months must be between 1 and 24' });
    const out = await tx(async (c) => {
      const e = (await c.query('SELECT e.*, r.name AS route_name FROM transport_enrollments e LEFT JOIN transport_routes r ON r.id=e.route_id WHERE e.id=$1 FOR UPDATE OF e', [req.params.id])).rows[0];
      if (!e) throw Object.assign(new Error('Enrollment not found'), { status: 404 });
      if (e.status === 'Inactive') throw bad('This transport pass is inactive');
      const ay = (await c.query(`SELECT value FROM settings WHERE key='current_academic_year'`)).rows[0];
      const invNo = await nextCode('fee_invoices', 'invoice_no', 'INV', 6, c);
      const desc = `Transport Fee - ${e.route_name || ''}${months ? ` (${months} month${months > 1 ? 's' : ''})` : ''}`;
      const inv = (await c.query(`INSERT INTO fee_invoices (invoice_no, student_id, fee_type, description, amount, paid_amount, due_date, academic_year, status) VALUES ($1,$2,'Transport Fee',$3,$4,$4,CURRENT_DATE,$5,'Paid') RETURNING *`,
        [invNo, e.student_id, desc, amount, ay ? ay.value : null])).rows[0];
      const rcp = await nextCode('fee_payments', 'receipt_no', 'RCP', 6, c);
      const pay = (await c.query(`INSERT INTO fee_payments (receipt_no, student_id, invoice_id, fee_type, amount, payment_mode, reference_no, collected_by) VALUES ($1,$2,$3,'Transport Fee',$4,$5,$6,$7) RETURNING *`,
        [rcp, e.student_id, inv.id, amount, payment_mode, reference_no || null, req.user.id])).rows[0];
      let validTill = e.valid_till;
      if (extend && months) {
        const base = e.valid_till && e.valid_till > todayISO() ? new Date(e.valid_till) : new Date();
        base.setMonth(base.getMonth() + +months);
        validTill = base.toISOString().slice(0, 10);
      }
      await c.query(`UPDATE transport_enrollments SET fee_paid=fee_paid+$1, valid_till=$2, status=CASE WHEN $2::date >= CURRENT_DATE THEN 'Active' ELSE status END WHERE id=$3`, [amount, validTill, e.id]);
      return pay;
    });
    res.json(out);
  } catch (e) { next(e); }
});
r.get('/transport/summary', perm('transport'), async (req, res, next) => {
  try {
    const s = await one(`SELECT (SELECT COUNT(*) FROM vehicles) AS vehicles, (SELECT COUNT(*) FROM transport_routes) AS routes,
      (SELECT COUNT(*) FROM transport_enrollments WHERE status='Active' AND valid_till>=CURRENT_DATE) AS active,
      (SELECT COUNT(*) FROM transport_enrollments WHERE valid_till<CURRENT_DATE) AS expired,
      (SELECT COALESCE(SUM(fee_paid),0) FROM transport_enrollments) AS collected,
      (SELECT COUNT(*) FROM vehicles WHERE insurance_expiry < CURRENT_DATE + 30) AS insurance_due`);
    res.json(s);
  } catch (e) { next(e); }
});

/* ======================= CANTEEN ======================= */
r.post('/canteen/coupons/generate', perm('canteen', true), async (req, res, next) => {
  try {
    const count = +req.body.count; const value = +req.body.value;
    if (!(Number.isInteger(count) && count > 0 && count <= 500) || !(value > 0)) return res.status(400).json({ error: 'Count (1-500) and value must be positive' });
    const codes = await tx(async (c) => {
      const out = [];
      const last = (await c.query(`SELECT code FROM canteen_coupons WHERE code LIKE 'CPN%' ORDER BY id DESC LIMIT 1`)).rows[0];
      let n = last ? parseInt(last.code.replace(/\D/g, ''), 10) : 0;
      for (let i = 0; i < count; i++) {
        n++; const code = 'CPN' + String(n).padStart(5, '0');
        await c.query('INSERT INTO canteen_coupons (code, value) VALUES ($1,$2)', [code, value]);
        out.push(code);
      }
      return out;
    });
    res.status(201).json({ created: codes.length, codes });
  } catch (e) { next(e); }
});
r.post('/canteen/coupons/issue', perm('canteen', true), async (req, res, next) => {
  try {
    const { student_id, coupon_ids = [], count, value } = req.body;
    if (!student_id) return res.status(400).json({ error: 'Student required' });
    const stu = await one('SELECT status FROM students WHERE id=$1', [student_id]);
    if (!stu || stu.status !== 'Active') return res.status(400).json({ error: 'Coupons can be issued only to active students' });
    let ids = coupon_ids;
    if (!ids.length && count && value) {
      ids = (await many(`SELECT id FROM canteen_coupons WHERE status='Available' AND value=$1 ORDER BY id LIMIT $2`, [value, count])).map((x) => x.id);
      if (ids.length < count) return res.status(400).json({ error: `Only ${ids.length} available coupons of ₹${value}` });
    }
    if (!ids.length) return res.status(400).json({ error: 'No coupons selected' });
    const rows = await many(`UPDATE canteen_coupons SET status='Issued', student_id=$1, issued_date=CURRENT_DATE WHERE id = ANY($2::int[]) AND status='Available' RETURNING *`, [student_id, ids]);
    const s = await one('SELECT user_id FROM students WHERE id=$1', [student_id]);
    if (s) await notify(s.user_id, 'Canteen coupons issued', `${rows.length} coupon(s) issued to you.`, '/my/coupons');
    res.json({ issued: rows.length, coupons: rows });
  } catch (e) { next(e); }
});
r.post('/canteen/coupons/consume', perm('canteen', true), async (req, res, next) => {
  try {
    const { code, amount, description } = req.body;
    if (!code || !(amount > 0)) return res.status(400).json({ error: 'Coupon code and price value are required' });
    const out = await tx(async (c) => {
      const cp = (await c.query('SELECT * FROM canteen_coupons WHERE UPPER(code)=UPPER($1) FOR UPDATE', [code.trim()])).rows[0];
      if (!cp) throw Object.assign(new Error('Invalid coupon code'), { status: 404 });
      if (cp.status === 'Consumed') throw Object.assign(new Error('Coupon already consumed'), { status: 400 });
      if (cp.status !== 'Issued') throw Object.assign(new Error('Coupon has not been issued to any student'), { status: 400 });
      if (+amount !== +cp.value) throw Object.assign(new Error(`Price value mismatch. This coupon is worth ₹${cp.value}`), { status: 400 });
      await c.query(`UPDATE canteen_coupons SET status='Consumed', consumed_date=NOW(), consumed_amount=$1 WHERE id=$2`, [amount, cp.id]);
      const no = await nextCode('canteen_receipts', 'receipt_no', 'CR', 5, c);
      return (await c.query(`INSERT INTO canteen_receipts (receipt_no, receipt_type, coupon_id, description, amount, payment_mode, created_by) VALUES ($1,'Coupon',$2,$3,$4,'Coupon',$5) RETURNING *`,
        [no, cp.id, description || 'Coupon redemption', amount, req.user.id])).rows[0];
    });
    res.json(out);
  } catch (e) { next(e); }
});
r.get('/canteen/report', perm('canteen'), async (req, res, next) => {
  try {
    const from = req.query.from || '1900-01-01', to = req.query.to || todayISO();
    const coupons = await one(`SELECT COUNT(*) AS total_added, COALESCE(SUM(value),0) AS total_value,
      COUNT(*) FILTER (WHERE status='Available') AS available, COALESCE(SUM(value) FILTER (WHERE status='Available'),0) AS available_value,
      COUNT(*) FILTER (WHERE status='Issued') AS issued, COALESCE(SUM(value) FILTER (WHERE status='Issued'),0) AS issued_value,
      COUNT(*) FILTER (WHERE status='Consumed') AS consumed, COALESCE(SUM(value) FILTER (WHERE status='Consumed'),0) AS consumed_value FROM canteen_coupons`);
    const receipts = await one(`SELECT COUNT(*) AS total, COALESCE(SUM(amount),0) AS amount,
      COUNT(*) FILTER (WHERE receipt_type='Coupon') AS coupon_count, COALESCE(SUM(amount) FILTER (WHERE receipt_type='Coupon'),0) AS coupon_amount,
      COUNT(*) FILTER (WHERE receipt_type='Non-Coupon') AS non_coupon_count, COALESCE(SUM(amount) FILTER (WHERE receipt_type='Non-Coupon'),0) AS non_coupon_amount
      FROM canteen_receipts WHERE receipt_date::date BETWEEN $1 AND $2`, [from, to]);
    const daily = await many(`SELECT receipt_date::date AS day, SUM(amount) FILTER (WHERE receipt_type='Coupon') AS coupon, SUM(amount) FILTER (WHERE receipt_type='Non-Coupon') AS non_coupon
      FROM canteen_receipts WHERE receipt_date::date BETWEEN GREATEST($1::date, CURRENT_DATE-30) AND $2 GROUP BY 1 ORDER BY 1`, [from, to]);
    res.json({ coupons, receipts, daily });
  } catch (e) { next(e); }
});

module.exports = r;
