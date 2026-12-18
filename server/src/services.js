// Shared business helpers
const { one, many, query } = require('./db');

const todayISO = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });
// run a query either on a transaction client or on the pool
const q1 = async (c, sql, p) => (c ? (await c.query(sql, p)).rows[0] || null : one(sql, p));
const qn = async (c, sql, p) => (c ? (await c.query(sql, p)).rows : many(sql, p));

const isISODate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !isNaN(new Date(v + 'T00:00:00'));
// a date that must not be in the future (attendance, payments ...)
function assertNotFuture(date, label = 'Date') {
  if (date == null || date === '') return;
  if (!isISODate(date)) throw bad(`${label} is not a valid date`);
  if (date > todayISO()) throw bad(`${label} cannot be in the future`);
}
const ACADEMIC_YEAR_RE = /^\d{4}-\d{2}$/;
function assertAcademicYear(v, label = 'Academic year') {
  if (v == null || v === '') return;
  const ok = ACADEMIC_YEAR_RE.test(v) && +v.slice(5) === (+v.slice(2, 4) + 1) % 100;
  if (!ok) throw bad(`${label} must look like 2026-27`);
}
const money = (v, label = 'Amount', { allowZero = true } = {}) => {
  const n = v === '' || v == null ? 0 : Number(v);
  if (!isFinite(n) || n < 0 || (!allowZero && n === 0)) throw bad(`${label} must be ${allowZero ? 'zero or more' : 'more than zero'}`);
  return Math.round(n * 100) / 100;
};

