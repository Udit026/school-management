// System management: users & roles, permissions, settings, backups
const express = require('express');
const bcrypt = require('bcryptjs');
const { one, many, query, tx } = require('../db');
const { perm, clearPermCache } = require('../auth');
const { MODULES, ROLES } = require('../permissions');
const { createBackup, restoreBackup, backupKey } = require('../backup');
const { storage } = require('../storage');
const { randomPassword, bad, assertAcademicYear, parseWeeklyOff, money } = require('../services');

const r = express.Router();
const view = perm('system');
const edit = perm('system', true);
// some actions can give someone more power than the person doing them has: only a real administrator may do those
const adminOnly = (req, res, next) => (req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Only an administrator can do this' }));
const USERNAME_RE = /^[a-z0-9._@-]{3,80}$/;
const SETTINGS = {
  current_academic_year: (v) => { assertAcademicYear(v, 'Current academic year'); if (!v) throw bad('Current academic year is required'); return v; },
  auto_backup: (v) => { if (!['hourly', 'daily', 'weekly', 'off'].includes(v)) throw bad('Backup frequency must be hourly, daily, weekly or off'); return v; },
  sms_on_attendance: (v) => String(v === true || v === 'true'),
  admission_prefix: (v) => { v = String(v || '').trim().toUpperCase(); if (!/^[A-Z][A-Z0-9/-]{0,11}$/.test(v)) throw bad('Admission number prefix: 1-12 letters / digits, starting with a letter (e.g. DPS)'); return v; },
  // days the school is closed every week: 1 = Monday ... 7 = Sunday (e.g. "7" or "6,7")
  weekly_off: (v) => { const list = parseWeeklyOff(Array.isArray(v) ? v.join(',') : v); if (list.length > 3) throw bad('At most 3 weekly off days'); return list.join(','); },
  restrict_teachers: (v) => String(v === true || v === 'true'),
  pass_percent: (v) => { const n = Number(v); if (!(n >= 0 && n <= 100)) throw bad('Pass percentage must be between 0 and 100'); return String(n); },
  report_show_rank: (v) => String(v === true || v === 'true'),
  late_fee_enabled: (v) => String(v === true || v === 'true'),
  late_fee_mode: (v) => { if (!['Fixed', 'Per Day', 'Per Month'].includes(v)) throw bad('Late fee type must be Fixed, Per Day or Per Month'); return v; },
  late_fee_amount: (v) => String(money(v, 'Late fee amount')),
  late_fee_grace_days: (v) => { const n = Number(v || 0); if (!(Number.isInteger(n) && n >= 0 && n <= 90)) throw bad('Grace days must be a whole number from 0 to 90'); return String(n); },
  late_fee_max: (v) => String(money(v, 'Maximum late fee')),
  // automation (all off until the school switches them on)
  auto_invoices: (v) => String(v === true || v === 'true'),
  auto_invoice_day: (v) => dayOfMonth(v, 'Invoice day'),
  auto_invoice_due_days: (v) => { const n = Number(v); if (!(Number.isInteger(n) && n >= 0 && n <= 60)) throw bad('Due after (days) must be a whole number from 0 to 60'); return String(n); },
  auto_payroll: (v) => String(v === true || v === 'true'),
  auto_payroll_day: (v) => dayOfMonth(v, 'Payroll day'),
  auto_substitute: (v) => String(v === true || v === 'true'),
  daily_summary: (v) => String(v === true || v === 'true'),
  daily_summary_hour: (v) => { const n = Number(v); if (!(Number.isInteger(n) && n >= 12 && n <= 22)) throw bad('Summary time must be a whole hour from 12 to 22'); return String(n); },
  online_admission: (v) => String(v === true || v === 'true'),
};
function dayOfMonth(v, label) { const n = Number(v); if (!(Number.isInteger(n) && n >= 1 && n <= 28)) throw bad(`${label} must be a date from 1 to 28`); return String(n); }
// values shown when a school has not saved a setting yet
const SETTING_DEFAULTS = { weekly_off: '7', restrict_teachers: 'true', pass_percent: '33', report_show_rank: 'true', late_fee_enabled: 'false', late_fee_mode: 'Fixed', late_fee_amount: '0', late_fee_grace_days: '0', late_fee_max: '0', sms_on_attendance: 'true', auto_backup: 'daily',
  auto_invoices: 'false', auto_invoice_day: '1', auto_invoice_due_days: '10', auto_payroll: 'false', auto_payroll_day: '1', auto_substitute: 'false', daily_summary: 'false', daily_summary_hour: '18', online_admission: 'false' };
// when the automatic jobs last ran (written by automation.js, shown in Settings)
const AUTOMATION_MARKERS = ['auto_invoice_last', 'auto_payroll_last', 'daily_summary_last'];
async function linkedChildrenOk(ids) {
  if (!ids.length) return;
  const n = (await one('SELECT COUNT(*)::int AS n FROM students WHERE id = ANY($1::int[])', [ids.map(Number)])).n;
  if (n !== new Set(ids.map(Number)).size) throw bad('One of the selected children was not found');
}

r.get('/users', view, async (req, res, next) => {
  try {
    const params = []; const where = [];
    if (req.query.role) { params.push(req.query.role); where.push(`u.role=$${params.length}`); }
    if (req.query.q) { params.push(`%${req.query.q}%`); where.push(`(u.name ILIKE $${params.length} OR u.username ILIKE $${params.length} OR u.email ILIKE $${params.length})`); }
    res.json(await many(`SELECT u.id, u.name, u.username, u.email, u.phone, u.role, u.is_active, u.last_login, u.created_at FROM users u ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.role, u.name LIMIT 1000`, params));
  } catch (e) { next(e); }
});
r.post('/users', edit, async (req, res, next) => {
  try {
    const { name, username, email, phone, role, password, student_ids } = req.body;
    if (!name || !username || !role) return res.status(400).json({ error: 'Name, username and role are required' });
    if (!ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
    if (role === 'admin' && req.user.role !== 'admin') return res.status(403).json({ error: 'Only an administrator can create administrator accounts' });
    if (role === 'student') return res.status(400).json({ error: 'Student logins are created from the admission form (Students → New Admission)' });
    if (!USERNAME_RE.test(String(username).trim().toLowerCase())) return res.status(400).json({ error: 'Username must be 3+ characters: letters, digits, . _ - @' });
    const pwd = password || randomPassword();
    if (String(pwd).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    if (role === 'parent' && Array.isArray(student_ids)) await linkedChildrenOk(student_ids);
    const u = await tx(async (c) => {
      if ((await c.query('SELECT 1 FROM users WHERE LOWER(username)=LOWER($1)', [username.trim()])).rowCount) throw bad('Username already exists');
      const user = (await c.query('INSERT INTO users (name, username, email, phone, role, password_hash) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name, username, role', [name, username.trim().toLowerCase(), email || null, phone || null, role, bcrypt.hashSync(pwd, 8)])).rows[0];
      if (role === 'parent' && Array.isArray(student_ids)) for (const sid of student_ids) await c.query('INSERT INTO parent_students VALUES ($1,$2) ON CONFLICT DO NOTHING', [user.id, sid]);
      return user;
    });
    res.status(201).json({ ...u, password: pwd });
  } catch (e) {
    if (e.code === '23505') return res.status(400).json({ error: 'Username already exists' });
    next(e);
  }
});
r.put('/users/:id', edit, async (req, res, next) => {
  try {
    const { name, email, phone, role, is_active, student_ids } = req.body;
    if (+req.params.id === req.user.id && (is_active === false || (role && role !== req.user.role))) return res.status(400).json({ error: 'You cannot disable or change the role of your own account' });
    const target = await one('SELECT u.*, (SELECT id FROM students WHERE user_id=u.id LIMIT 1) AS student_id FROM users u WHERE u.id=$1', [req.params.id]);
    if (!target) return res.status(404).json({ error: 'User not found' });
    if (role && !ROLES.includes(role)) return res.status(400).json({ error: 'Invalid role' });
    if ((target.role === 'admin' || role === 'admin') && req.user.role !== 'admin') return res.status(403).json({ error: 'Only an administrator can change administrator accounts' });
    // a student login belongs to its admission record; parents/staff logins cannot become student logins
    if (role && role !== target.role && (target.role === 'student' || role === 'student')) return res.status(400).json({ error: 'The role of a student login cannot be changed, and other logins cannot become student logins' });
    if (target.role === 'admin' && (is_active === false || (role && role !== 'admin'))) {
      const admins = (await one(`SELECT COUNT(*)::int AS n FROM users WHERE role='admin' AND is_active AND id<>$1`, [target.id])).n;
      if (!admins) return res.status(400).json({ error: 'This is the last active administrator; it cannot be disabled or demoted' });
    }
    if (Array.isArray(student_ids)) await linkedChildrenOk(student_ids);
    // only the fields that were sent are changed (activating a user must not wipe their email / phone)
    const d = {};
    if (name != null && String(name).trim()) d.name = String(name).trim();
    if ('email' in req.body) d.email = email || null;
    if ('phone' in req.body) d.phone = phone || null;
    if (role) d.role = role;
    if (typeof is_active === 'boolean') d.is_active = is_active;
    const u = await tx(async (c) => {
      const keys = Object.keys(d);
      const row = keys.length ? (await c.query(`UPDATE users SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(',')} WHERE id=$${keys.length + 1} RETURNING id, name, username, role, is_active`, [...keys.map((k) => d[k]), target.id])).rows[0] : target;
      if (Array.isArray(student_ids) && (role || target.role) === 'parent') {
        await c.query('DELETE FROM parent_students WHERE parent_user_id=$1', [target.id]);
        for (const sid of student_ids) await c.query('INSERT INTO parent_students VALUES ($1,$2) ON CONFLICT DO NOTHING', [target.id, sid]);
      }
      return { id: row.id, name: row.name, username: row.username, role: row.role, is_active: row.is_active };
    });
    res.json(u);
  } catch (e) { next(e); }
});
r.get('/users/:id/children', view, async (req, res, next) => {
  try { res.json(await many('SELECT student_id FROM parent_students WHERE parent_user_id=$1', [req.params.id])); } catch (e) { next(e); }
});
r.post('/users/:id/reset-password', edit, async (req, res, next) => {
  try {
    const pwd = req.body.password || randomPassword();
    if (String(pwd).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    const t = await one('SELECT role FROM users WHERE id=$1', [req.params.id]);
    if (!t) return res.status(404).json({ error: 'User not found' });
    if (t.role === 'admin' && req.user.role !== 'admin') return res.status(403).json({ error: 'Only an administrator can reset an administrator password' });
    const u = await one('UPDATE users SET password_hash=$1 WHERE id=$2 RETURNING username', [bcrypt.hashSync(pwd, 8), req.params.id]);
    res.json({ username: u.username, password: pwd });
  } catch (e) { next(e); }
});
r.delete('/users/:id', edit, async (req, res, next) => {
  try {
    if (+req.params.id === req.user.id) return res.status(400).json({ error: 'You cannot delete your own account' });
    const t = await one('SELECT role FROM users WHERE id=$1', [req.params.id]);
    if (!t) return res.status(404).json({ error: 'User not found' });
    if (t.role === 'admin') {
      if (req.user.role !== 'admin') return res.status(403).json({ error: 'Only an administrator can disable an administrator' });
      if (!(await one(`SELECT COUNT(*)::int AS n FROM users WHERE role='admin' AND is_active AND id<>$1`, [req.params.id])).n) return res.status(400).json({ error: 'This is the last active administrator' });
    }
    await query('UPDATE users SET is_active=FALSE WHERE id=$1', [req.params.id]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

r.get('/permissions', view, async (req, res, next) => {
  try {
    // only the modules this school has
    const { moduleOn } = require('../modules');
    res.json({ modules: MODULES.filter((m) => moduleOn(m.key, req.school.modules)), roles: ROLES, rows: await many('SELECT * FROM role_permissions ORDER BY role, module') });
  } catch (e) { next(e); }
});
r.put('/permissions', edit, adminOnly, async (req, res, next) => {
  try {
    const rows = req.body.rows || [];
    if (!Array.isArray(rows) || !rows.every((p) => p && typeof p === 'object')) return res.status(400).json({ error: 'Permissions are not valid' });
    const moduleKeys = MODULES.map((m) => m.key);
    for (const p of rows) if (!ROLES.includes(p.role) || !moduleKeys.includes(p.module)) return res.status(400).json({ error: `Unknown role or module: ${p.role} / ${p.module}` });
    await tx(async (c) => {
      for (const p of rows) {
        if (p.role === 'admin') continue; // admin always full access
        await c.query(`INSERT INTO role_permissions (role, module, can_view, can_edit) VALUES ($1,$2,$3,$4) ON CONFLICT (role, module) DO UPDATE SET can_view=EXCLUDED.can_view, can_edit=EXCLUDED.can_edit`,
          [p.role, p.module, !!p.can_view || !!p.can_edit, !!p.can_edit]);
      }
    });
    clearPermCache();
    res.json({ ok: true });
  } catch (e) { next(e); }
});

r.get('/settings', view, async (req, res, next) => {
  try {
    const rows = await many('SELECT * FROM settings');
    res.json({ ...SETTING_DEFAULTS, ...Object.fromEntries(rows.filter((x) => x.key in SETTINGS).map((x) => [x.key, x.value])),
      automation_status: Object.fromEntries(rows.filter((x) => AUTOMATION_MARKERS.includes(x.key)).map((x) => [x.key, x.value])) });
  } catch (e) { next(e); }
});
r.put('/settings', edit, async (req, res, next) => {
  try {
    const entries = Object.entries(req.body || {}).filter(([k]) => k in SETTINGS); // only known settings; internal keys (schema_version) are never written here
    if (!entries.length) return res.status(400).json({ error: 'Nothing to save' });
    const clean = entries.map(([k, v]) => [k, SETTINGS[k](v)]);
    for (const [k, v] of clean) await query('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, String(v)]);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

r.get('/backups', view, async (req, res, next) => {
  try { res.json(await many('SELECT * FROM backups ORDER BY id DESC')); } catch (e) { next(e); }
});
r.post('/backups', edit, async (req, res, next) => {
  try { res.status(201).json(await createBackup('manual')); } catch (e) { next(e); }
});
r.get('/backups/:id/download', view, async (req, res, next) => {
  try {
    const b = await one('SELECT * FROM backups WHERE id=$1', [req.params.id]);
    if (!b) return res.status(404).json({ error: 'Not found' });
    const key = backupKey(b.filename);
    // cloud storage: hand out a short-lived direct link (big files never pass through the server)
    const url = await storage.signedUrl(key, 300, b.filename);
    if (url) return res.json({ url, filename: b.filename });
    const buf = await storage.get(key);
    if (!buf) return res.status(404).json({ error: 'Backup file is missing' });
    res.attachment(b.filename).type('application/gzip').send(buf);
  } catch (e) { next(e); }
});
r.post('/backups/:id/restore', edit, adminOnly, async (req, res, next) => {
  try {
    const b = await one('SELECT * FROM backups WHERE id=$1', [req.params.id]);
    if (!b) return res.status(404).json({ error: 'Not found' });
    await restoreBackup(b.filename);
    clearPermCache();
    res.json({ ok: true });
  } catch (e) { next(e); }
});
r.delete('/backups/:id', edit, adminOnly, async (req, res, next) => {
  try {
    const b = await one('DELETE FROM backups WHERE id=$1 RETURNING *', [req.params.id]);
    if (b) { try { await storage.remove([backupKey(b.filename)]); } catch (e) { console.error('[backup] could not delete file:', e.message); } }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// run the automatic jobs of this school now (they still run only once per month / day, and only those switched on)
r.post('/automation/run', edit, adminOnly, async (req, res, next) => {
  try { res.json(await require('../automation').tickSchool()); } catch (e) { next(e); }
});

// Audit log: who changed what (administrators only)
r.get('/audit', view, adminOnly, async (req, res, next) => {
  try {
    const params = []; const where = [];
    const add = (cond, v) => { params.push(v); where.push(cond.replaceAll('?', '$' + params.length)); };
    const { isISODate } = require('../services');
    if (req.query.from && !isISODate(req.query.from)) return res.status(400).json({ error: '"From" date is not valid' });
    if (req.query.to && !isISODate(req.query.to)) return res.status(400).json({ error: '"To" date is not valid' });
    if (req.query.user_id && !/^\d+$/.test(String(req.query.user_id))) return res.status(400).json({ error: 'User is not valid' });
    if (req.query.from) add('at >= ?::date', req.query.from);
    if (req.query.to) add('at < (?::date + 1)', req.query.to);
    if (req.query.user_id) add('user_id = ?', +req.query.user_id);
    if (req.query.entity) add('entity = ?', req.query.entity);
    if (req.query.entity_id) add('entity_id = ?', String(req.query.entity_id));
    if (req.query.q) add('(action ILIKE ? OR user_name ILIKE ? OR path ILIKE ? OR details::text ILIKE ?)', `%${req.query.q}%`);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const rows = await many(`SELECT *, COUNT(*) OVER() AS __total FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params);
    const total = rows.length ? +rows[0].__total : 0;
    rows.forEach((x) => delete x.__total);
    res.json({ rows, total, entities: (await many('SELECT DISTINCT entity FROM audit_log WHERE entity IS NOT NULL ORDER BY 1')).map((x) => x.entity) });
  } catch (e) { next(e); }
});

r.get('/stats', view, async (req, res, next) => {
  try {
    res.json({
      byRole: await many('SELECT role, COUNT(*) AS total, COUNT(*) FILTER (WHERE is_active) AS active FROM users GROUP BY role ORDER BY role'),
      db: await one(`SELECT pg_size_pretty(COALESCE(SUM(pg_total_relation_size(c.oid)),0)::bigint) AS size FROM pg_class c WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind='r'`),
      recentLogins: await many('SELECT name, username, role, last_login FROM users WHERE last_login IS NOT NULL ORDER BY last_login DESC LIMIT 10'),
    });
  } catch (e) { next(e); }
});

module.exports = r;
// the same checks are used where another module saves its own part of the settings (fees: late fee, exams: grading)
module.exports.SETTINGS = SETTINGS;
module.exports.SETTING_DEFAULTS = SETTING_DEFAULTS;
module.exports.saveSettings = async (body, keys) => {
  const entries = Object.entries(body || {}).filter(([k]) => keys.includes(k) && k in SETTINGS);
  if (!entries.length) throw bad('Nothing to save');
  const clean = entries.map(([k, v]) => [k, SETTINGS[k](v)]);
  for (const [k, v] of clean) await query('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, String(v)]);
};
module.exports.readSettings = async (keys) => {
  const rows = await many('SELECT key, value FROM settings WHERE key = ANY($1::text[])', [keys]);
  return Object.fromEntries(keys.map((k) => [k, (rows.find((r) => r.key === k) || {}).value ?? SETTING_DEFAULTS[k] ?? '']));
};
