// School calendar, homework checking, substitute teachers, exam datesheet / admit cards / report cards
const express = require('express');
const { one, many, query, tx } = require('../db');
const { perm } = require('../auth');
const {
  todayISO, bad, isISODate, isoDow, weeklyOff, closedReason, notify, resolveStudentId, staffForUser, teacherHasClass, teacherHasSubject,
  gradingScale, gradeOf, getSetting, DAY_NAMES,
} = require('../services');
const { STUDENT_NAME, STAFF_NAME } = require('../resources');
const { examClassReport } = require('./academics');

const r = express.Router();
const STAFF_ROLES = ['admin', 'teacher', 'accountant', 'librarian'];
const secParam = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());
const classLabel = (course, section) => `${course}${section ? ' – ' + section : ''}`;

/* ======================= SCHOOL CALENDAR ======================= */
// Everything a calendar page needs for a date range: events, the weekly off days
r.get('/calendar', async (req, res, next) => {
  try {
    const from = isISODate(req.query.from) ? req.query.from : todayISO().slice(0, 8) + '01';
    const to = isISODate(req.query.to) ? req.query.to : from.slice(0, 8) + '31';
    const staff = STAFF_ROLES.includes(req.user.role);
    const events = await many(`SELECT e.*, (e.end_date - e.start_date + 1) AS days FROM calendar_events e
      WHERE e.start_date <= $2 AND e.end_date >= $1 AND ($3 OR e.audience IN ('All','Students')) ORDER BY e.start_date, e.id`, [from, to, staff]);
    res.json({ from, to, events, weekly_off: await weeklyOff(), today: todayISO() });
  } catch (e) { next(e); }
});
// is the school open on a date? (used by attendance screens)
r.get('/calendar/day', async (req, res, next) => {
  try {
    const date = isISODate(req.query.date) ? req.query.date : todayISO();
    res.json({ date, students: await closedReason(date, 'Students'), staff: await closedReason(date, 'Staff') });
  } catch (e) { next(e); }
});

/* ======================= HOMEWORK ======================= */
// Homework of the logged-in student (or the parent's child), with what the teacher marked
r.get('/homework/mine', async (req, res, next) => {
  try {
    if (!['student', 'parent'].includes(req.user.role)) return res.status(403).json({ error: 'Student / parent only' });
    const sid = await resolveStudentId(req);
    const s = sid ? await one('SELECT course_id, section FROM students WHERE id=$1', [sid]) : null;
    if (!s) return res.json([]);
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 365);
    res.json(await many(`SELECT h.*, x.name AS subject_name, ${STAFF_NAME} AS teacher_name, hs.status AS my_status, hs.remarks AS my_remarks
      FROM homework h LEFT JOIN subjects x ON x.id=h.subject_id LEFT JOIN staff st ON st.id=h.staff_id
      LEFT JOIN homework_status hs ON hs.homework_id=h.id AND hs.student_id=$3
      WHERE h.course_id=$1 AND (h.section IS NULL OR h.section IS NOT DISTINCT FROM $2) AND h.due_date >= CURRENT_DATE - $4::int
      ORDER BY h.due_date DESC, h.id DESC`, [s.course_id, s.section, sid, days]));
  } catch (e) { next(e); }
});