/* ---------- settings ---------- */
function defaultAcademicYear() {
  const d = new Date();
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${String(y + 1).slice(2)}`;
}
async function getSetting(key, def = null, c) {
  const r = await q1(c, 'SELECT value FROM settings WHERE key=$1', [key]);
  return r && r.value !== null && r.value !== '' ? r.value : def;
}
const currentAcademicYear = (c) => getSetting('current_academic_year', defaultAcademicYear(), c);

/* ---------- school days: weekly off + holidays from the school calendar ---------- */
const DAY_NAMES = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
// 1 = Monday ... 7 = Sunday
const isoDow = (date) => new Date(date + 'T00:00:00').getDay() || 7;
const parseWeeklyOff = (v) => [...new Set(String(v == null ? '7' : v).split(',').map((x) => parseInt(x, 10)).filter((n) => n >= 1 && n <= 7))].sort();
const weeklyOff = async (c) => parseWeeklyOff(await getSetting('weekly_off', '7', c));
const addDaysISO = (date, n) => { const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

// Why the school is closed on `date` for students ('Students') or staff ('Staff'); null = open
async function closedReason(date, who = 'Students', c) {
  const dow = isoDow(date);
  if ((await weeklyOff(c)).includes(dow)) return `${DAY_NAMES[dow]} is the weekly off`;
  const h = await q1(c, `SELECT title FROM calendar_events WHERE event_type='Holiday' AND $1::date BETWEEN start_date AND end_date AND audience IN ('All', $2) ORDER BY id LIMIT 1`, [date, who]);
  return h ? `${date} is a holiday (${h.title})` : null;
}
// working days between two dates (both included) - weekly off days and staff holidays are not counted
async function workingDays(start, end, c) {
  const off = await weeklyOff(c);
  const hol = await qn(c, `SELECT start_date, end_date FROM calendar_events WHERE event_type='Holiday' AND audience IN ('All','Staff') AND start_date <= $2 AND end_date >= $1`, [start, end]);
  let n = 0;
  for (let d = start; d <= end; d = addDaysISO(d, 1)) {
    if (off.includes(isoDow(d))) continue;
    if (hol.some((h) => d >= h.start_date && d <= h.end_date)) continue;
    n++;
  }
  return n;
}

/* ---------- what a teacher may work with ---------- */
// Teachers only mark attendance / enter marks / give homework for their own classes (Settings can switch this off).
async function teacherScopeOn(user, c) {
  return user.role === 'teacher' && (await getSetting('restrict_teachers', 'true', c)) === 'true';
}
// class teacher of the section, teaches a subject of the class, or has it in the time table / a substitution today
async function teacherHasClass(user, courseId, section, c) {
  if (!(await teacherScopeOn(user, c))) return true;
  const st = await q1(c, 'SELECT id FROM staff WHERE user_id=$1', [user.id]);
  if (!st) return false;
  const r = await q1(c, `SELECT (
      EXISTS (SELECT 1 FROM sections x WHERE x.course_id=$2 AND ($3::text IS NULL OR x.name=$3) AND x.class_teacher_id=$1)
      OR EXISTS (SELECT 1 FROM subjects x WHERE x.course_id=$2 AND x.teacher_id=$1)
      OR EXISTS (SELECT 1 FROM timetable t WHERE t.course_id=$2 AND ($3::text IS NULL OR t.section IS NOT DISTINCT FROM $3) AND t.staff_id=$1)
      OR EXISTS (SELECT 1 FROM substitutions x WHERE x.course_id=$2 AND ($3::text IS NULL OR x.section IS NOT DISTINCT FROM $3) AND x.substitute_staff_id=$1 AND x.sub_date=CURRENT_DATE)
    ) AS ok`, [st.id, courseId, section || null]);
  return !!(r && r.ok);
}
// teaches this subject (subject teacher or in the time table), or is the class teacher of the section
async function teacherHasSubject(user, subjectId, section, c) {
  if (!(await teacherScopeOn(user, c))) return true;
  const st = await q1(c, 'SELECT id FROM staff WHERE user_id=$1', [user.id]);
  if (!st) return false;
  const r = await q1(c, `SELECT (
      EXISTS (SELECT 1 FROM subjects x WHERE x.id=$2 AND x.teacher_id=$1)
      OR EXISTS (SELECT 1 FROM timetable t WHERE t.subject_id=$2 AND t.staff_id=$1 AND ($3::text IS NULL OR t.section IS NOT DISTINCT FROM $3))
      OR EXISTS (SELECT 1 FROM subjects x JOIN sections sec ON sec.course_id=x.course_id WHERE x.id=$2 AND sec.class_teacher_id=$1 AND ($3::text IS NULL OR sec.name=$3))
    ) AS ok`, [st.id, subjectId, section || null]);
  return !!(r && r.ok);
}

/* ---------- grades ---------- */
const DEFAULT_GRADES = [[91, 'A1', 10, 'Outstanding'], [81, 'A2', 9, 'Excellent'], [71, 'B1', 8, 'Very Good'], [61, 'B2', 7, 'Good'], [51, 'C1', 6, 'Above Average'], [41, 'C2', 5, 'Average'], [33, 'D', 4, 'Pass'], [0, 'E', 0, 'Needs Improvement']]
  .map(([min_percent, grade, grade_point, remark]) => ({ min_percent, grade, grade_point, remark }));
async function gradingScale(c) {
  const rows = await qn(c, 'SELECT min_percent, grade, grade_point, remark FROM grading_scale ORDER BY min_percent DESC');
  return rows.length ? rows : DEFAULT_GRADES;
}
const gradeOf = (pct, scale) => {
  const g = scale.find((x) => +pct >= +x.min_percent) || scale[scale.length - 1];
  return g || { grade: '—', grade_point: null, remark: null };
};

/* ---------- fees: concessions & late fee ---------- */
const NO_CONCESSION_TYPES = ['Library Fine', 'Security Deposit'];
const round2 = (n) => Math.round(n * 100) / 100;
// concession for one invoice of a student (never more than the fee itself)
async function concessionFor(c, studentId, feeType, academicYear, gross) {
  if (NO_CONCESSION_TYPES.includes(feeType) || !(+gross > 0)) return 0;
  const rows = await qn(c, `SELECT kind, value FROM fee_concessions WHERE student_id=$1 AND is_active AND (fee_type IS NULL OR fee_type=$2) AND (academic_year IS NULL OR academic_year=$3)`, [studentId, feeType, academicYear || null]);
  const total = rows.reduce((a, r) => a + (r.kind === 'Percent' ? (+gross * +r.value) / 100 : +r.value), 0);
  return round2(Math.min(+gross, total));
}
// after a concession is added / changed / removed: open invoices of the student are worked out again
async function reapplyConcessions(c, studentId) {
  const open = await qn(c, `SELECT * FROM fee_invoices WHERE student_id=$1 AND status IN ('Unpaid','Partial') FOR UPDATE`, [studentId]);
  let changed = 0;
  for (const inv of open) {
    const gross = inv.gross_amount != null ? +inv.gross_amount : +inv.amount + +inv.concession;
    const conc = await concessionFor(c, studentId, inv.fee_type, inv.academic_year, gross);
    const amount = round2(Math.max(+inv.paid_amount, gross - conc));
    if (amount === +inv.amount && round2(gross - amount) === +inv.concession) continue;
    const status = +inv.paid_amount >= amount ? 'Paid' : +inv.paid_amount > 0 ? 'Partial' : 'Unpaid';
    const sql = 'UPDATE fee_invoices SET gross_amount=$1, concession=$2, amount=$3, status=$4 WHERE id=$5';
    const p = [gross, round2(gross - amount), amount, status, inv.id];
    if (c) await c.query(sql, p); else await query(sql, p);
    changed++;
  }
  return changed;
}
async function lateFeeRule(c) {
  const rows = await qn(c, `SELECT key, value FROM settings WHERE key LIKE 'late_fee_%'`);
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { enabled: m.late_fee_enabled === 'true', mode: m.late_fee_mode || 'Fixed', amount: +m.late_fee_amount || 0, grace: +m.late_fee_grace_days || 0, max: +m.late_fee_max || 0 };
}
// late fee still to be paid on an invoice today (or on `onDate`)
function lateFeeFor(inv, rule, onDate = todayISO()) {
  if (!rule.enabled || !(rule.amount > 0) || !inv.due_date || !['Unpaid', 'Partial'].includes(inv.status)) return 0;
  const late = daysBetween(inv.due_date, onDate) - rule.grace;
  if (late <= 0) return 0;
  let fee = rule.mode === 'Per Day' ? late * rule.amount : rule.mode === 'Per Month' ? Math.ceil(late / 30) * rule.amount : rule.amount;
  if (rule.max > 0) fee = Math.min(fee, rule.max);
  return round2(Math.max(0, fee - (+inv.late_fee_paid || 0)));
}


// Next admission number: <prefix><year><3+ digit serial>, e.g. DPS2026001. Prefix comes from Settings.
async function nextAdmissionNo(c) {
  const { nextCode } = require('./resources');
  const prefix = String(await getSetting('admission_prefix', 'ADM', c)).replace(/[^A-Za-z0-9/-]/g, '').toUpperCase() || 'ADM';
  return nextCode('students', 'admission_no', prefix + new Date().getFullYear(), 3, c);
}

/* ---------- sections (defined by every school per class) ---------- */
async function courseOrFail(c, courseId) {
  const course = await q1(c, 'SELECT id, name FROM courses WHERE id=$1', [courseId]);
  if (!course) throw bad('Class / course not found');
  return course;
}
const courseSections = (c, courseId) => qn(c, 'SELECT * FROM sections WHERE course_id=$1 ORDER BY sort_order, name', [courseId]);

// Validates a section for a class and returns its exact stored name (or null for a class without sections).
// newAssignment: a student / time table entry is being put INTO this section now (closed sections are refused).
async function resolveSection(c, courseId, section, { newAssignment = true } = {}) {
  const course = await courseOrFail(c, courseId);
  const list = await courseSections(c, courseId);
  const wanted = section == null ? '' : String(section).trim();
  if (!list.length) {
    if (wanted) throw bad(`${course.name} has no sections. Add sections from Courses → Sections first, or leave the section empty.`);
    return null;
  }
  const open = list.filter((s) => s.is_active).map((s) => s.name);
  if (!wanted) throw bad(`Please choose a section for ${course.name}${open.length ? ` (${open.join(', ')})` : ''}`);
  const sec = list.find((s) => s.name.toLowerCase() === wanted.toLowerCase());
  if (!sec) throw bad(`Section "${wanted}" does not exist in ${course.name}.${open.length ? ` Available: ${open.join(', ')}` : ''}`);
  if (newAssignment && !sec.is_active) throw bad(`Section "${sec.name}" of ${course.name} is closed. Choose another section or re-open it.`);
  return sec.name;
}

// Section capacity (optional, set by the school) - counts active students only
async function assertSectionCapacity(c, courseId, section, adding = 1, excludeIds = []) {
  if (!section || adding <= 0) return;
  const sec = await q1(c, 'SELECT s.capacity, s.name, co.name AS course_name FROM sections s JOIN courses co ON co.id=s.course_id WHERE s.course_id=$1 AND s.name=$2', [courseId, section]);
  if (!sec || !sec.capacity) return;
  const n = (await q1(c, `SELECT COUNT(*)::int AS n FROM students WHERE course_id=$1 AND section=$2 AND status='Active' AND NOT (id = ANY($3::int[]))`, [courseId, section, excludeIds])).n;
  if (n + adding > sec.capacity) throw bad(`${sec.course_name} – ${sec.name} is full: capacity ${sec.capacity}, already ${n} student(s). Increase the capacity or choose another section.`);
}

const nextRollNo = async (c, courseId, section) =>
  (await q1(c, `SELECT COALESCE(MAX(roll_no),0)+1 AS n FROM students WHERE course_id=$1 AND section IS NOT DISTINCT FROM $2 AND status='Active'`, [courseId, section || null])).n;

async function assertRollFree(c, courseId, section, roll, excludeId = 0) {
  if (roll == null || roll === '') return;
  if (!Number.isInteger(+roll) || +roll < 1) throw bad('Roll number must be a positive whole number');
  const taken = await q1(c, `SELECT admission_no, first_name FROM students WHERE course_id=$1 AND section IS NOT DISTINCT FROM $2 AND roll_no=$3 AND status='Active' AND id<>$4`, [courseId, section || null, +roll, excludeId || 0]);
  if (taken) throw bad(`Roll no ${roll} is already given to ${taken.first_name} (${taken.admission_no}) in this class/section`);
}

// months used × monthly fee - paid  (same rule as the transport list)
const TRANSPORT_DUES_SQL = `GREATEST(0, (GREATEST(1, (EXTRACT(YEAR FROM AGE(LEAST(COALESCE(e.valid_till, CURRENT_DATE), CURRENT_DATE), e.start_date)) * 12
  + EXTRACT(MONTH FROM AGE(LEAST(COALESCE(e.valid_till, CURRENT_DATE), CURRENT_DATE), e.start_date)))::int + 1)) * e.monthly_fee - e.fee_paid)`;

async function libSettings() {
  return (await one('SELECT * FROM library_settings WHERE id=1')) || { fine_per_day: 2, max_fine: 500, max_books_student: 3, max_books_staff: 6, loan_days_student: 14, loan_days_staff: 30 };
}

// Fine for an issue row (current if not returned)
function calcFine(issue, settings, onDate = todayISO()) {
  const end = issue.return_date || onDate;
  const late = Math.floor((new Date(end) - new Date(issue.due_date)) / 86400000);
  if (late <= 0) return 0;
  return Math.min(late * +settings.fine_per_day, +settings.max_fine);
}

async function studentFull(id) {
  const s = await one(
    `SELECT s.*, c.name AS course_name, u.username, u.is_active AS login_active,
       sec.room AS section_room, ct.first_name || ' ' || COALESCE(ct.last_name,'') AS class_teacher
     FROM students s LEFT JOIN courses c ON c.id=s.course_id LEFT JOIN users u ON u.id=s.user_id
     LEFT JOIN sections sec ON sec.course_id=s.course_id AND sec.name=s.section LEFT JOIN staff ct ON ct.id=sec.class_teacher_id
     WHERE s.id=$1`, [id]);
  if (!s) return null;
  const settings = await libSettings();
  const [siblings, parents, movements, invoices, payments, issues, transport, certificates, att, coupons] = await Promise.all([
    many('SELECT * FROM student_siblings WHERE student_id=$1 ORDER BY id', [id]),
    many('SELECT u.id, u.name, u.username, u.phone, u.email FROM parent_students p JOIN users u ON u.id=p.parent_user_id WHERE p.student_id=$1', [id]),
    many(`SELECT m.*, fc.name AS from_course, tc.name AS to_course FROM student_movements m LEFT JOIN courses fc ON fc.id=m.from_course_id LEFT JOIN courses tc ON tc.id=m.to_course_id WHERE m.student_id=$1 ORDER BY m.movement_date DESC, m.id DESC`, [id]),
    many(`SELECT *, (amount-paid_amount) AS balance, (status IN ('Unpaid','Partial') AND due_date < CURRENT_DATE) AS overdue FROM fee_invoices WHERE student_id=$1 ORDER BY due_date, id`, [id]),
    many('SELECT * FROM fee_payments WHERE student_id=$1 ORDER BY payment_date DESC, id DESC', [id]),
    many(`SELECT i.*, b.title, b.accession_no, b.item_type FROM book_issues i JOIN books b ON b.id=i.book_id WHERE i.student_id=$1 ORDER BY i.issue_date DESC`, [id]),
    many(`SELECT e.*, ${TRANSPORT_DUES_SQL} AS dues, r.name AS route_name, r.stops, r.pickup_time, r.drop_time, v.vehicle_no, v.driver_name, v.driver_phone FROM transport_enrollments e LEFT JOIN transport_routes r ON r.id=e.route_id LEFT JOIN vehicles v ON v.id=r.vehicle_id WHERE e.student_id=$1 ORDER BY e.id DESC`, [id]),
    many(`SELECT a.*, ct.name AS certificate_name FROM certificates_awarded a LEFT JOIN certificate_types ct ON ct.id=a.certificate_type_id WHERE a.student_id=$1 ORDER BY award_date DESC`, [id]),
    one(`SELECT COUNT(*) FILTER (WHERE status='Present') AS present, COUNT(*) FILTER (WHERE status='Absent') AS absent,
          COUNT(*) FILTER (WHERE status='Late') AS late, COUNT(*) FILTER (WHERE status='Leave') AS leave, COUNT(*) AS total
         FROM attendance WHERE student_id=$1 AND subject_id IS NULL`, [id]),
    many('SELECT * FROM canteen_coupons WHERE student_id=$1 ORDER BY id DESC', [id]),
  ]);
  issues.forEach((i) => { if (i.status === 'Issued') i.current_fine = calcFine(i, settings); });
  const feeTotal = invoices.filter((i) => i.status !== 'Refunded').reduce((a, i) => a + +i.amount, 0);
  const feePaid = invoices.filter((i) => i.status !== 'Refunded').reduce((a, i) => a + +i.paid_amount, 0);
  const libraryDues = issues.reduce((a, i) => a + (i.status === 'Issued' ? i.current_fine : (i.fine_paid ? 0 : Math.max(0, +i.fine - +i.fine_discount))), 0);
  const transportDues = transport.filter((e) => e.status === 'Active').reduce((a, e) => a + +e.dues, 0);
  att.percentage = att.total ? +(((att.present + att.late) / att.total) * 100).toFixed(1) : 0;
  // late fee on overdue invoices (when the school has switched it on)
  const rule = await lateFeeRule();
  invoices.forEach((i) => { i.late_fee = lateFeeFor(i, rule); });
  const lateFees = round2(invoices.reduce((a, i) => a + i.late_fee, 0));
  const concessions = await many(`SELECT * FROM fee_concessions WHERE student_id=$1 ORDER BY is_active DESC, id DESC`, [id]);
  return {
    ...s, siblings, parents, movements, invoices, payments, issues, transport, certificates, attendance: att, coupons, concessions,
    dues: { fees: feeTotal - feePaid, fee_total: feeTotal, fee_paid: feePaid, late_fee: lateFees, library: libraryDues, transport: transportDues },
  };
}

// Resolve which student the logged-in student/parent is acting for
async function resolveStudentId(req) {
  if (req.user.role === 'student') {
    const s = await one('SELECT id FROM students WHERE user_id=$1', [req.user.id]);
    return s ? s.id : null;
  }
  if (req.user.role === 'parent') {
    const kids = await many('SELECT student_id FROM parent_students WHERE parent_user_id=$1 ORDER BY student_id', [req.user.id]);
    if (!kids.length) return null;
    const wanted = parseInt(req.query.student_id || req.body?.student_id || req.headers['x-student-id'] || 0, 10);
    if (wanted && kids.some((k) => k.student_id === wanted)) return wanted;
    return kids[0].student_id;
  }
  return null;
}

async function staffForUser(userId) {
  return one('SELECT * FROM staff WHERE user_id=$1', [userId]);
}

function randomPassword(len = 8) {
  const c = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = require('crypto').randomBytes(len);
  let s = '';
  for (let i = 0; i < len; i++) s += c[bytes[i] % c.length];
  return s;
}

async function notify(userId, title, message, link) {
  if (!userId) return;
  await one('INSERT INTO notifications (user_id, title, message, link) VALUES ($1,$2,$3,$4) RETURNING id', [userId, title, message, link || null]);
}

// Student limit: a school may not have more active students than its Max students (set by the platform owner)
async function assertStudentQuota(req, adding = 1, c) {
  const max = req.school && req.school.max_students;
  if (!max || adding <= 0) return;
  const n = await q1(c, `SELECT COUNT(*)::int AS n FROM students WHERE status='Active'`);
  if (n.n + adding > max) throw Object.assign(new Error(`Student limit of your school (${max}) reached. Please contact support to increase it.`), { status: 403 });
}

module.exports = {
  assertStudentQuota, todayISO, libSettings, calcFine, studentFull, resolveStudentId, staffForUser, randomPassword, notify,
  bad, isISODate, assertNotFuture, assertAcademicYear, money, defaultAcademicYear, getSetting, currentAcademicYear, nextAdmissionNo,
  courseOrFail, courseSections, resolveSection, assertSectionCapacity, nextRollNo, assertRollFree, TRANSPORT_DUES_SQL,
  DAY_NAMES, isoDow, parseWeeklyOff, weeklyOff, addDaysISO, daysBetween, closedReason, workingDays, teacherScopeOn, teacherHasClass, teacherHasSubject,
  DEFAULT_GRADES, gradingScale, gradeOf, concessionFor, reapplyConcessions, lateFeeRule, lateFeeFor, round2, NO_CONCESSION_TYPES,
};
