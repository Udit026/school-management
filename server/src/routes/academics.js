// Attendance, Time Table, Sections tools, Transfer/Promotion, Exams & Instructor reports, School profile
const express = require('express');
const { one, many, query, tx } = require('../db');
const { perm, permAny } = require('../auth');
const {
  todayISO, notify, bad, assertNotFuture, isISODate, assertAcademicYear, courseOrFail, courseSections, resolveSection,
  assertSectionCapacity, nextRollNo, closedReason, teacherHasClass, teacherHasSubject, gradingScale, gradeOf, getSetting,
} = require('../services');
const { STUDENT_NAME } = require('../resources');

const r = express.Router();
// "section" coming from a query string / body: empty = not given
const secParam = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());

/* ======================= SCHOOL PROFILE ======================= */
const PROFILE_FIELDS = ['name', 'tagline', 'address', 'phone', 'email', 'website', 'established', 'principal', 'logo_url'];
r.get('/info/school', perm('info'), async (req, res, next) => {
  try { res.json(await one('SELECT * FROM school_info WHERE id=1')); } catch (e) { next(e); }
});
r.put('/info/school', perm('info', true), async (req, res, next) => {
  try {
    const data = {}; for (const k of PROFILE_FIELDS) if (k in req.body) data[k] = req.body[k] === '' ? null : req.body[k];
    if ('name' in data && !String(data.name || '').trim()) return res.status(400).json({ error: 'Institute name is required' });
    if (data.logo_url && !/^(\/uploads\/|https?:\/\/)/.test(data.logo_url)) return res.status(400).json({ error: 'Logo must be an uploaded image or an http(s) link' });
    const keys = Object.keys(data);
    if (!keys.length) return res.status(400).json({ error: 'Nothing to update' });
    await query('INSERT INTO school_info (id) VALUES (1) ON CONFLICT DO NOTHING');
    res.json(await one(`UPDATE school_info SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(',')} WHERE id=1 RETURNING *`, keys.map((k) => data[k])));
  } catch (e) { next(e); }
});

/* ======================= SECTIONS TOOLS ======================= */
// Create the same sections in many classes at once, e.g. "A, B, C" for Class 1-5
r.post('/sections/bulk', perm('info', true), async (req, res, next) => {
  try {
    const { course_ids = [], names, capacity } = req.body || {};
    const list = (Array.isArray(names) ? names : String(names || '').split(/[,\n]/)).map((n) => String(n).replace(/\s+/g, ' ').trim()).filter(Boolean);
    if (!course_ids.length || !list.length) return res.status(400).json({ error: 'Select at least one class and type the section names (e.g. A, B, C)' });
    if (list.some((n) => n.length > 30 || !/^[\p{L}\p{N} ._()&/-]+$/u.test(n))) return res.status(400).json({ error: 'Section names can have letters, numbers, spaces and . - _ / ( ) & only (max 30 characters)' });
    if (new Set(list.map((n) => n.toLowerCase())).size !== list.length) return res.status(400).json({ error: 'The same section name is typed twice' });
    if (capacity != null && capacity !== '' && !(Number.isInteger(+capacity) && +capacity > 0)) return res.status(400).json({ error: 'Capacity must be a whole number more than zero' });
    const out = await tx(async (c) => {
      let created = 0, skipped = 0;
      for (const cid of course_ids) {
        await courseOrFail(c, cid);
        const had = (await c.query('SELECT name, sort_order FROM sections WHERE course_id=$1', [cid])).rows;
        let order = had.reduce((m, s) => Math.max(m, s.sort_order || 0), 0);
        let first = null;
        for (const n of list) {
          if (had.some((s) => s.name.toLowerCase() === n.toLowerCase())) { skipped++; continue; }
          await c.query('INSERT INTO sections (course_id, name, capacity, sort_order) VALUES ($1,$2,$3,$4)', [cid, n, capacity ? +capacity : null, ++order]);
          if (!first) first = n;
          created++;
        }
        // a class that had no sections: its current students & time table go into the first new section
        if (!had.length && first) {
          await c.query('UPDATE students SET section=$2 WHERE course_id=$1 AND section IS NULL', [cid, first]);
          await c.query('UPDATE timetable SET section=$2 WHERE course_id=$1 AND section IS NULL', [cid, first]);
        }
      }
      return { created, skipped };
    });
    res.json(out);
  } catch (e) { next(e); }
});

// Give roll numbers 1..n again in one class / section (alphabetically or by admission number)
r.post('/sections/renumber', perm('students', true), async (req, res, next) => {
  try {
    const { course_id, order = 'name' } = req.body || {};
    if (!course_id) return res.status(400).json({ error: 'Class is required' });
    const orderBy = { name: 'LOWER(first_name), LOWER(COALESCE(last_name,\'\')), id', admission_no: 'admission_no, id', current: 'roll_no NULLS LAST, id' }[order];
    if (!orderBy) return res.status(400).json({ error: 'Order must be name, admission_no or current' });
    const n = await tx(async (c) => {
      const section = await resolveSection(c, course_id, secParam(req.body.section), { newAssignment: false });
      const ids = (await c.query(`SELECT id FROM students WHERE course_id=$1 AND section IS NOT DISTINCT FROM $2 AND status='Active' ORDER BY ${orderBy}`, [course_id, section])).rows;
      for (const [i, s] of ids.entries()) await c.query('UPDATE students SET roll_no=$1 WHERE id=$2', [i + 1, s.id]);
      return ids.length;
    });
    res.json({ ok: true, count: n });
  } catch (e) { next(e); }
});

/* ======================= ATTENDANCE ======================= */
const ATT_STATUSES = ['Present', 'Absent', 'Late', 'Leave'];

