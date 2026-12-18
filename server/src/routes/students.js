const express = require('express');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const { storage } = require('../storage');
const { one, many, query, tx, bindTenant } = require('../db');
const { perm } = require('../auth');
const { buildList } = require('../crud');
const { nextCode, STUDENT_NAME } = require('../resources');
const {
  studentFull, randomPassword, assertStudentQuota, bad, isISODate, todayISO, assertAcademicYear, currentAcademicYear, nextAdmissionNo,
  resolveSection, assertSectionCapacity, nextRollNo, assertRollFree, concessionFor, round2,
} = require('../services');

const r = express.Router();

// Only real raster images are accepted; the file extension comes from the type, never from the uploaded name
// (an .svg / .html "image" could run scripts when opened from our own address).
const IMAGE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
// the file is held in memory, checked, then saved to file storage under uploads/<school code>/
const multerUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, !!IMAGE_TYPES[file.mimetype]),
});
// the content must really be the image type it claims to be
const looksLike = (buf, type) => {
  const h = buf.subarray(0, 12);
  if (type === 'image/jpeg') return h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff;
  if (type === 'image/png') return h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (type === 'image/gif') return h.subarray(0, 4).toString('latin1') === 'GIF8';
  if (type === 'image/webp') return h.subarray(0, 4).toString('latin1') === 'RIFF' && h.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
};
const saveUpload = async (req, res, next) => {
  if (!req.file) return next();
  try {
    if (!looksLike(req.file.buffer, req.file.mimetype)) { req.file = undefined; return next(); }
    const filename = Date.now() + '-' + require('crypto').randomBytes(6).toString('hex') + IMAGE_TYPES[req.file.mimetype];
    await storage.put(`uploads/${req.school.code}/${filename}`, req.file.buffer, req.file.mimetype);
    req.file.filename = filename;
    req.file.buffer = undefined;
    next();
  } catch (e) { next(e); }
};
const upload = { single: (field) => [bindTenant(multerUpload.single(field)), saveUpload] };

const STUDENT_FIELDS = ['first_name', 'last_name', 'dob', 'gender', 'blood_group', 'religion', 'category', 'email', 'phone', 'photo_url', 'course_id', 'section', 'roll_no', 'academic_year', 'admission_date',
  'father_name', 'father_phone', 'father_occupation', 'father_email', 'mother_name', 'mother_phone', 'mother_occupation', 'guardian_name', 'guardian_relation', 'guardian_phone',
  'address_line', 'city', 'state', 'pincode', 'perm_address', 'prev_school', 'prev_class', 'prev_percentage', 'prev_board', 'status'];
const STATUSES = ['Active', 'Inactive', 'Transferred', 'Alumni'];

const listDef = {
  list: `SELECT s.*, ${STUDENT_NAME} AS full_name, c.name AS course_name, c.sort_order AS course_order, u.username FROM students s LEFT JOIN courses c ON c.id=s.course_id LEFT JOIN users u ON u.id=s.user_id`,
  search: ['t.full_name', 't.admission_no', 't.father_name', 't.phone', 't.father_phone', 't.email'],
  filters: { course_id: 't.course_id', section: 't.section', status: 't.status', gender: 't.gender', id: 't.id', academic_year: 't.academic_year' },
  order: 't.course_order, t.course_id, t.section NULLS FIRST, t.roll_no, t.id',
};

r.get('/', perm('students'), async (req, res, next) => {
  try {
    const q = { ...req.query };
    const def = { ...listDef };
    if (!q.status) def.baseWhere = `t.status = 'Active'`;
    if (q.status === 'all') delete q.status;
    const { sql, params } = buildList(def, q);
    const rows = await many(sql, params);
    const total = rows.length ? rows[0].__total : 0;
    rows.forEach((x) => delete x.__total);
    res.json({ rows, total });
  } catch (e) { next(e); }
});

r.get('/:id', perm('students'), async (req, res, next) => {
  try {
    const s = await studentFull(req.params.id);
    if (!s) return res.status(404).json({ error: 'Student not found' });
    res.json(s);
  } catch (e) { next(e); }
});

