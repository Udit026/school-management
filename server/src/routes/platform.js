// Super Admin (platform owner) API: manage all schools. Not tied to any school.
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pone, pmany, pquery, qi } = require('../db');
const { signPlatform, sign, PLATFORM_SECRET } = require('../auth');
const { provisionSchool, dropSchool, schoolStats } = require('../platform');
const { clearSchoolCache } = require('../tenant');
const { randomPassword } = require('../services');
const { loginKey, tooMany, addFail, clearFails } = require('../throttle');

const r = express.Router();
const bad = (res, msg, status = 400) => res.status(status).json({ error: msg });

r.post('/login', async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) return bad(res, 'Username and password are required');
    const key = loginKey('super', username, req);
    if (await tooMany(key)) return bad(res, 'Too many wrong attempts. Please wait 15 minutes and try again.', 429);
    const sa = await pone('SELECT * FROM platform.super_admins WHERE LOWER(username)=LOWER($1)', [String(username).trim()]);
    if (!sa || !bcrypt.compareSync(String(password), sa.password_hash)) { await addFail(key); return bad(res, 'Invalid username or password', 401); }
    await clearFails(key);
    await pquery('UPDATE platform.super_admins SET last_login=NOW() WHERE id=$1', [sa.id]);
    res.json({ token: signPlatform(sa), name: sa.name || sa.username });
  } catch (e) { next(e); }
});

// everything below needs a super admin token
r.use(async (req, res, next) => {
  try {
    const h = req.headers.authorization || '';
    if (!h.startsWith('Bearer ')) return bad(res, 'Super admin login required', 401);
    const p = jwt.verify(h.slice(7), PLATFORM_SECRET);
    if (!p.sa) return bad(res, 'Super admin login required', 401);
    const sa = await pone('SELECT id, username, name FROM platform.super_admins WHERE id=$1', [p.id]);
    if (!sa) return bad(res, 'Super admin login required', 401);
    req.sa = sa;
    next();
  } catch (e) { return bad(res, 'Session expired, please login again', 401); }
});

r.get('/me', (req, res) => res.json(req.sa));

