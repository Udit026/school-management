// Chat / Communication: messages, Q&A, online tests, virtual classroom, forum, parent-teacher remarks, notices
const express = require('express');
const { one, many, query, tx } = require('../db');
const { can, STAFF_ROLES } = require('../auth');
const { resolveStudentId, staffForUser, notify } = require('../services');
const { STUDENT_NAME } = require('../resources');

const r = express.Router();
const isStaff = (u) => STAFF_ROLES.includes(u.role);
const deny = (res, m = 'Access denied') => res.status(403).json({ error: m });
const canComm = (u, edit) => can(u, 'communication', edit);

/* ---------- Direct messages ---------- */
r.get('/contacts', async (req, res, next) => {
  try {
    const u = req.user;
    let rows;
    if (isStaff(u)) rows = await many(`SELECT id, name, role, username FROM users WHERE is_active AND id<>$1 ORDER BY role, name`, [u.id]);
    else {
      // students & parents can message teachers of their class and admin
      const sid = await resolveStudentId(req);
      rows = await many(`SELECT DISTINCT u.id, u.name, u.role, u.username FROM users u
        WHERE u.is_active AND u.id<>$1 AND (u.role='admin' OR u.id IN (SELECT st.user_id FROM subjects x JOIN staff st ON st.id=x.teacher_id JOIN students s ON s.course_id=x.course_id WHERE s.id=$2))
        ORDER BY u.role, u.name`, [u.id, sid || 0]);
    }
    res.json(rows);
  } catch (e) { next(e); }
});

r.get('/conversations', async (req, res, next) => {
  try {
    res.json(await many(`SELECT x.other_id, u.name, u.role, x.last_at, x.unread,
        (SELECT body FROM messages m WHERE (m.from_user=$1 AND m.to_user=x.other_id) OR (m.to_user=$1 AND m.from_user=x.other_id) ORDER BY id DESC LIMIT 1) AS last_body
      FROM (SELECT CASE WHEN from_user=$1 THEN to_user ELSE from_user END AS other_id, MAX(created_at) AS last_at,
              COUNT(*) FILTER (WHERE to_user=$1 AND NOT is_read) AS unread FROM messages WHERE from_user=$1 OR to_user=$1 GROUP BY 1) x
      JOIN users u ON u.id=x.other_id ORDER BY x.last_at DESC`, [req.user.id]));
  } catch (e) { next(e); }
});

r.get('/messages/:userId', async (req, res, next) => {
  try {
    const other = +req.params.userId;
    await query('UPDATE messages SET is_read=TRUE WHERE to_user=$1 AND from_user=$2', [req.user.id, other]);
    res.json(await many(`SELECT m.*, u.name AS from_name FROM messages m JOIN users u ON u.id=m.from_user WHERE (from_user=$1 AND to_user=$2) OR (from_user=$2 AND to_user=$1) ORDER BY m.id`, [req.user.id, other]));
  } catch (e) { next(e); }
});

r.post('/messages', async (req, res, next) => {
  try {
    const { to_user, body } = req.body;
    if (!to_user || !body || !body.trim()) return res.status(400).json({ error: 'Recipient and message required' });
    if (+to_user === req.user.id) return res.status(400).json({ error: 'You cannot message yourself' });
    const target = await one('SELECT role, is_active FROM users WHERE id=$1', [to_user]);
    if (!target || !target.is_active) return res.status(400).json({ error: 'This user is not available' });
    if (!isStaff(req.user) && !STAFF_ROLES.includes(target.role)) return deny(res, 'You can only message school staff');
    if (body.length > 5000) return res.status(400).json({ error: 'Message is too long (max 5000 characters)' });
    const m = await one('INSERT INTO messages (from_user, to_user, body) VALUES ($1,$2,$3) RETURNING *', [req.user.id, to_user, body.trim()]);
    res.status(201).json(m);
  } catch (e) { next(e); }
});