async function generateInvoicesForStudent(client, studentId, courseId, academicYear) {
  // a school without the Fees module gets no invoices
  { const t = require('../db').tenant(); if (t && !require('../modules').moduleOn('fees', t.modules)) return 0; }
  const structures = (await client.query('SELECT * FROM fee_structures WHERE course_id=$1', [courseId])).rows;
  let created = 0;
  const due = new Date(); due.setDate(due.getDate() + 10);
  const dueISO = due.toISOString().slice(0, 10);
  for (const f of structures) {
    const exists = await client.query('SELECT 1 FROM fee_invoices WHERE student_id=$1 AND fee_type=$2 AND academic_year=$3', [studentId, f.fee_type, academicYear]);
    if (exists.rowCount) continue;
    const label = f.frequency === 'Monthly' ? `${f.fee_type} - ${new Date().toLocaleString('en', { month: 'long', year: 'numeric' })}` : f.fee_type;
    const no = await nextCode('fee_invoices', 'invoice_no', 'INV', 6, client);
    const conc = await concessionFor(client, studentId, f.fee_type, academicYear, f.amount);
    const net = round2(+f.amount - conc);
    await client.query('INSERT INTO fee_invoices (invoice_no, student_id, fee_type, description, amount, gross_amount, concession, due_date, academic_year, refundable, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [no, studentId, f.fee_type, label, net, f.amount, conc, dueISO, academicYear, f.refundable, net > 0 ? 'Unpaid' : 'Paid']);
    created++;
  }
  return created;
}

// a username that is not taken yet (base, base2, base3 ...)
async function freeUsername(client, base) {
  base = String(base).toLowerCase().replace(/[^a-z0-9._-]/g, '') || 'user';
  for (let i = 0; i < 1000; i++) {
    const u = i ? base + (i + 1) : base;
    if (!(await client.query('SELECT 1 FROM users WHERE LOWER(username)=$1', [u])).rowCount) return u;
  }
  throw bad('Could not create a unique username');
}

async function createAccounts(client, student, opts = {}) {
  const creds = {};
  const pwd = opts.password || randomPassword();
  if (String(pwd).length < 6) throw bad('Student password must be at least 6 characters');
  const username = await freeUsername(client, student.admission_no);
  const u = (await client.query(`INSERT INTO users (name, username, email, phone, password_hash, role) VALUES ($1,$2,$3,$4,$5,'student') RETURNING id, username`,
    [`${student.first_name} ${student.last_name || ''}`.trim(), username, student.email, student.phone, bcrypt.hashSync(pwd, 8)])).rows[0];
  await client.query('UPDATE students SET user_id=$1 WHERE id=$2', [u.id, student.id]);
  creds.student = { username: u.username, password: pwd };
  if (opts.create_parent !== false && student.father_name) {
    // a parent who already has a login (same phone, e.g. a sibling studies here) gets this child linked to it
    const existing = student.father_phone ? (await client.query(`SELECT id, username FROM users WHERE role='parent' AND is_active AND phone=$1 ORDER BY id LIMIT 1`, [student.father_phone])).rows[0] : null;
    if (existing) {
      await client.query('INSERT INTO parent_students (parent_user_id, student_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [existing.id, student.id]);
      creds.parent = { username: existing.username, password: null, existing: true };
    } else {
      const ppwd = randomPassword();
      const pu = (await client.query(`INSERT INTO users (name, username, email, phone, password_hash, role) VALUES ($1,$2,$3,$4,$5,'parent') RETURNING id, username`,
        [student.father_name, await freeUsername(client, 'p' + username), student.father_email, student.father_phone, bcrypt.hashSync(ppwd, 8)])).rows[0];
      await client.query('INSERT INTO parent_students (parent_user_id, student_id) VALUES ($1,$2)', [pu.id, student.id]);
      creds.parent = { username: pu.username, password: ppwd };
    }
  }
  return creds;
}

// common checks for the data typed in the admission / edit form
function checkStudentData(d) {
  if ('first_name' in d && !String(d.first_name || '').trim()) throw bad('First name is required');
  for (const k of ['dob', 'admission_date']) if (d[k] != null && !isISODate(d[k])) throw bad(`${k === 'dob' ? 'Date of birth' : 'Admission date'} is not a valid date`);
  if (d.dob && d.dob >= todayISO()) throw bad('Date of birth must be in the past');
  if (d.admission_date && d.admission_date > todayISO()) throw bad('Admission date cannot be in the future');
  if (d.gender != null && !['M', 'F', 'O'].includes(d.gender)) throw bad('Gender must be M, F or O');
  if (d.status != null && !STATUSES.includes(d.status)) throw bad(`Status must be one of: ${STATUSES.join(', ')}`);
  if (d.prev_percentage != null && !(+d.prev_percentage >= 0 && +d.prev_percentage <= 100)) throw bad('Previous percentage must be between 0 and 100');
  assertAcademicYear(d.academic_year);
}


// A parent can log in while at least one of their children is an active student
async function syncParentLogins(client, studentId) {
  await client.query(`UPDATE users u SET is_active = EXISTS (SELECT 1 FROM parent_students p JOIN students x ON x.id=p.student_id WHERE p.parent_user_id=u.id AND x.status='Active')
    WHERE u.role='parent' AND u.id IN (SELECT parent_user_id FROM parent_students WHERE student_id=$1)`, [studentId]);
}

/* ======================= BULK IMPORT (Excel / CSV) ======================= */
// Columns of the import file. Only first_name and class are required.
const IMPORT_COLUMNS = ['admission_no', 'first_name', 'last_name', 'gender', 'dob', 'class', 'section', 'roll_no', 'admission_date', 'blood_group', 'religion', 'category',
  'email', 'phone', 'father_name', 'father_phone', 'father_email', 'father_occupation', 'mother_name', 'mother_phone', 'mother_occupation', 'guardian_name', 'guardian_relation', 'guardian_phone',
  'address_line', 'city', 'state', 'pincode', 'prev_school', 'prev_class', 'prev_percentage', 'prev_board'];
const MAX_IMPORT = 1000;
// 2026-04-01, 01-04-2026, 01/04/2026, 1.4.2026 -> 2026-04-01
function importDate(v, label) {
  if (v == null || String(v).trim() === '') return null;
  const t = String(v).trim();
  let y, m, d;
  let x = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (x) [, y, m, d] = x;
  else if ((x = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/))) [, d, m, y] = x;
  else throw bad(`${label} "${t}" is not a date (use DD-MM-YYYY or YYYY-MM-DD)`);
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(iso + 'T00:00:00');
  if (isNaN(dt) || dt.getDate() !== +d || dt.getMonth() + 1 !== +m) throw bad(`${label} "${t}" is not a real date`);
  return iso;
}
const GENDERS = { m: 'M', male: 'M', boy: 'M', f: 'F', female: 'F', girl: 'F', o: 'O', other: 'O' };

r.post('/import', perm('students', true), async (req, res, next) => {
  const DONE = Symbol('done');
  try {
    const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows : [];
    const dryRun = req.body.dry_run !== false;
    const createLogins = req.body.create_logins !== false;
    const generateFees = !!req.body.generate_fees;
    if (!rows.length) return res.status(400).json({ error: 'The file has no student rows' });
    if (rows.length > MAX_IMPORT) return res.status(400).json({ error: `At most ${MAX_IMPORT} students can be imported at a time. Split the file.` });
    let courses = await many('SELECT id, name, code FROM courses');
    const createMissing = req.body.create_missing === true || req.body.create_missing === 'true';
    const findCourse = (v) => {
      const k = String(v || '').trim().toLowerCase();
      return courses.find((c) => c.name.trim().toLowerCase() === k) || courses.find((c) => c.code && c.code.trim().toLowerCase() === k);
    };
    const out = { dry_run: dryRun, total: rows.length, imported: 0, errors: [], students: [] };
    // classes / sections named in the file that do not exist yet (they can be made with create_missing)
    const allSections = await many('SELECT course_id, name FROM sections');
    const want = new Map(); // class name -> { name, sections: [] }
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const cls = String(raw.class || '').replace(/\s+/g, ' ').trim();
      if (!cls) continue;
      const sec = String(raw.section || '').replace(/\s+/g, ' ').trim();
      const course = findCourse(cls);
      const key = (course ? course.name : cls).toLowerCase();
      const item = want.get(key) || { name: course ? course.name : cls, isNew: !course, sections: [] };
      if (sec && !(course && allSections.some((x) => x.course_id === course.id && x.name.toLowerCase() === sec.toLowerCase())) && !item.sections.some((x) => x.toLowerCase() === sec.toLowerCase())) item.sections.push(sec);
      want.set(key, item);
    }
    const missing = [...want.values()].filter((x) => x.isNew || x.sections.length);
    out.missing = { classes: missing.filter((x) => x.isNew).map((x) => x.name), sections: missing.flatMap((x) => x.sections.map((n) => `${x.name} – ${n}`)) };
    const seenAdm = new Set();
    try {
      await tx(async (c) => {
        try { await assertStudentQuota(req, rows.length, c); } catch (e) { out.errors.push({ row: null, message: e.message }); throw DONE; }
        if (createMissing && missing.length) {
          try {
            const made = await require('./setup').ensureStructure(c, missing.map((x) => ({ name: x.name, sections: x.sections })));
            out.created = { classes: made.classes_created, sections: made.sections_created };
          } catch (e) { if (e.status && e.status < 500) { out.errors.push({ row: null, message: e.message }); throw DONE; } throw e; }
          courses = (await c.query('SELECT id, name, code FROM courses')).rows;
        }
        const year = await currentAcademicYear(c);
        for (let i = 0; i < rows.length; i++) {
          const raw = rows[i] || {};
          const row = {};
          for (const k of IMPORT_COLUMNS) if (raw[k] != null && String(raw[k]).trim() !== '') row[k] = String(raw[k]).replace(/\s+/g, ' ').trim().slice(0, 300);
          const line = i + 2; // row 1 of the file is the heading
          const name = [row.first_name, row.last_name].filter(Boolean).join(' ');
          await c.query('SAVEPOINT import_row');
          try {
            if (!row.first_name) throw bad('First name is empty');
            if (!row.class) throw bad('Class is empty');
            const course = findCourse(row.class);
            if (!course) throw bad(`Class "${row.class}" not found. Use the exact class name or code from Courses / Classes, or tick "Create missing classes and sections".`);
            const d = {};
            for (const k of IMPORT_COLUMNS) if (row[k] != null && STUDENT_FIELDS.includes(k)) d[k] = row[k];
            delete d.dob; delete d.admission_date; delete d.roll_no; delete d.section;
            d.dob = importDate(row.dob, 'Date of birth');
            d.admission_date = importDate(row.admission_date, 'Admission date') || todayISO();
            if (row.gender) { d.gender = GENDERS[row.gender.toLowerCase()]; if (!d.gender) throw bad(`Gender "${row.gender}" - use M / F / O (or Male / Female / Other)`); }
            if (row.prev_percentage != null) d.prev_percentage = Number(String(row.prev_percentage).replace('%', ''));
            for (const k of ['email', 'father_email']) if (d[k] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d[k])) throw bad(`${k === 'email' ? 'Email' : 'Father email'} "${d[k]}" is not valid`);
            for (const k of ['phone', 'father_phone', 'mother_phone', 'guardian_phone']) if (d[k] && !/^[+\d][\d\s-]{6,17}$/.test(d[k])) throw bad(`${k.replace('_', ' ')} "${d[k]}" is not a phone number`);
            Object.keys(d).forEach((k) => d[k] == null && delete d[k]);
            d.course_id = course.id;
            d.section = await resolveSection(c, course.id, row.section);
            await assertSectionCapacity(c, course.id, d.section);
            d.status = 'Active';
            d.academic_year = year;
            checkStudentData(d);
            if (row.admission_no) {
              const k = row.admission_no.toLowerCase();
              if (seenAdm.has(k)) throw bad(`Admission number ${row.admission_no} is twice in the file`);
              if ((await c.query('SELECT 1 FROM students WHERE LOWER(admission_no)=$1', [k])).rowCount) throw bad(`Admission number ${row.admission_no} already exists`);
              d.admission_no = row.admission_no;
            } else d.admission_no = await nextAdmissionNo(c);
            seenAdm.add(d.admission_no.toLowerCase());
            if (row.roll_no) {
              if (!/^\d{1,5}$/.test(row.roll_no) || +row.roll_no < 1) throw bad(`Roll number "${row.roll_no}" must be a whole number`);
              await assertRollFree(c, course.id, d.section, +row.roll_no);
              d.roll_no = +row.roll_no;
            } else d.roll_no = await nextRollNo(c, course.id, d.section);
            const keys = Object.keys(d);
            const st = (await c.query(`INSERT INTO students (${keys.join(',')}) VALUES (${keys.map((_, j) => '$' + (j + 1)).join(',')}) RETURNING *`, keys.map((k) => d[k]))).rows[0];
            const item = { row: line, id: st.id, admission_no: st.admission_no, name, class: course.name, section: st.section, roll_no: st.roll_no };
            if (!dryRun) {
              if (createLogins) {
                const cr = await createAccounts(c, st, {});
                item.student_username = cr.student.username; item.student_password = cr.student.password;
                if (cr.parent) { item.parent_username = cr.parent.username; item.parent_password = cr.parent.password || '(existing login - sibling)'; }
              }
              if (generateFees) item.invoices = await generateInvoicesForStudent(c, st.id, st.course_id, st.academic_year);
            }
            await c.query('RELEASE SAVEPOINT import_row');
            out.students.push(item);
          } catch (e) {
            await c.query('ROLLBACK TO SAVEPOINT import_row');
            if (e.status && e.status < 500) out.errors.push({ row: line, name, message: e.message });
            else if (e.code === '23505') out.errors.push({ row: line, name, message: 'Duplicate admission number or roll number' });
            else throw e;
          }
        }
        // nothing is saved on a trial run, or when any row has a problem (all or nothing)
        if (dryRun || out.errors.length) throw DONE;
        out.imported = out.students.length;
      });
    } catch (e) { if (e !== DONE) throw e; }
    if (!dryRun && out.errors.length) out.students = [];
    out.valid = out.errors.length ? out.total - out.errors.filter((x) => x.row).length : out.total;
    if (!dryRun && out.errors.length) out.error = `${out.errors.length} row(s) have problems, so nothing was imported. Fix them and try again.`;
    res.status(!dryRun && out.errors.length ? 400 : 200).json(out);
  } catch (e) { next(e); }
});