// students of the homework's class with their status (for the teacher to tick)
r.get('/homework/:id/status', perm('homework'), async (req, res, next) => {
  try {
    const h = await one('SELECT * FROM homework WHERE id=$1', [req.params.id]);
    if (!h) return res.status(404).json({ error: 'Homework not found' });
    if (!STAFF_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Access denied' });
    const rows = await many(`SELECT s.id AS student_id, s.roll_no, s.section, s.admission_no, ${STUDENT_NAME} AS student_name, hs.status, hs.remarks
      FROM students s LEFT JOIN homework_status hs ON hs.homework_id=$1 AND hs.student_id=s.id
      WHERE s.course_id=$2 AND ($3::text IS NULL OR s.section=$3) AND s.status='Active' ORDER BY s.section NULLS FIRST, s.roll_no`, [h.id, h.course_id, h.section]);
    res.json({ homework: h, rows });
  } catch (e) { next(e); }
});
r.put('/homework/:id/status', perm('homework', true), async (req, res, next) => {
  try {
    const h = await one('SELECT * FROM homework WHERE id=$1', [req.params.id]);
    if (!h) return res.status(404).json({ error: 'Homework not found' });
    if (!(await teacherHasClass(req.user, h.course_id, h.section))) return res.status(403).json({ error: 'This is not your class' });
    const list = (req.body && req.body.records) || [];
    let saved = 0;
    await tx(async (c) => {
      for (const rec of list) {
        const st = (await c.query('SELECT course_id, section, status FROM students WHERE id=$1', [rec.student_id])).rows[0];
        if (!st || st.course_id !== h.course_id || (h.section && st.section !== h.section)) throw bad('A student in the list is not in this class');
        if (!rec.status) { await c.query('DELETE FROM homework_status WHERE homework_id=$1 AND student_id=$2', [h.id, rec.student_id]); continue; }
        if (!['Done', 'Not Done', 'Late', 'Excused'].includes(rec.status)) throw bad(`Unknown status "${rec.status}"`);
        await c.query(`INSERT INTO homework_status (homework_id, student_id, status, remarks, checked_by) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (homework_id, student_id) DO UPDATE SET status=EXCLUDED.status, remarks=EXCLUDED.remarks, checked_by=EXCLUDED.checked_by, checked_at=NOW()`,
          [h.id, rec.student_id, rec.status, rec.remarks ? String(rec.remarks).slice(0, 200) : null, req.user.id]);
        saved++;
      }
    });
    // parents of children who did not do the homework are told
    const missed = list.filter((x) => x.status === 'Not Done').map((x) => +x.student_id);
    if (missed.length) {
      await query(`INSERT INTO notifications (user_id, title, message, link)
        SELECT p.parent_user_id, 'Homework not done', s.first_name || ' did not complete: ' || $2, '/my/homework'
        FROM parent_students p JOIN students s ON s.id=p.student_id WHERE p.student_id = ANY($1::int[])`, [missed, String(h.title).slice(0, 150)]);
    }
    res.json({ ok: true, saved });
  } catch (e) { next(e); }
});

/* ======================= SUBSTITUTE TEACHERS ======================= */
// Teachers who are away on a date (absent / on leave in staff attendance, or an approved leave) + anyone asked for in ?staff_ids=
async function awayTeachers(date, extraIds = []) {
  return many(`SELECT st.id, ${STAFF_NAME} AS name, st.department,
      COALESCE(a.status, CASE WHEN l.id IS NOT NULL THEN 'On Leave' END, 'Other duty') AS reason
    FROM staff st
    LEFT JOIN staff_attendance a ON a.staff_id=st.id AND a.att_date=$1 AND a.status IN ('Absent','On Leave','Attending Course')
    LEFT JOIN LATERAL (SELECT id FROM leaves WHERE staff_id=st.id AND status='Approved' AND $1::date BETWEEN start_date AND end_date LIMIT 1) l ON TRUE
    WHERE a.id IS NOT NULL OR l.id IS NOT NULL OR st.id = ANY($2::int[]) ORDER BY st.first_name`, [date, extraIds]);
}

r.get('/substitutions', perm('timetable'), async (req, res, next) => {
  try {
    const date = isISODate(req.query.date) ? req.query.date : todayISO();
    const dow = isoDow(date);
    const extra = String(req.query.staff_ids || '').split(',').map((x) => parseInt(x, 10)).filter(Boolean);
    const closed = await closedReason(date, 'Students');
    const periods = await many('SELECT * FROM periods ORDER BY period_no');
    const away = await awayTeachers(date, extra);
    const awayIds = away.map((t) => t.id);
    // the periods those teachers have on that weekday, with any substitution already arranged
    const slots = awayIds.length ? await many(`SELECT t.course_id, t.section, t.period_no, t.subject_id, t.staff_id, c.name AS course_name, x.name AS subject_name, p.start_time, p.end_time,
        z.id AS substitution_id, z.substitute_staff_id, ${STAFF_NAME.replace(/st\./g, 'ss.')} AS substitute_name, z.reason AS sub_reason
      FROM timetable t JOIN courses c ON c.id=t.course_id LEFT JOIN subjects x ON x.id=t.subject_id LEFT JOIN periods p ON p.period_no=t.period_no
      LEFT JOIN substitutions z ON z.sub_date=$1 AND z.course_id=t.course_id AND z.section IS NOT DISTINCT FROM t.section AND z.period_no=t.period_no
      LEFT JOIN staff ss ON ss.id=z.substitute_staff_id
      WHERE t.day_of_week=$2 AND t.staff_id = ANY($3::int[]) ORDER BY t.period_no, c.sort_order`, [date, dow, awayIds]) : [];
    // who is free in each period: a teacher with no class in it that weekday, no substitution then, and not away that day
    const teachers = await many(`SELECT st.id, ${STAFF_NAME} AS name, st.department,
        (SELECT COUNT(*) FROM timetable t WHERE t.staff_id=st.id AND t.day_of_week=$1)::int AS periods_today,
        (SELECT COUNT(*) FROM substitutions z WHERE z.substitute_staff_id=st.id AND z.sub_date=$2)::int AS subs_today
      FROM staff st JOIN users u ON u.id=st.user_id WHERE u.role='teacher' AND u.is_active AND st.status='Active' AND NOT (st.id = ANY($3::int[]))`, [dow, date, awayIds]);
    const busy = await many(`SELECT staff_id, period_no FROM timetable WHERE day_of_week=$1 AND staff_id IS NOT NULL
      UNION SELECT substitute_staff_id, period_no FROM substitutions WHERE sub_date=$2`, [dow, date]);
    const freeIn = (periodNo, keep) => teachers
      .filter((t) => t.id === keep || !busy.some((b) => b.staff_id === t.id && b.period_no === periodNo))
      .sort((a, b) => a.periods_today + a.subs_today - (b.periods_today + b.subs_today) || a.name.localeCompare(b.name))
      .map((t) => ({ id: t.id, label: `${t.name} (${t.periods_today + t.subs_today} periods today)` }));
    const out = away.map((t) => ({ ...t, slots: slots.filter((s) => s.staff_id === t.id).map((s) => ({ ...s, class_label: classLabel(s.course_name, s.section), free: freeIn(s.period_no, s.substitute_staff_id) })) }));
    const arranged = await many(`SELECT z.*, c.name AS course_name, x.name AS subject_name, ${STAFF_NAME.replace(/st\./g, 'ss.')} AS substitute_name, ${STAFF_NAME.replace(/st\./g, 'os.')} AS original_name
      FROM substitutions z JOIN courses c ON c.id=z.course_id LEFT JOIN subjects x ON x.id=z.subject_id LEFT JOIN staff ss ON ss.id=z.substitute_staff_id LEFT JOIN staff os ON os.id=z.original_staff_id
      WHERE z.sub_date=$1 ORDER BY z.period_no, c.sort_order`, [date]);
    res.json({ date, day: DAY_NAMES[dow], closed, periods, teachers: out, arranged });
  } catch (e) { next(e); }
});

r.post('/substitutions', perm('timetable', true), async (req, res, next) => {
  try {
    const { date, course_id, period_no, substitute_staff_id, reason } = req.body || {};
    const section = secParam(req.body && req.body.section);
    if (!isISODate(date)) return res.status(400).json({ error: 'Date is not valid' });
    if (date < todayISO()) return res.status(400).json({ error: 'A substitution cannot be arranged for a past date' });
    const closed = await closedReason(date, 'Students');
    if (closed) return res.status(400).json({ error: `School is closed: ${closed}` });
    const out = await tx(async (c) => {
      const slot = (await c.query(`SELECT t.*, c.name AS course_name FROM timetable t JOIN courses c ON c.id=t.course_id
        WHERE t.course_id=$1 AND t.section IS NOT DISTINCT FROM $2 AND t.day_of_week=$3 AND t.period_no=$4`, [course_id, section, isoDow(date), period_no])).rows[0];
      if (!slot) throw bad('This class has no period at that time on that day');
      if (!substitute_staff_id) { // clearing the arrangement
        await c.query('DELETE FROM substitutions WHERE sub_date=$1 AND course_id=$2 AND section IS NOT DISTINCT FROM $3 AND period_no=$4', [date, course_id, section, period_no]);
        return { cleared: true };
      }
      if (+substitute_staff_id === slot.staff_id) throw bad('Choose a different teacher than the usual one');
      const sub = (await c.query(`SELECT st.id, st.first_name, st.status, st.user_id FROM staff st WHERE st.id=$1`, [substitute_staff_id])).rows[0];
      if (!sub || sub.status !== 'Active') throw bad('The substitute must be an active staff member');
      const clash = (await c.query(`SELECT c.name AS course_name, t.section FROM timetable t JOIN courses c ON c.id=t.course_id WHERE t.staff_id=$1 AND t.day_of_week=$2 AND t.period_no=$3`, [sub.id, isoDow(date), period_no])).rows[0];
      if (clash) throw bad(`${sub.first_name} has ${classLabel(clash.course_name, clash.section)} in this period`);
      const other = (await c.query(`SELECT c.name AS course_name, z.section FROM substitutions z JOIN courses c ON c.id=z.course_id WHERE z.substitute_staff_id=$1 AND z.sub_date=$2 AND z.period_no=$3
        AND NOT (z.course_id=$4 AND z.section IS NOT DISTINCT FROM $5)`, [sub.id, date, period_no, course_id, section])).rows[0];
      if (other) throw bad(`${sub.first_name} is already a substitute in ${classLabel(other.course_name, other.section)} in this period`);
      const away = (await c.query(`SELECT 1 FROM staff_attendance WHERE staff_id=$1 AND att_date=$2 AND status IN ('Absent','On Leave','Attending Course')
        UNION SELECT 1 FROM leaves WHERE staff_id=$1 AND status='Approved' AND $2::date BETWEEN start_date AND end_date`, [sub.id, date])).rowCount;
      if (away) throw bad(`${sub.first_name} is absent / on leave that day`);
      await c.query('DELETE FROM substitutions WHERE sub_date=$1 AND course_id=$2 AND section IS NOT DISTINCT FROM $3 AND period_no=$4', [date, course_id, section, period_no]);
      const row = (await c.query(`INSERT INTO substitutions (sub_date, course_id, section, period_no, subject_id, original_staff_id, substitute_staff_id, reason, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [date, course_id, section, period_no, slot.subject_id, slot.staff_id, sub.id, reason ? String(reason).slice(0, 200) : null, req.user.id])).rows[0];
      return { row, sub, slot };
    });
    if (out.sub && out.sub.user_id) await notify(out.sub.user_id, 'Substitution', `${date}: Period ${period_no} in ${classLabel(out.slot.course_name, section)} (in place of a colleague).`, '/app');
    res.status(out.cleared ? 200 : 201).json(out.row || out);
  } catch (e) { next(e); }
});
// Arrange substitutes on their own: every period of the away teachers (or only of `staffIds`) on that date that has
// no substitute yet gets a free teacher. Teachers who already teach that class are preferred, then whoever has the
// fewest periods that day. Periods for which nobody is free are returned as `unfilled`.
async function autoArrange(date, { staffIds = null, extraIds = [], userId = null, reason = 'Arranged automatically' } = {}) {
  const out = { date, arranged: [], unfilled: [] };
  if (!isISODate(date) || date < todayISO()) return out;
  if (await closedReason(date, 'Students')) return out;
  const dow = isoDow(date);
  const away = (await awayTeachers(date, extraIds)).map((t) => t.id);
  const target = staffIds ? staffIds.map(Number).filter((id) => away.includes(id)) : away;
  if (!target.length) return out;
  const slots = await many(`SELECT t.*, c.name AS course_name FROM timetable t JOIN courses c ON c.id=t.course_id
    WHERE t.day_of_week=$1 AND t.staff_id = ANY($2::int[]) AND NOT EXISTS (SELECT 1 FROM substitutions z WHERE z.sub_date=$3 AND z.course_id=t.course_id
      AND z.section IS NOT DISTINCT FROM t.section AND z.period_no=t.period_no) ORDER BY t.period_no, c.sort_order`, [dow, target, date]);
  if (!slots.length) return out;
  const teachers = await many(`SELECT st.id, st.first_name, st.user_id,
      ((SELECT COUNT(*) FROM timetable t WHERE t.staff_id=st.id AND t.day_of_week=$1) + (SELECT COUNT(*) FROM substitutions z WHERE z.substitute_staff_id=st.id AND z.sub_date=$2))::int AS load
    FROM staff st JOIN users u ON u.id=st.user_id WHERE u.role='teacher' AND u.is_active AND st.status='Active' AND NOT (st.id = ANY($3::int[]))`, [dow, date, away]);
  const busy = new Set((await many(`SELECT staff_id, period_no FROM timetable WHERE day_of_week=$1 AND staff_id IS NOT NULL
    UNION SELECT substitute_staff_id, period_no FROM substitutions WHERE sub_date=$2`, [dow, date])).map((b) => b.staff_id + ':' + b.period_no));
  const knows = new Set((await many('SELECT DISTINCT teacher_id, course_id FROM subjects WHERE teacher_id IS NOT NULL')).map((x) => x.teacher_id + ':' + x.course_id));
  for (const slot of slots) {
    const free = teachers.filter((t) => !busy.has(t.id + ':' + slot.period_no))
      .sort((a, b) => (knows.has(b.id + ':' + slot.course_id) - knows.has(a.id + ':' + slot.course_id)) || a.load - b.load || a.first_name.localeCompare(b.first_name));
    const label = classLabel(slot.course_name, slot.section);
    if (!free.length) { out.unfilled.push({ class_label: label, period_no: slot.period_no }); continue; }
    const pick = free[0];
    try {
      await query(`INSERT INTO substitutions (sub_date, course_id, section, period_no, subject_id, original_staff_id, substitute_staff_id, reason, created_by)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [date, slot.course_id, slot.section, slot.period_no, slot.subject_id, slot.staff_id, pick.id, reason, userId]);
    } catch (e) { if (e.code === '23505') { out.unfilled.push({ class_label: label, period_no: slot.period_no }); continue; } throw e; }
    busy.add(pick.id + ':' + slot.period_no);
    pick.load++;
    out.arranged.push({ class_label: label, period_no: slot.period_no, substitute: pick.first_name });
    if (pick.user_id) await notify(pick.user_id, 'Substitution', `${date}: Period ${slot.period_no} in ${label} (in place of a colleague).`, '/app');
  }
  return out;
}
// substitutes for every working day of an approved leave (from today on, at most 31 days ahead)
async function arrangeForLeave(leave, userId) {
  const res = { arranged: 0, unfilled: [] };
  const today = todayISO();
  let d = String(leave.start_date) < today ? today : String(leave.start_date);
  const last = String(leave.end_date);
  for (let i = 0; d <= last && i < 31; i++) {
    const r = await autoArrange(d, { staffIds: [leave.staff_id], userId, reason: `${leave.leave_type} leave` });
    res.arranged += r.arranged.length;
    res.unfilled.push(...r.unfilled.map((x) => ({ ...x, date: d })));
    const nd = new Date(d + 'T00:00:00'); nd.setDate(nd.getDate() + 1);
    d = `${nd.getFullYear()}-${String(nd.getMonth() + 1).padStart(2, '0')}-${String(nd.getDate()).padStart(2, '0')}`;
  }
  return res;
}
r.post('/substitutions/auto', perm('timetable', true), async (req, res, next) => {
  try {
    const date = req.body && req.body.date;
    if (!isISODate(date)) return res.status(400).json({ error: 'Date is not valid' });
    if (date < todayISO()) return res.status(400).json({ error: 'A substitution cannot be arranged for a past date' });
    const closed = await closedReason(date, 'Students');
    if (closed) return res.status(400).json({ error: `School is closed: ${closed}` });
    const extra = (Array.isArray(req.body.staff_ids) ? req.body.staff_ids : String(req.body.staff_ids || '').split(',')).map((x) => parseInt(x, 10)).filter(Boolean);
    res.json(await autoArrange(date, { userId: req.user.id, extraIds: extra }));
  } catch (e) { next(e); }
});

r.delete('/substitutions/:id', perm('timetable', true), async (req, res, next) => {
  try {
    const z = await one('DELETE FROM substitutions WHERE id=$1 RETURNING *', [req.params.id]);
    if (!z) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});
// a teacher's own substitutions (upcoming)
r.get('/substitutions/mine', async (req, res, next) => {
  try {
    const st = await staffForUser(req.user.id);
    if (!st) return res.json([]);
    res.json(await many(`SELECT z.*, c.name AS course_name, x.name AS subject_name, p.start_time, p.end_time FROM substitutions z JOIN courses c ON c.id=z.course_id
      LEFT JOIN subjects x ON x.id=z.subject_id LEFT JOIN periods p ON p.period_no=z.period_no WHERE z.substitute_staff_id=$1 AND z.sub_date >= CURRENT_DATE ORDER BY z.sub_date, z.period_no`, [st.id]));
  } catch (e) { next(e); }
});

/* ======================= EXAM DATESHEET ======================= */
async function examWithSchedule(examId) {
  const exam = await one(`SELECT e.*, c.name AS course_name FROM exams e JOIN courses c ON c.id=e.course_id WHERE e.id=$1`, [examId]);
  if (!exam) return null;
  const subjects = await many(`SELECT x.id AS subject_id, x.name AS subject_name, x.code, x.max_marks AS default_max, p.id, p.exam_date, p.start_time, p.end_time, p.room, p.max_marks, p.pass_marks
    FROM subjects x LEFT JOIN exam_schedule p ON p.subject_id=x.id AND p.exam_id=$1 WHERE x.course_id=$2 ORDER BY p.exam_date NULLS LAST, p.start_time NULLS LAST, x.id`, [examId, exam.course_id]);
  return { exam, subjects };
}
r.get('/exams/:id/schedule', perm('exams'), async (req, res, next) => {
  try {
    const d = await examWithSchedule(req.params.id);
    if (!d) return res.status(404).json({ error: 'Exam not found' });
    res.json(d);
  } catch (e) { next(e); }
});
// save the whole datesheet of an exam at once; a subject without a date is left out of the exam
r.put('/exams/:id/schedule', perm('exams', true), async (req, res, next) => {
  try {
    if (req.user.role === 'teacher') return res.status(403).json({ error: 'Only the administrator / exam in-charge can change the datesheet' });
    const exam = await one('SELECT * FROM exams WHERE id=$1', [req.params.id]);
    if (!exam) return res.status(404).json({ error: 'Exam not found' });
    const raw = (req.body && req.body.papers) || [];
    if (!Array.isArray(raw)) return res.status(400).json({ error: 'The datesheet is not valid' });
    const papers = raw.filter((p) => p && p.exam_date);
    const subs = await many('SELECT id, name FROM subjects WHERE course_id=$1', [exam.course_id]);
    const t5 = (v) => (v ? String(v).slice(0, 5) : null);
    for (const p of papers) {
      const sub = subs.find((x) => +x.id === +p.subject_id);
      if (!sub) throw bad('A subject in the datesheet is not taught in this class');
      if (!isISODate(p.exam_date)) throw bad(`${sub.name}: the date is not valid`);
      if ((p.start_time && !p.end_time) || (!p.start_time && p.end_time)) throw bad(`${sub.name}: give both start and end time (or neither)`);
      if (p.start_time && t5(p.end_time) <= t5(p.start_time)) throw bad(`${sub.name}: end time must be after the start time`);
      const max = Number(p.max_marks || 100);
      if (!(max > 0)) throw bad(`${sub.name}: maximum marks must be more than zero`);
      if (p.pass_marks !== '' && p.pass_marks != null && !(+p.pass_marks >= 0 && +p.pass_marks <= max)) throw bad(`${sub.name}: pass marks must be between 0 and ${max}`);
      const closed = await closedReason(p.exam_date, 'Students');
      if (closed && !req.body.allow_holidays) throw bad(`${sub.name}: ${closed}`);
      p._name = sub.name; p.max_marks = max;
    }
    if (new Set(papers.map((p) => +p.subject_id)).size !== papers.length) throw bad('A subject is twice in the datesheet');
    // two papers of the class at the same time
    for (let i = 0; i < papers.length; i++) for (let j = i + 1; j < papers.length; j++) {
      const a = papers[i], b = papers[j];
      if (a.exam_date !== b.exam_date) continue;
      if (!a.start_time || !b.start_time || (t5(a.start_time) < t5(b.end_time) && t5(b.start_time) < t5(a.end_time))) throw bad(`${a._name} and ${b._name} are on the same date${a.start_time && b.start_time ? ' at the same time' : ' without timings'}`);
    }
    await tx(async (c) => {
      const keep = papers.map((p) => +p.subject_id);
      const gone = (await c.query('SELECT x.name FROM exam_schedule p JOIN subjects x ON x.id=p.subject_id WHERE p.exam_id=$1 AND NOT (p.subject_id = ANY($2::int[])) AND EXISTS (SELECT 1 FROM marks m WHERE m.exam_id=p.exam_id AND m.subject_id=p.subject_id)', [exam.id, keep])).rows[0];
      if (gone) throw bad(`Marks are already entered for ${gone.name}; it cannot be removed from the datesheet`);
      await c.query('DELETE FROM exam_schedule WHERE exam_id=$1 AND NOT (subject_id = ANY($2::int[]))', [exam.id, keep]);
      for (const p of papers) {
        const usedMax = (await c.query(`SELECT MAX(max_marks) AS m FROM marks WHERE exam_id=$1 AND subject_id=$2 AND topic='Overall'`, [exam.id, p.subject_id])).rows[0].m;
        if (usedMax != null && +usedMax !== +p.max_marks) throw bad(`${p._name}: marks are already entered out of ${usedMax}; the maximum cannot be changed to ${p.max_marks}`);
        await c.query(`INSERT INTO exam_schedule (exam_id, subject_id, exam_date, start_time, end_time, room, max_marks, pass_marks) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
          ON CONFLICT (exam_id, subject_id) DO UPDATE SET exam_date=EXCLUDED.exam_date, start_time=EXCLUDED.start_time, end_time=EXCLUDED.end_time, room=EXCLUDED.room, max_marks=EXCLUDED.max_marks, pass_marks=EXCLUDED.pass_marks`,
          [exam.id, p.subject_id, p.exam_date, p.start_time || null, p.end_time || null, p.room ? String(p.room).slice(0, 40) : null, p.max_marks, p.pass_marks === '' || p.pass_marks == null ? null : +p.pass_marks]);
      }
      // the exam's date is its first paper
      if (papers.length) await c.query('UPDATE exams SET exam_date=(SELECT MIN(exam_date) FROM exam_schedule WHERE exam_id=$1) WHERE id=$1', [exam.id]);
    });
    res.json(await examWithSchedule(exam.id));
  } catch (e) { next(e); }
});

// Admit cards: one per student of the class / section (or one student)
async function admitCards(examId, { section, studentId } = {}) {
  const d = await examWithSchedule(examId);
  if (!d) return null;
  const school = await one('SELECT * FROM school_info WHERE id=1');
  const students = await many(`SELECT s.id, s.admission_no, s.roll_no, s.section, s.photo_url, s.dob, s.father_name, ${STUDENT_NAME} AS student_name
    FROM students s WHERE s.course_id=$1 AND s.status='Active' AND ($2::text IS NULL OR s.section=$2) AND ($3::int IS NULL OR s.id=$3) ORDER BY s.section NULLS FIRST, s.roll_no`, [d.exam.course_id, section || null, studentId || null]);
  return { exam: d.exam, school, papers: d.subjects.filter((p) => p.exam_date), students };
}
r.get('/exams/:id/admit-cards', perm('exams'), async (req, res, next) => {
  try {
    const d = await admitCards(req.params.id, { section: secParam(req.query.section), studentId: req.query.student_id ? +req.query.student_id : null });
    if (!d) return res.status(404).json({ error: 'Exam not found' });
    if (!d.papers.length) return res.status(400).json({ error: 'Make the datesheet of this exam first' });
    res.json(d);
  } catch (e) { next(e); }
});

/* ======================= REPORT CARD ======================= */
// One report card per student: marks of each subject, grade, result, rank, attendance of the year
async function reportCards(examId, { section, studentId } = {}) {
  const rep = await examClassReport(examId, section || null);
  if (!rep) return null;
  const scale = await gradingScale();
  const showRank = (await getSetting('report_show_rank', 'true')) === 'true';
  const school = await one('SELECT * FROM school_info WHERE id=1');
  const rows = studentId ? rep.rows.filter((x) => x.id === +studentId) : rep.rows;
  const ids = rows.map((x) => x.id);
  const papers = await many('SELECT * FROM exam_schedule WHERE exam_id=$1', [examId]);
  const marks = await many(`SELECT m.student_id, m.subject_id, SUM(m.obtained) AS obtained, SUM(m.max_marks) AS max, BOOL_AND(m.is_absent) AS absent, STRING_AGG(m.remarks, '; ') AS remarks
    FROM marks m WHERE m.exam_id=$1 AND m.student_id = ANY($2::int[]) GROUP BY m.student_id, m.subject_id`, [examId, ids]);
  const info = await many(`SELECT s.id, s.dob, s.father_name, s.mother_name, s.photo_url, s.academic_year, ct.first_name || ' ' || COALESCE(ct.last_name,'') AS class_teacher
    FROM students s LEFT JOIN sections sec ON sec.course_id=s.course_id AND sec.name=s.section LEFT JOIN staff ct ON ct.id=sec.class_teacher_id WHERE s.id = ANY($1::int[])`, [ids]);
  // attendance of the academic year so far (April onwards)
  const yearStart = (rep.exam.academic_year || '').slice(0, 4);
  const att = await many(`SELECT student_id, COUNT(*) FILTER (WHERE status IN ('Present','Late'))::int AS present, COUNT(*)::int AS total FROM attendance
    WHERE subject_id IS NULL AND student_id = ANY($1::int[]) AND ($2 = '' OR att_date >= ($2 || '-04-01')::date) GROUP BY student_id`, [ids, yearStart]);
  const cards = rows.map((x) => {
    const subjects = rep.subjects.map((s) => {
      const m = marks.find((k) => k.student_id === x.id && k.subject_id === s.id);
      const paper = papers.find((p) => p.subject_id === s.id);
      if (!m) return { subject: s.name, max: paper ? +paper.max_marks : null, obtained: null, grade: '—' };
      const pct = m.max ? (m.obtained / m.max) * 100 : 0;
      return { subject: s.name, max: +m.max, obtained: m.absent ? 'AB' : +m.obtained, grade: m.absent ? 'AB' : gradeOf(pct, scale).grade,
        pass: m.absent ? false : +m.obtained >= (paper && paper.pass_marks != null ? +paper.pass_marks : (+m.max * rep.pass_percent) / 100), remarks: m.remarks };
    }).filter((s) => s.obtained !== null || s.max);
    const a = att.find((k) => k.student_id === x.id) || { present: 0, total: 0 };
    return { ...x, ...(info.find((k) => k.id === x.id) || {}), subjects, rank: showRank ? x.rank : null, grade_remark: x.max ? gradeOf(x.percentage, scale).remark : null,
      attendance: { ...a, percentage: a.total ? +((a.present / a.total) * 100).toFixed(1) : null } };
  });
  return { exam: rep.exam, school, cards, scale, pass_percent: rep.pass_percent, show_rank: showRank };
}
r.get('/exams/:id/report-cards', perm('exams'), async (req, res, next) => {
  try {
    const d = await reportCards(req.params.id, { section: secParam(req.query.section), studentId: req.query.student_id });
    if (!d) return res.status(404).json({ error: 'Exam not found' });
    res.json(d);
  } catch (e) { next(e); }
});

// Grading / result settings (Exams → Grading)
const EXAM_KEYS = ['pass_percent', 'report_show_rank'];
r.get('/exams-settings', perm('exams'), async (req, res, next) => {
  try { res.json({ ...(await require('./system').readSettings(EXAM_KEYS)), scale: await gradingScale() }); } catch (e) { next(e); }
});
r.put('/exams-settings', perm('exams', true), async (req, res, next) => {
  try {
    if (req.user.role === 'teacher') return res.status(403).json({ error: 'Only the administrator / exam in-charge can change this' });
    await require('./system').saveSettings(req.body, EXAM_KEYS);
    res.json(await require('./system').readSettings(EXAM_KEYS));
  } catch (e) { next(e); }
});

/* ---------- student / parent: datesheet, admit card, report card ---------- */
const needStudent = async (req, res) => {
  if (!['student', 'parent'].includes(req.user.role)) { res.status(403).json({ error: 'Student / parent only' }); return null; }
  const sid = await resolveStudentId(req);
  if (!sid) { res.status(404).json({ error: 'No linked student found' }); return null; }
  return one('SELECT id, course_id, section FROM students WHERE id=$1', [sid]);
};
r.get('/my-exams', async (req, res, next) => {
  try {
    const s = await needStudent(req, res); if (!s) return;
    const exams = await many(`SELECT e.id, e.name, e.academic_year, e.exam_date, e.results_published, e.instructions FROM exams e WHERE e.course_id=$1
      AND EXISTS (SELECT 1 FROM exam_schedule p WHERE p.exam_id=e.id) ORDER BY e.exam_date DESC NULLS LAST, e.id DESC LIMIT 20`, [s.course_id]);
    const papers = await many(`SELECT p.*, x.name AS subject_name FROM exam_schedule p JOIN subjects x ON x.id=p.subject_id WHERE p.exam_id = ANY($1::int[]) ORDER BY p.exam_date, p.start_time NULLS LAST`, [exams.map((e) => e.id)]);
    exams.forEach((e) => { e.papers = papers.filter((p) => p.exam_id === e.id); });
    res.json(exams);
  } catch (e) { next(e); }
});
r.get('/my-exams/:id/admit-card', async (req, res, next) => {
  try {
    const s = await needStudent(req, res); if (!s) return;
    const exam = await one('SELECT course_id FROM exams WHERE id=$1', [req.params.id]);
    if (!exam || exam.course_id !== s.course_id) return res.status(404).json({ error: 'Exam not found' });
    const d = await admitCards(req.params.id, { studentId: s.id });
    if (!d.papers.length) return res.status(400).json({ error: 'The datesheet of this exam is not ready yet' });
    res.json(d);
  } catch (e) { next(e); }
});
r.get('/my-exams/:id/report-card', async (req, res, next) => {
  try {
    const s = await needStudent(req, res); if (!s) return;
    const exam = await one('SELECT course_id, results_published FROM exams WHERE id=$1', [req.params.id]);
    if (!exam || exam.course_id !== s.course_id || !exam.results_published) return res.status(404).json({ error: 'The result of this exam is not published yet' });
    res.json(await reportCards(req.params.id, { studentId: s.id }));
  } catch (e) { next(e); }
});

module.exports = r;
module.exports.autoArrange = autoArrange;
module.exports.arrangeForLeave = arrangeForLeave;