r.get('/attendance/sheet', perm('attendance'), async (req, res, next) => {
  try {
    const { course_id, date = todayISO(), subject_id } = req.query;
    if (!course_id) return res.status(400).json({ error: 'course_id required' });
    if (!isISODate(date)) return res.status(400).json({ error: 'Invalid date' });
    const section = secParam(req.query.section);
    const rows = await many(`SELECT s.id AS student_id, s.admission_no, s.roll_no, s.section, ${STUDENT_NAME} AS student_name, s.photo_url, s.father_phone, a.status, a.remarks,
        lv.reason AS leave_reason
      FROM students s LEFT JOIN attendance a ON a.student_id=s.id AND a.att_date=$3 AND COALESCE(a.subject_id,0)=$4
      LEFT JOIN LATERAL (SELECT reason FROM student_leaves l WHERE l.student_id=s.id AND l.status='Approved' AND $3::date BETWEEN l.from_date AND l.to_date LIMIT 1) lv ON TRUE
      WHERE s.course_id=$1 AND ($2::text IS NULL OR s.section=$2) AND s.status='Active' ORDER BY s.section NULLS FIRST, s.roll_no, s.id`, [course_id, section, date, subject_id || 0]);
    res.json({ date, rows, marked: rows.some((x) => x.status), closed: await closedReason(date, 'Students'), allowed: await teacherHasClass(req.user, course_id, section) });
  } catch (e) { next(e); }
});

r.post('/attendance/mark', perm('attendance', true), async (req, res, next) => {
  try {
    const { date = todayISO(), subject_id, records = [] } = req.body || {};
    assertNotFuture(date, 'Attendance date');
    const list = records.filter((x) => x && x.status);
    if (!list.length) return res.status(400).json({ error: 'No records' });
    for (const rec of list) if (!ATT_STATUSES.includes(rec.status)) return res.status(400).json({ error: `Invalid attendance status "${rec.status}"` });
    const subject = subject_id ? await one('SELECT id, course_id FROM subjects WHERE id=$1', [subject_id]) : null;
    if (subject_id && !subject) return res.status(400).json({ error: 'Subject not found' });
    // no attendance on the weekly off day or a holiday of the school calendar
    const closed = await closedReason(date, 'Students');
    if (closed) return res.status(400).json({ error: `School is closed: ${closed}. Attendance cannot be marked.` });
    // a teacher marks only the classes / sections they teach
    const classes = await many(`SELECT DISTINCT course_id, section FROM students WHERE id = ANY($1::int[])`, [list.map((x) => +x.student_id)]);
    for (const k of classes) {
      if (!(await teacherHasClass(req.user, k.course_id, k.section))) return res.status(403).json({ error: 'You can mark attendance only for the classes you teach' });
      if (subject && !(await teacherHasSubject(req.user, subject.id, k.section))) return res.status(403).json({ error: 'You can mark subject attendance only for the subjects you teach' });
    }
    const smsSetting = await one(`SELECT value FROM settings WHERE key='sms_on_attendance'`);
    const smsOn = !smsSetting || smsSetting.value === 'true';
    const school = (await one('SELECT name FROM school_info WHERE id=1')) || { name: req.school.name };
    let sms = 0;
    await tx(async (c) => {
      for (const rec of list) {
        const s = (await c.query('SELECT id, first_name, last_name, father_phone, mother_phone, phone, status, course_id, admission_date FROM students WHERE id=$1', [rec.student_id])).rows[0];
        if (!s) throw bad('Student not found');
        if (s.status !== 'Active') throw bad(`${s.first_name} is not an active student`);
        if (subject && subject.course_id !== s.course_id) throw bad(`${s.first_name} does not study this subject's class`);
        if (s.admission_date && date < s.admission_date) throw bad(`${s.first_name} was admitted on ${s.admission_date}; attendance before that cannot be marked`);
        const existing = (await c.query('SELECT id, status FROM attendance WHERE student_id=$1 AND att_date=$2 AND COALESCE(subject_id,0)=$3', [s.id, date, subject_id || 0])).rows[0];
        if (existing) await c.query('UPDATE attendance SET status=$1, remarks=$2, marked_by=$3 WHERE id=$4', [rec.status, rec.remarks || null, req.user.id, existing.id]);
        else await c.query('INSERT INTO attendance (student_id, att_date, subject_id, status, remarks, marked_by) VALUES ($1,$2,$3,$4,$5,$6)', [s.id, date, subject_id || null, rec.status, rec.remarks || null, req.user.id]);
        // SMS to parents for daily attendance
        if (smsOn && !subject_id && date === todayISO() && (!existing || existing.status !== rec.status)) {
          const phone = s.father_phone || s.mother_phone || s.phone;
          if (phone) {
            const msg = rec.status === 'Absent'
              ? `Dear Parent, your ward ${s.first_name} ${s.last_name || ''} is ABSENT from school today (${date}). - ${school.name}`
              : rec.status === 'Leave' ? `Dear Parent, leave has been recorded for ${s.first_name} today (${date}). - ${school.name}`
              : `Dear Parent, your ward ${s.first_name} ${s.last_name || ''} has reached school${rec.status === 'Late' ? ' (late)' : ''} on ${date}. - ${school.name}`;
            await c.query('INSERT INTO sms_log (phone, student_id, message) VALUES ($1,$2,$3)', [phone, s.id, msg]);
            const parents = (await c.query('SELECT parent_user_id FROM parent_students WHERE student_id=$1', [s.id])).rows;
            for (const p of parents) await c.query('INSERT INTO notifications (user_id,title,message,link) VALUES ($1,$2,$3,$4)', [p.parent_user_id, 'Attendance update', msg, '/my/attendance']);
            sms++;
          }
        }
      }
    });
    res.json({ ok: true, sms_sent: sms });
  } catch (e) { next(e); }
});

