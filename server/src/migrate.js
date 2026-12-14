// Upgrades the tables of an existing school to the current version of schema.sql.
// Runs automatically on every server start for every school (each step is safe to run again).
// The version a school is on is kept in its settings table (key "schema_version").
const LATEST = 4;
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


// v3: school calendar, homework, substitute teachers, exam datesheet & grading, fee concessions & late fee,
// result publishing and "absent" in marks, break periods
async function toV3(c) {
  await c.query(`
    ALTER TABLE periods ADD COLUMN IF NOT EXISTS is_break BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE exams ADD COLUMN IF NOT EXISTS instructions TEXT;
    ALTER TABLE marks ADD COLUMN IF NOT EXISTS is_absent BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE fee_invoices ADD COLUMN IF NOT EXISTS gross_amount NUMERIC(12,2);
    ALTER TABLE fee_invoices ADD COLUMN IF NOT EXISTS concession NUMERIC(12,2) NOT NULL DEFAULT 0;
    ALTER TABLE fee_invoices ADD COLUMN IF NOT EXISTS late_fee_paid NUMERIC(12,2) NOT NULL DEFAULT 0;
    UPDATE fee_invoices SET gross_amount = amount WHERE gross_amount IS NULL;
  `);
  // exams that already exist keep showing their marks to students and parents
  if (!(await c.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name='exams' AND column_name='results_published'`)).rowCount) {
    await c.query(`ALTER TABLE exams ADD COLUMN results_published BOOLEAN NOT NULL DEFAULT FALSE; UPDATE exams SET results_published = TRUE;`);
  }
  await c.query(`
    CREATE TABLE IF NOT EXISTS calendar_events (
      id SERIAL PRIMARY KEY,
      title VARCHAR(150) NOT NULL,
      event_type VARCHAR(20) NOT NULL DEFAULT 'Event' CHECK (event_type IN ('Holiday','Event','Exam','Meeting','Other')),
      start_date DATE NOT NULL,
      end_date DATE NOT NULL,
      audience VARCHAR(20) NOT NULL DEFAULT 'All' CHECK (audience IN ('All','Students','Staff')),
      description TEXT,
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      CHECK (end_date >= start_date)
    );
    CREATE TABLE IF NOT EXISTS homework (
      id SERIAL PRIMARY KEY,
      course_id INT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      section VARCHAR(30),
      subject_id INT REFERENCES subjects(id) ON DELETE SET NULL,
      title VARCHAR(200) NOT NULL,
      description TEXT,
      attachment_url TEXT,
      assigned_date DATE NOT NULL DEFAULT CURRENT_DATE,
      due_date DATE NOT NULL,
      staff_id INT REFERENCES staff(id) ON DELETE SET NULL,
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      CHECK (due_date >= assigned_date),
      CONSTRAINT homework_section_fk FOREIGN KEY (course_id, section) REFERENCES sections (course_id, name) ON UPDATE CASCADE ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS homework_status (
      homework_id INT NOT NULL REFERENCES homework(id) ON DELETE CASCADE,
      student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      status VARCHAR(12) NOT NULL CHECK (status IN ('Done','Not Done','Late','Excused')),
      remarks VARCHAR(200),
      checked_by INT REFERENCES users(id) ON DELETE SET NULL,
      checked_at TIMESTAMP DEFAULT NOW(),
      PRIMARY KEY (homework_id, student_id)
    );
    CREATE TABLE IF NOT EXISTS substitutions (
      id SERIAL PRIMARY KEY,
      sub_date DATE NOT NULL,
      course_id INT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      section VARCHAR(30),
      period_no INT NOT NULL,
      subject_id INT REFERENCES subjects(id) ON DELETE SET NULL,
      original_staff_id INT REFERENCES staff(id) ON DELETE SET NULL,
      substitute_staff_id INT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
      reason VARCHAR(200),
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      CONSTRAINT substitutions_section_fk FOREIGN KEY (course_id, section) REFERENCES sections (course_id, name) ON UPDATE CASCADE ON DELETE CASCADE
    );
    CREATE UNIQUE INDEX IF NOT EXISTS substitutions_slot_uniq ON substitutions (sub_date, course_id, COALESCE(section, ''), period_no);
    CREATE UNIQUE INDEX IF NOT EXISTS substitutions_teacher_uniq ON substitutions (sub_date, substitute_staff_id, period_no);
    CREATE TABLE IF NOT EXISTS exam_schedule (
      id SERIAL PRIMARY KEY,
      exam_id INT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
      subject_id INT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
      exam_date DATE NOT NULL,
      start_time TIME,
      end_time TIME,
      room VARCHAR(40),
      max_marks NUMERIC(6,2) NOT NULL DEFAULT 100 CHECK (max_marks > 0),
      pass_marks NUMERIC(6,2) CHECK (pass_marks IS NULL OR pass_marks >= 0),
      UNIQUE (exam_id, subject_id),
      CHECK (end_time IS NULL OR start_time IS NULL OR end_time > start_time),
      CHECK (pass_marks IS NULL OR pass_marks <= max_marks)
    );
    CREATE TABLE IF NOT EXISTS grading_scale (
      id SERIAL PRIMARY KEY,
      min_percent NUMERIC(5,2) NOT NULL UNIQUE CHECK (min_percent >= 0 AND min_percent <= 100),
      grade VARCHAR(10) NOT NULL,
      grade_point NUMERIC(4,2),
      remark VARCHAR(60)
    );
    CREATE TABLE IF NOT EXISTS fee_concessions (
      id SERIAL PRIMARY KEY,
      student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      fee_type VARCHAR(60),
      category VARCHAR(30) NOT NULL DEFAULT 'Other' CHECK (category IN ('Sibling','Staff Ward','Scholarship','Merit','Financial Aid','Other')),
      kind VARCHAR(10) NOT NULL CHECK (kind IN ('Percent','Fixed')),
      value NUMERIC(10,2) NOT NULL CHECK (value > 0),
      academic_year VARCHAR(12),
      reason TEXT,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      CHECK (kind <> 'Percent' OR value <= 100)
    );
    CREATE INDEX IF NOT EXISTS idx_cal_dates ON calendar_events(start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_homework_class ON homework(course_id, due_date);
    CREATE INDEX IF NOT EXISTS idx_subs_date ON substitutions(sub_date);
    CREATE INDEX IF NOT EXISTS idx_concession_student ON fee_concessions(student_id);
  `);
  if (!(await c.query('SELECT 1 FROM grading_scale LIMIT 1')).rowCount) {
    await c.query(`INSERT INTO grading_scale (min_percent, grade, grade_point, remark) VALUES
      (91, 'A1', 10, 'Outstanding'), (81, 'A2', 9, 'Excellent'), (71, 'B1', 8, 'Very Good'), (61, 'B2', 7, 'Good'),
      (51, 'C1', 6, 'Above Average'), (41, 'C2', 5, 'Average'), (33, 'D', 4, 'Pass'), (0, 'E', 0, 'Needs Improvement')`);
  }
  // schools that are already running keep working as before: teachers are limited to their own classes only after
  // the administrator switches it on (Settings), once class teachers and subject teachers are filled in
  await c.query(`INSERT INTO settings (key, value) VALUES ('restrict_teachers', 'false') ON CONFLICT (key) DO NOTHING`);
  await addMissingPermissions(c);
}

// v4: automation (time table generator, online admission form, leave / document requests of students, audit log)
async function toV4(c) {
  await c.query(`
    ALTER TABLE subjects ADD COLUMN IF NOT EXISTS periods_per_week INT CHECK (periods_per_week IS NULL OR (periods_per_week >= 0 AND periods_per_week <= 60));
    ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS parent_name VARCHAR(150);
    ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS dob DATE;
    ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS gender VARCHAR(1);
    ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS address TEXT;
    ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS prev_school VARCHAR(200);
    ALTER TABLE inquiries ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'Office';
    CREATE TABLE IF NOT EXISTS student_leaves (
      id SERIAL PRIMARY KEY,
      student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      from_date DATE NOT NULL,
      to_date DATE NOT NULL,
      reason TEXT NOT NULL,
      status VARCHAR(12) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected','Cancelled')),
      remarks VARCHAR(300),
      applied_by INT REFERENCES users(id) ON DELETE SET NULL,
      decided_by INT REFERENCES users(id) ON DELETE SET NULL,
      decided_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT NOW(),
      CHECK (to_date >= from_date)
    );
    CREATE TABLE IF NOT EXISTS document_requests (
      id SERIAL PRIMARY KEY,
      student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      doc_type VARCHAR(60) NOT NULL,
      purpose TEXT,
      status VARCHAR(12) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Ready','Issued','Rejected','Cancelled')),
      remarks VARCHAR(300),
      requested_by INT REFERENCES users(id) ON DELETE SET NULL,
      handled_by INT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id BIGSERIAL PRIMARY KEY,
      at TIMESTAMP NOT NULL DEFAULT NOW(),
      user_id INT,
      user_name VARCHAR(150),
      role VARCHAR(20),
      method VARCHAR(8) NOT NULL,
      path VARCHAR(300) NOT NULL,
      action VARCHAR(150) NOT NULL,
      entity VARCHAR(60),
      entity_id VARCHAR(40),
      status INT,
      ip VARCHAR(60),
      details JSONB
    );
    CREATE INDEX IF NOT EXISTS idx_student_leaves ON student_leaves(student_id, from_date);
    CREATE INDEX IF NOT EXISTS idx_doc_requests ON document_requests(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
    CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log(entity, entity_id);
  `);
  await addMissingPermissions(c);
}

// new modules get their default permissions (rows a school already changed are left alone)
async function addMissingPermissions(c) {
  const { defaultPermissionRows } = require('./permissions');
  for (const p of defaultPermissionRows()) {
    await c.query('INSERT INTO role_permissions (role, module, can_view, can_edit) VALUES ($1,$2,$3,$4) ON CONFLICT (role, module) DO NOTHING', [p.role, p.module, p.can_view, p.can_edit]);
  }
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
    if (from < 3) await toV3(c);
    if (from < 4) await toV4(c);
    await setVersion(c);
    await c.query('COMMIT');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  }
  return from;
}

module.exports = { LATEST, ROLES_SQL, migrateSchool, setVersion, getVersion, prefixFromCode, ensureAdmissionPrefix, addMissingPermissions };
