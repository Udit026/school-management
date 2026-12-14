// Logical JSON backup / restore of one school's data (no pg_dump required, works on Windows)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pool, one, many, query, pmany, runInSchool, tenant } = require('./db');
const { storage } = require('./storage');

// every school has its own backup folder in file storage: backups/<school code>/<file>
const backupKey = (filename) => `backups/${tenant().code}/${path.basename(filename)}`;

// Tables in dependency order (same as CREATE order in schema.sql)
function tableOrder() {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  return [...sql.matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]);
}

// tables that really exist in this school right now (also older ones, so a pre-upgrade backup is complete)
async function existingTables() {
  const rows = await many(`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'`);
  const have = new Set(rows.map((r) => r.table_name));
  const order = tableOrder();
  return [...order.filter((t) => have.has(t)), ...[...have].filter((t) => !order.includes(t)).sort()];
}

async function createBackup(kind = 'manual') {
  const data = { created_at: new Date().toISOString(), version: 4, school: tenant().code, tables: {} };
  for (const t of await existingTables()) data.tables[t] = (await pool.query(`SELECT * FROM ${t}`)).rows;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `backup-${kind}-${stamp}.json.gz`;
  const buf = zlib.gzipSync(JSON.stringify(data));
  await storage.put(backupKey(filename), buf, 'application/gzip');
  const row = await one('INSERT INTO backups (filename, size_bytes, kind) VALUES ($1,$2,$3) RETURNING *', [filename, buf.length, kind]);
  // keep only last 10 automatic backups
  if (kind === 'auto') {
    const old = await many(`SELECT * FROM backups WHERE kind='auto' ORDER BY id DESC OFFSET 10`);
    if (old.length) {
      try { await storage.remove(old.map((o) => backupKey(o.filename))); } catch (e) { console.error('[backup] could not delete old files:', e.message); }
      await query('DELETE FROM backups WHERE id = ANY($1::int[])', [old.map((o) => o.id)]);
    }
  }
  return row;
}

const ROLES = ['admin', 'teacher', 'accountant', 'librarian', 'student', 'parent'];
const cleanSection = (v) => (v == null || String(v).trim() === '' ? null : String(v).trim());

// Backups taken by older versions have no "sections" table: rebuild it from the sections the students / time table used.
function deriveSections(tables) {
  const seen = new Map();
  let id = 0;
  for (const t of ['students', 'timetable']) {
    for (const r of tables[t] || []) {
      const name = cleanSection(r.section);
      if (!name || r.course_id == null) continue;
      const key = r.course_id + '|' + name.toLowerCase();
      if (!seen.has(key)) seen.set(key, { id: ++id, course_id: r.course_id, name, sort_order: 0, is_active: true });
    }
  }
  return [...seen.values()];
}

