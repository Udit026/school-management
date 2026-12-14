// Declarative resource definitions used by the generic CRUD router
const { one, many, query } = require('./db');
const { bad, money, isISODate, assertNotFuture, assertAcademicYear, TRANSPORT_DUES_SQL, workingDays, concessionFor, reapplyConcessions, teacherHasClass, teacherHasSubject, teacherScopeOn, resolveStudentId, notify } = require('./services');
const STAFF_ROLES = ['admin', 'teacher', 'accountant', 'librarian'];
// which notice / calendar audiences a person belongs to
const audiencesOf = (role) => (role === 'student' ? ['All', 'Students'] : role === 'parent' ? ['All', 'Parents'] : ['All', 'Staff']);

// Next sequential code like INV000123. Pass the transaction client when called inside a transaction.
const nextCode = async (table, col, prefix, width = 5, client) => {
  const sql = `SELECT COALESCE(MAX(CAST(SUBSTRING(${col} FROM ${prefix.length + 1}) AS BIGINT)), 0) + 1 AS n
               FROM ${table} WHERE ${col} ~ $1`;
  const params = ['^' + prefix.replace(/[^A-Za-z0-9]/g, (ch) => '\\' + ch) + '[0-9]+$'];
  // inside a transaction: one number series at a time, so two receipts made at the same moment never get the same number
  // (the lock is held until the transaction ends)
  if (client) await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`${table}.${col}`]);
  const r = client ? (await client.query(sql, params)).rows[0] : await one(sql, params);
  return prefix + String(r.n).padStart(width, '0');
};

const STUDENT_NAME = `(s.first_name || ' ' || COALESCE(s.last_name,''))`;
const STAFF_NAME = `(st.first_name || ' ' || COALESCE(st.last_name,''))`;

// small validation helpers for beforeSave hooks
const oneOf = (v, list, label) => { if (v != null && !list.includes(v)) throw bad(`${label} must be one of: ${list.join(', ')}`); };
const need = (d, id, ...keys) => { for (const k of keys) if (!id && (d[k] == null || d[k] === '')) throw bad(`${k.replace(/_id$/, '').replace(/_/g, ' ')} is required`); };
const amt = (d, k, label, opts) => { if (k in d && d[k] != null) d[k] = money(d[k], label, opts); };
const date = (d, k, label) => { if (d[k] != null && !isISODate(d[k])) throw bad(`${label} is not a valid date`); };
const count = async (sql, p) => (await one(sql, p)).n;