r.get('/attendance/report/class', perm('attendance'), async (req, res, next) => {
  try {
    const { course_id, from = '1900-01-01', to = todayISO(), subject_id } = req.query;
    if (!course_id) return res.status(400).json({ error: 'course_id required' });
    const rows = await many(`SELECT s.id AS student_id, s.admission_no, s.roll_no, s.section, ${STUDENT_NAME} AS student_name,
        COUNT(a.id) FILTER (WHERE a.status='Present') AS present, COUNT(a.id) FILTER (WHERE a.status='Absent') AS absent,
        COUNT(a.id) FILTER (WHERE a.status='Late') AS late, COUNT(a.id) FILTER (WHERE a.status='Leave') AS leave, COUNT(a.id) AS total
      FROM students s LEFT JOIN attendance a ON a.student_id=s.id AND a.att_date BETWEEN $3 AND $4 AND COALESCE(a.subject_id,0)=$5
      WHERE s.course_id=$1 AND ($2::text IS NULL OR s.section=$2) AND s.status='Active' GROUP BY s.id ORDER BY s.section NULLS FIRST, s.roll_no`, [course_id, secParam(req.query.section), from, to, subject_id || 0]);
    rows.forEach((x) => { x.percentage = x.total ? +(((x.present + x.late) / x.total) * 100).toFixed(1) : 0; });
    res.json(rows);
  } catch (e) { next(e); }
});

r.get('/attendance/report/student/:id', perm('attendance'), async (req, res, next) => {
  try { res.json(await studentAttendance(req.params.id, req.query)); } catch (e) { next(e); }
});

async function studentAttendance(id, q) {
  const from = q.from || '1900-01-01', to = q.to || todayISO();
  const daily = await many(`SELECT att_date, status, remarks FROM attendance WHERE student_id=$1 AND subject_id IS NULL AND att_date BETWEEN $2 AND $3 ORDER BY att_date DESC`, [id, from, to]);
  const subjectWise = await many(`SELECT x.name AS subject, COUNT(*) FILTER (WHERE a.status IN ('Present','Late')) AS attended, COUNT(*) AS total
    FROM attendance a JOIN subjects x ON x.id=a.subject_id WHERE a.student_id=$1 AND a.att_date BETWEEN $2 AND $3 GROUP BY x.name ORDER BY x.name`, [id, from, to]);
  const summary = { present: 0, absent: 0, late: 0, leave: 0, total: daily.length };
  daily.forEach((d) => { summary[d.status.toLowerCase()]++; });
  summary.percentage = summary.total ? +(((summary.present + summary.late) / summary.total) * 100).toFixed(1) : 0;
  return { daily, subjectWise, summary };
}

r.get('/attendance/report/summary', perm('attendance'), async (req, res, next) => {
  try {
    const from = req.query.from || todayISO(), to = req.query.to || todayISO();
    const classWise = await many(`SELECT c.id AS course_id, c.name AS course_name, s.section,
        COUNT(DISTINCT s.id) AS strength,
        COUNT(a.id) FILTER (WHERE a.status='Present') AS present, COUNT(a.id) FILTER (WHERE a.status='Absent') AS absent,
        COUNT(a.id) FILTER (WHERE a.status='Late') AS late, COUNT(a.id) FILTER (WHERE a.status='Leave') AS leave, COUNT(a.id) AS total
      FROM courses c JOIN students s ON s.course_id=c.id AND s.status='Active'
      LEFT JOIN sections sec ON sec.course_id=s.course_id AND sec.name=s.section
      LEFT JOIN attendance a ON a.student_id=s.id AND a.subject_id IS NULL AND a.att_date BETWEEN $1 AND $2
      GROUP BY c.id, c.name, c.sort_order, s.section, sec.sort_order ORDER BY c.sort_order, c.id, sec.sort_order NULLS FIRST, s.section`, [from, to]);
    classWise.forEach((x) => { x.percentage = x.total ? +(((x.present + x.late) / x.total) * 100).toFixed(1) : 0; });
    const subjectWise = await many(`SELECT c.name AS course_name, x.name AS subject, COUNT(*) FILTER (WHERE a.status IN ('Present','Late')) AS attended, COUNT(*) AS total
      FROM attendance a JOIN subjects x ON x.id=a.subject_id JOIN courses c ON c.id=x.course_id WHERE a.att_date BETWEEN $1 AND $2
      GROUP BY c.name, c.sort_order, x.name ORDER BY c.sort_order, x.name`, [from, to]);
    subjectWise.forEach((x) => { x.percentage = x.total ? +((x.attended / x.total) * 100).toFixed(1) : 0; });
    const trend = await many(`SELECT att_date, ROUND(100.0*COUNT(*) FILTER (WHERE status IN ('Present','Late'))/NULLIF(COUNT(*),0),1) AS percentage
      FROM attendance WHERE subject_id IS NULL AND att_date BETWEEN $1::date - 30 AND $2 GROUP BY att_date ORDER BY att_date`, [from, to]);
    res.json({ classWise, subjectWise, trend });
  } catch (e) { next(e); }
});

r.get('/attendance/sms', perm('attendance'), async (req, res, next) => {
  try {
    res.json(await many(`SELECT l.*, ${STUDENT_NAME} AS student_name, c.name AS course_name, s.section FROM sms_log l LEFT JOIN students s ON s.id=l.student_id LEFT JOIN courses c ON c.id=s.course_id ORDER BY l.id DESC LIMIT 200`));
  } catch (e) { next(e); }
});

