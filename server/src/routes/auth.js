const express = require('express');
const bcrypt = require('bcryptjs');
const { one, many, query } = require('../db');
const { sign, authRequired, getPermMap } = require('../auth');
const { MODULES, ROLES } = require('../permissions');
const { currentAcademicYear } = require('../services');

const r = express.Router();

const { loginKey, tooMany, addFail, clearFails } = require('../throttle');

r.post('/login', async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return res.status(400).json({ error: 'Username and password are required' });
    const key = loginKey('school:' + req.school.code, username, req);
    if (await tooMany(key)) return res.status(429).json({ error: 'Too many wrong attempts. Please wait 15 minutes and try again.' });
    // username first; email only when exactly one account uses it (parents often share one email)
    let u = await one('SELECT * FROM users WHERE LOWER(username)=LOWER($1)', [String(username).trim()]);
    if (!u) {
      const byMail = await many('SELECT * FROM users WHERE LOWER(email)=LOWER($1) LIMIT 2', [String(username).trim()]);
      if (byMail.length === 1) u = byMail[0];
    }
    if (!u || !bcrypt.compareSync(String(password), u.password_hash)) { await addFail(key); return res.status(401).json({ error: 'Invalid username or password' }); }
    await clearFails(key);
    if (!u.is_active || !ROLES.includes(u.role)) return res.status(403).json({ error: 'Your account is disabled. Contact admin.' });
    await query('UPDATE users SET last_login=NOW() WHERE id=$1', [u.id]);
    res.json({ token: sign(u) });
  } catch (e) { next(e); }
});

r.get('/me', authRequired, async (req, res, next) => {
  try {
    const u = req.user;
    const map = await getPermMap();
    const permissions = {};
    const { moduleOn, enabledModules } = require('../modules');
    for (const m of MODULES) {
      if (!moduleOn(m.key, req.school.modules)) permissions[m.key] = { view: false, edit: false };
      else if (u.role === 'admin') permissions[m.key] = { view: true, edit: true };
      else permissions[m.key] = (map[u.role] && map[u.role][m.key]) || { view: false, edit: false };
    }
    let student = null, staff = null, children = [];
    if (u.role === 'student') student = await one(`SELECT s.id, s.admission_no, s.first_name, s.last_name, s.course_id, s.section, s.photo_url, c.name AS course_name FROM students s LEFT JOIN courses c ON c.id=s.course_id WHERE s.user_id=$1`, [u.id]);
    if (u.role === 'parent') children = await many(`SELECT s.id, s.admission_no, s.first_name, s.last_name, s.course_id, s.section, s.photo_url, c.name AS course_name FROM parent_students p JOIN students s ON s.id=p.student_id LEFT JOIN courses c ON c.id=s.course_id WHERE p.parent_user_id=$1`, [u.id]);
    if (['teacher', 'accountant', 'librarian', 'admin'].includes(u.role)) staff = await one('SELECT id, staff_no, first_name, last_name, designation, department FROM staff WHERE user_id=$1', [u.id]);
    const unread = await one('SELECT COUNT(*) AS n FROM notifications WHERE user_id=$1 AND NOT is_read', [u.id]);
    const unreadMsg = await one('SELECT COUNT(*) AS n FROM messages WHERE to_user=$1 AND NOT is_read', [u.id]);
    res.json({ school: { code: req.school.code, name: req.school.name, academic_year: await currentAcademicYear(), modules: enabledModules(req.school.modules), full: !req.school.modules }, user: u, permissions, student, staff, children, unread: unread.n, unread_messages: unreadMsg.n });
  } catch (e) { next(e); }
});

r.put('/password', authRequired, async (req, res, next) => {
  try {
    const { current_password, new_password } = req.body;
    if (!new_password || String(new_password).length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
    if (new_password === current_password) return res.status(400).json({ error: 'New password must be different from the current one' });
    const u = await one('SELECT * FROM users WHERE id=$1', [req.user.id]);
    if (!bcrypt.compareSync(current_password || '', u.password_hash)) return res.status(400).json({ error: 'Current password is incorrect' });
    await query('UPDATE users SET password_hash=$1 WHERE id=$2', [bcrypt.hashSync(new_password, 10), u.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

r.put('/profile', authRequired, async (req, res, next) => {
  try {
    const { name, email, phone } = req.body;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Email address is not valid' });
    const u = await one('UPDATE users SET name=COALESCE($1,name), email=$2, phone=$3 WHERE id=$4 RETURNING id,name,email,phone', [(name && String(name).trim()) || null, email || null, phone || null, req.user.id]);
    res.json(u);
  } catch (e) { next(e); }
});

r.get('/notifications', authRequired, async (req, res, next) => {
  try { res.json(await many('SELECT * FROM notifications WHERE user_id=$1 ORDER BY id DESC LIMIT 30', [req.user.id])); } catch (e) { next(e); }
});
r.post('/notifications/read', authRequired, async (req, res, next) => {
  try { await query('UPDATE notifications SET is_read=TRUE WHERE user_id=$1', [req.user.id]); res.json({ ok: true }); } catch (e) { next(e); }
});

module.exports = r;