r.put('/password', async (req, res, next) => {
  try {
    const { current_password, new_password } = req.body || {};
    if (!new_password || new_password.length < 8) return bad(res, 'New password must be at least 8 characters');
    const sa = await pone('SELECT * FROM platform.super_admins WHERE id=$1', [req.sa.id]);
    if (!bcrypt.compareSync(current_password || '', sa.password_hash)) return bad(res, 'Current password is incorrect');
    await pquery('UPDATE platform.super_admins SET password_hash=$1 WHERE id=$2', [bcrypt.hashSync(new_password, 10), sa.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

const withState = (s) => ({ ...s, expired: !!(s.expires_at && new Date(s.expires_at + 'T23:59:59') < new Date()) });

r.get('/schools', async (req, res, next) => {
  try {
    const q = req.query.q ? `%${req.query.q}%` : null;
    const rows = await pmany(`SELECT * FROM platform.schools ${q ? 'WHERE name ILIKE $1 OR code ILIKE $1' : ''} ORDER BY id DESC`, q ? [q] : []);
    const out = [];
    for (const s of rows) out.push({ ...withState(s), stats: await schoolStats(s) });
    res.json(out);
  } catch (e) { next(e); }
});

r.get('/overview', async (req, res, next) => {
  try {
    const rows = await pmany('SELECT * FROM platform.schools');
    let students = 0, staff = 0;
    for (const s of rows) { const st = await schoolStats(s); students += +st.students || 0; staff += +st.staff || 0; }
    const soon = rows.filter((s) => s.expires_at && new Date(s.expires_at) < new Date(Date.now() + 30 * 864e5) && new Date(s.expires_at + 'T23:59:59') >= new Date()).length;
    res.json({ schools: rows.length, active: rows.filter((s) => s.status === 'active').length, suspended: rows.filter((s) => s.status !== 'active').length, expiring_30d: soon, students, staff });
  } catch (e) { next(e); }
});

r.post('/schools', async (req, res, next) => {
  try {
    const b = { ...req.body };
    if (!b.admin_password) b.admin_password = randomPassword(10);
    // copy classes, sections, subjects, fees ... from another school (only into a new school without demo data)
    let source = null;
    if (b.copy_from) {
      if (b.demo_data) return bad(res, 'Choose either demo data or "copy the structure of another school", not both');
      source = await pone('SELECT * FROM platform.schools WHERE id=$1', [b.copy_from]);
      if (!source) return bad(res, 'The school to copy from was not found');
    }
    const school = await provisionSchool(b);
    let copied = null;
    if (source) {
      try { copied = await require('../platform').copyStructure(source.schema_name, school.schema_name); }
      catch (e) { copied = { error: `The school was made, but its structure could not be copied: ${e.message}` }; }
    }
    res.status(201).json({ school: withState(school), admin: { username: school.admin_username, password: b.admin_password }, copied });
  } catch (e) { next(e); }
});

const getSchool = async (id) => pone('SELECT * FROM platform.schools WHERE id=$1', [id]);

r.get('/schools/:id', async (req, res, next) => {
  try {
    const s = await getSchool(req.params.id);
    if (!s) return bad(res, 'School not found', 404);
    res.json({ ...withState(s), stats: await schoolStats(s) });
  } catch (e) { next(e); }
});

r.put('/schools/:id', async (req, res, next) => {
  try {
    const s = await getSchool(req.params.id);
    if (!s) return bad(res, 'School not found', 404);
    const b = req.body || {};
    const mods = 'modules' in b ? require('../modules').normalizeModules(b.modules) : undefined; // checked before anything is saved
    const dom = b.custom_domain ? String(b.custom_domain).trim().toLowerCase() : null;
    if (dom && (await pone('SELECT 1 FROM platform.schools WHERE custom_domain=$1 AND id<>$2', [dom, s.id]))) return bad(res, 'This domain is already used by another school');
    const u = await pone(`UPDATE platform.schools SET name=COALESCE($1,name), plan=$2, max_students=$3, expires_at=$4, custom_domain=$5, contact_name=$6, contact_email=$7, contact_phone=$8, notes=$9 WHERE id=$10 RETURNING *`,
      [b.name ? String(b.name).trim() : null, b.plan || null, b.max_students ? +b.max_students : null, b.expires_at || null, dom, b.contact_name || null, b.contact_email || null, b.contact_phone || null, b.notes || null, s.id]);
    if (b.name) await pquery(`UPDATE ${qi(s.schema_name)}.school_info SET name=$1 WHERE id=1`, [String(b.name).trim()]).catch(() => {});
    // modules change only when they are sent
    let row = u;
    if (mods !== undefined) row = await pone('UPDATE platform.schools SET modules=$1 WHERE id=$2 RETURNING *', [mods, s.id]);
    clearSchoolCache();
    res.json(withState(row));
  } catch (e) { next(e); }
});

// the modules a school can be given, and ready-made sets
r.get('/modules', (req, res) => {
  const { CORE, NEEDS, PACKS } = require('../modules');
  res.json({ modules: require('../permissions').MODULES, core: CORE, needs: NEEDS, packs: PACKS });
});

r.post('/schools/:id/status', async (req, res, next) => {
  try {
    const status = req.body && req.body.status;
    if (!['active', 'suspended'].includes(status)) return bad(res, 'Status must be active or suspended');
    const u = await pone('UPDATE platform.schools SET status=$1 WHERE id=$2 RETURNING *', [status, req.params.id]);
    if (!u) return bad(res, 'School not found', 404);
    clearSchoolCache();
    res.json(withState(u));
  } catch (e) { next(e); }
});

r.post('/schools/:id/reset-admin', async (req, res, next) => {
  try {
    const s = await getSchool(req.params.id);
    if (!s) return bad(res, 'School not found', 404);
    const pwd = (req.body && req.body.password) || randomPassword(10);
    if (pwd.length < 6) return bad(res, 'Password must be at least 6 characters');
    const sch = qi(s.schema_name);
    let u = await pone(`UPDATE ${sch}.users SET password_hash=$1, is_active=TRUE WHERE username=$2 RETURNING username`, [bcrypt.hashSync(pwd, 8), s.admin_username]);
    if (!u) u = await pone(`UPDATE ${sch}.users SET password_hash=$1, is_active=TRUE WHERE id=(SELECT MIN(id) FROM ${sch}.users WHERE role='admin') RETURNING username`, [bcrypt.hashSync(pwd, 8)]);
    if (!u) return bad(res, 'No admin user found in this school');
    res.json({ username: u.username, password: pwd });
  } catch (e) { next(e); }
});

// support: get a login token for the school's admin
r.post('/schools/:id/impersonate', async (req, res, next) => {
  try {
    const s = await getSchool(req.params.id);
    if (!s) return bad(res, 'School not found', 404);
    const sch = qi(s.schema_name);
    const admin = await pone(`SELECT id, name, role FROM ${sch}.users WHERE role='admin' AND is_active ORDER BY (username=$1) DESC, id LIMIT 1`, [s.admin_username]);
    if (!admin) return bad(res, 'No active admin user in this school');
    res.json({ token: sign(admin, s.code), code: s.code });
  } catch (e) { next(e); }
});

r.delete('/schools/:id', async (req, res, next) => {
  try {
    const s = await getSchool(req.params.id);
    if (!s) return bad(res, 'School not found', 404);
    if (!req.body || req.body.confirm_code !== s.code) return bad(res, 'Type the school code to confirm deletion');
    await dropSchool(s);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = r;