async function restoreBackup(filename) {
  const buf = await storage.get(backupKey(filename));
  if (!buf) throw Object.assign(new Error('Backup file not found'), { status: 404 });
  const data = JSON.parse(zlib.gunzipSync(buf).toString());
  if (!data || !data.tables || !data.tables.users) throw Object.assign(new Error('This file is not a valid school backup'), { status: 400 });
  // the backup list and the audit log are not replaced by a restore (the history of changes is kept)
  const order = tableOrder().filter((t) => t !== 'backups' && t !== 'audit_log');
  const tables = { ...data.tables };
  if (!tables.sections) tables.sections = deriveSections(tables);
  const secName = new Map(tables.sections.map((s) => [s.course_id + '|' + String(s.name).toLowerCase(), s.name]));
  const fixSection = (r) => {
    const name = cleanSection(r.section);
    r.section = name && r.course_id != null ? secName.get(r.course_id + '|' + name.toLowerCase()) || null : null;
  };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const colRows = (await client.query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()`)).rows;
    const cols = {};
    for (const c of colRows) (cols[c.table_name] = cols[c.table_name] || new Set()).add(c.column_name);
    await client.query(`TRUNCATE ${order.join(',')} RESTART IDENTITY CASCADE`);
    for (const t of order) {
      const slots = new Set();
      for (const src of tables[t] || []) {
        const row = { ...src };
        if (t === 'users' && !ROLES.includes(row.role)) { row.role = 'parent'; row.is_active = false; } // e.g. old "guest" logins
        if (t === 'role_permissions' && !ROLES.includes(row.role)) continue;
        if (t === 'students' || t === 'timetable') fixSection(row);
        if (t === 'timetable') {
          const k = [row.course_id, row.section || '', row.day_of_week, row.period_no].join('|');
          if (slots.has(k)) continue;
          slots.add(k);
        }
        const keys = Object.keys(row).filter((k) => cols[t] && cols[t].has(k)); // ignore columns that no longer exist
        if (!keys.length) continue;
        const vals = keys.map((k) => (row[k] !== null && typeof row[k] === 'object' && !(row[k] instanceof Date) ? JSON.stringify(row[k]) : row[k]));
        await client.query(`INSERT INTO ${t} (${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')})`, vals);
      }
      // reset serial sequence
      const hasId = await client.query(`SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=$1 AND column_name='id' AND column_default LIKE 'nextval%'`, [t]);
      const seq = hasId.rowCount ? await client.query(`SELECT pg_get_serial_sequence($1, 'id') AS s`, [t]) : { rows: [] };
      if (seq.rows[0] && seq.rows[0].s) await client.query(`SELECT setval($1, COALESCE((SELECT MAX(id) FROM ${t}), 0) + 1, false)`, [seq.rows[0].s]);
    }
    // a backup from an older version: fill in what that version did not have
    const { setVersion, ensureAdmissionPrefix, addMissingPermissions } = require('./migrate');
    if (!(data.version >= 3)) {
      if (!(tables.exams || []).some((e) => 'results_published' in e)) await client.query('UPDATE exams SET results_published = TRUE');
      await client.query('UPDATE fee_invoices SET gross_amount = amount + concession WHERE gross_amount IS NULL');
    }
    if (!(await client.query('SELECT 1 FROM grading_scale LIMIT 1')).rowCount) {
      await client.query(`INSERT INTO grading_scale (min_percent, grade, grade_point, remark) VALUES
        (91, 'A1', 10, 'Outstanding'), (81, 'A2', 9, 'Excellent'), (71, 'B1', 8, 'Very Good'), (61, 'B2', 7, 'Good'),
        (51, 'C1', 6, 'Above Average'), (41, 'C2', 5, 'Average'), (33, 'D', 4, 'Pass'), (0, 'E', 0, 'Needs Improvement')`);
    }
    await addMissingPermissions(client);
    // the restored data now has the current structure
    await setVersion(client);
    await ensureAdmissionPrefix(client, tenant());
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}

// Automatic backups: for every active school, take one when its chosen interval (Settings) has passed.
// On a normal server startScheduler() runs this every hour; on Vercel a Cron Job calls /api/cron/backups.
async function tickSchool(sc) {
  const s = await one(`SELECT value FROM settings WHERE key='auto_backup'`);
  const freq = s ? s.value : 'daily';
  if (freq === 'off') return null;
  const hours = freq === 'weekly' ? 24 * 7 : freq === 'hourly' ? 1 : 24;
  const last = await one(`SELECT created_at FROM backups WHERE kind='auto' ORDER BY id DESC LIMIT 1`);
  // 10 minutes of slack, so an hourly trigger that runs a little early does not skip a whole interval
  if (!last || Date.now() - new Date(last.created_at).getTime() >= hours * 3600 * 1000 - 10 * 60000) {
    const b = await createBackup('auto');
    console.log(`[backup:${sc.code}] automatic backup created:`, b.filename);
    return b.filename;
  }
  return null;
}

async function runScheduledBackups() {
  const result = { schools: 0, created: 0, failed: [] };
  const schools = await pmany(`SELECT code, name, schema_name FROM platform.schools WHERE status='active' ORDER BY id`);
  for (const sc of schools) {
    result.schools++;
    try { if (await runInSchool({ code: sc.code, name: sc.name, schema: sc.schema_name }, () => tickSchool(sc))) result.created++; } catch (e) {
      console.error(`[backup:${sc.code}] failed:`, e.message);
      result.failed.push(sc.code);
    }
  }
  return result;
}

function startScheduler() {
  const tick = () => runScheduledBackups().catch((e) => console.error('[backup] failed:', e.message))
    .then(() => require('./automation').runAutomation()).catch((e) => console.error('[automation] failed:', e.message));
  setTimeout(tick, 15000);
  setInterval(tick, 3600 * 1000);
}

module.exports = { createBackup, restoreBackup, startScheduler, runScheduledBackups, backupKey };