const resources = {
  // ---------- Courses / Sections / Info ----------
  courses: { table: 'courses', module: 'info', fields: ['name', 'code', 'description', 'duration', 'capacity', 'sort_order'],
    list: `SELECT c.*, (SELECT COUNT(*) FROM students s WHERE s.course_id=c.id AND s.status='Active') AS student_count,
           (SELECT COUNT(*) FROM subjects x WHERE x.course_id=c.id) AS subject_count,
           (SELECT COUNT(*) FROM sections x WHERE x.course_id=c.id) AS section_count,
           (SELECT STRING_AGG(x.name, ', ' ORDER BY x.sort_order, x.name) FROM sections x WHERE x.course_id=c.id AND x.is_active) AS section_names FROM courses c`,
    search: ['t.name', 't.code'], order: 't.sort_order, t.id',
    beforeSave: async (d, req, id) => {
      need(d, id, 'name');
      if ('name' in d && !d.name) throw bad('Name is required');
      if (d.capacity != null && !(+d.capacity > 0)) throw bad('Capacity must be more than zero');
      if ('name' in d) d.name = String(d.name).replace(/\s+/g, ' ').trim();
      if (d.name && (await one('SELECT 1 FROM courses WHERE LOWER(name)=LOWER($1) AND id<>$2', [d.name, id || 0]))) throw bad(`Class "${d.name}" already exists`);
      if (d.code && (await one('SELECT 1 FROM courses WHERE LOWER(code)=LOWER($1) AND id<>$2', [String(d.code).trim(), id || 0]))) throw bad(`Class code "${d.code}" is already used by another class`);
      return d;
    },
    beforeDelete: async (id) => {
      const n = await count(`SELECT COUNT(*)::int AS n FROM students WHERE course_id=$1`, [id]);
      if (n) throw bad(`This class has ${n} student record(s) (including old / transferred students). It cannot be deleted.`);
      const e = await count(`SELECT COUNT(*)::int AS n FROM exams WHERE course_id=$1`, [id]);
      if (e) throw bad(`This class has ${e} exam(s) with marks. Delete the exams first.`);
    } },

  sections: { table: 'sections', module: 'info', fields: ['course_id', 'name', 'capacity', 'class_teacher_id', 'room', 'sort_order', 'is_active'], createOnly: ['course_id'],
    list: `SELECT x.*, c.name AS course_name, c.sort_order AS course_order, ${STAFF_NAME} AS class_teacher_name,
           (SELECT COUNT(*) FROM students s WHERE s.course_id=x.course_id AND s.section=x.name AND s.status='Active') AS student_count
           FROM sections x JOIN courses c ON c.id=x.course_id LEFT JOIN staff st ON st.id=x.class_teacher_id`,
    search: ['t.name', 't.course_name', 't.class_teacher_name', 't.room'], filters: { course_id: 't.course_id', is_active: 't.is_active' }, order: 't.course_order, t.course_id, t.sort_order, t.name',
    beforeSave: async (d, req, id) => {
      need(d, id, 'course_id', 'name');
      const cur = id ? await one('SELECT * FROM sections WHERE id=$1', [id]) : null;
      const courseId = cur ? cur.course_id : d.course_id;
      if ('name' in d) {
        d.name = String(d.name || '').replace(/\s+/g, ' ').trim();
        if (!d.name) throw bad('Section name is required');
        if (d.name.length > 30) throw bad('Section name can be at most 30 characters');
        if (!/^[\p{L}\p{N} ._()&/-]+$/u.test(d.name)) throw bad('Section name can contain letters, numbers, spaces and . - _ / ( ) & only');
        const dup = await one('SELECT name FROM sections WHERE course_id=$1 AND LOWER(name)=LOWER($2) AND id<>$3', [courseId, d.name, id || 0]);
        if (dup) throw bad(`Section "${dup.name}" already exists in this class`);
      }
      if (!id && !(await one('SELECT 1 FROM courses WHERE id=$1', [courseId]))) throw bad('Class / course not found');
      if (d.capacity != null) {
        if (!Number.isInteger(+d.capacity) || +d.capacity < 1) throw bad('Capacity must be a whole number more than zero (or empty for no limit)');
        if (cur) {
          const n = await count(`SELECT COUNT(*)::int AS n FROM students WHERE course_id=$1 AND section=$2 AND status='Active'`, [cur.course_id, cur.name]);
          if (+d.capacity < n) throw bad(`Capacity cannot be less than the ${n} students already in this section`);
        }
      }
      if (d.is_active == null && !id) d.is_active = true;
      return d;
    },
    // A class that had no sections: its existing students & time table move into the first section created
    afterSave: async (row, req, mode) => {
      if (mode !== 'create') return;
      const n = await count('SELECT COUNT(*)::int AS n FROM sections WHERE course_id=$1', [row.course_id]);
      if (n === 1) {
        await query('UPDATE students SET section=$2 WHERE course_id=$1 AND section IS NULL', [row.course_id, row.name]);
        await query('UPDATE timetable SET section=$2 WHERE course_id=$1 AND section IS NULL', [row.course_id, row.name]);
      }
    },
    beforeDelete: async (id) => {
      const sec = await one('SELECT * FROM sections WHERE id=$1', [id]);
      const active = await count(`SELECT COUNT(*)::int AS n FROM students WHERE course_id=$1 AND section=$2 AND status='Active'`, [sec.course_id, sec.name]);
      if (active) throw bad(`${active} active student(s) are in section "${sec.name}". Move them to another section first (Transfer / Promotion → Section Change), or close the section instead of deleting it.`);
      // old (inactive / transferred / alumni) students keep their history in the movements log
      await query('UPDATE students SET section=NULL WHERE course_id=$1 AND section=$2', [sec.course_id, sec.name]);
    } },

  subjects: { table: 'subjects', module: 'info', fields: ['course_id', 'name', 'code', 'teacher_id', 'max_marks', 'periods_per_week'],
    list: `SELECT x.*, c.name AS course_name, ${STAFF_NAME} AS teacher_name FROM subjects x LEFT JOIN courses c ON c.id=x.course_id LEFT JOIN staff st ON st.id=x.teacher_id`,
    search: ['t.name', 't.code', 't.course_name'], filters: { course_id: 't.course_id', teacher_id: 't.teacher_id' }, order: 't.course_id, t.id',
    beforeSave: async (d, req, id) => {
      need(d, id, 'course_id', 'name');
      if (d.max_marks != null && !(+d.max_marks > 0)) throw bad('Max marks must be more than zero');
      if (d.periods_per_week != null && !(Number.isInteger(+d.periods_per_week) && +d.periods_per_week >= 0 && +d.periods_per_week <= 60)) throw bad('Periods per week must be a whole number from 0 to 60');
      return d;
    },
    beforeDelete: async (id) => {
      const m = await count('SELECT COUNT(*)::int AS n FROM marks WHERE subject_id=$1', [id]);
      if (m) throw bad(`Marks of ${m} student(s) are recorded for this subject. It cannot be deleted.`);
    } },
  syllabus: { table: 'syllabus', module: 'info', fields: ['subject_id', 'unit_no', 'title', 'description', 'hours'],
    list: `SELECT y.*, x.name AS subject_name, x.course_id, c.name AS course_name FROM syllabus y JOIN subjects x ON x.id=y.subject_id JOIN courses c ON c.id=x.course_id`,
    search: ['t.title', 't.subject_name'], filters: { subject_id: 't.subject_id', course_id: 't.course_id' }, order: 't.course_id, t.subject_id, t.unit_no',
    beforeSave: async (d, req, id) => { need(d, id, 'subject_id', 'title'); return d; } },
  fee_structures: { table: 'fee_structures', module: 'info', fields: ['course_id', 'fee_type', 'amount', 'frequency', 'refundable', 'description'],
    list: `SELECT f.*, c.name AS course_name FROM fee_structures f LEFT JOIN courses c ON c.id=f.course_id`,
    search: ['t.fee_type', 't.course_name'], filters: { course_id: 't.course_id' }, order: 't.course_id, t.id',
    beforeSave: async (d, req, id) => {
      need(d, id, 'course_id', 'fee_type', 'amount');
      amt(d, 'amount', 'Amount', { allowZero: false });
      oneOf(d.frequency, ['One-time', 'Monthly', 'Quarterly', 'Yearly'], 'Frequency');
      if ('fee_type' in d) d.fee_type = String(d.fee_type || '').replace(/\s+/g, ' ').trim();
      const cur = id ? await one('SELECT course_id, fee_type FROM fee_structures WHERE id=$1', [id]) : {};
      const m = { ...cur, ...d };
      if (await one('SELECT 1 FROM fee_structures WHERE course_id=$1 AND LOWER(fee_type)=LOWER($2) AND id<>$3', [m.course_id, m.fee_type, id || 0])) throw bad(`"${m.fee_type}" is already in this class's fee structure; edit that line instead`);
      return d;
    } },
  inquiries: { table: 'inquiries', module: 'info', fields: ['name', 'email', 'phone', 'course_id', 'inquiry_type', 'message', 'status', 'response', 'counseling_date', 'parent_name', 'dob', 'gender', 'address', 'prev_school'],
    list: `SELECT i.*, c.name AS course_name FROM inquiries i LEFT JOIN courses c ON c.id=i.course_id`,
    search: ['t.name', 't.phone', 't.email', 't.message', 't.parent_name'], filters: { status: 't.status', inquiry_type: 't.inquiry_type', source: 't.source' },
    beforeSave: async (d, req, id) => {
      need(d, id, 'name');
      if (!id && !d.phone && !d.email) throw bad('Phone or email is required');
      oneOf(d.status, ['New', 'In Progress', 'Closed'], 'Status');
      oneOf(d.inquiry_type, ['Inquiry', 'Counseling', 'Admission'], 'Type');
      oneOf(d.gender, ['M', 'F', 'O'], 'Gender');
      date(d, 'counseling_date', 'Counseling date');
      date(d, 'dob', 'Date of birth');
      return d;
    } },
  notices: { table: 'notices', module: 'communication', fields: ['title', 'body', 'audience'],
    list: `SELECT n.*, u.name AS author FROM notices n LEFT JOIN users u ON u.id=n.created_by`, search: ['t.title'], filters: { audience: 't.audience' },
    // students / parents / staff see only the notices meant for them (the administrator sees all)
    scope: (req) => (req.user.role === 'admin' ? null : [`t.audience = ANY(?::text[])`, audiencesOf(req.user.role)]),
    beforeSave: async (d, req, id) => {
      need(d, id, 'title');
      oneOf(d.audience, ['All', 'Students', 'Parents', 'Staff'], 'Audience');
      if (!STAFF_ROLES.includes(req.user.role)) throw bad('Only staff can publish notices', 403);
      return id ? d : { ...d, created_by: req.user.id };
    },
    // everybody the notice is meant for gets a notification
    afterSave: async (row, req, mode) => {
      if (mode !== 'create') return;
      const roles = { All: null, Students: ['student', 'parent'], Parents: ['parent'], Staff: ['admin', 'teacher', 'accountant', 'librarian'] }[row.audience];
      await query(`INSERT INTO notifications (user_id, title, message, link) SELECT id, $1, $2, '/notices' FROM users WHERE is_active AND id <> $3 AND ($4::text[] IS NULL OR role = ANY($4::text[]))`,
        ['New notice: ' + String(row.title).slice(0, 150), String(row.body || '').slice(0, 300), req.user.id, roles]);
    } },

  // ---------- Timetable ----------
  periods: { table: 'periods', module: 'timetable', fields: ['period_no', 'start_time', 'end_time', 'label', 'is_break'], list: 'SELECT * FROM periods', order: 't.period_no',
    beforeSave: async (d, req, id) => {
      need(d, id, 'period_no', 'start_time', 'end_time');
      const cur = id ? await one('SELECT * FROM periods WHERE id=$1', [id]) : {};
      const m = { ...cur, ...d };
      if (!(+m.period_no > 0)) throw bad('Period number must be more than zero');
      if (String(m.end_time).slice(0, 5) <= String(m.start_time).slice(0, 5)) throw bad('End time must be after start time');
      const dupNo = await one('SELECT 1 FROM periods WHERE period_no=$1 AND id<>$2', [m.period_no, id || 0]);
      if (dupNo) throw bad(`Period ${m.period_no} already exists`);
      // two periods cannot run at the same time
      const overlap = await one(`SELECT period_no FROM periods WHERE id<>$3 AND start_time < $2::time AND end_time > $1::time ORDER BY period_no LIMIT 1`, [m.start_time, m.end_time, id || 0]);
      if (overlap) throw bad(`These timings overlap period ${overlap.period_no}`);
      if (id && d.is_break && !cur.is_break && (await count('SELECT COUNT(*)::int AS n FROM timetable WHERE period_no=$1', [cur.period_no]))) throw bad('Subjects are already set in this period. Clear them before making it a break.');
      if (id && 'period_no' in d && +d.period_no !== +cur.period_no && (await count('SELECT COUNT(*)::int AS n FROM timetable WHERE period_no=$1', [cur.period_no]))) throw bad('This period is used in the time table; its number cannot be changed');
      return d;
    },
    beforeDelete: async (id) => {
      const p = await one('SELECT period_no FROM periods WHERE id=$1', [id]);
      if (await count('SELECT COUNT(*)::int AS n FROM timetable WHERE period_no=$1', [p.period_no])) throw bad('This period is used in the time table. Clear those time table entries first.');
    } },

  // ---------- Exams ----------
  exams: { table: 'exams', module: 'exams', fields: ['name', 'course_id', 'academic_year', 'exam_date', 'instructions'],
    list: `SELECT e.*, c.name AS course_name, (SELECT COUNT(*) FROM exam_schedule x WHERE x.exam_id=e.id)::int AS papers,
           (SELECT MIN(x.exam_date) FROM exam_schedule x WHERE x.exam_id=e.id) AS first_paper, (SELECT MAX(x.exam_date) FROM exam_schedule x WHERE x.exam_id=e.id) AS last_paper,
           (SELECT COUNT(*) FROM marks m WHERE m.exam_id=e.id)::int AS marks_count
           FROM exams e LEFT JOIN courses c ON c.id=e.course_id`, search: ['t.name', 't.course_name'], filters: { course_id: 't.course_id', academic_year: 't.academic_year', results_published: 't.results_published' },
    beforeDelete: async (id) => {
      const n = await count('SELECT COUNT(*)::int AS n FROM marks WHERE exam_id=$1', [id]);
      if (n) throw bad(`Marks are already entered for this exam (${n} entries), so it cannot be deleted.`);
    },
    beforeSave: async (d, req, id) => {
      need(d, id, 'name', 'course_id');
      assertAcademicYear(d.academic_year);
      date(d, 'exam_date', 'Exam date');
      if (id && 'course_id' in d && (await count('SELECT COUNT(*)::int AS n FROM marks WHERE exam_id=$1', [id]))) {
        const cur = await one('SELECT course_id FROM exams WHERE id=$1', [id]);
        if (+cur.course_id !== +d.course_id) throw bad('Marks are already entered for this exam; its class cannot be changed');
      }
      return d;
    } },

  // ---------- Library ----------
  authors: { table: 'authors', module: 'library', fields: ['name', 'bio', 'country'], list: `SELECT a.*, (SELECT COUNT(*) FROM books b WHERE b.author_id=a.id) AS book_count FROM authors a`, search: ['t.name'], order: 't.name' },
  book_categories: { table: 'book_categories', module: 'library', fields: ['name', 'description'], list: `SELECT a.*, (SELECT COUNT(*) FROM books b WHERE b.category_id=a.id) AS book_count FROM book_categories a`, search: ['t.name'], order: 't.name' },
  publishers: { table: 'publishers', module: 'library', fields: ['name', 'address', 'phone', 'email'], list: `SELECT a.*, (SELECT COUNT(*) FROM books b WHERE b.publisher_id=a.id) AS book_count FROM publishers a`, search: ['t.name'], order: 't.name' },
  books: { table: 'books', module: 'library',
    // available_copies is never typed in: it is always total copies minus copies currently issued
    fields: ['item_type', 'accession_no', 'isbn', 'title', 'author_id', 'category_id', 'publisher_id', 'edition', 'pub_year', 'language', 'issue_info', 'frequency', 'price', 'for_sale', 'sale_price', 'total_copies', 'rack', 'description'],
    list: `SELECT b.*, a.name AS author_name, c.name AS category_name, p.name AS publisher_name FROM books b LEFT JOIN authors a ON a.id=b.author_id LEFT JOIN book_categories c ON c.id=b.category_id LEFT JOIN publishers p ON p.id=b.publisher_id`,
    search: ['t.title', 't.isbn', 't.accession_no', 't.author_name', 't.category_name', 't.publisher_name'], filters: { item_type: 't.item_type', category_id: 't.category_id', author_id: 't.author_id', publisher_id: 't.publisher_id', for_sale: 't.for_sale' }, order: 't.title',
    beforeSave: async (d, req, id) => {
      need(d, id, 'title');
      oneOf(d.item_type, ['Book', 'Magazine', 'Newspaper', 'CD'], 'Item type');
      amt(d, 'price', 'Price'); amt(d, 'sale_price', 'Sale price');
      if (d.total_copies != null && (!Number.isInteger(+d.total_copies) || +d.total_copies < 0)) throw bad('Total copies must be zero or more');
      if (!id) {
        if (!d.accession_no) d.accession_no = await nextCode('books', 'accession_no', d.item_type === 'Book' || !d.item_type ? 'ACC' : d.item_type === 'CD' ? 'CD' : 'PER', 4);
        if (d.total_copies == null) d.total_copies = 1;
        d.available_copies = d.total_copies;
      } else if (d.total_copies != null) {
        const out = await count(`SELECT COUNT(*)::int AS n FROM book_issues WHERE book_id=$1 AND status='Issued'`, [id]);
        if (+d.total_copies < out) throw bad(`${out} copies are issued right now; total copies cannot be less than that`);
        d.available_copies = +d.total_copies - out;
      }
      return d;
    },
    beforeDelete: async (id) => {
      if (await count(`SELECT COUNT(*)::int AS n FROM book_issues WHERE book_id=$1 AND (status='Issued' OR (NOT fine_paid AND fine - fine_discount > 0))`, [id])) throw bad('This item is issued to someone or has unpaid fines. Return it / settle fines first.');
      if (await count(`SELECT COUNT(*)::int AS n FROM book_order_items i JOIN book_orders o ON o.id=i.order_id WHERE i.book_id=$1 AND o.status IN ('Pending','Approved')`, [id])) throw bad('This book is in a pending shop order.');
    } },

  // ---------- Inventory ----------
  inventory_items: { table: 'inventory_items', module: 'inventory', fields: ['sku', 'name', 'category', 'module', 'unit', 'quantity', 'unit_price', 'reorder_level', 'location', 'supplier'], createOnly: ['quantity'],
    list: `SELECT i.*, (i.quantity * i.unit_price) AS stock_value, (i.quantity <= i.reorder_level) AS low_stock FROM inventory_items i`,
    search: ['t.name', 't.sku', 't.category', 't.supplier'], filters: { category: 't.category', module: 't.module', low_stock: 't.low_stock' }, order: 't.name',
    beforeSave: async (d, req, id) => {
      need(d, id, 'name');
      amt(d, 'unit_price', 'Unit price');
      for (const k of ['quantity', 'reorder_level']) if (d[k] != null && (!Number.isInteger(+d[k]) || +d[k] < 0)) throw bad(`${k.replace('_', ' ')} must be a whole number, zero or more`);
      if (!id && !d.sku) d.sku = await nextCode('inventory_items', 'sku', 'SKU', 4);
      return d;
    },
    // opening stock is recorded as a stock-in transaction so the stock register always adds up
    afterSave: async (row, req, mode) => {
      if (mode === 'create' && +row.quantity > 0) await query(`INSERT INTO inventory_transactions (item_id, txn_type, quantity, unit_price, reference, created_by) VALUES ($1,'IN',$2,$3,'Opening Stock',$4)`, [row.id, row.quantity, row.unit_price, req.user.id]);
    } },

  // ---------- Transport ----------
  vehicles: { table: 'vehicles', module: 'transport', fields: ['vehicle_no', 'vehicle_type', 'model', 'capacity', 'driver_name', 'driver_phone', 'driver_license', 'insurance_expiry', 'fitness_expiry', 'status'],
    list: `SELECT v.*, (SELECT COUNT(*) FROM transport_enrollments e JOIN transport_routes r ON r.id=e.route_id WHERE r.vehicle_id=v.id AND e.status='Active') AS students FROM vehicles v`, search: ['t.vehicle_no', 't.driver_name', 't.model'], order: 't.id',
    beforeSave: async (d, req, id) => {
      need(d, id, 'vehicle_no');
      if (d.capacity != null && !(+d.capacity > 0)) throw bad('Capacity must be more than zero');
      if (id && d.capacity != null) {
        const n = await count(`SELECT COUNT(*)::int AS n FROM transport_enrollments e JOIN transport_routes r ON r.id=e.route_id WHERE r.vehicle_id=$1 AND e.status='Active'`, [id]);
        if (+d.capacity < n) throw bad(`${n} students already use this vehicle; capacity cannot be less than that`);
      }
      return d;
    } },
  transport_routes: { table: 'transport_routes', module: 'transport', fields: ['name', 'vehicle_id', 'stops', 'monthly_fee', 'pickup_time', 'drop_time'],
    list: `SELECT r.*, v.vehicle_no, v.driver_name, v.driver_phone, v.capacity, (SELECT COUNT(*) FROM transport_enrollments e WHERE e.route_id=r.id AND e.status='Active') AS students FROM transport_routes r LEFT JOIN vehicles v ON v.id=r.vehicle_id`, search: ['t.name', 't.stops'], order: 't.id',
    beforeSave: async (d, req, id) => { need(d, id, 'name'); amt(d, 'monthly_fee', 'Monthly fee'); return d; },
    beforeDelete: async (id) => {
      if (await count(`SELECT COUNT(*)::int AS n FROM transport_enrollments WHERE route_id=$1 AND status='Active'`, [id])) throw bad('Students are enrolled on this route. Move or stop their transport first.');
    } },
  transport_enrollments: { table: 'transport_enrollments', module: 'transport', fields: ['pass_no', 'student_id', 'route_id', 'pickup_point', 'start_date', 'valid_till', 'monthly_fee', 'status'], createOnly: ['student_id', 'pass_no'],
    list: `SELECT e.*, ${STUDENT_NAME} AS student_name, s.admission_no, s.photo_url, c.name AS course_name, s.section, s.father_phone, r.name AS route_name, v.vehicle_no, r.pickup_time, r.drop_time,
           ${TRANSPORT_DUES_SQL} AS dues, (e.valid_till < CURRENT_DATE) AS expired
           FROM transport_enrollments e JOIN students s ON s.id=e.student_id LEFT JOIN courses c ON c.id=s.course_id LEFT JOIN transport_routes r ON r.id=e.route_id LEFT JOIN vehicles v ON v.id=r.vehicle_id`,
    search: ['t.student_name', 't.admission_no', 't.pass_no', 't.route_name'], filters: { route_id: 't.route_id', status: 't.status', student_id: 't.student_id', expired: 't.expired' },
    beforeSave: async (d, req, id) => {
      need(d, id, 'student_id', 'route_id');
      oneOf(d.status, ['Active', 'Inactive', 'Expired'], 'Status');
      amt(d, 'monthly_fee', 'Monthly fee');
      date(d, 'start_date', 'Start date'); date(d, 'valid_till', 'Valid till');
      const cur = id ? await one('SELECT * FROM transport_enrollments WHERE id=$1', [id]) : {};
      const m = { ...cur, ...d };
      if (m.start_date && m.valid_till && String(m.valid_till) < String(m.start_date)) throw bad('Valid till cannot be before the start date');
      if (!id) {
        const s = await one('SELECT status FROM students WHERE id=$1', [d.student_id]);
        if (!s || s.status !== 'Active') throw bad('Only active students can be enrolled for transport');
        if (!d.pass_no) d.pass_no = await nextCode('transport_enrollments', 'pass_no', 'TP', 4);
        if (d.route_id && d.monthly_fee == null) { const r = await one('SELECT monthly_fee FROM transport_routes WHERE id=$1', [d.route_id]); d.monthly_fee = r ? r.monthly_fee : 0; }
      }
      if ((m.status || 'Active') === 'Active') {
        if (await one(`SELECT 1 FROM transport_enrollments WHERE student_id=$1 AND status='Active' AND id<>$2`, [m.student_id, id || 0])) throw bad('This student already has an active transport enrollment');
        const v = await one(`SELECT v.capacity, v.vehicle_no, (SELECT COUNT(*)::int FROM transport_enrollments e JOIN transport_routes r2 ON r2.id=e.route_id WHERE r2.vehicle_id=v.id AND e.status='Active' AND e.id<>$2) AS used
          FROM transport_routes r JOIN vehicles v ON v.id=r.vehicle_id WHERE r.id=$1`, [m.route_id, id || 0]);
        if (v && v.capacity && v.used >= v.capacity) throw bad(`Vehicle ${v.vehicle_no} is full (${v.capacity} seats)`);
      }
      return d;
    },
    beforeDelete: async (id) => {
      const e = await one('SELECT fee_paid FROM transport_enrollments WHERE id=$1', [id]);
      if (+e.fee_paid > 0) throw bad('Fees were collected on this pass. Set its status to Inactive instead of deleting it.');
    } },

  // ---------- Fees ----------
  fee_invoices: { table: 'fee_invoices', module: 'fees', fields: ['student_id', 'fee_type', 'description', 'amount', 'due_date', 'academic_year', 'refundable'], createOnly: ['student_id'],
    list: `SELECT i.*, (i.amount - i.paid_amount) AS balance, ${STUDENT_NAME} AS student_name, s.admission_no, s.course_id, c.name AS course_name, s.section,
           (i.status IN ('Unpaid','Partial') AND i.due_date < CURRENT_DATE) AS overdue
           FROM fee_invoices i JOIN students s ON s.id=i.student_id LEFT JOIN courses c ON c.id=s.course_id`,
    search: ['t.student_name', 't.admission_no', 't.invoice_no', 't.description'], filters: { student_id: 't.student_id', course_id: 't.course_id', section: 't.section', status: 't.status', fee_type: 't.fee_type', overdue: 't.overdue', academic_year: 't.academic_year' }, dateCol: 't.due_date', order: 't.due_date DESC, t.id DESC',
    beforeSave: async (d, req, id) => {
      need(d, id, 'student_id', 'fee_type', 'amount', 'due_date');
      amt(d, 'amount', 'Amount', { allowZero: false });
      date(d, 'due_date', 'Due date');
      assertAcademicYear(d.academic_year);
      if (id) {
        const cur = await one('SELECT status, paid_amount FROM fee_invoices WHERE id=$1', [id]);
        if (cur.status !== 'Unpaid' || +cur.paid_amount > 0) throw bad('A payment is already recorded on this invoice; it cannot be edited');
        if ('amount' in d) {
          const inv = await one('SELECT * FROM fee_invoices WHERE id=$1', [id]);
          const m = { ...inv, ...d };
          d.gross_amount = d.amount;
          d.concession = await concessionFor(null, inv.student_id, m.fee_type, m.academic_year, d.amount);
          d.amount = Math.round((d.gross_amount - d.concession) * 100) / 100;
        }
      } else {
        if (!(await one('SELECT 1 FROM students WHERE id=$1', [d.student_id]))) throw bad('Student not found');
        d.invoice_no = await nextCode('fee_invoices', 'invoice_no', 'INV', 6);
        if (!d.description) d.description = d.fee_type;
        // the student's concessions are taken off automatically
        d.gross_amount = d.amount;
        d.concession = await concessionFor(null, d.student_id, d.fee_type, d.academic_year, d.amount);
        d.amount = Math.round((d.gross_amount - d.concession) * 100) / 100;
        if (d.amount === 0) { d.status = 'Paid'; }
      }
      return d;
    },
    beforeDelete: async (id) => {
      const cur = await one('SELECT status, paid_amount FROM fee_invoices WHERE id=$1', [id]);
      if (cur.status !== 'Unpaid' || +cur.paid_amount > 0) throw bad('A payment is recorded on this invoice; it cannot be deleted');
    } },
  // payments are created only by Collect Fees / refunds; only the remark can be corrected
  fee_payments: { table: 'fee_payments', module: 'fees', fields: ['remarks'], noCreate: true, noDelete: true,
    list: `SELECT p.*, ${STUDENT_NAME} AS student_name, s.admission_no, s.course_id, c.name AS course_name, s.section, u.name AS collected_by_name, i.invoice_no, i.description AS invoice_desc
           FROM fee_payments p JOIN students s ON s.id=p.student_id LEFT JOIN courses c ON c.id=s.course_id LEFT JOIN users u ON u.id=p.collected_by LEFT JOIN fee_invoices i ON i.id=p.invoice_id`,
    search: ['t.student_name', 't.admission_no', 't.receipt_no', 't.reference_no'], filters: { student_id: 't.student_id', course_id: 't.course_id', section: 't.section', payment_mode: 't.payment_mode', fee_type: 't.fee_type', is_refund: 't.is_refund' }, dateCol: 't.payment_date', order: 't.payment_date DESC, t.id DESC' },

  // ---------- HR ----------
  staff: { table: 'staff', module: 'hr',
    fields: ['staff_no', 'ic_number', 'first_name', 'last_name', 'email', 'phone', 'gender', 'dob', 'designation', 'department', 'staff_type', 'qualification', 'university', 'years_of_service', 'joining_date', 'basic_salary', 'allowances', 'bank_account', 'address', 'status'],
    list: `SELECT st.*, ${STAFF_NAME} AS full_name, u.username, u.role AS user_role FROM staff st LEFT JOIN users u ON u.id=st.user_id`,
    search: ['t.full_name', 't.staff_no', 't.department', 't.designation', 't.phone'], filters: { department: 't.department', staff_type: 't.staff_type', status: 't.status' }, order: 't.staff_no',
    beforeSave: async (d, req, id) => {
      need(d, id, 'first_name');
      amt(d, 'basic_salary', 'Basic salary'); amt(d, 'allowances', 'Allowances');
      oneOf(d.status, ['Active', 'Inactive', 'On Leave'], 'Status');
      oneOf(d.staff_type, ['Permanent', 'Guest', 'Contract'], 'Type');
      date(d, 'dob', 'Date of birth'); date(d, 'joining_date', 'Joining date');
      if (!id && !d.staff_no) d.staff_no = await nextCode('staff', 'staff_no', 'EMP', 3);
      return d;
    },
    // an inactive staff member cannot log in any more
    afterSave: async (row, req, mode) => {
      if (mode === 'update' && row.user_id && row.user_id !== req.user.id) await query('UPDATE users SET is_active=$1 WHERE id=$2', [row.status !== 'Inactive', row.user_id]);
    },
    beforeDelete: async (id) => {
      const n = await count(`SELECT (SELECT COUNT(*) FROM payroll WHERE staff_id=$1) + (SELECT COUNT(*) FROM staff_attendance WHERE staff_id=$1) + (SELECT COUNT(*) FROM leaves WHERE staff_id=$1)
        + (SELECT COUNT(*) FROM book_issues WHERE staff_id=$1) + (SELECT COUNT(*) FROM salary_advances WHERE staff_id=$1) AS n`, [id]);
      if (n) throw bad('This staff member has attendance / payroll / leave / library history. Set the status to Inactive instead of deleting.');
    } },
  staff_attendance: { table: 'staff_attendance', module: 'hr', fields: ['staff_id', 'att_date', 'time_in', 'time_out', 'status', 'remarks'],
    list: `SELECT a.*, ${STAFF_NAME} AS staff_name, st.staff_no, st.department FROM staff_attendance a JOIN staff st ON st.id=a.staff_id`,
    search: ['t.staff_name', 't.staff_no'], filters: { staff_id: 't.staff_id', status: 't.status', att_date: 't.att_date' }, dateCol: 't.att_date', order: 't.att_date DESC, t.staff_no',
    beforeSave: async (d, req, id) => {
      need(d, id, 'staff_id', 'att_date');
      assertNotFuture(d.att_date, 'Attendance date');
      oneOf(d.status, ['Present', 'Absent', 'On Leave', 'Attending Course', 'Half Day'], 'Status');
      if (d.time_in && d.time_out && String(d.time_out) < String(d.time_in)) throw bad('Time out cannot be before time in');
      return d;
    } },
  staff_development: { table: 'staff_development', module: 'hr', fields: ['staff_id', 'dev_type', 'title', 'institute', 'start_date', 'end_date', 'status', 'notes'],
    list: `SELECT d.*, ${STAFF_NAME} AS staff_name, st.staff_no FROM staff_development d JOIN staff st ON st.id=d.staff_id`, search: ['t.staff_name', 't.title'], filters: { staff_id: 't.staff_id', dev_type: 't.dev_type' },
    beforeSave: async (d, req, id) => {
      need(d, id, 'staff_id', 'title');
      if (d.start_date && d.end_date && d.end_date < d.start_date) throw bad('End date cannot be before start date');
      return d;
    } },
  // status is changed only through Approve / Reject (that also marks staff attendance)
  leaves: { table: 'leaves', module: 'hr', fields: ['staff_id', 'leave_type', 'start_date', 'end_date', 'reason'], createOnly: ['staff_id'],
    list: `SELECT l.*, ${STAFF_NAME} AS staff_name, st.staff_no, st.department, u.name AS approved_by_name FROM leaves l JOIN staff st ON st.id=l.staff_id LEFT JOIN users u ON u.id=l.approved_by`,
    search: ['t.staff_name', 't.leave_type'], filters: { staff_id: 't.staff_id', status: 't.status', leave_type: 't.leave_type' }, dateCol: 't.start_date', order: 't.start_date DESC',
    beforeSave: async (d, req, id) => {
      need(d, id, 'staff_id', 'leave_type', 'start_date', 'end_date');
      const cur = id ? await one('SELECT * FROM leaves WHERE id=$1', [id]) : null;
      if (cur && cur.status !== 'Pending') throw bad(`This leave is already ${cur.status}; it cannot be edited`);
      const m = { ...(cur || {}), ...d };
      await assertLeaveOk(m.staff_id, m.start_date, m.end_date, id);
      d.days = await workingDays(m.start_date, m.end_date);
      if (!d.days) throw bad('All the days of this leave are holidays / weekly off');
      oneOf(d.leave_type, LEAVE_TYPES, 'Leave type');
      return d;
    },
    beforeDelete: async (id) => {
      const l = await one('SELECT status FROM leaves WHERE id=$1', [id]);
      if (l.status === 'Approved') throw bad('An approved leave cannot be deleted (it is already in staff attendance). Reject it instead.');
    } },
  // recovered / status are updated automatically when salary is paid
  salary_advances: { table: 'salary_advances', module: 'hr', fields: ['staff_id', 'amount', 'advance_date', 'reason'], createOnly: ['staff_id'],
    list: `SELECT a.*, (a.amount - a.recovered) AS outstanding, ${STAFF_NAME} AS staff_name, st.staff_no FROM salary_advances a JOIN staff st ON st.id=a.staff_id`, search: ['t.staff_name'], filters: { staff_id: 't.staff_id', status: 't.status' },
    beforeSave: async (d, req, id) => {
      need(d, id, 'staff_id', 'amount');
      amt(d, 'amount', 'Amount', { allowZero: false });
      assertNotFuture(d.advance_date, 'Advance date');
      if (id && d.amount != null) {
        const cur = await one('SELECT recovered FROM salary_advances WHERE id=$1', [id]);
        if (+d.amount < +cur.recovered) throw bad(`₹${cur.recovered} is already recovered; the amount cannot be less than that`);
        d.status = +d.amount <= +cur.recovered ? 'Recovered' : 'Open';
      }
      return d;
    },
    beforeDelete: async (id) => {
      const a = await one('SELECT recovered FROM salary_advances WHERE id=$1', [id]);
      if (+a.recovered > 0) throw bad('Part of this advance is already recovered from salary; it cannot be deleted');
    } },
  // payroll rows are created by "Generate payroll" and paid by "Pay"; only bonus / other deduction can be adjusted before payment
  payroll: { table: 'payroll', module: 'hr', fields: ['bonus', 'other_deduction'], noCreate: true,
    list: `SELECT p.*, ${STAFF_NAME} AS staff_name, st.staff_no, st.designation, st.department, st.bank_account FROM payroll p JOIN staff st ON st.id=p.staff_id`,
    search: ['t.staff_name', 't.staff_no'], filters: { pay_month: 't.pay_month', staff_id: 't.staff_id', status: 't.status' }, order: 't.pay_month DESC, t.staff_no',
    beforeSave: async (d, req, id) => {
      const cur = await one('SELECT * FROM payroll WHERE id=$1', [id]);
      if (cur.status === 'Paid') throw bad('This salary is already paid; it cannot be changed');
      amt(d, 'bonus', 'Bonus'); amt(d, 'other_deduction', 'Other deduction');
      const m = { ...cur, ...d };
      d.net_salary = +m.basic + +m.allowances + +(m.bonus || 0) - +m.leave_deduction - +m.advance_deduction - +(m.other_deduction || 0);
      if (d.net_salary < 0) throw bad('Net salary cannot be negative');
      return d;
    },
    beforeDelete: async (id) => {
      const cur = await one('SELECT status FROM payroll WHERE id=$1', [id]);
      if (cur.status === 'Paid') throw bad('A paid salary cannot be deleted');
    } },

  // ---------- Certificates ----------
  certificate_types: { table: 'certificate_types', module: 'certificates', fields: ['name', 'course_id', 'description'],
    list: `SELECT ct.*, c.name AS course_name, (SELECT COUNT(*) FROM certificates_awarded a WHERE a.certificate_type_id=ct.id) AS awarded FROM certificate_types ct LEFT JOIN courses c ON c.id=ct.course_id`, search: ['t.name'], order: 't.id',
    beforeSave: async (d, req, id) => { need(d, id, 'name'); return d; },
    beforeDelete: async (id) => { if (await count('SELECT COUNT(*)::int AS n FROM certificates_awarded WHERE certificate_type_id=$1', [id])) throw bad('Certificates of this type have been awarded; it cannot be deleted'); } },
  certificates_awarded: { table: 'certificates_awarded', module: 'certificates', fields: ['certificate_no', 'student_id', 'certificate_type_id', 'award_date', 'remarks'],
    list: `SELECT a.*, ${STUDENT_NAME} AS student_name, s.admission_no, c.name AS course_name, ct.name AS certificate_name, ct.course_id AS cert_course_id FROM certificates_awarded a JOIN students s ON s.id=a.student_id LEFT JOIN courses c ON c.id=s.course_id LEFT JOIN certificate_types ct ON ct.id=a.certificate_type_id`,
    search: ['t.student_name', 't.admission_no', 't.certificate_no', 't.certificate_name'], filters: { certificate_type_id: 't.certificate_type_id', student_id: 't.student_id', cert_course_id: 't.cert_course_id' }, dateCol: 't.award_date', order: 't.award_date DESC',
    beforeSave: async (d, req, id) => {
      need(d, id, 'student_id', 'certificate_type_id');
      assertNotFuture(d.award_date, 'Award date');
      if (!id && !d.certificate_no) d.certificate_no = await nextCode('certificates_awarded', 'certificate_no', 'CERT', 5);
      return d;
    } },

  // ---------- Finance ----------
  journal_entries: { table: 'journal_entries', module: 'finance', fields: ['entry_date', 'entry_type', 'category', 'amount', 'payment_mode', 'reference', 'description'],
    list: `SELECT j.*, u.name AS created_by_name FROM journal_entries j LEFT JOIN users u ON u.id=j.created_by`, search: ['t.category', 't.description', 't.reference'], filters: { entry_type: 't.entry_type', category: 't.category' }, dateCol: 't.entry_date', order: 't.entry_date DESC',
    beforeSave: async (d, req, id) => {
      need(d, id, 'entry_type', 'category', 'amount');
      oneOf(d.entry_type, ['Income', 'Expense'], 'Type');
      amt(d, 'amount', 'Amount', { allowZero: false });
      assertNotFuture(d.entry_date, 'Entry date');
      return id ? d : { ...d, created_by: req.user.id };
    } },

  // ---------- Assets ----------
  assets: { table: 'assets', module: 'assets',
    fields: ['asset_code', 'name', 'category', 'location', 'cost_center', 'owner', 'vendor', 'serial_no', 'purchase_date', 'purchase_price', 'depreciation_rate', 'warranty_expiry', 'next_maintenance', 'status', 'notes'],
    list: `SELECT a.*,
      ROUND(GREATEST(0, a.purchase_price * (1 - a.depreciation_rate/100.0 * (CURRENT_DATE - COALESCE(a.purchase_date, CURRENT_DATE))/365.0))::numeric, 2) AS current_value,
      (SELECT COALESCE(SUM(cost),0) FROM asset_maintenance m WHERE m.asset_id=a.id) AS maintenance_cost,
      (SELECT COALESCE(SUM(cost),0) FROM asset_components m WHERE m.asset_id=a.id) AS components_cost,
      (SELECT COUNT(*) FROM asset_components m WHERE m.asset_id=a.id) AS components_count,
      (a.warranty_expiry < CURRENT_DATE) AS warranty_expired
      FROM assets a`,
    search: ['t.name', 't.asset_code', 't.category', 't.location', 't.cost_center', 't.owner'], filters: { category: 't.category', status: 't.status', cost_center: 't.cost_center' }, order: 't.asset_code',
    beforeSave: async (d, req, id) => {
      need(d, id, 'name');
      amt(d, 'purchase_price', 'Purchase price');
      if (d.depreciation_rate != null && !(+d.depreciation_rate >= 0 && +d.depreciation_rate <= 100)) throw bad('Depreciation must be between 0 and 100 %');
      assertNotFuture(d.purchase_date, 'Purchase date');
      if (!id && !d.asset_code) d.asset_code = await nextCode('assets', 'asset_code', 'AST', 4);
      return d;
    } },
  asset_components: { table: 'asset_components', module: 'assets', fields: ['asset_id', 'name', 'serial_no', 'cost', 'notes'],
    list: `SELECT c.*, a.name AS asset_name, a.asset_code FROM asset_components c JOIN assets a ON a.id=c.asset_id`, search: ['t.name', 't.asset_name'], filters: { asset_id: 't.asset_id' },
    beforeSave: async (d, req, id) => { need(d, id, 'asset_id', 'name'); amt(d, 'cost', 'Cost'); return d; } },
  asset_maintenance: { table: 'asset_maintenance', module: 'assets', fields: ['asset_id', 'maint_date', 'maint_type', 'description', 'cost', 'vendor', 'next_due'],
    list: `SELECT m.*, a.name AS asset_name, a.asset_code FROM asset_maintenance m JOIN assets a ON a.id=m.asset_id`, search: ['t.asset_name', 't.description', 't.vendor'], filters: { asset_id: 't.asset_id', maint_type: 't.maint_type' }, dateCol: 't.maint_date', order: 't.maint_date DESC',
    beforeSave: async (d, req, id) => { need(d, id, 'asset_id'); amt(d, 'cost', 'Cost'); assertNotFuture(d.maint_date, 'Maintenance date'); return d; },
    afterSave: async (row) => { if (row.next_due) await one('UPDATE assets SET next_maintenance=$1 WHERE id=$2 RETURNING id', [row.next_due, row.asset_id]); } },

  // ---------- Canteen ----------
  // coupon receipts are created only by "Consume coupon"; receipts are money records, so they are never edited
  canteen_receipts: { table: 'canteen_receipts', module: 'canteen', fields: ['description', 'amount', 'payment_mode'], noUpdate: true,
    list: `SELECT r.*, c.code AS coupon_code, ${STUDENT_NAME} AS student_name FROM canteen_receipts r LEFT JOIN canteen_coupons c ON c.id=r.coupon_id LEFT JOIN students s ON s.id=c.student_id`,
    search: ['t.receipt_no', 't.description', 't.coupon_code', 't.student_name'], filters: { receipt_type: 't.receipt_type' }, dateCol: 't.receipt_date::date', order: 't.receipt_date DESC',
    beforeSave: async (d, req) => {
      amt(d, 'amount', 'Amount', { allowZero: false });
      return { ...d, receipt_type: 'Non-Coupon', receipt_no: await nextCode('canteen_receipts', 'receipt_no', 'CR', 5), created_by: req.user.id };
    },
    beforeDelete: async (id) => {
      const r = await one('SELECT receipt_type FROM canteen_receipts WHERE id=$1', [id]);
      if (r.receipt_type === 'Coupon') throw bad('A coupon redemption cannot be deleted');
    } },
  canteen_coupons: { table: 'canteen_coupons', module: 'canteen', fields: ['value'], noCreate: true,
    list: `SELECT c.*, ${STUDENT_NAME} AS student_name, s.admission_no FROM canteen_coupons c LEFT JOIN students s ON s.id=c.student_id`,
    search: ['t.code', 't.student_name', 't.admission_no'], filters: { status: 't.status', student_id: 't.student_id' }, order: 't.id DESC',
    beforeSave: async (d, req, id) => {
      const cur = await one('SELECT status FROM canteen_coupons WHERE id=$1', [id]);
      if (cur.status !== 'Available') throw bad(`This coupon is already ${cur.status}; its value cannot be changed`);
      amt(d, 'value', 'Value', { allowZero: false });
      return d;
    },
    beforeDelete: async (id) => {
      const cur = await one('SELECT status FROM canteen_coupons WHERE id=$1', [id]);
      if (cur.status !== 'Available') throw bad(`Only unused, not-issued coupons can be deleted (this one is ${cur.status})`);
    } },
  // ---------- School calendar ----------
  calendar_events: { table: 'calendar_events', module: 'calendar', fields: ['title', 'event_type', 'start_date', 'end_date', 'audience', 'description'],
    list: `SELECT e.*, u.name AS created_by_name, (e.end_date - e.start_date + 1) AS days FROM calendar_events e LEFT JOIN users u ON u.id=e.created_by`,
    search: ['t.title', 't.description'], filters: { event_type: 't.event_type', audience: 't.audience' }, dateCol: 't.start_date', order: 't.start_date, t.id',
    scope: (req) => (STAFF_ROLES.includes(req.user.role) ? null : [`t.audience IN ('All','Students')`]),
    beforeSave: async (d, req, id) => {
      need(d, id, 'title', 'start_date');
      oneOf(d.event_type, ['Holiday', 'Event', 'Exam', 'Meeting', 'Other'], 'Type');
      oneOf(d.audience, ['All', 'Students', 'Staff'], 'For');
      date(d, 'start_date', 'Start date'); date(d, 'end_date', 'End date');
      const cur = id ? await one('SELECT * FROM calendar_events WHERE id=$1', [id]) : {};
      const m = { ...cur, ...d };
      if (!m.end_date) d.end_date = m.end_date = m.start_date;
      if (String(m.end_date) < String(m.start_date)) throw bad('End date cannot be before the start date');
      if ((new Date(m.end_date) - new Date(m.start_date)) / 86400000 > 120) throw bad('An event can be at most 120 days long');
      return id ? d : { ...d, created_by: req.user.id };
    } },

  // ---------- Homework / daily diary ----------
  homework: { table: 'homework', module: 'homework', fields: ['course_id', 'section', 'subject_id', 'title', 'description', 'attachment_url', 'assigned_date', 'due_date'],
    list: `SELECT h.*, c.name AS course_name, c.sort_order AS course_order, x.name AS subject_name, ${STAFF_NAME} AS teacher_name,
           (SELECT COUNT(*) FROM homework_status hs WHERE hs.homework_id=h.id AND hs.status='Not Done')::int AS not_done,
           (SELECT COUNT(*) FROM homework_status hs WHERE hs.homework_id=h.id)::int AS checked,
           (SELECT COUNT(*) FROM students s WHERE s.course_id=h.course_id AND (h.section IS NULL OR s.section=h.section) AND s.status='Active')::int AS students
           FROM homework h JOIN courses c ON c.id=h.course_id LEFT JOIN subjects x ON x.id=h.subject_id LEFT JOIN staff st ON st.id=h.staff_id`,
    search: ['t.title', 't.description', 't.subject_name', 't.teacher_name'], filters: { course_id: 't.course_id', section: 't.section', subject_id: 't.subject_id', staff_id: 't.staff_id' },
    dateCol: 't.due_date', order: 't.assigned_date DESC, t.id DESC',
    // students and parents see only the homework of their own class & section
    scope: async (req) => {
      if (STAFF_ROLES.includes(req.user.role)) return null;
      const sid = await resolveStudentId(req);
      const st = sid ? await one('SELECT course_id, section FROM students WHERE id=$1', [sid]) : null;
      return st ? ['t.course_id = ? AND (t.section IS NULL OR t.section IS NOT DISTINCT FROM ?)', st.course_id, st.section] : ['FALSE'];
    },
    beforeSave: async (d, req, id) => {
      need(d, id, 'course_id', 'title', 'due_date');
      const cur = id ? await one('SELECT * FROM homework WHERE id=$1', [id]) : null;
      const me = await one('SELECT id FROM staff WHERE user_id=$1', [req.user.id]);
      // a teacher changes only the homework they gave
      if (cur && req.user.role === 'teacher' && (!me || cur.staff_id !== me.id)) throw bad('You can change only the homework you gave', 403);
      const m = { ...(cur || {}), ...d };
      if ('section' in d) d.section = m.section = d.section ? String(d.section).trim() : null;
      if (m.section && !(await one('SELECT 1 FROM sections WHERE course_id=$1 AND name=$2', [m.course_id, m.section]))) throw bad('This section does not exist in the class');
      if (m.subject_id) {
        const sub = await one('SELECT course_id FROM subjects WHERE id=$1', [m.subject_id]);
        if (!sub || +sub.course_id !== +m.course_id) throw bad('The subject is not taught in this class');
      }
      if (!(await teacherHasClass(req.user, m.course_id, m.section))) throw bad('You can give homework only to your own classes', 403);
      if (m.subject_id && (await teacherScopeOn(req.user)) && !(await teacherHasSubject(req.user, m.subject_id, m.section))) throw bad('You can give homework only in the subjects you teach', 403);
      date(d, 'assigned_date', 'Given on'); date(d, 'due_date', 'Due date');
      if (!m.assigned_date) d.assigned_date = m.assigned_date = require('./services').todayISO();
      if (String(m.due_date) < String(m.assigned_date)) throw bad('Due date cannot be before the date it is given');
      if (d.attachment_url && !/^(\/uploads\/|https?:\/\/)/.test(d.attachment_url)) throw bad('Attachment must be an uploaded image or an http(s) link');
      if (!id) { d.staff_id = me ? me.id : null; d.created_by = req.user.id; }
      return d;
    },
    afterSave: async (row, req, mode) => {
      if (mode !== 'create') return;
      // students of the class and their parents get a notification
      await query(`INSERT INTO notifications (user_id, title, message, link)
        SELECT DISTINCT u, $1, $2, '/my/homework' FROM (
          SELECT s.user_id AS u FROM students s WHERE s.course_id=$3 AND ($4::text IS NULL OR s.section=$4) AND s.status='Active' AND s.user_id IS NOT NULL
          UNION SELECT p.parent_user_id FROM parent_students p JOIN students s ON s.id=p.student_id WHERE s.course_id=$3 AND ($4::text IS NULL OR s.section=$4) AND s.status='Active') x`,
        ['Homework: ' + String(row.title).slice(0, 150), `Due on ${row.due_date}`, row.course_id, row.section]);
    },
    beforeDelete: async (id, req) => {
      const h = await one('SELECT staff_id FROM homework WHERE id=$1', [id]);
      const me = await one('SELECT id FROM staff WHERE user_id=$1', [req.user.id]);
      if (req.user.role === 'teacher' && (!me || h.staff_id !== me.id)) throw bad('You can delete only the homework you gave', 403);
    } },

  // ---------- Fee concessions ----------
  fee_concessions: { table: 'fee_concessions', module: 'fees', fields: ['student_id', 'fee_type', 'category', 'kind', 'value', 'academic_year', 'reason', 'is_active'], createOnly: ['student_id'],
    list: `SELECT f.*, ${STUDENT_NAME} AS student_name, s.admission_no, s.course_id, c.name AS course_name, s.section, u.name AS created_by_name FROM fee_concessions f JOIN students s ON s.id=f.student_id LEFT JOIN courses c ON c.id=s.course_id LEFT JOIN users u ON u.id=f.created_by`,
    search: ['t.student_name', 't.admission_no', 't.reason'], filters: { student_id: 't.student_id', category: 't.category', is_active: 't.is_active', course_id: 't.course_id' }, order: 't.id DESC',
    beforeSave: async (d, req, id) => {
      need(d, id, 'student_id', 'kind', 'value');
      oneOf(d.kind, ['Percent', 'Fixed'], 'Concession type');
      oneOf(d.category, ['Sibling', 'Staff Ward', 'Scholarship', 'Merit', 'Financial Aid', 'Other'], 'Category');
      amt(d, 'value', 'Value', { allowZero: false });
      assertAcademicYear(d.academic_year);
      const cur = id ? await one('SELECT * FROM fee_concessions WHERE id=$1', [id]) : {};
      const m = { ...cur, ...d };
      if (m.kind === 'Percent' && +m.value > 100) throw bad('A percentage concession cannot be more than 100%');
      if (!id && !(await one('SELECT 1 FROM students WHERE id=$1', [d.student_id]))) throw bad('Student not found');
      if (d.fee_type === '') d.fee_type = null;
      if (d.is_active == null && !id) d.is_active = true;
      return id ? d : { ...d, created_by: req.user.id };
    },
    // open (unpaid) invoices of the student follow the concession at once
    afterSave: async (row) => { await reapplyConcessions(null, row.student_id); },
    beforeDelete: async (id) => {
      const f = await one('UPDATE fee_concessions SET is_active=FALSE WHERE id=$1 RETURNING student_id', [id]);
      await reapplyConcessions(null, f.student_id);
    } },

  // ---------- Grading scale ----------
  grading_scale: { table: 'grading_scale', module: 'exams', fields: ['min_percent', 'grade', 'grade_point', 'remark'], list: 'SELECT * FROM grading_scale', order: 't.min_percent DESC',
    viewMw: (req, res, next) => next(),
    beforeSave: async (d, req, id) => {
      need(d, id, 'min_percent', 'grade');
      if (d.min_percent != null && !(+d.min_percent >= 0 && +d.min_percent <= 100)) throw bad('Minimum % must be between 0 and 100');
      if (d.grade_point != null && !(+d.grade_point >= 0 && +d.grade_point <= 10)) throw bad('Grade point must be between 0 and 10');
      if ('grade' in d) { d.grade = String(d.grade || '').trim(); if (!d.grade || d.grade.length > 10) throw bad('Grade must be 1-10 characters'); }
      if (d.min_percent != null && (await one('SELECT 1 FROM grading_scale WHERE min_percent=$1 AND id<>$2', [d.min_percent, id || 0]))) throw bad(`A grade already starts at ${d.min_percent}%`);
      return d;
    },
    beforeDelete: async () => { if ((await count('SELECT COUNT(*)::int AS n FROM grading_scale')) <= 1) throw bad('At least one grade is needed'); } },

};

/* ---------- leave helpers (also used by the staff self-service) ---------- */
const LEAVE_TYPES = ['Casual', 'Sick', 'Earned', 'Maternity', 'Unpaid', 'Duty'];
const leaveDays = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000) + 1;
async function assertLeaveOk(staffId, start, end, excludeId = 0) {
  if (!isISODate(start) || !isISODate(end)) throw bad('Leave dates are not valid');
  if (end < start) throw bad('End date cannot be before the start date');
  if (leaveDays(start, end) > 366) throw bad('A single leave cannot be longer than one year');
  const clash = await one(`SELECT start_date, end_date, status FROM leaves WHERE staff_id=$1 AND status IN ('Pending','Approved') AND id<>$4 AND start_date <= $3 AND end_date >= $2 LIMIT 1`, [staffId, start, end, excludeId || 0]);
  if (clash) throw bad(`Overlaps another ${clash.status.toLowerCase()} leave (${clash.start_date} to ${clash.end_date})`);
}

module.exports = { resources, nextCode, STUDENT_NAME, STAFF_NAME, LEAVE_TYPES, leaveDays, assertLeaveOk };
// keep "many" referenced for future helpers
void many;
