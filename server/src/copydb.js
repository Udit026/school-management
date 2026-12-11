/* Copies the whole platform (Super Admins + every school with all its data) from one PostgreSQL database to another,
   e.g. from your local PostgreSQL to Supabase.

   Usage (in the server folder):
     1. Start the server once on the OLD database so every school is upgraded to the current version.
     2. In server/.env keep the DB_HOST / DB_USER / DB_PASSWORD / DB_NAME of the OLD database
        (or set SOURCE_DATABASE_URL) and set DATABASE_URL to the NEW database (Supabase, Session pooler).
     3. npm run db:copy                  (add  -- --force  to overwrite a target that already has schools)
*/
const fs = require('fs');
const path = require('path');
const { Client, types } = require('pg');
const { pgConfig, setTimezone } = require('./dbconfig');

// read every value exactly as the database gives it (no time-zone or number conversion on the way)
for (const oid of [20, 1082, 1114, 1184, 1700]) types.setTypeParser(oid, (v) => v);

const qi = (s) => '"' + String(s).replace(/"/g, '""') + '"';
const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
const TABLES = [...SCHEMA_SQL.matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]);
const force = process.argv.includes('--force');

async function columns(c, schema, table) {
  const r = await c.query(`SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position`, [schema, table]);
  return r.rows.map((x) => x.column_name);
}

// insert many rows with as few round trips as possible (important over the internet)
async function bulkInsert(c, table, cols, rows) {
  const per = Math.max(1, Math.min(1000, Math.floor(60000 / cols.length)));
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    const vals = [];
    const tuples = chunk.map((row) => '(' + cols.map((col) => {
      const v = row[col];
      vals.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
      return '$' + vals.length;
    }).join(',') + ')');
    await c.query(`INSERT INTO ${table} (${cols.map(qi).join(',')}) VALUES ${tuples.join(',')}`, vals);
  }
}

async function fixSequence(c, schema, table) {
  if (!(await columns(c, schema, table)).includes('id')) return;
  const s = (await c.query(`SELECT pg_get_serial_sequence($1, 'id') AS s`, [`${qi(schema)}.${table}`])).rows[0];
  if (s && s.s) await c.query(`SELECT setval($1, COALESCE((SELECT MAX(id) FROM ${qi(schema)}.${table}), 0) + 1, false)`, [s.s]);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL in server/.env to the NEW database (e.g. the Supabase Session pooler string)');
  const srcCfg = pgConfig(process.env.SOURCE_DATABASE_URL || null);
  const dstCfg = pgConfig(process.env.DATABASE_URL);
  const src = new Client(srcCfg), dst = new Client(dstCfg);
  await src.connect(); await dst.connect();
  await setTimezone(src); await setTimezone(dst);
  const { LATEST } = require('./migrate');

  // 1. the source must be complete and up to date
  if (!(await src.query(`SELECT to_regclass('platform.schools') AS t`)).rows[0].t) throw new Error('The source database has no schools (platform.schools is missing)');
  const schools = (await src.query('SELECT * FROM platform.schools ORDER BY id')).rows;
  for (const s of schools) {
    const v = await src.query(`SELECT value FROM ${qi(s.schema_name)}.settings WHERE key='schema_version'`).catch(() => ({ rows: [] }));
    if (+((v.rows[0] || {}).value || 1) < LATEST) throw new Error(`School "${s.code}" is not upgraded yet. Start the server once on the old database (npm start), stop it, then run this again.`);
  }

  // everything below happens in ONE transaction: if anything fails, the target is left exactly as it was
  await dst.query('BEGIN');
  try {
    // 2. the target must be empty (or --force)
    if ((await dst.query(`SELECT to_regclass('platform.schools') AS t`)).rows[0].t) {
      const n = (await dst.query('SELECT COUNT(*)::int AS n FROM platform.schools')).rows[0].n;
      if (n && !force) throw new Error(`The target already has ${n} school(s). Run with  -- --force  to replace them.`);
      const old = (await dst.query('SELECT schema_name FROM platform.schools')).rows;
      for (const o of old) if (o.schema_name !== 'public') await dst.query(`DROP SCHEMA IF EXISTS ${qi(o.schema_name)} CASCADE`);
      await dst.query('DROP SCHEMA platform CASCADE');
    }

    // 3. platform: super admins + list of schools (a school that lived in "public" gets its own schema s_<code>)
    await require('./platform').createPlatformTables(dst);
    const target = (s) => (s.schema_name === 'public' ? 's_' + s.code : s.schema_name);
    for (const t of ['super_admins', 'schools']) {
      let rows = (await src.query(`SELECT * FROM platform.${t} ORDER BY id`)).rows;
      if (t === 'schools') rows = rows.map((s) => ({ ...s, schema_name: target(s) }));
      const cols = (await columns(dst, 'platform', t)).filter((c) => rows.length && c in rows[0]);
      if (rows.length) await bulkInsert(dst, 'platform.' + t, cols, rows);
      await fixSequence(dst, 'platform', t);
    }

    // 4. every school: create its schema from schema.sql, then copy all tables
    for (const s of schools) {
      const to = target(s);
      process.stdout.write(`Copying school "${s.code}" (${s.schema_name} -> ${to}) ... `);
      let total = 0;
      await dst.query(`DROP SCHEMA IF EXISTS ${qi(to)} CASCADE`);
      await dst.query(`CREATE SCHEMA ${qi(to)}`);
      await dst.query(`SET LOCAL search_path TO ${qi(to)}`);
      await dst.query(SCHEMA_SQL);
      for (const t of TABLES) {
        if (!(await src.query('SELECT to_regclass($1) AS t', [`${qi(s.schema_name)}.${t}`])).rows[0].t) continue;
        const rows = (await src.query(`SELECT * FROM ${qi(s.schema_name)}.${t}`)).rows;
        const cols = (await columns(dst, to, t)).filter((c) => rows.length && c in rows[0]);
        try { if (rows.length) await bulkInsert(dst, t, cols, rows); } catch (e) { throw new Error(`school "${s.code}", table ${t}: ${e.message}`); }
        await fixSequence(dst, to, t);
        total += rows.length;
      }
      console.log(`${total} rows`);
    }
    await dst.query('COMMIT');
  } catch (e) {
    await dst.query('ROLLBACK').catch(() => {});
    throw e;
  }
  console.log(`\n✔ Copied ${schools.length} school(s). Now remove the old DB_* lines (keep DATABASE_URL) in server/.env and start the server.`);
  console.log('  Uploaded photos and backup files stay in server/uploads and server/backups - keep those folders (going to Vercel? run: npm run storage:sync).');
  await src.end(); await dst.end();
}

main().catch((e) => { console.error('\n✘ ' + e.message); process.exit(1); });