/* ======================= TIME TABLE ======================= */
const TT_SELECT = `SELECT t.*, x.name AS subject_name, x.code AS subject_code, st.first_name || ' ' || COALESCE(st.last_name,'') AS teacher_name, c.name AS course_name, p.start_time, p.end_time
  FROM timetable t LEFT JOIN subjects x ON x.id=t.subject_id LEFT JOIN staff st ON st.id=t.staff_id LEFT JOIN courses c ON c.id=t.course_id LEFT JOIN periods p ON p.period_no=t.period_no`;
const classSec = (t, sec) => `${t.course_name}${sec ? ' – ' + sec : ''}`;

r.get('/timetable', permAny(['timetable']), async (req, res, next) => {
  try {
    const periods = await many('SELECT * FROM periods ORDER BY period_no');
    const { course_id, staff_id, subject_id } = req.query;
    const params = []; const where = [];
    if (course_id) {
      params.push(course_id); where.push(`t.course_id=$${params.length}`);
      // a class with sections needs one; a class without sections has section = NULL
      if ('section' in req.query) { params.push(secParam(req.query.section)); where.push(`t.section IS NOT DISTINCT FROM $${params.length}`); }
    }
    if (staff_id) { params.push(staff_id); where.push(`t.staff_id=$${params.length}`); }
    if (subject_id) { params.push(subject_id); where.push(`t.subject_id=$${params.length}`); }
    const weekly_off = (await require('../services').weeklyOff());
    if (!where.length) return res.json({ periods, entries: [], weekly_off });
    const entries = await many(`${TT_SELECT} WHERE ${where.join(' AND ')} ORDER BY t.day_of_week, t.period_no`, params);
    res.json({ periods, entries, weekly_off });
  } catch (e) { next(e); }
});

