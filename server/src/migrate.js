// Upgrades the tables of an existing school to the current version of schema.sql.
// Runs automatically on every server start for every school (each step is safe to run again).
// The version a school is on is kept in its settings table (key "schema_version").
const LATEST = 2;
const ROLES_SQL = "'admin','teacher','accountant','librarian','student','parent'";

const getVersion = async (c) => {
  const r = await c.query(`SELECT value FROM settings WHERE key='schema_version'`);
  return r.rows[0] ? parseInt(r.rows[0].value, 10) || 1 : 1;
};
const setVersion = (c, v = LATEST) =>
  c.query(`INSERT INTO settings (key, value) VALUES ('schema_version', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [String(v)]);

const hasConstraint = async (c, table, name) =>
  (await c.query(`SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass($1) AND conname = $2`, [table, name])).rowCount > 0;

// a short default admission-number prefix made from the school code, e.g. "dps" -> "DPS"
const prefixFromCode = (code) => String(code || 'ADM').replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 10) || 'ADM';

// v2: school-defined sections, removal of the public website / CMS / guest role, admission number prefix
async function toV2(c, school) {
  await c.query(`
    CREATE TABLE IF NOT EXISTS sections (
      id SERIAL PRIMARY KEY,
      course_id INT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      name VARCHAR(30) NOT NULL CHECK (name = BTRIM(name) AND name <> ''),
      capacity INT CHECK (capacity IS NULL OR capacity > 0),
      class_teacher_id INT REFERENCES staff(id) ON DELETE SET NULL,
      room VARCHAR(30),
      sort_order INT DEFAULT 0,
      is_active BOOLEAN DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT NOW(),
      UNIQUE (course_id, name)
    );
    ALTER TABLE students ALTER COLUMN section TYPE VARCHAR(30), ALTER COLUMN section DROP DEFAULT;
    ALTER TABLE timetable ALTER COLUMN section TYPE VARCHAR(30), ALTER COLUMN section DROP DEFAULT;
    ALTER TABLE student_movements ALTER COLUMN from_section TYPE VARCHAR(30), ALTER COLUMN to_section TYPE VARCHAR(30);
    UPDATE students SET section = NULLIF(BTRIM(section), '') WHERE section IS DISTINCT FROM NULLIF(BTRIM(section), '');
    UPDATE timetable SET section = NULLIF(BTRIM(section), '') WHERE section IS DISTINCT FROM NULLIF(BTRIM(section), '');
    UPDATE students SET section = NULL WHERE course_id IS NULL AND section IS NOT NULL;
    UPDATE timetable SET section = NULL WHERE course_id IS NULL AND section IS NOT NULL;
  `);
  // Every section already used by students / the time table becomes a real section of that class.
  // Spellings that differ only in case ("a" / "A") are merged into the most used one.
  await c.query(`
    WITH used AS (
      SELECT course_id, section AS name, COUNT(*) AS n FROM (
        SELECT course_id, section FROM students WHERE course_id IS NOT NULL AND section IS NOT NULL
        UNION ALL SELECT course_id, section FROM timetable WHERE course_id IS NOT NULL AND section IS NOT NULL) x
      GROUP BY course_id, section)
    INSERT INTO sections (course_id, name, sort_order)
    SELECT DISTINCT ON (course_id, LOWER(name)) course_id, name, 0 FROM used ORDER BY course_id, LOWER(name), n DESC, name
    ON CONFLICT DO NOTHING`);
  await c.query(`CREATE UNIQUE INDEX IF NOT EXISTS sections_name_ci ON sections (course_id, LOWER(name))`);
  await c.query(`UPDATE sections s SET sort_order = x.rn FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY course_id ORDER BY name) AS rn FROM sections) x WHERE x.id = s.id AND s.sort_order = 0`);
  for (const t of ['students', 'timetable']) {
    await c.query(`UPDATE ${t} x SET section = s.name FROM sections s WHERE s.course_id = x.course_id AND LOWER(s.name) = LOWER(x.section) AND s.name <> x.section`);
  }
  // time table: one entry per class + section + day + period (NULL section = class without sections)
  await c.query(`DELETE FROM timetable a USING timetable b WHERE a.id > b.id AND a.course_id = b.course_id AND COALESCE(a.section,'') = COALESCE(b.section,'')
    AND a.day_of_week = b.day_of_week AND a.period_no = b.period_no`);
  await c.query(`DO $$ DECLARE r record; BEGIN
      FOR r IN SELECT conname FROM pg_constraint WHERE conrelid = to_regclass('timetable') AND contype = 'u' LOOP
        EXECUTE 'ALTER TABLE timetable DROP CONSTRAINT ' || quote_ident(r.conname);
      END LOOP; END $$`);
  await c.query(`CREATE UNIQUE INDEX IF NOT EXISTS timetable_slot_uniq ON timetable (course_id, COALESCE(section, ''), day_of_week, period_no)`);
  if (!(await hasConstraint(c, 'students', 'students_section_fk'))) {
    await c.query(`ALTER TABLE students ADD CONSTRAINT students_section_fk FOREIGN KEY (course_id, section) REFERENCES sections (course_id, name) ON UPDATE CASCADE`);
  }
  if (!(await hasConstraint(c, 'timetable', 'timetable_section_fk'))) {
    await c.query(`ALTER TABLE timetable ADD CONSTRAINT timetable_section_fk FOREIGN KEY (course_id, section) REFERENCES sections (course_id, name) ON UPDATE CASCADE ON DELETE CASCADE`);
  }
  await c.query(`DROP INDEX IF EXISTS idx_students_course; CREATE INDEX IF NOT EXISTS idx_students_course ON students (course_id, section)`);

  // features that are no longer part of the product (public website, CMS pages, website results, guest logins)
  await c.query(`
    DROP TABLE IF EXISTS facilities, cms_pages, results;
    ALTER TABLE notices DROP COLUMN IF EXISTS is_public;
    ALTER TABLE school_info DROP COLUMN IF EXISTS about, DROP COLUMN IF EXISTS history, DROP COLUMN IF EXISTS hero_image;
    DELETE FROM users WHERE role NOT IN (${ROLES_SQL});
    DELETE FROM role_permissions WHERE role NOT IN (${ROLES_SQL});
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN (${ROLES_SQL}));
  `);

  await ensureAdmissionPrefix(c, school);
}

// admission numbers: keep the prefix the school already uses so numbering continues
async function ensureAdmissionPrefix(c, school) {
  const used = await c.query(`SELECT SUBSTRING(admission_no FROM '^([A-Za-z]+)[0-9]{4}[0-9]+$') AS p, COUNT(*) AS n FROM students
    WHERE admission_no ~ '^[A-Za-z]+[0-9]{5,}$' AND admission_no !~ '^APP' GROUP BY 1 ORDER BY 2 DESC LIMIT 1`);
  const prefix = used.rows[0] ? used.rows[0].p : prefixFromCode(school && school.code);
  await c.query(`INSERT INTO settings (key, value) VALUES ('admission_prefix', $1) ON CONFLICT (key) DO NOTHING`, [prefix]);
}

// Upgrade one school. `c` must be a client whose search_path points at the school's schema.
// Returns the version the school was on before (LATEST = nothing was done).
async function migrateSchool(c, school) {
  const from = await getVersion(c);
  if (from >= LATEST) return from;
  await c.query('BEGIN');
  try {
    if (from < 2) await toV2(c, school);
    await setVersion(c);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  }
  return from;
}

module.exports = { LATEST, ROLES_SQL, migrateSchool, setVersion, getVersion, prefixFromCode, ensureAdmissionPrefix };
