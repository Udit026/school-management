// Requests from parents / students: leave for the child, and documents (TC, bonafide ...).
// The parent (or student) asks from the portal; the class teacher / office decides; both sides get a notification.
const express = require('express');
const { one, many, query } = require('../db');
const { perm } = require('../auth');
const { resolveStudentId, notify, todayISO, isISODate, addDaysISO, teacherHasClass, bad } = require('../services');
const { STUDENT_NAME } = require('../resources');

const r = express.Router();
const classLabel = (course, section) => `${course}${section ? ' – ' + section : ''}`;
const needStudent = async (req, res, next) => {
  if (!['student', 'parent'].includes(req.user.role)) return res.status(403).json({ error: 'Student/parent portal only' });
  const sid = await resolveStudentId(req);
  if (!sid) return res.status(404).json({ error: 'No linked student found' });
  req.studentId = sid;
  next();
};
const studentOf = (id) => one(`SELECT s.id, s.first_name, s.last_name, s.course_id, s.section, s.status, s.user_id, c.name AS course_name FROM students s
  LEFT JOIN courses c ON c.id=s.course_id WHERE s.id=$1`, [id]);
// the student and their parents
async function tellFamily(studentId, title, message, link) {
  const s = await one('SELECT user_id FROM students WHERE id=$1', [studentId]);
  if (s && s.user_id) await notify(s.user_id, title, message, link);
  for (const p of await many('SELECT parent_user_id FROM parent_students WHERE student_id=$1', [studentId])) await notify(p.parent_user_id, title, message, link);
}
// the class teacher of the student's section; the administrators when there is none
async function tellClassTeacher(stu, title, message, link) {
  const ct = stu.section ? await one(`SELECT st.user_id FROM sections x JOIN staff st ON st.id=x.class_teacher_id WHERE x.course_id=$1 AND x.name=$2`, [stu.course_id, stu.section]) : null;
  const ids = ct && ct.user_id ? [ct.user_id] : (await many(`SELECT id FROM users WHERE role='admin' AND is_active`)).map((u) => u.id);
  for (const id of ids) await notify(id, title, message, link);
}

/* ======================= LEAVE OF A STUDENT ======================= */
const LEAVE_SELECT = `SELECT l.*, ${STUDENT_NAME} AS student_name, s.admission_no, s.roll_no, s.course_id, s.section, c.name AS course_name,
    (l.to_date - l.from_date + 1) AS days, ua.name AS applied_by_name, ud.name AS decided_by_name
  FROM student_leaves l JOIN students s ON s.id=l.student_id LEFT JOIN courses c ON c.id=s.course_id
  LEFT JOIN users ua ON ua.id=l.applied_by LEFT JOIN users ud ON ud.id=l.decided_by`;

