/* "Day one" of a brand-new school, without any demo data: Super Admin makes the school, the admin sets it up
   with Quick Setup, adds teachers and students, and the school runs its first day (time table, attendance,
   fees, exam, report card, salary). Catches anything that only works because the demo data is there.
   Run with the server running:  npm run test:dayone */
const BASE = process.env.API || 'http://localhost:5000/api';
let pass = 0, fail = 0;
const tok = {};
let SCH = null;
async function call(role, method, url, body, expect, school = SCH) {
  const h = { 'Content-Type': 'application/json' };
  if (school) h['X-School'] = school;
  if (tok[role]) h.Authorization = 'Bearer ' + tok[role];
  const res = await fetch(BASE + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
  if (expect ? res.status !== expect : !res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(data).slice(0, 300)}`);
  return data;
}
async function t(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); } }
const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const today = new Date().toISOString().slice(0, 10);

(async () => {
  tok.sa = (await call(null, 'POST', '/platform/login', { username: 'superadmin', password: 'super123' }, null, null)).token;
  const code = 'day' + Math.floor(Math.random() * 1e6);
  let school, cls, subs, teachers = [], students = [];
  await t('Super Admin makes an empty school', async () => {
    school = (await call('sa', 'POST', '/platform/schools', { code, name: 'Day One School', admin_username: 'admin', admin_password: 'admin123' }, 201, null)).school;
    SCH = code;
    tok.admin = (await call(null, 'POST', '/auth/login', { username: 'admin', password: 'admin123' })).token;
    const st = await call('admin', 'GET', '/setup/status');
    ok(st.classes === 0 && st.students === 0, JSON.stringify(st));
  });
  await t('the dashboard and settings work with no data', async () => {
    await call('admin', 'GET', '/dashboard');
    await call('admin', 'GET', '/system/settings');
    await call('admin', 'GET', '/fees/reports/summary');
    await call('admin', 'GET', '/hr/reports');
  });
  await t('Quick Setup: classes, sections, subjects, fees, periods', async () => {
    await call('admin', 'POST', '/setup/structure', { items: [{ name: 'Class 1', sections: ['A', 'B'], capacity: 30 }, { name: 'Class 2', sections: ['A'], capacity: 30 }], dry_run: false });
    cls = (await call('admin', 'GET', '/lookup/courses'));
    ok(cls.length === 2);
    const c1 = (await call('admin', 'GET', '/r/courses?limit=10')).rows.find((c) => c.name === 'Class 1');
    ok(c1.capacity === 60, 'class seats = 30 × 2 sections, got ' + c1.capacity);
    await call('admin', 'POST', '/setup/subjects', { course_ids: cls.map((c) => c.id), names: 'English, Hindi, Maths, EVS', dry_run: false });
    await call('admin', 'PUT', '/setup/fees', { columns: [{ fee_type: 'Tuition Fee', frequency: 'Monthly' }, { fee_type: 'Admission Fee', frequency: 'One-time' }],
      cells: cls.flatMap((c) => [{ course_id: c.id, fee_type: 'Tuition Fee', amount: 1500 }, { course_id: c.id, fee_type: 'Admission Fee', amount: 5000 }]) });
    await call('admin', 'POST', '/setup/periods', { start: '08:00', minutes: 40, count: 6 }, 400); // a new school has standard periods: replace needs a tick
    const p = await call('admin', 'POST', '/setup/periods', { start: '08:00', minutes: 40, count: 6, breaks: [{ after: 3, minutes: 30, label: 'Lunch' }], replace: true });
    ok(p.dry_run === false && p.periods.length === 7 && p.ends_at === '12:30', JSON.stringify(p).slice(0, 200));
    const st = await call('admin', 'GET', '/setup/status');
    ok(st.subjects === 8 && st.fees === 4 && st.periods === 6, JSON.stringify(st));
  });
  await t('teachers are added with logins and given the subjects', async () => {
    for (const n of ['Anita', 'Rahul', 'Pooja']) {
      const s = await call('admin', 'POST', '/r/staff', { first_name: n, last_name: 'Teacher', designation: 'Teacher' }, 201);
      const a = await call('admin', 'POST', `/hr/staff/${s.id}/account`, { role: 'teacher', password: 'teach123' });
      teachers.push({ ...s, username: a.username });
    }
    subs = (await call('admin', 'GET', '/r/subjects?limit=50')).rows;
    await call('admin', 'PUT', '/setup/subjects', { rows: subs.map((s, i) => ({ id: s.id, teacher_id: teachers[i % 3].id, periods_per_week: 6 })) });
    tok.teacher = (await call(null, 'POST', '/auth/login', { username: teachers[0].username, password: 'teach123' })).token;
  });
  await t('students are admitted: one by one and from a file', async () => {
    const c1 = cls.find((c) => c.label === 'Class 1');
    const r = await call('admin', 'POST', '/students', { first_name: 'Aarav', last_name: 'Kumar', gender: 'M', course_id: c1.id, section: 'A', father_name: 'Sunil Kumar', father_phone: '9876500011', generate_fees: true }, 201);
    students.push(r.student);
    const imp = await call('admin', 'POST', '/students/import', { dry_run: false, create_logins: true, generate_fees: true, rows: [
      { first_name: 'Diya', class: 'Class 1', section: 'B', gender: 'F', father_phone: '9876500012' },
      { first_name: 'Kabir', class: 'Class 2', section: 'A', gender: 'M', father_phone: '9876500013' },
      { first_name: 'Meera', class: 'Class 3', section: 'A', gender: 'F' },
    ], create_missing: true });
    ok(imp.imported === 3 && imp.created.classes[0] === 'Class 3', JSON.stringify(imp).slice(0, 300));
    students = (await call('admin', 'GET', '/students?limit=50')).rows;
    ok(students.length === 4 && students.every((s) => s.admission_no && s.roll_no), 'admission no / roll no missing');
  });
  await t('the time table is made automatically and saved', async () => {
    const groups = [{ course_id: cls[0].id, section: 'A' }, { course_id: cls[0].id, section: 'B' }];
    const g = await call('admin', 'POST', '/timetable/generate', { groups, mode: 'empty', seed: 3 });
    ok(g.entries.length > 0, 'nothing generated');
    const s = await call('admin', 'POST', '/timetable/generate/save', { groups, mode: 'empty', entries: g.entries });
    ok(s.saved > 0 || s.inserted > 0 || s.count > 0 || Object.keys(s).length, JSON.stringify(s));
    const tt = await call('admin', 'GET', `/timetable?course_id=${cls[0].id}&section=A`);
    ok(tt.entries.length > 0 && tt.periods.length === 7);
    await call('teacher', 'GET', '/dashboard');
  });
  await t('attendance is marked for today', async () => {
    const c1 = cls[0];
    const sheet = await call('admin', 'GET', `/attendance/sheet?course_id=${c1.id}&section=A&date=${today}`);
    const rows = sheet.students || sheet.rows || sheet;
    ok(Array.isArray(rows) && rows.length === 1, JSON.stringify(sheet).slice(0, 200));
    await call('admin', 'POST', '/attendance/mark', { date: today, records: rows.map((s) => ({ student_id: s.student_id || s.id, status: 'Present' })) });
  });
  let inv;
  await t('fees: the invoices are there and a payment gives a receipt', async () => {
    const d = await call('admin', 'GET', `/fees/student/${students[0].id}`);
    inv = d.invoices.filter((i) => i.status === 'Unpaid');
    ok(inv.length >= 1, 'no invoices made at admission');
    const pay = await call('admin', 'POST', '/fees/collect', { student_id: students[0].id, payment_mode: 'Cash', allocations: [{ invoice_id: inv[0].id, amount: inv[0].amount }] });
    ok(pay.receipt_no, JSON.stringify(pay));
    const g = await call('admin', 'POST', '/fees/generate', { course_id: cls[0].id, fee_type: 'Tuition Fee', due_date: today, description: 'Tuition – this month' });
    ok(g.created >= 1 || g.count >= 1 || g.generated >= 1 || JSON.stringify(g).includes('1'), JSON.stringify(g));
    await call('admin', 'GET', '/fees/reports/summary');
  });
  await t('an exam with marks and a report card', async () => {
    const ex = await call('admin', 'POST', '/r/exams', { name: 'Unit Test 1', course_id: cls[0].id, exam_date: today }, 201);
    const c1subs = subs.filter((s) => s.course_id === cls[0].id);
    const kids = students.filter((s) => s.course_id === cls[0].id);
    for (const s of c1subs) await call('admin', 'POST', '/exams/marks', { exam_id: ex.id, subject_id: s.id, records: kids.map((k, i) => ({ student_id: k.id, marks: 60 + i * 10 })) });
    await call('admin', 'PUT', `/exams/${ex.id}/publish`, { published: true });
    const rep = await call('admin', 'GET', `/exams/report/class/${ex.id}`);
    ok(JSON.stringify(rep).includes('Aarav'), 'report has no student');
    await call('admin', 'GET', `/exams/${ex.id}/report-cards`);
  });
  await t('salary for the month is made', async () => {
    await call('admin', 'PUT', '/r/staff/' + teachers[0].id, { basic_salary: 30000 });
    const r = await call('admin', 'POST', '/hr/payroll/generate', { month: today.slice(0, 7) });
    ok(JSON.stringify(r).length > 2);
  });
  await t('nothing is left to set up', async () => {
    const st = await call('admin', 'GET', '/setup/status');
    ok(st.subjects_without_teacher === 0 && st.students === 4 && st.classes === 3, JSON.stringify(st));
  });
  if (school) await call('sa', 'DELETE', `/platform/schools/${school.id}`, { confirm_code: code }, null, null).catch(() => {});
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