// Registration (admission wizard)
r.post('/', perm('students', true), async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.first_name || !b.course_id) return res.status(400).json({ error: 'First name and class are required' });
    const result = await tx(async (client) => {
      await assertStudentQuota(req, 1, client);
      const data = {};
      for (const f of STUDENT_FIELDS) if (b[f] !== undefined && b[f] !== '' && b[f] !== null) data[f] = typeof b[f] === 'string' ? b[f].trim() : b[f];
      data.status = 'Active';
      checkStudentData(data);
      data.section = await resolveSection(client, data.course_id, data.section);
      await assertSectionCapacity(client, data.course_id, data.section);
      data.academic_year = data.academic_year || (await currentAcademicYear(client));
      data.admission_no = b.admission_no ? String(b.admission_no).trim() : await nextAdmissionNo(client);
      if (await client.query('SELECT 1 FROM students WHERE LOWER(admission_no)=LOWER($1)', [data.admission_no]).then((x) => x.rowCount)) throw bad(`Admission number ${data.admission_no} already exists`);
      if (data.roll_no) await assertRollFree(client, data.course_id, data.section, data.roll_no);
      else data.roll_no = await nextRollNo(client, data.course_id, data.section);
      const keys = Object.keys(data);
      const s = (await client.query(`INSERT INTO students (${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`, keys.map((k) => data[k]))).rows[0];
      for (const sib of b.siblings || []) if (sib.name) await client.query('INSERT INTO student_siblings (student_id,name,age,class_name,school) VALUES ($1,$2,$3,$4,$5)', [s.id, sib.name, sib.age || null, sib.class_name || null, sib.school || null]);
      const credentials = await createAccounts(client, s, { password: b.password, create_parent: b.create_parent });
      let invoices = 0;
      if (b.generate_fees !== false) invoices = await generateInvoicesForStudent(client, s.id, s.course_id, s.academic_year);
      return { student: s, credentials, invoices };
    });
    res.status(201).json(result);
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ error: 'Admission number or username already exists' });
    next(e);
  }
});