/* ---------- Q&A (students ask, teachers answer) ---------- */
r.get('/qa', async (req, res, next) => {
  try {
    const params = []; let where = '';
    if (!isStaff(req.user)) {
      if (req.user.role === 'parent') { const sid = await resolveStudentId(req); const s = await one('SELECT user_id FROM students WHERE id=$1', [sid || 0]); params.push(s ? s.user_id : 0); }
      else params.push(req.user.id);
      where = `WHERE q.user_id=$1`;
    } else if (req.query.status === 'open') where = 'WHERE q.answer IS NULL';
    res.json(await many(`SELECT q.*, u.name AS asked_by, a.name AS answered_by_name, x.name AS subject_name, c.name AS course_name FROM qa_questions q JOIN users u ON u.id=q.user_id
      LEFT JOIN users a ON a.id=q.answered_by LEFT JOIN subjects x ON x.id=q.subject_id LEFT JOIN courses c ON c.id=x.course_id ${where} ORDER BY q.answer IS NOT NULL, q.id DESC`, params));
  } catch (e) { next(e); }
});
r.post('/qa', async (req, res, next) => {
  try {
    const { question, subject_id } = req.body;
    if (!question || !String(question).trim()) return res.status(400).json({ error: 'Question required' });
    const q = await one('INSERT INTO qa_questions (user_id, subject_id, question) VALUES ($1,$2,$3) RETURNING *', [req.user.id, subject_id || null, question]);
    if (subject_id) { const t = await one('SELECT st.user_id FROM subjects x JOIN staff st ON st.id=x.teacher_id WHERE x.id=$1', [subject_id]); if (t) await notify(t.user_id, 'New student question', question.slice(0, 100), '/communication/qa'); }
    res.status(201).json(q);
  } catch (e) { next(e); }
});
r.put('/qa/:id/answer', async (req, res, next) => {
  try {
    if (!isStaff(req.user)) return deny(res);
    if (!req.body.answer || !String(req.body.answer).trim()) return res.status(400).json({ error: 'Answer required' });
    const q = await one('UPDATE qa_questions SET answer=$1, answered_by=$2, answered_at=NOW() WHERE id=$3 RETURNING *', [req.body.answer, req.user.id, req.params.id]);
    if (q) await notify(q.user_id, 'Your question was answered', q.question.slice(0, 100), '/communication/qa');
    res.json(q);
  } catch (e) { next(e); }
});