r.get('/me/student-leaves', needStudent, async (req, res, next) => {
  try { res.json(await many(`${LEAVE_SELECT} WHERE l.student_id=$1 ORDER BY l.from_date DESC, l.id DESC LIMIT 200`, [req.studentId])); } catch (e) { next(e); }
});
r.post('/me/student-leaves', needStudent, async (req, res, next) => {
  try {
    const { from_date, to_date } = req.body || {};
    const reason = String((req.body && req.body.reason) || '').trim().slice(0, 1000);
    const to = to_date || from_date;
    if (!isISODate(from_date) || !isISODate(to)) return res.status(400).json({ error: 'Choose the dates of the leave' });
    if (to < from_date) return res.status(400).json({ error: 'The last day cannot be before the first day' });
    if (from_date < addDaysISO(todayISO(), -7)) return res.status(400).json({ error: 'Leave can be asked for at most 7 days back' });
    if (to > addDaysISO(todayISO(), 90)) return res.status(400).json({ error: 'Leave can be asked for at most 90 days ahead' });
    if (addDaysISO(from_date, 30) < to) return res.status(400).json({ error: 'One request can be for at most 31 days' });
    if (reason.length < 3) return res.status(400).json({ error: 'Please write the reason' });
    const stu = await studentOf(req.studentId);
    if (!stu || stu.status !== 'Active') return res.status(400).json({ error: 'Leave can be asked only for an active student' });
    const overlap = await one(`SELECT from_date, to_date FROM student_leaves WHERE student_id=$1 AND status IN ('Pending','Approved') AND from_date <= $3 AND to_date >= $2`, [stu.id, from_date, to]);
    if (overlap) return res.status(400).json({ error: `A leave for ${overlap.from_date} to ${overlap.to_date} is already asked for` });
    const row = await one(`INSERT INTO student_leaves (student_id, from_date, to_date, reason, applied_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [stu.id, from_date, to, reason, req.user.id]);
    await tellClassTeacher(stu, 'Leave request', `${stu.first_name} (${classLabel(stu.course_name, stu.section)}): ${from_date}${to !== from_date ? ' to ' + to : ''}. ${reason.slice(0, 120)}`, '/app/attendance/leaves');
    res.status(201).json(row);
  } catch (e) { next(e); }
});
// the family can take back a request that is not decided yet
r.delete('/me/student-leaves/:id', needStudent, async (req, res, next) => {
  try {
    const l = await one(`UPDATE student_leaves SET status='Cancelled' WHERE id=$1 AND student_id=$2 AND status='Pending' RETURNING *`, [req.params.id, req.studentId]);
    if (!l) return res.status(400).json({ error: 'Only a request that is still pending can be cancelled' });
    res.json(l);
  } catch (e) { next(e); }
});

r.get('/student-leaves', perm('attendance'), async (req, res, next) => {
  try {
    const params = []; const where = [];
    if (req.query.status) { params.push(req.query.status); where.push(`l.status=$${params.length}`); }
    if (req.query.course_id) { params.push(req.query.course_id); where.push(`s.course_id=$${params.length}`); }
    const rows = await many(`${LEAVE_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY (l.status='Pending') DESC, l.from_date DESC, l.id DESC LIMIT 300`, params);
    // a teacher sees the requests of the classes they work with
    const out = [];
    for (const x of rows) if (await teacherHasClass(req.user, x.course_id, x.section)) out.push(x);
    res.json(out);
  } catch (e) { next(e); }
});
r.put('/student-leaves/:id/decision', perm('attendance', true), async (req, res, next) => {
  try {
    const { status } = req.body || {};
    const remarks = String((req.body && req.body.remarks) || '').trim().slice(0, 300) || null;
    if (!['Approved', 'Rejected'].includes(status)) return res.status(400).json({ error: 'Status must be Approved or Rejected' });
    const l = await one(`${LEAVE_SELECT} WHERE l.id=$1`, [req.params.id]);
    if (!l) return res.status(404).json({ error: 'Leave request not found' });
    if (!(await teacherHasClass(req.user, l.course_id, l.section))) return res.status(403).json({ error: 'This student is not in your class' });
    if (l.status !== 'Pending') return res.status(400).json({ error: `This request is already ${l.status}` });
    const row = await one(`UPDATE student_leaves SET status=$1, remarks=$2, decided_by=$3, decided_at=NOW() WHERE id=$4 AND status='Pending' RETURNING *`, [status, remarks, req.user.id, l.id]);
    if (!row) return res.status(409).json({ error: 'Someone else decided this request just now' });
    // attendance already marked "Absent" on those days becomes "Leave"
    if (status === 'Approved') await query(`UPDATE attendance SET status='Leave', remarks=COALESCE(remarks, 'Leave approved') WHERE student_id=$1 AND att_date BETWEEN $2 AND $3 AND status='Absent'`, [l.student_id, l.from_date, l.to_date]);
    await tellFamily(l.student_id, `Leave ${status}`, `Leave of ${l.student_name} (${l.from_date}${l.to_date !== l.from_date ? ' to ' + l.to_date : ''}) is ${status}.${remarks ? ' ' + remarks : ''}`, '/app/my/leave');
    res.json(row);
  } catch (e) { next(e); }
});

/* ======================= DOCUMENT REQUESTS ======================= */
const DOC_TYPES = ['Transfer Certificate', 'Bonafide Certificate', 'Character Certificate', 'Fee Certificate', 'Migration Certificate', 'Other'];
const DOC_SELECT = `SELECT d.*, ${STUDENT_NAME} AS student_name, s.admission_no, s.course_id, s.section, c.name AS course_name, ur.name AS requested_by_name, uh.name AS handled_by_name
  FROM document_requests d JOIN students s ON s.id=d.student_id LEFT JOIN courses c ON c.id=s.course_id
  LEFT JOIN users ur ON ur.id=d.requested_by LEFT JOIN users uh ON uh.id=d.handled_by`;

r.get('/me/document-requests', needStudent, async (req, res, next) => {
  try {
    const types = [...DOC_TYPES.slice(0, -1), ...(await many('SELECT name FROM certificate_types ORDER BY name')).map((x) => x.name).filter((n) => !DOC_TYPES.includes(n)), 'Other'];
    res.json({ types, rows: await many(`${DOC_SELECT} WHERE d.student_id=$1 ORDER BY d.id DESC LIMIT 100`, [req.studentId]) });
  } catch (e) { next(e); }
});
r.post('/me/document-requests', needStudent, async (req, res, next) => {
  try {
    const doc_type = String((req.body && req.body.doc_type) || '').trim().slice(0, 60);
    const purpose = String((req.body && req.body.purpose) || '').trim().slice(0, 1000);
    if (!doc_type) return res.status(400).json({ error: 'Choose the document' });
    const allowed = DOC_TYPES.includes(doc_type) || (await one('SELECT 1 FROM certificate_types WHERE name=$1', [doc_type]));
    if (!allowed) return res.status(400).json({ error: 'This document cannot be asked for here' });
    if (doc_type === 'Other' && purpose.length < 3) return res.status(400).json({ error: 'Please write which document you need' });
    const stu = await studentOf(req.studentId);
    const open = await one(`SELECT 1 FROM document_requests WHERE student_id=$1 AND doc_type=$2 AND status IN ('Pending','Ready')`, [stu.id, doc_type]);
    if (open) return res.status(400).json({ error: `A request for ${doc_type} is already open` });
    const row = await one('INSERT INTO document_requests (student_id, doc_type, purpose, requested_by) VALUES ($1,$2,$3,$4) RETURNING *', [stu.id, doc_type, purpose || null, req.user.id]);
    const office = await many(`SELECT id FROM users WHERE role='admin' AND is_active`);
    for (const u of office) await notify(u.id, 'Document request', `${doc_type} for ${stu.first_name} ${stu.last_name || ''} (${classLabel(stu.course_name, stu.section)})${purpose ? ': ' + purpose.slice(0, 100) : ''}`, '/app/certificates/requests');
    res.status(201).json(row);
  } catch (e) { next(e); }
});
r.delete('/me/document-requests/:id', needStudent, async (req, res, next) => {
  try {
    const d = await one(`UPDATE document_requests SET status='Cancelled', updated_at=NOW() WHERE id=$1 AND student_id=$2 AND status='Pending' RETURNING *`, [req.params.id, req.studentId]);
    if (!d) return res.status(400).json({ error: 'Only a request that is still pending can be cancelled' });
    res.json(d);
  } catch (e) { next(e); }
});

r.get('/document-requests', perm('certificates'), async (req, res, next) => {
  try {
    const params = []; const where = [];
    if (req.query.status) { params.push(req.query.status); where.push(`d.status=$${params.length}`); }
    res.json(await many(`${DOC_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY (d.status IN ('Pending','Ready')) DESC, d.id DESC LIMIT 300`, params));
  } catch (e) { next(e); }
});
const NEXT = { Pending: ['Ready', 'Issued', 'Rejected'], Ready: ['Issued', 'Rejected'] };
r.put('/document-requests/:id', perm('certificates', true), async (req, res, next) => {
  try {
    const { status } = req.body || {};
    const remarks = String((req.body && req.body.remarks) || '').trim().slice(0, 300) || null;
    const d = await one(`${DOC_SELECT} WHERE d.id=$1`, [req.params.id]);
    if (!d) return res.status(404).json({ error: 'Request not found' });
    if (!(NEXT[d.status] || []).includes(status)) throw bad(`A ${d.status.toLowerCase()} request cannot be marked ${status || '(nothing)'}`);
    if (status === 'Rejected' && !remarks) throw bad('Write why the request is rejected');
    const row = await one(`UPDATE document_requests SET status=$1, remarks=COALESCE($2, remarks), handled_by=$3, updated_at=NOW() WHERE id=$4 RETURNING *`, [status, remarks, req.user.id, d.id]);
    const msg = status === 'Ready' ? `${d.doc_type} of ${d.student_name} is ready. Please collect it from the school office.`
      : status === 'Issued' ? `${d.doc_type} of ${d.student_name} has been issued.` : `Request for ${d.doc_type} of ${d.student_name} was not accepted.`;
    await tellFamily(d.student_id, `Document ${status.toLowerCase()}`, msg + (remarks ? ' ' + remarks : ''), '/app/my/requests');
    res.json(row);
  } catch (e) { next(e); }
});

module.exports = r;
module.exports.DOC_TYPES = DOC_TYPES;