r.put('/:id', perm('students', true), async (req, res, next) => {
  try {
    const b = req.body || {};
    const out = await tx(async (client) => {
      const cur = (await client.query('SELECT * FROM students WHERE id=$1 FOR UPDATE', [req.params.id])).rows[0];
      if (!cur) throw bad('Student not found', 404);
      const data = {};
      for (const f of STUDENT_FIELDS) if (f in b) data[f] = b[f] === '' ? null : typeof b[f] === 'string' ? b[f].trim() : b[f];
      checkStudentData(data);
      if ('course_id' in data && !data.course_id) throw bad('Class is required');
      const courseId = data.course_id != null ? +data.course_id : cur.course_id;
      const status = data.status || cur.status;
      const classChanged = courseId !== cur.course_id || ('section' in data && String(data.section || '').toLowerCase() !== String(cur.section || '').toLowerCase());
      if (classChanged || 'section' in data) {
        data.section = await resolveSection(client, courseId, 'section' in data ? data.section : cur.section, { newAssignment: classChanged });
      }
      const section = 'section' in data ? data.section : cur.section;
      // re-activating a student (e.g. re-admission) counts towards the student limit and the section capacity
      const becomesActive = status === 'Active' && cur.status !== 'Active';
      if (becomesActive) await assertStudentQuota(req, 1, client);
      if (status === 'Active' && (classChanged || becomesActive)) await assertSectionCapacity(client, courseId, section, 1, [cur.id]);
      if (status === 'Active') {
        const typedNewRoll = data.roll_no != null && +data.roll_no !== cur.roll_no;
        if (typedNewRoll) await assertRollFree(client, courseId, section, data.roll_no, cur.id);
        else if (classChanged) data.roll_no = await nextRollNo(client, courseId, section); // new class/section: next free roll no
        else if (becomesActive && cur.roll_no && (await assertRollFree(client, courseId, section, cur.roll_no, cur.id).then(() => false, () => true))) {
          data.roll_no = await nextRollNo(client, courseId, section); // their old roll no was given to someone else meanwhile
        }
      }
      const keys = Object.keys(data);
      let s = cur;
      if (keys.length) s = (await client.query(`UPDATE students SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(',')} WHERE id=$${keys.length + 1} RETURNING *`, [...keys.map((k) => data[k]), cur.id])).rows[0];
      // a class / section change made from the edit form is still recorded in the student's history
      if (classChanged) {
        await client.query(`INSERT INTO student_movements (student_id, movement_type, from_course_id, from_section, to_course_id, to_section, academic_year, remarks, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [cur.id, courseId === cur.course_id ? 'Section Change' : 'Transfer', cur.course_id, cur.section, courseId, section, s.academic_year, 'Changed from the student edit form', req.user.id]);
      }
      if (Array.isArray(b.siblings)) {
        await client.query('DELETE FROM student_siblings WHERE student_id=$1', [cur.id]);
        for (const sib of b.siblings) if (sib.name) await client.query('INSERT INTO student_siblings (student_id,name,age,class_name,school) VALUES ($1,$2,$3,$4,$5)', [cur.id, sib.name, sib.age || null, sib.class_name || null, sib.school || null]);
      }
      if (s.user_id && data.status && data.status !== cur.status) await client.query('UPDATE users SET is_active=$1 WHERE id=$2', [data.status === 'Active', s.user_id]);
      if (data.status && data.status !== cur.status) await syncParentLogins(client, cur.id);
      return s;
    });
    res.json(out);
  } catch (e) { next(e); }
});

// Soft delete (status only)
// many students at once (ticked in the list, or every one the list shows): set Inactive and turn their logins off
r.post('/bulk-deactivate', perm('students', true), async (req, res, next) => {
  try {
    const raw = req.body && req.body.ids;
    if (!Array.isArray(raw) || !raw.length) return res.status(400).json({ error: 'Choose the students' });
    if (raw.length > 500) return res.status(400).json({ error: 'At most 500 students at a time' });
    const ids = [...new Set(raw.map((x) => parseInt(x, 10)))];
    if (ids.some((x) => !Number.isInteger(x) || x < 1)) return res.status(400).json({ error: 'A student id is not valid' });
    const out = { deleted: 0, deleted_ids: [], failed: [] };
    await tx(async (c) => {
      for (const id of ids) {
        const s = (await c.query(`UPDATE students SET status='Inactive' WHERE id=$1 AND status='Active' RETURNING *`, [id])).rows[0];
        if (!s) { out.failed.push({ id, error: (await c.query('SELECT status FROM students WHERE id=$1', [id])).rows[0] ? 'Already not active' : 'Not found' }); continue; }
        if (s.user_id) await c.query('UPDATE users SET is_active=FALSE WHERE id=$1', [s.user_id]);
        await syncParentLogins(c, s.id);
        out.deleted_ids.push(id);
      }
    });
    out.deleted = out.deleted_ids.length;
    res.json(out);
  } catch (e) { next(e); }
});

r.delete('/:id', perm('students', true), async (req, res, next) => {
  try {
    const s = await one(`UPDATE students SET status='Inactive' WHERE id=$1 RETURNING *`, [req.params.id]);
    if (!s) return res.status(404).json({ error: 'Student not found' });
    if (s.user_id) await query('UPDATE users SET is_active=FALSE WHERE id=$1', [s.user_id]);
    await tx((c) => syncParentLogins(c, s.id));
    res.json({ ok: true });
  } catch (e) { next(e); }
});

r.post('/:id/reset-password', perm('students', true), async (req, res, next) => {
  try {
    const s = await one('SELECT * FROM students WHERE id=$1', [req.params.id]);
    if (!s) return res.status(404).json({ error: 'Not found' });
    if (s.status !== 'Active') return res.status(400).json({ error: `This student is ${s.status}; logins are only for active students` });
    const pwd = (req.body && req.body.password) || randomPassword();
    if (String(pwd).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    if (!s.user_id) {
      const creds = await tx((c) => createAccounts(c, s, { password: pwd, create_parent: false }));
      return res.json(creds.student);
    }
    const u = await one('UPDATE users SET password_hash=$1, is_active=TRUE WHERE id=$2 RETURNING username', [bcrypt.hashSync(pwd, 8), s.user_id]);
    res.json({ username: u.username, password: pwd });
  } catch (e) { next(e); }
});

r.post('/:id/photo', perm('students', true), upload.single('photo'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'A JPG, PNG, WEBP or GIF image is required (max 3MB)' });
    const url = '/uploads/' + req.school.code + '/' + req.file.filename;
    const s = await one('UPDATE students SET photo_url=$1 WHERE id=$2 RETURNING id', [url, req.params.id]);
    if (!s) return res.status(404).json({ error: 'Student not found' });
    res.json({ photo_url: url });
  } catch (e) { next(e); }
});

r.post('/:id/generate-fees', perm('fees', true), async (req, res, next) => {
  try {
    const s = await one('SELECT * FROM students WHERE id=$1', [req.params.id]);
    if (!s) return res.status(404).json({ error: 'Student not found' });
    if (s.status !== 'Active' || !s.course_id) return res.status(400).json({ error: 'Fees can be generated only for active students with a class' });
    const n = await tx((c) => generateInvoicesForStudent(c, s.id, s.course_id, s.academic_year));
    res.json({ created: n });
  } catch (e) { next(e); }
});

module.exports = { router: r, upload, generateInvoicesForStudent, IMAGE_TYPES };
