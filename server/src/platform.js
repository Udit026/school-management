// Platform layer: the list of schools (tenants), super admins, and provisioning of new schools.
// Every school gets its own PostgreSQL schema (s_<code>) inside the same database.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { raw, pone, pmany, qi, runInSchool } = require('./db');
const { clearSchoolCache, RESERVED } = require('./tenant');

const SCHEMA_SQL = () => fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

async function createPlatformTables(c) {
  await c.query(`
    CREATE SCHEMA IF NOT EXISTS platform;
    CREATE TABLE IF NOT EXISTS platform.super_admins (
      id SERIAL PRIMARY KEY,
      username VARCHAR(80) UNIQUE NOT NULL,
      name VARCHAR(150),
      password_hash TEXT NOT NULL,
      last_login TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS platform.schools (
      id SERIAL PRIMARY KEY,
      code VARCHAR(30) UNIQUE NOT NULL,
      name VARCHAR(200) NOT NULL,
      schema_name VARCHAR(63) UNIQUE NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'active',
      max_students INT,
      expires_at DATE,
      custom_domain VARCHAR(200) UNIQUE,
      admin_username VARCHAR(80),
      contact_name VARCHAR(150),
      contact_email VARCHAR(150),
      contact_phone VARCHAR(30),
      notes TEXT,
      created_at TIMESTAMP DEFAULT NOW()
    );
    -- modules the school has bought; NULL = the full system (see modules.js)
    ALTER TABLE platform.schools ADD COLUMN IF NOT EXISTS modules TEXT[];
    -- the old "plan" label is not used any more (max_students, expires_at and modules do the real work)
    ALTER TABLE platform.schools DROP COLUMN IF EXISTS plan;
    -- wrong password counter, shared by every server instance (Vercel runs many)
    CREATE TABLE IF NOT EXISTS platform.login_failures (
      key TEXT PRIMARY KEY,
      n INT NOT NULL DEFAULT 1,
      first_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function registerSchool(c, s) {
  const keys = Object.keys(s);
  const r = await c.query(`INSERT INTO platform.schools (${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`, keys.map((k) => s[k]));
  return r.rows[0];
}

async function ensureSuperAdmin(c) {
  const n = await c.query('SELECT COUNT(*)::int AS n FROM platform.super_admins');
  if (n.rows[0].n) return;
  const u = process.env.SUPER_ADMIN_USER || 'superadmin';
  const p = process.env.SUPER_ADMIN_PASSWORD || 'super123';
  await c.query('INSERT INTO platform.super_admins (username, name, password_hash) VALUES ($1,$2,$3)', [u, 'Platform Owner', bcrypt.hashSync(p, 10)]);
}

// Runs on every server start (idempotent). Also upgrades an existing single-school database:
// the old data (public schema) is registered as the school with code "demo".
async function ensurePlatform() {
  await createPlatformTables(raw);
  const has = await raw.query(`SELECT 1 FROM platform.schools WHERE code='demo'`);
  if (!has.rowCount) {
    const legacy = await raw.query(`SELECT to_regclass('public.users') AS u, to_regclass('public.school_info') AS i`);
    if (legacy.rows[0].u && legacy.rows[0].i) {
      const info = await raw.query('SELECT name FROM public.school_info WHERE id=1');
      await registerSchool(raw, { code: 'demo', name: (info.rows[0] && info.rows[0].name) || 'Demo School', schema_name: 'public', admin_username: 'admin' });
      console.log('✔ Existing school data registered as school "demo"');
    }
  }
  await ensureSuperAdmin(raw);
  clearSchoolCache();
  await upgradeAllSchools();
}

// Bring every school's tables up to the current version (a backup of the school is taken first).
async function upgradeAllSchools() {
  const { migrateSchool, getVersion, LATEST } = require('./migrate');
  const { createBackup } = require('./backup');
  const schools = await pmany('SELECT * FROM platform.schools ORDER BY id');
  for (const s of schools) {
    if (!(await pone('SELECT 1 FROM pg_namespace WHERE nspname=$1', [s.schema_name]))) continue;
    const c = await raw.connect();
    try {
      await c.query(`SET search_path TO ${qi(s.schema_name)}`);
      if (!(await c.query(`SELECT to_regclass('settings') AS t`)).rows[0].t) continue;
      if ((await getVersion(c)) >= LATEST) continue;
      await runInSchool({ schema: s.schema_name, code: s.code, name: s.name }, () => createBackup('pre-upgrade'));
      const from = await migrateSchool(c, s);
      console.log(`✔ School "${s.code}" upgraded from version ${from} to ${LATEST} (a backup was saved first)`);
    } catch (e) {
      console.error(`✘ Could not upgrade school "${s.code}": ${e.message}`);
    } finally {
      await c.query('SET search_path TO DEFAULT').catch(() => {});
      c.__schema = null;
      c.release();
    }
  }
}

function validateCode(code) {
  code = String(code || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9]{2,23}$/.test(code)) throw bad('School code must be 3-24 characters: lowercase letters and digits only, starting with a letter (e.g. dps, greenwood2)');
  if (RESERVED.includes(code)) throw bad(`"${code}" is a reserved word, choose another code`);
  return code;
}

// Create a new school: schema + tables + admin user (blank), or with demo data.
async function provisionSchool(o) {
  const code = validateCode(o.code);
  const name = String(o.name || '').trim();
  if (!name) throw bad('School name is required');
  const adminUsername = String(o.admin_username || 'admin').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(adminUsername)) throw bad('Admin username must be 3-40 characters (letters, digits, . _ -)');
  const adminPassword = String(o.admin_password || '');
  if (adminPassword.length < 6) throw bad('Admin password must be at least 6 characters');
  const schema = 's_' + code;
  if (await pone('SELECT 1 FROM platform.schools WHERE code=$1 OR schema_name=$2', [code, schema])) throw bad(`School code "${code}" is already taken`);
  if (o.custom_domain && (await pone('SELECT 1 FROM platform.schools WHERE custom_domain=$1', [String(o.custom_domain).toLowerCase()]))) throw bad('This domain is already used by another school');
  const modules = require('./modules').normalizeModules(o.modules);

  const { populateBlank, populateDemo } = require('./seed');
  const { setVersion, prefixFromCode } = require('./migrate');
  const c = await raw.connect();
  try {
    await c.query('BEGIN');
    await c.query(`CREATE SCHEMA ${qi(schema)}`);
    await c.query(`SET LOCAL search_path TO ${qi(schema)}`);
    await c.query(SCHEMA_SQL());
    if (o.demo_data) {
      await populateDemo(c, { schoolName: name });
      await c.query(`UPDATE users SET username=$1, name=$2, email=COALESCE($3,email), password_hash=$4 WHERE id=(SELECT MIN(id) FROM users WHERE role='admin')`,
        [adminUsername, o.admin_name || 'School Admin', o.admin_email || null, bcrypt.hashSync(adminPassword, 8)]);
    } else {
      await populateBlank(c, { name, adminName: o.admin_name || 'School Admin', adminUsername, adminPassword, adminEmail: o.admin_email, adminPhone: o.admin_phone, tagline: o.tagline, admissionPrefix: prefixFromCode(code) });
    }
    await setVersion(c);
    const school = await registerSchool(c, {
      code, name, schema_name: schema, max_students: o.max_students ? +o.max_students : null,
      expires_at: o.expires_at || null, custom_domain: o.custom_domain ? String(o.custom_domain).toLowerCase() : null, admin_username: adminUsername,
      contact_name: o.contact_name || null, contact_email: o.contact_email || null, contact_phone: o.contact_phone || null, notes: o.notes || null, modules,
    });
    await c.query('COMMIT');
    clearSchoolCache();
    return school;
  } catch (e) {
    try { await c.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  } finally { c.release(); }
}

async function dropSchool(school) {
  const c = await raw.connect();
  try {
    await c.query('BEGIN');
    if (school.schema_name === 'public') { await c.query('DROP SCHEMA public CASCADE'); await c.query('CREATE SCHEMA public'); }
    else await c.query(`DROP SCHEMA ${qi(school.schema_name)} CASCADE`);
    await c.query('DELETE FROM platform.schools WHERE id=$1', [school.id]);
    await c.query('COMMIT');
  } catch (e) { try { await c.query('ROLLBACK'); } catch (_) { /* ignore */ } throw e; } finally { c.release(); }
  const { storage } = require('./storage');
  for (const d of ['uploads', 'backups']) {
    try { await storage.removePrefix(`${d}/${school.code}`); } catch (e) { console.error(`[platform] could not delete ${d} of ${school.code}:`, e.message); }
  }
  clearSchoolCache();
}

// quick numbers for one school without needing a request context
async function schoolStats(school) {
  const s = qi(school.schema_name);
  try {
    const r = await pone(`SELECT (SELECT COUNT(*) FROM ${s}.students WHERE status='Active') AS students,
        (SELECT COUNT(*) FROM ${s}.staff WHERE status='Active') AS staff,
        (SELECT COUNT(*) FROM ${s}.users WHERE is_active) AS users,
        (SELECT MAX(last_login) FROM ${s}.users) AS last_login`);
    const sz = await pone(`SELECT COALESCE(SUM(pg_total_relation_size(c.oid)),0)::bigint AS bytes FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=$1 AND c.relkind='r'`, [school.schema_name]);
    return { ...r, bytes: sz.bytes };
  } catch (e) { return { students: null, staff: null, users: null, last_login: null, bytes: null, error: e.message }; }
}

// Copies the structure of one school into a new, empty one: classes, sections, subjects (with syllabus), fee structure,
// periods, grading, certificate types, library rules and the main settings. Students, staff, logins, money and
// day-to-day records are never copied; class teachers and subject teachers are left empty (staff is not copied).
async function copyStructure(fromSchema, toSchema) {
  const { raw, qi } = require('./db');
  const F = (t) => `${qi(fromSchema)}.${t}`; const T = (t) => `${qi(toSchema)}.${t}`;
  const c = await raw.connect();
  const out = {};
  try {
    await c.query('BEGIN');
    if ((await c.query(`SELECT 1 FROM ${T('courses')} LIMIT 1`)).rowCount) throw Object.assign(new Error('The new school already has classes'), { status: 400 });
    const courseMap = new Map();
    for (const x of (await c.query(`SELECT * FROM ${F('courses')} ORDER BY sort_order, id`)).rows) {
      const n = (await c.query(`INSERT INTO ${T('courses')} (name, code, description, duration, capacity, sort_order) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [x.name, x.code, x.description, x.duration, x.capacity, x.sort_order])).rows[0];
      courseMap.set(x.id, n.id);
    }
    out.classes = courseMap.size;
    out.sections = (await c.query(`SELECT * FROM ${F('sections')}`)).rows.length;
    for (const x of (await c.query(`SELECT * FROM ${F('sections')} ORDER BY id`)).rows) {
      await c.query(`INSERT INTO ${T('sections')} (course_id, name, capacity, room, sort_order, is_active) VALUES ($1,$2,$3,$4,$5,$6)`, [courseMap.get(x.course_id), x.name, x.capacity, x.room, x.sort_order, x.is_active]);
    }
    const subMap = new Map();
    for (const x of (await c.query(`SELECT * FROM ${F('subjects')} WHERE course_id IS NOT NULL ORDER BY id`)).rows) {
      if (!courseMap.has(x.course_id)) continue;
      const n = (await c.query(`INSERT INTO ${T('subjects')} (course_id, name, code, max_marks, periods_per_week) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [courseMap.get(x.course_id), x.name, x.code, x.max_marks, x.periods_per_week])).rows[0];
      subMap.set(x.id, n.id);
    }
    out.subjects = subMap.size;
    for (const x of (await c.query(`SELECT * FROM ${F('syllabus')} ORDER BY id`)).rows) {
      if (subMap.has(x.subject_id)) await c.query(`INSERT INTO ${T('syllabus')} (subject_id, unit_no, title, description, hours) VALUES ($1,$2,$3,$4,$5)`, [subMap.get(x.subject_id), x.unit_no, x.title, x.description, x.hours]);
    }
    let fees = 0;
    for (const x of (await c.query(`SELECT * FROM ${F('fee_structures')} ORDER BY id`)).rows) {
      if (!courseMap.has(x.course_id)) continue;
      await c.query(`INSERT INTO ${T('fee_structures')} (course_id, fee_type, amount, frequency, refundable, description) VALUES ($1,$2,$3,$4,$5,$6)`, [courseMap.get(x.course_id), x.fee_type, x.amount, x.frequency, x.refundable, x.description]);
      fees++;
    }
    out.fees = fees;
    const periods = (await c.query(`SELECT * FROM ${F('periods')} ORDER BY period_no`)).rows;
    if (periods.length) {
      await c.query(`DELETE FROM ${T('periods')}`);
      for (const x of periods) await c.query(`INSERT INTO ${T('periods')} (period_no, start_time, end_time, label, is_break) VALUES ($1,$2,$3,$4,$5)`, [x.period_no, x.start_time, x.end_time, x.label, x.is_break]);
    }
    out.periods = periods.length;
    const grades = (await c.query(`SELECT * FROM ${F('grading_scale')}`)).rows;
    if (grades.length) {
      await c.query(`DELETE FROM ${T('grading_scale')}`);
      for (const x of grades) await c.query(`INSERT INTO ${T('grading_scale')} (min_percent, grade, grade_point, remark) VALUES ($1,$2,$3,$4)`, [x.min_percent, x.grade, x.grade_point, x.remark]);
    }
    for (const x of (await c.query(`SELECT * FROM ${F('certificate_types')} ORDER BY id`)).rows) {
      await c.query(`INSERT INTO ${T('certificate_types')} (name, course_id, description) VALUES ($1,$2,$3)`, [x.name, x.course_id ? courseMap.get(x.course_id) || null : null, x.description]);
    }
    const lib = (await c.query(`SELECT * FROM ${F('library_settings')} WHERE id=1`)).rows[0];
    if (lib) {
      await c.query(`INSERT INTO ${T('library_settings')} (id, max_books_student, max_books_staff, loan_days_student, loan_days_staff, fine_per_day, max_fine) VALUES (1,$1,$2,$3,$4,$5,$6)
        ON CONFLICT (id) DO UPDATE SET max_books_student=EXCLUDED.max_books_student, max_books_staff=EXCLUDED.max_books_staff, loan_days_student=EXCLUDED.loan_days_student,
        loan_days_staff=EXCLUDED.loan_days_staff, fine_per_day=EXCLUDED.fine_per_day, max_fine=EXCLUDED.max_fine`, [lib.max_books_student, lib.max_books_staff, lib.loan_days_student, lib.loan_days_staff, lib.fine_per_day, lib.max_fine]);
    }
    const KEYS = ['weekly_off', 'pass_percent', 'report_show_rank', 'restrict_teachers', 'sms_on_attendance', 'late_fee_enabled', 'late_fee_mode', 'late_fee_amount', 'late_fee_grace_days', 'late_fee_max'];
    for (const x of (await c.query(`SELECT key, value FROM ${F('settings')} WHERE key = ANY($1::text[])`, [KEYS])).rows) {
      await c.query(`INSERT INTO ${T('settings')} (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [x.key, x.value]);
    }
    await c.query('COMMIT');
    return out;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

module.exports = { copyStructure, createPlatformTables, registerSchool, ensureSuperAdmin, ensurePlatform, upgradeAllSchools, provisionSchool, dropSchool, schoolStats, validateCode };