/* ---------- Online tests (quizzes) ---------- */
// a student / parent may see only published tests of their own class
async function quizOpenFor(req, quiz) {
  if (!quiz.published) return false;
  const sid = await resolveStudentId(req);
  const s = await one('SELECT course_id FROM students WHERE id=$1', [sid || 0]);
  return !!s && s.course_id === quiz.course_id;
}
function checkQuestions(questions) {
  if (!Array.isArray(questions)) return 'Questions are not valid';
  for (const [i, x] of questions.entries()) {
    if (!x || !String(x.question || '').trim()) return `Question ${i + 1} is empty`;
    if (!Array.isArray(x.options) || x.options.filter((o) => String(o || '').trim()).length < 2) return `Question ${i + 1} needs at least two options`;
    if (!Number.isInteger(+x.correct_index) || +x.correct_index < 0 || +x.correct_index >= x.options.length) return `Question ${i + 1}: choose the correct option`;
    if (x.marks != null && !(Number.isInteger(+x.marks) && +x.marks > 0)) return `Question ${i + 1}: marks must be a whole number more than zero`;
  }
  return null;
}
r.get('/quizzes', async (req, res, next) => {
  try {
    if (isStaff(req.user)) {
      return res.json(await many(`SELECT q.*, c.name AS course_name, x.name AS subject_name, u.name AS created_by_name,
        (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id=q.id) AS questions, (SELECT COUNT(*) FROM quiz_attempts a WHERE a.quiz_id=q.id) AS attempts
        FROM quizzes q LEFT JOIN courses c ON c.id=q.course_id LEFT JOIN subjects x ON x.id=q.subject_id LEFT JOIN users u ON u.id=q.created_by ORDER BY q.id DESC`));
    }
    const sid = await resolveStudentId(req);
    const s = await one('SELECT course_id FROM students WHERE id=$1', [sid || 0]);
    res.json(await many(`SELECT q.id, q.title, q.description, q.duration_min, c.name AS course_name, x.name AS subject_name,
      (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id=q.id) AS questions,
      (SELECT row_to_json(a) FROM (SELECT score, total, submitted_at FROM quiz_attempts WHERE quiz_id=q.id AND student_id=$2 ORDER BY id DESC LIMIT 1) a) AS my_attempt
      FROM quizzes q LEFT JOIN courses c ON c.id=q.course_id LEFT JOIN subjects x ON x.id=q.subject_id WHERE q.published AND q.course_id=$1 ORDER BY q.id DESC`, [s ? s.course_id : 0, sid || 0]));
  } catch (e) { next(e); }
});
r.get('/quizzes/:id', async (req, res, next) => {
  try {
    const q = await one('SELECT q.*, x.name AS subject_name FROM quizzes q LEFT JOIN subjects x ON x.id=q.subject_id WHERE q.id=$1', [req.params.id]);
    if (!q) return res.status(404).json({ error: 'Not found' });
    const staff = isStaff(req.user);
    if (!staff && !(await quizOpenFor(req, q))) return res.status(404).json({ error: 'Not found' });
    q.questions = await many(`SELECT id, question, options, marks ${staff ? ', correct_index' : ''} FROM quiz_questions WHERE quiz_id=$1 ORDER BY id`, [q.id]);
    if (staff) q.attempts = await many(`SELECT a.*, ${STUDENT_NAME} AS student_name, s.admission_no FROM quiz_attempts a JOIN students s ON s.id=a.student_id WHERE a.quiz_id=$1 ORDER BY a.score DESC`, [q.id]);
    res.json(q);
  } catch (e) { next(e); }
});
r.post('/quizzes', async (req, res, next) => {
  try {
    if (!isStaff(req.user) || !(await canComm(req.user, true))) return deny(res);
    const { title, description, course_id, subject_id, duration_min, published = true, questions = [] } = req.body;
    if (!title || !course_id || !Array.isArray(questions) || !questions.length) return res.status(400).json({ error: 'Title, class and at least one question required' });
    const qErr = checkQuestions(questions); if (qErr) return res.status(400).json({ error: qErr });
    const q = await tx(async (c) => {
      const qz = (await c.query('INSERT INTO quizzes (title, description, course_id, subject_id, duration_min, published, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *', [title, description || null, course_id, subject_id || null, duration_min || 15, published, req.user.id])).rows[0];
      for (const x of questions) await c.query('INSERT INTO quiz_questions (quiz_id, question, options, correct_index, marks) VALUES ($1,$2,$3,$4,$5)', [qz.id, x.question, JSON.stringify(x.options), x.correct_index, x.marks || 1]);
      return qz;
    });
    res.status(201).json(q);
  } catch (e) { next(e); }
});
r.put('/quizzes/:id', async (req, res, next) => {
  try {
    if (!isStaff(req.user) || !(await canComm(req.user, true))) return deny(res);
    const { title, description, course_id, subject_id, duration_min, published, questions } = req.body;
    if (Array.isArray(questions)) { const qErr = checkQuestions(questions); if (qErr) return res.status(400).json({ error: qErr }); }
    if (Array.isArray(questions) && (await one('SELECT 1 FROM quiz_attempts WHERE quiz_id=$1 LIMIT 1', [req.params.id]))) return res.status(400).json({ error: 'Students have already attempted this test; its questions cannot be changed. Create a new test instead.' });
    await tx(async (c) => {
      await c.query('UPDATE quizzes SET title=COALESCE($1,title), description=$2, course_id=COALESCE($3,course_id), subject_id=$4, duration_min=COALESCE($5,duration_min), published=COALESCE($6,published) WHERE id=$7',
        [title, description || null, course_id, subject_id || null, duration_min, published, req.params.id]);
      if (Array.isArray(questions)) {
        await c.query('DELETE FROM quiz_questions WHERE quiz_id=$1', [req.params.id]);
        for (const x of questions) await c.query('INSERT INTO quiz_questions (quiz_id, question, options, correct_index, marks) VALUES ($1,$2,$3,$4,$5)', [req.params.id, x.question, JSON.stringify(x.options), x.correct_index, x.marks || 1]);
      }
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});
r.delete('/quizzes/:id', async (req, res, next) => {
  try { if (!isStaff(req.user) || !(await canComm(req.user, true))) return deny(res); await query('DELETE FROM quizzes WHERE id=$1', [req.params.id]); res.json({ ok: true }); } catch (e) { next(e); }
});
r.post('/quizzes/:id/attempt', async (req, res, next) => {
  try {
    if (req.user.role !== 'student') return deny(res, 'Only students can attempt tests');
    const quiz = await one('SELECT * FROM quizzes WHERE id=$1', [req.params.id]);
    if (!quiz || !(await quizOpenFor(req, quiz))) return res.status(404).json({ error: 'Test not found' });
    const sid = await resolveStudentId(req);
    const qs = await many('SELECT * FROM quiz_questions WHERE quiz_id=$1 ORDER BY id', [req.params.id]);
    const answers = req.body.answers || [];
    let score = 0, total = 0;
    const review = qs.map((q, i) => { total += q.marks; const ok = +answers[i] === q.correct_index; if (ok) score += q.marks; return { question: q.question, options: q.options, your: answers[i] ?? null, correct: q.correct_index, ok }; });
    await one('INSERT INTO quiz_attempts (quiz_id, student_id, answers, score, total) VALUES ($1,$2,$3,$4,$5) RETURNING id', [req.params.id, sid, JSON.stringify(answers), score, total]);
    res.json({ score, total, review });
  } catch (e) { next(e); }
});

/* ---------- Virtual classroom ---------- */
r.get('/classrooms', async (req, res, next) => {
  try {
    let where = ''; const params = [];
    if (!isStaff(req.user)) {
      const sid = await resolveStudentId(req); const s = await one('SELECT course_id FROM students WHERE id=$1', [sid || 0]);
      params.push(s ? s.course_id : 0); where = 'WHERE cr.course_id=$1';
    }
    res.json(await many(`SELECT cr.*, c.name AS course_name, x.name AS subject_name, st.first_name || ' ' || COALESCE(st.last_name,'') AS teacher_name, st.user_id AS teacher_user_id,
      (SELECT COUNT(*) FROM classroom_messages m WHERE m.classroom_id=cr.id) AS messages FROM classrooms cr LEFT JOIN courses c ON c.id=cr.course_id LEFT JOIN subjects x ON x.id=cr.subject_id LEFT JOIN staff st ON st.id=cr.staff_id
      ${where} ORDER BY cr.is_live DESC, cr.schedule_day, cr.start_time`, params));
  } catch (e) { next(e); }
});
r.post('/classrooms', async (req, res, next) => {
  try {
    if (!isStaff(req.user) || !(await canComm(req.user, true))) return deny(res);
    const b = req.body;
    let staffId = b.staff_id; if (!staffId) { const st = await staffForUser(req.user.id); staffId = st && st.id; }
    res.status(201).json(await one(`INSERT INTO classrooms (name, course_id, subject_id, staff_id, schedule_day, start_time, end_time, meeting_link, topic, is_live) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [b.name, b.course_id, b.subject_id || null, staffId || null, b.schedule_day || null, b.start_time || null, b.end_time || null, b.meeting_link || null, b.topic || null, !!b.is_live]));
  } catch (e) { next(e); }
});
r.put('/classrooms/:id', async (req, res, next) => {
  try {
    if (!isStaff(req.user) || !(await canComm(req.user, true))) return deny(res);
    const f = ['name', 'course_id', 'subject_id', 'staff_id', 'schedule_day', 'start_time', 'end_time', 'meeting_link', 'topic', 'is_live'];
    const d = {}; for (const k of f) if (k in req.body) d[k] = req.body[k] === '' ? null : req.body[k];
    const keys = Object.keys(d);
    if (!keys.length) return res.status(400).json({ error: 'Nothing to change' });
    const row = await one(`UPDATE classrooms SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(',')} WHERE id=$${keys.length + 1} RETURNING *`, [...keys.map((k) => d[k]), req.params.id]);
    if (!row) return res.status(404).json({ error: 'Class not found' });
    res.json(row);
  } catch (e) { next(e); }
});
r.delete('/classrooms/:id', async (req, res, next) => {
  try { if (!isStaff(req.user) || !(await canComm(req.user, true))) return deny(res); await query('DELETE FROM classrooms WHERE id=$1', [req.params.id]); res.json({ ok: true }); } catch (e) { next(e); }
});
async function classroomAccess(req, id) {
  const cr = await one('SELECT * FROM classrooms WHERE id=$1', [id]);
  if (!cr) return null;
  if (isStaff(req.user)) return cr;
  const sid = await resolveStudentId(req); const s = await one('SELECT course_id FROM students WHERE id=$1', [sid || 0]);
  return s && s.course_id === cr.course_id ? cr : null;
}
r.get('/classrooms/:id/messages', async (req, res, next) => {
  try {
    const cr = await classroomAccess(req, req.params.id);
    if (!cr) return deny(res);
    const after = +req.query.after || 0;
    res.json(await many(`SELECT m.*, u.name AS user_name, u.role, t.name AS to_name FROM classroom_messages m JOIN users u ON u.id=m.user_id LEFT JOIN users t ON t.id=m.to_user
      WHERE m.classroom_id=$1 AND m.id > $3 AND (m.to_user IS NULL OR m.to_user=$2 OR m.user_id=$2) ORDER BY m.id`, [cr.id, req.user.id, after]));
  } catch (e) { next(e); }
});
r.post('/classrooms/:id/messages', async (req, res, next) => {
  try {
    const cr = await classroomAccess(req, req.params.id);
    if (!cr) return deny(res);
    if (!req.body.body || !String(req.body.body).trim()) return res.status(400).json({ error: 'Message required' });
    let to = req.body.to_user || null;
    if (to && !isStaff(req.user)) { const st = await one('SELECT user_id FROM staff WHERE id=$1', [cr.staff_id]); to = st ? st.user_id : null; } // students can privately message only the tutor
    res.status(201).json(await one('INSERT INTO classroom_messages (classroom_id, user_id, to_user, body) VALUES ($1,$2,$3,$4) RETURNING *', [cr.id, req.user.id, to, req.body.body]));
  } catch (e) { next(e); }
});
r.get('/classrooms/:id/participants', async (req, res, next) => {
  try {
    const cr = await classroomAccess(req, req.params.id);
    if (!cr) return deny(res);
    res.json(await many(`SELECT u.id, u.name, 'student' AS role FROM students s JOIN users u ON u.id=s.user_id WHERE s.course_id=$1 AND s.status='Active'
      UNION ALL SELECT u.id, u.name, 'teacher' FROM staff st JOIN users u ON u.id=st.user_id WHERE st.id=$2`, [cr.course_id, cr.staff_id || 0]));
  } catch (e) { next(e); }
});

/* ---------- Discussion forum (all roles) ---------- */
r.get('/forum', async (req, res, next) => {
  try {
    const params = []; const where = [];
    if (req.query.q) { params.push(`%${req.query.q}%`); where.push(`(t.title ILIKE $${params.length} OR t.body ILIKE $${params.length})`); }
    if (req.query.category) { params.push(req.query.category); where.push(`t.category=$${params.length}`); }
    res.json(await many(`SELECT t.*, u.name AS author, u.role AS author_role, (SELECT COUNT(*) FROM forum_replies r WHERE r.topic_id=t.id) AS replies,
      (SELECT MAX(created_at) FROM forum_replies r WHERE r.topic_id=t.id) AS last_reply FROM forum_topics t JOIN users u ON u.id=t.user_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY COALESCE((SELECT MAX(created_at) FROM forum_replies r WHERE r.topic_id=t.id), t.created_at) DESC`, params));
  } catch (e) { next(e); }
});
r.get('/forum/:id', async (req, res, next) => {
  try {
    const t = await one('SELECT t.*, u.name AS author, u.role AS author_role FROM forum_topics t JOIN users u ON u.id=t.user_id WHERE t.id=$1', [req.params.id]);
    if (!t) return res.status(404).json({ error: 'Topic not found' });
    t.replies = await many('SELECT r.*, u.name AS author, u.role AS author_role FROM forum_replies r JOIN users u ON u.id=r.user_id WHERE r.topic_id=$1 ORDER BY r.id', [t.id]);
    res.json(t);
  } catch (e) { next(e); }
});
r.post('/forum', async (req, res, next) => {
  try {
    const { title, body, category } = req.body;
    if (!title || !String(title).trim()) return res.status(400).json({ error: 'Title required' });
    res.status(201).json(await one('INSERT INTO forum_topics (user_id, title, body, category) VALUES ($1,$2,$3,$4) RETURNING *', [req.user.id, title, body || null, category || 'General']));
  } catch (e) { next(e); }
});
r.post('/forum/:id/replies', async (req, res, next) => {
  try {
    if (!req.body.body || !String(req.body.body).trim()) return res.status(400).json({ error: 'Reply required' });
    if (!(await one('SELECT 1 FROM forum_topics WHERE id=$1', [req.params.id]))) return res.status(404).json({ error: 'Topic not found' });
    const reply = await one('INSERT INTO forum_replies (topic_id, user_id, body) VALUES ($1,$2,$3) RETURNING *', [req.params.id, req.user.id, req.body.body]);
    const t = await one('SELECT user_id, title FROM forum_topics WHERE id=$1', [req.params.id]);
    if (t && t.user_id !== req.user.id) await notify(t.user_id, 'New reply on your topic', t.title, '/communication/forum/' + req.params.id);
    res.status(201).json(reply);
  } catch (e) { next(e); }
});
r.put('/forum/:id/solved', async (req, res, next) => {
  try {
    const t = await one('SELECT * FROM forum_topics WHERE id=$1', [req.params.id]);
    if (!t || (t.user_id !== req.user.id && req.user.role !== 'admin')) return deny(res);
    res.json(await one('UPDATE forum_topics SET is_solved=NOT is_solved WHERE id=$1 RETURNING *', [t.id]));
  } catch (e) { next(e); }
});
r.delete('/forum/:id', async (req, res, next) => {
  try {
    const t = await one('SELECT * FROM forum_topics WHERE id=$1', [req.params.id]);
    if (!t || (t.user_id !== req.user.id && req.user.role !== 'admin')) return deny(res);
    await query('DELETE FROM forum_topics WHERE id=$1', [t.id]); res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------- Parent-teacher remarks ---------- */
r.get('/remarks', async (req, res, next) => {
  try {
    let where = ''; const params = [];
    if (!isStaff(req.user)) { const sid = await resolveStudentId(req); params.push(sid || 0); where = 'WHERE r.student_id=$1'; }
    else if (req.query.student_id) { params.push(req.query.student_id); where = 'WHERE r.student_id=$1'; }
    const rows = await many(`SELECT r.*, ${STUDENT_NAME} AS student_name, s.admission_no, c.name AS course_name, u.name AS teacher_name FROM remarks r JOIN students s ON s.id=r.student_id LEFT JOIN courses c ON c.id=s.course_id LEFT JOIN users u ON u.id=r.user_id ${where} ORDER BY r.id DESC LIMIT 300`, params);
    const ids = rows.map((x) => x.id);
    const comments = ids.length ? await many('SELECT rc.*, u.name AS author, u.role FROM remark_comments rc JOIN users u ON u.id=rc.user_id WHERE remark_id = ANY($1::int[]) ORDER BY rc.id', [ids]) : [];
    rows.forEach((x) => { x.comments = comments.filter((c) => c.remark_id === x.id); });
    res.json(rows);
  } catch (e) { next(e); }
});
r.post('/remarks', async (req, res, next) => {
  try {
    if (!isStaff(req.user)) return deny(res, 'Only teachers can post remarks');
    const { student_id, remark_type, title, body } = req.body;
    if (!student_id || !body || !String(body).trim()) return res.status(400).json({ error: 'Student and remark are required' });
    if (remark_type && !['Remark', 'Suggestion', 'Appreciation', 'Warning'].includes(remark_type)) return res.status(400).json({ error: 'Invalid remark type' });
    if (!(await one('SELECT 1 FROM students WHERE id=$1', [student_id]))) return res.status(404).json({ error: 'Student not found' });
    const rm = await one('INSERT INTO remarks (student_id, user_id, remark_type, title, body) VALUES ($1,$2,$3,$4,$5) RETURNING *', [student_id, req.user.id, remark_type || 'Remark', title || null, body]);
    const parents = await many('SELECT parent_user_id FROM parent_students WHERE student_id=$1', [student_id]);
    for (const p of parents) await notify(p.parent_user_id, `New ${remark_type || 'remark'} from teacher`, title || body.slice(0, 80), '/communication/remarks');
    res.status(201).json(rm);
  } catch (e) { next(e); }
});
r.post('/remarks/:id/comments', async (req, res, next) => {
  try {
    const rm = await one('SELECT * FROM remarks WHERE id=$1', [req.params.id]);
    if (!rm) return res.status(404).json({ error: 'Not found' });
    if (!isStaff(req.user)) { const sid = await resolveStudentId(req); if (sid !== rm.student_id) return deny(res); }
    if (!req.body.body || !String(req.body.body).trim()) return res.status(400).json({ error: 'Reply required' });
    const c = await one('INSERT INTO remark_comments (remark_id, user_id, body) VALUES ($1,$2,$3) RETURNING *', [rm.id, req.user.id, req.body.body]);
    if (rm.user_id !== req.user.id) await notify(rm.user_id, 'Reply on your remark', req.body.body.slice(0, 80), '/communication/remarks');
    res.status(201).json(c);
  } catch (e) { next(e); }
});

/* ---------- Notices feed ---------- */
r.get('/notices/feed', async (req, res, next) => {
  try {
    const aud = { student: 'Students', parent: 'Parents', teacher: 'Staff', accountant: 'Staff', librarian: 'Staff' }[req.user.role];
    res.json(await many(`SELECT n.*, u.name AS author FROM notices n LEFT JOIN users u ON u.id=n.created_by WHERE n.audience='All' OR n.audience=$1 OR $2 ORDER BY n.id DESC LIMIT 20`, [aud || 'All', req.user.role === 'admin']));
  } catch (e) { next(e); }
});

module.exports = r;