r.put('/timetable/cell', perm('timetable', true), async (req, res, next) => {
  try {
    const { course_id, day_of_week, period_no, subject_id, staff_id } = req.body || {};
    const room = secParam(req.body && req.body.room);
    if (!course_id || !day_of_week || !period_no) return res.status(400).json({ error: 'course, day and period required' });
    if (!(+day_of_week >= 1 && +day_of_week <= 7)) return res.status(400).json({ error: 'Day must be between 1 (Monday) and 7 (Sunday)' });
    const out = await tx(async (c) => {
      const section = await resolveSection(c, course_id, secParam(req.body.section), { newAssignment: false });
      const per = (await c.query('SELECT is_break, label FROM periods WHERE period_no=$1', [period_no])).rows[0];
      if (!per) throw bad(`Period ${period_no} is not defined. Add it in the period settings first.`);
      if (subject_id && (await require('../services').weeklyOff(c)).includes(+day_of_week)) throw bad(`${require('../services').DAY_NAMES[+day_of_week]} is the school's weekly off; no class can be set on it`);
      if (per.is_break && subject_id) throw bad(`Period ${period_no}${per.label ? ` (${per.label})` : ''} is a break; no subject can be set in it.`);
      const slot = [course_id, section, day_of_week, period_no];
      if (!subject_id) {
        await c.query('DELETE FROM timetable WHERE course_id=$1 AND section IS NOT DISTINCT FROM $2 AND day_of_week=$3 AND period_no=$4', slot);
        return { ok: true, deleted: true };
      }
      const sub = (await c.query('SELECT id, course_id, teacher_id, name FROM subjects WHERE id=$1', [subject_id])).rows[0];
      if (!sub) throw bad('Subject not found');
      if (+sub.course_id !== +course_id) throw bad(`${sub.name} is not a subject of this class`);
      const teacher = staff_id || sub.teacher_id || null;
      if (teacher) {
        const st = (await c.query('SELECT status, first_name FROM staff WHERE id=$1', [teacher])).rows[0];
        if (!st) throw bad('Teacher not found');
        if (st.status === 'Inactive') throw bad(`${st.first_name} is not an active staff member`);
        const clash = (await c.query(`SELECT t.section, c.name AS course_name FROM timetable t JOIN courses c ON c.id=t.course_id WHERE t.staff_id=$1 AND t.day_of_week=$2 AND t.period_no=$3
          AND NOT (t.course_id=$4 AND t.section IS NOT DISTINCT FROM $5)`, [teacher, day_of_week, period_no, course_id, section])).rows[0];
        if (clash) throw Object.assign(bad(`Teacher already assigned to ${classSec(clash, clash.section)} in this period`), { status: 409 });
      }
      if (room) {
        const clash = (await c.query(`SELECT t.section, c.name AS course_name FROM timetable t JOIN courses c ON c.id=t.course_id WHERE LOWER(t.room)=LOWER($1) AND t.day_of_week=$2 AND t.period_no=$3
          AND NOT (t.course_id=$4 AND t.section IS NOT DISTINCT FROM $5)`, [room, day_of_week, period_no, course_id, section])).rows[0];
        if (clash) throw Object.assign(bad(`Room ${room} is already used by ${classSec(clash, clash.section)} in this period`), { status: 409 });
      }
      await c.query('DELETE FROM timetable WHERE course_id=$1 AND section IS NOT DISTINCT FROM $2 AND day_of_week=$3 AND period_no=$4', slot);
      return (await c.query(`INSERT INTO timetable (course_id, section, day_of_week, period_no, subject_id, staff_id, room) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [...slot, subject_id, teacher, room])).rows[0];
    });
    res.json(out);
  } catch (e) { next(e); }
});

/* ======================= TRANSFER / PROMOTION ======================= */
r.get('/promotion/history', perm('promotion'), async (req, res, next) => {
  try {
    const params = []; let where = '';
    if (req.query.student_id) { params.push(req.query.student_id); where = 'WHERE m.student_id=$1'; }
    res.json(await many(`SELECT m.*, ${STUDENT_NAME} AS student_name, s.admission_no, fc.name AS from_course, tc.name AS to_course, u.name AS created_by_name
      FROM student_movements m JOIN students s ON s.id=m.student_id LEFT JOIN courses fc ON fc.id=m.from_course_id LEFT JOIN courses tc ON tc.id=m.to_course_id LEFT JOIN users u ON u.id=m.created_by
      ${where} ORDER BY m.id DESC LIMIT 500`, params));
  } catch (e) { next(e); }
});

const insertMovement = (c, s, type, toCourse, toSection, year, remarks, by) => c.query(
  `INSERT INTO student_movements (student_id, movement_type, from_course_id, from_section, to_course_id, to_section, academic_year, remarks, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
  [s.id, type, s.course_id, s.section, toCourse, toSection, year, remarks || null, by]);

// Bulk promotion / graduation.
// to_section: a section name of the new class, or keep_section=true to keep each student's own section name (A -> A).
r.post('/promotion/promote', perm('promotion', true), async (req, res, next) => {
  try {
    const { student_ids = [], to_course_id, academic_year, remarks, graduate, keep_section, generate_fees } = req.body || {};
    if (!student_ids.length || (!to_course_id && !graduate)) return res.status(400).json({ error: 'Select students and target class' });
    if (!graduate && !academic_year) return res.status(400).json({ error: 'New academic year is required' });
    assertAcademicYear(academic_year, 'New academic year');
    const { generateInvoicesForStudent } = require('./students');
    const out = await tx(async (c) => {
      const all = (await c.query(`SELECT * FROM students WHERE id = ANY($1::int[]) ORDER BY course_id, section NULLS FIRST, roll_no NULLS LAST, first_name FOR UPDATE`, [student_ids.map(Number)])).rows;
      const moving = all.filter((s) => s.status === 'Active');
      const skipped = all.length - moving.length + (student_ids.length - all.length);
      if (!moving.length) throw bad('None of the selected students is active');
      let count = 0, invoices = 0;
      if (graduate) {
        for (const s of moving) {
          await c.query(`UPDATE students SET status='Alumni' WHERE id=$1`, [s.id]);
          await insertMovement(c, s, 'Graduated', null, null, academic_year || s.academic_year, remarks, req.user.id);
          if (s.user_id) await c.query('INSERT INTO notifications (user_id,title,message,link) VALUES ($1,$2,$3,$4)', [s.user_id, 'Graduated', 'Congratulations on completing your studies.', '/my/profile']);
          count++;
        }
        return { count, skipped, invoices };
      }
      const target = await courseOrFail(c, to_course_id);
      const targetSecs = await courseSections(c, to_course_id);
      // work out every student's new section
      const plan = [];
      const missing = new Set();
      const fixed = keep_section ? null : await resolveSection(c, to_course_id, secParam(req.body.to_section));
      for (const s of moving) {
        let sec = fixed;
        if (keep_section) {
          if (!targetSecs.length) sec = null;
          else {
            const m = targetSecs.find((x) => s.section && x.name.toLowerCase() === s.section.toLowerCase() && x.is_active);
            if (!m) { missing.add(s.section || '(no section)'); continue; }
            sec = m.name;
          }
        }
        if (+s.course_id === +to_course_id && (s.section || null) === sec && s.academic_year === academic_year) throw bad(`${s.first_name} ${s.last_name || ''} is already in ${classSec({ course_name: target.name }, sec)} for ${academic_year}`);
        plan.push({ s, sec });
      }
      if (missing.size) throw bad(`${target.name} has no open section named: ${[...missing].join(', ')}. Create it in Courses → Sections, or choose one section for everybody.`);
      // capacity & roll numbers per target section
      const movingIds = plan.map((p) => p.s.id);
      const bySec = new Map();
      for (const p of plan) bySec.set(p.sec, (bySec.get(p.sec) || 0) + 1);
      const nextRoll = new Map();
      for (const [sec, n] of bySec) {
        await assertSectionCapacity(c, to_course_id, sec, n, movingIds);
        const base = (await c.query(`SELECT COALESCE(MAX(roll_no),0) AS m FROM students WHERE course_id=$1 AND section IS NOT DISTINCT FROM $2 AND status='Active' AND NOT (id = ANY($3::int[]))`, [to_course_id, sec, movingIds])).rows[0].m;
        nextRoll.set(sec, base);
      }
      for (const { s, sec } of plan) {
        const roll = nextRoll.get(sec) + 1; nextRoll.set(sec, roll);
        await c.query('UPDATE students SET course_id=$1, section=$2, academic_year=$3, roll_no=$4 WHERE id=$5', [to_course_id, sec, academic_year, roll, s.id]);
        await insertMovement(c, s, 'Promotion', to_course_id, sec, academic_year, remarks, req.user.id);
        if (generate_fees) invoices += await generateInvoicesForStudent(c, s.id, +to_course_id, academic_year);
        if (s.user_id) await c.query('INSERT INTO notifications (user_id,title,message,link) VALUES ($1,$2,$3,$4)', [s.user_id, 'Promoted!', `You have been promoted to ${classSec({ course_name: target.name }, sec)}.`, '/my/profile']);
        count++;
      }
      return { count, skipped, invoices };
    });
    res.json({ ok: true, ...out });
  } catch (e) { next(e); }
});

// Things that should be settled before a Transfer Certificate is issued
async function tcBlockers(studentId) {
  const out = [];
  const fee = await one(`SELECT COALESCE(SUM(amount - paid_amount),0) AS due FROM fee_invoices WHERE student_id=$1 AND status IN ('Unpaid','Partial')`, [studentId]);
  if (+fee.due > 0) out.push(`Fee dues of ₹${fee.due}`);
  const lib = await one(`SELECT COUNT(*) FILTER (WHERE status='Issued')::int AS books, COALESCE(SUM(GREATEST(fine - fine_discount,0)) FILTER (WHERE status<>'Issued' AND NOT fine_paid),0) AS fine FROM book_issues WHERE student_id=$1`, [studentId]);
  if (lib.books) out.push(`${lib.books} library book(s) not returned`);
  if (+lib.fine > 0) out.push(`Unpaid library fine of ₹${lib.fine}`);
  const dep = await one(`SELECT COALESCE(SUM(paid_amount),0) AS held FROM fee_invoices WHERE student_id=$1 AND refundable AND status<>'Refunded' AND paid_amount > 0`, [studentId]);
  if (+dep.held > 0) out.push(`Refundable deposit of ₹${dep.held} not yet refunded`);
  return out;
}

r.get('/promotion/tc-check/:id', perm('promotion'), async (req, res, next) => {
  try { res.json({ blockers: await tcBlockers(req.params.id) }); } catch (e) { next(e); }
});

r.post('/promotion/transfer', perm('promotion', true), async (req, res, next) => {
  try {
    const { student_id, movement_type = 'Transfer', to_course_id, remarks, force } = req.body || {};
    if (!['Transfer', 'Section Change', 'TC'].includes(movement_type)) return res.status(400).json({ error: 'Type must be Transfer, Section Change or TC' });
    const s0 = await one('SELECT * FROM students WHERE id=$1', [student_id]);
    if (!s0) return res.status(404).json({ error: 'Student not found' });
    if (s0.status !== 'Active') return res.status(400).json({ error: `${s0.first_name} is ${s0.status}; only active students can be moved` });
    if (movement_type === 'TC' && !force) {
      const blockers = await tcBlockers(s0.id);
      if (blockers.length) return res.status(409).json({ error: 'Please settle these first: ' + blockers.join('; '), blockers, code: 'TC_BLOCKED' });
    }
    const out = await tx(async (c) => {
      const s = (await c.query('SELECT * FROM students WHERE id=$1 FOR UPDATE', [student_id])).rows[0];
      if (movement_type === 'TC') {
        await c.query(`UPDATE students SET status='Transferred' WHERE id=$1`, [s.id]);
        if (s.user_id) await c.query('UPDATE users SET is_active=FALSE WHERE id=$1', [s.user_id]);
        await c.query(`UPDATE transport_enrollments SET status='Inactive' WHERE student_id=$1 AND status='Active'`, [s.id]);
        // a parent login with no other active child is closed too
        await c.query(`UPDATE users u SET is_active=FALSE WHERE u.role='parent' AND u.id IN (SELECT parent_user_id FROM parent_students WHERE student_id=$1)
          AND NOT EXISTS (SELECT 1 FROM parent_students p JOIN students x ON x.id=p.student_id WHERE p.parent_user_id=u.id AND x.status='Active' AND x.id<>$1)`, [s.id]);
        await insertMovement(c, s, 'TC', null, null, s.academic_year, remarks, req.user.id);
        return { status: 'Transferred' };
      }
      const toCourse = movement_type === 'Section Change' ? s.course_id : +to_course_id;
      if (!toCourse) throw bad('Target class is required');
      if (movement_type === 'Transfer' && toCourse === s.course_id) throw bad('The student is already in this class. Use "Section Change" to change only the section.');
      const sec = await resolveSection(c, toCourse, secParam(req.body.to_section));
      if (movement_type === 'Section Change' && sec === s.section) throw bad(`The student is already in section ${sec || '(none)'}`);
      await assertSectionCapacity(c, toCourse, sec, 1, [s.id]);
      const roll = await nextRollNo(c, toCourse, sec);
      await c.query('UPDATE students SET course_id=$1, section=$2, roll_no=$3 WHERE id=$4', [toCourse, sec, roll, s.id]);
      await insertMovement(c, s, movement_type, toCourse, sec, s.academic_year, remarks, req.user.id);
      return { course_id: toCourse, section: sec, roll_no: roll };
    });
    if (s0.user_id && movement_type !== 'TC') await notify(s0.user_id, 'Class updated', `Your class/section has been changed (${movement_type}).`, '/my/profile');
    res.json({ ok: true, ...out });
  } catch (e) { next(e); }
});

/* ======================= EXAMS / MARKS / INSTRUCTOR REPORTS ======================= */
r.get('/exams/marks-sheet', perm('exams'), async (req, res, next) => {
  try {
    const { exam_id, subject_id } = req.query;
    const topic = secParam(req.query.topic) || 'Overall';
    const section = secParam(req.query.section);
    const exam = await one('SELECT * FROM exams WHERE id=$1', [exam_id]);
    if (!exam) return res.status(404).json({ error: 'Exam not found' });
    const sub = await one('SELECT course_id FROM subjects WHERE id=$1', [subject_id]);
    if (!sub || sub.course_id !== exam.course_id) return res.status(400).json({ error: 'This subject does not belong to the exam\'s class' });
    const rows = await many(`SELECT s.id AS student_id, s.roll_no, s.section, s.admission_no, ${STUDENT_NAME} AS student_name, m.obtained, m.max_marks, m.is_absent, m.remarks
      FROM students s LEFT JOIN marks m ON m.student_id=s.id AND m.exam_id=$1 AND m.subject_id=$2 AND m.topic=$3
      WHERE s.course_id=$4 AND ($5::text IS NULL OR s.section=$5) AND s.status='Active' ORDER BY s.section NULLS FIRST, s.roll_no`, [exam_id, subject_id, topic, exam.course_id, section]);
    const topics = await many('SELECT DISTINCT topic FROM marks WHERE exam_id=$1 AND subject_id=$2', [exam_id, subject_id]);
    const paper = await one('SELECT * FROM exam_schedule WHERE exam_id=$1 AND subject_id=$2', [exam_id, subject_id]);
    res.json({ exam, rows, topics: topics.map((t) => t.topic), paper, allowed: await teacherHasSubject(req.user, subject_id, section) });
  } catch (e) { next(e); }
});

r.post('/exams/marks', perm('exams', true), async (req, res, next) => {
  try {
    const { exam_id, subject_id, records = [] } = req.body || {};
    const topic = secParam(req.body && req.body.topic) || 'Overall';
    const exam = await one('SELECT * FROM exams WHERE id=$1', [exam_id]);
    if (!exam) return res.status(404).json({ error: 'Exam not found' });
    const sub = await one('SELECT course_id FROM subjects WHERE id=$1', [subject_id]);
    if (!sub || sub.course_id !== exam.course_id) return res.status(400).json({ error: 'This subject does not belong to the exam\'s class' });
    // the datesheet fixes the maximum marks of the whole paper
    const paper = await one('SELECT max_marks FROM exam_schedule WHERE exam_id=$1 AND subject_id=$2', [exam_id, subject_id]);
    const max = topic === 'Overall' && paper ? +paper.max_marks : Number(req.body && req.body.max_marks != null ? req.body.max_marks : 100);
    if (!(max > 0)) return res.status(400).json({ error: 'Max marks must be more than zero' });
    const list = records.filter((rec) => rec && (rec.absent || (rec.obtained !== '' && rec.obtained != null)));
    // a teacher enters marks only for the subjects they teach
    const secs = await many('SELECT DISTINCT section FROM students WHERE id = ANY($1::int[])', [list.map((x) => +x.student_id)]);
    for (const k of secs) if (!(await teacherHasSubject(req.user, subject_id, k.section))) return res.status(403).json({ error: 'You can enter marks only for the subjects you teach' });
    let saved = 0;
    await tx(async (c) => {
      for (const rec of list) {
        const absent = !!rec.absent;
        const ob = absent ? 0 : Number(rec.obtained);
        if (!isFinite(ob) || ob < 0) throw bad('Marks cannot be negative');
        if (ob > max) throw bad(`Marks cannot exceed ${max}`);
        const st = (await c.query('SELECT course_id, first_name FROM students WHERE id=$1', [rec.student_id])).rows[0];
        if (!st || st.course_id !== exam.course_id) throw bad('A student in the list is not in this exam\'s class');
        await c.query(`INSERT INTO marks (exam_id, student_id, subject_id, topic, max_marks, obtained, is_absent, remarks) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
          ON CONFLICT (exam_id, student_id, subject_id, topic) DO UPDATE SET obtained=EXCLUDED.obtained, max_marks=EXCLUDED.max_marks, is_absent=EXCLUDED.is_absent, remarks=EXCLUDED.remarks`,
          [exam_id, rec.student_id, subject_id, topic, max, ob, absent, rec.remarks || null]);
        saved++;
      }
    });
    res.json({ ok: true, saved, max_marks: max });
  } catch (e) { next(e); }
});

// Results: students and parents see the marks of an exam only after it is published
r.put('/exams/:id/publish', perm('exams', true), async (req, res, next) => {
  try {
    const publish = req.body && req.body.published !== false;
    if (req.user.role === 'teacher') return res.status(403).json({ error: 'Only the administrator / exam in-charge can publish results' });
    const e = await one('UPDATE exams SET results_published=$1 WHERE id=$2 RETURNING *', [publish, req.params.id]);
    if (!e) return res.status(404).json({ error: 'Exam not found' });
    if (publish) {
      await query(`INSERT INTO notifications (user_id, title, message, link)
        SELECT DISTINCT u, $1, $2, '/my/reports' FROM (
          SELECT s.user_id AS u FROM students s WHERE s.course_id=$3 AND s.status='Active' AND s.user_id IS NOT NULL
          UNION SELECT p.parent_user_id FROM parent_students p JOIN students s ON s.id=p.student_id WHERE s.course_id=$3 AND s.status='Active') x`,
        ['Result published', `${e.name}: the result is out. Open Reports & Marks to see it.`, e.course_id]);
    }
    res.json(e);
  } catch (e) { next(e); }
});

const passPercent = async () => +(await getSetting('pass_percent', '33'));
// pass mark of one paper: from the datesheet, otherwise the school's pass percentage
const paperPass = (max, paper, pct) => (paper && paper.pass_marks != null ? +paper.pass_marks : (+max * pct) / 100);

async function examClassReport(examId, section = null) {
  const exam = await one('SELECT e.*, c.name AS course_name FROM exams e JOIN courses c ON c.id=e.course_id WHERE e.id=$1', [examId]);
  if (!exam) return null;
  exam.section = section;
  const [scale, pct] = [await gradingScale(), await passPercent()];
  const subjects = await many('SELECT id, name FROM subjects WHERE course_id=$1 ORDER BY id', [exam.course_id]);
  const papers = await many('SELECT * FROM exam_schedule WHERE exam_id=$1', [examId]);
  const students = await many(`SELECT s.id, s.roll_no, s.admission_no, s.section, ${STUDENT_NAME} AS student_name FROM students s
    WHERE s.course_id=$1 AND ($2::text IS NULL OR s.section=$2) AND s.status='Active' ORDER BY s.section NULLS FIRST, s.roll_no`, [exam.course_id, section]);
  const ids = students.map((s) => s.id);
  const marks = await many(`SELECT m.student_id, m.subject_id, SUM(m.obtained) AS obtained, SUM(m.max_marks) AS max, BOOL_AND(m.is_absent) AS absent
    FROM marks m WHERE m.exam_id=$1 AND m.student_id = ANY($2::int[]) GROUP BY m.student_id, m.subject_id`, [examId, ids]);
  const rows = students.map((s) => {
    const sm = marks.filter((m) => m.student_id === s.id);
    const bySubject = {}, absentIn = [], failedIn = []; let ob = 0, mx = 0;
    sm.forEach((m) => {
      bySubject[m.subject_id] = m.absent ? 'AB' : m.obtained; ob += +m.obtained; mx += +m.max;
      const paper = papers.find((p) => p.subject_id === m.subject_id);
      if (m.absent) absentIn.push(m.subject_id);
      else if (+m.obtained < paperPass(m.max, paper, pct)) failedIn.push(m.subject_id);
    });
    const percentage = mx ? +((ob / mx) * 100).toFixed(2) : 0;
    const result = !mx ? null : absentIn.length || failedIn.length || percentage < pct ? 'Fail' : 'Pass';
    return { ...s, subjects: bySubject, obtained: ob, max: mx, percentage, result, failed_subjects: failedIn, absent_subjects: absentIn };
  });
  // competition ranking (equal marks share a rank: 1, 2, 2, 4)
  const ranked = rows.filter((x) => x.max).sort((a, b) => b.percentage - a.percentage);
  ranked.forEach((x, i) => { x.rank = i && ranked[i - 1].percentage === x.percentage ? ranked[i - 1].rank : i + 1; });
  rows.forEach((x) => { if (!x.max) x.rank = null; const g = gradeOf(x.percentage, scale); x.grade = x.max ? g.grade : '—'; x.grade_point = x.max ? g.grade_point : null; });
  const subjectStats = subjects.map((s) => {
    const ms = marks.filter((m) => m.subject_id === s.id && !m.absent);
    const avg = ms.length ? ms.reduce((a, m) => a + (m.obtained / m.max) * 100, 0) / ms.length : 0;
    const paper = papers.find((p) => p.subject_id === s.id);
    return { ...s, average: +avg.toFixed(1), highest: ms.length ? Math.max(...ms.map((m) => +m.obtained)) : 0, count: ms.length,
      passed: ms.filter((m) => +m.obtained >= paperPass(m.max, paper, pct)).length };
  });
  const summary = { students: rows.length, appeared: rows.filter((x) => x.max).length, passed: rows.filter((x) => x.result === 'Pass').length, failed: rows.filter((x) => x.result === 'Fail').length };
  return { exam, subjects, rows: rows.sort((a, b) => (a.rank || 1e9) - (b.rank || 1e9)), subjectStats, summary, pass_percent: pct };
}

r.get('/exams/report/class/:examId', perm('exams'), async (req, res, next) => {
  try {
    const rep = await examClassReport(req.params.examId, secParam(req.query.section));
    if (!rep) return res.status(404).json({ error: 'Exam not found' });
    res.json(rep);
  } catch (e) { next(e); }
});

// all exams of a student; students / parents (publishedOnly) see only published results
async function studentMarksReport(studentId, { publishedOnly = false } = {}) {
  const [scale, pct] = [await gradingScale(), await passPercent()];
  const rows = await many(`SELECT e.id AS exam_id, e.name AS exam_name, e.exam_date, e.academic_year, e.results_published, x.id AS subject_id, x.name AS subject, m.topic, m.obtained, m.max_marks, m.is_absent, m.remarks,
      p.pass_marks, p.exam_date AS paper_date
    FROM marks m JOIN exams e ON e.id=m.exam_id JOIN subjects x ON x.id=m.subject_id LEFT JOIN exam_schedule p ON p.exam_id=e.id AND p.subject_id=x.id
    WHERE m.student_id=$1 AND ($2 = FALSE OR e.results_published) ORDER BY e.exam_date DESC NULLS LAST, e.id DESC, x.id, m.topic`, [studentId, publishedOnly]);
  const exams = {};
  rows.forEach((r) => {
    exams[r.exam_id] = exams[r.exam_id] || { exam_id: r.exam_id, exam_name: r.exam_name, exam_date: r.exam_date, academic_year: r.academic_year, published: r.results_published, items: [], obtained: 0, max: 0, failed: 0, absent: 0 };
    const e = exams[r.exam_id];
    const g = gradeOf((r.obtained / r.max_marks) * 100, scale);
    r.grade = r.is_absent ? 'AB' : g.grade;
    if (r.topic === 'Overall' || !e.items.some((x) => x.subject_id === r.subject_id && x.topic === 'Overall')) {
      if (r.is_absent) e.absent++;
      else if (+r.obtained < paperPass(r.max_marks, r, pct)) e.failed++;
    }
    e.items.push(r); e.obtained += +r.obtained; e.max += +r.max_marks;
  });
  return Object.values(exams).map((e) => {
    const percentage = e.max ? +((e.obtained / e.max) * 100).toFixed(2) : 0;
    const g = gradeOf(percentage, scale);
    return { ...e, percentage, grade: g.grade, grade_point: g.grade_point, grade_remark: g.remark, result: e.absent || e.failed || percentage < pct ? 'Fail' : 'Pass' };
  });
}

r.get('/exams/report/student/:id', perm('exams'), async (req, res, next) => {
  try { res.json(await studentMarksReport(req.params.id)); } catch (e) { next(e); }
});

module.exports = { router: r, studentAttendance, studentMarksReport, examClassReport };
