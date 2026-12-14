/* Tests of the newer features: school calendar, homework, substitute teachers, exam datesheet / admit card / report card,
   grading, result publishing, fee concessions, late fee, student import, teacher limits, notices.
   Run with the server running on a freshly seeded database:  npm run test:features   (re-seed afterwards with npm run db:init) */
const BASE = process.env.API || 'http://localhost:5000/api';
const SCHOOL = process.env.SCHOOL || 'demo';
let pass = 0, fail = 0;
const tok = {};
async function call(role, method, url, body, expectStatus) {
  const res = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', 'X-School': SCHOOL, ...(tok[role] ? { Authorization: 'Bearer ' + tok[role] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
  if (expectStatus ? res.status !== expectStatus : !res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(data).slice(0, 300)}`);
  return data;
}
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); }
}
const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (n, from = new Date()) => { const d = new Date(from); d.setDate(d.getDate() + n); return iso(d); };
const today = iso(new Date());
const dow = new Date().getDay() || 7;
// attendance can be marked only on a working day: the latest day up to today that is not a Sunday (the demo school's weekly off)
const attDay = (() => { const d = new Date(); if (d.getDay() === 0) d.setDate(d.getDate() - 1); return iso(d); })();
// the next date (from n days ahead) that falls on the given weekday (1 = Monday ... 7 = Sunday)
const nextDow = (want, n = 1) => { for (let i = n; i < n + 8; i++) { const d = new Date(); d.setDate(d.getDate() + i); if ((d.getDay() || 7) === want) return iso(d); } };

(async () => {
  for (const [u, p] of [['admin', 'admin123'], ['teacher', 'teacher123'], ['accountant', 'account123'], ['student', 'student123'], ['parent', 'parent123']]) {
    await t(`login ${u}`, async () => { tok[u] = (await call(null, 'POST', '/auth/login', { username: u, password: p })).token; });
  }
  const subjects10 = await call('admin', 'GET', '/lookup/subjects?course_id=10');
  const maths10 = subjects10.find((s) => s.name === 'Mathematics');
  const science10 = subjects10.find((s) => s.name === 'Science');
  const me = await call('student', 'GET', '/me/student');

  console.log('Notices');
  await t('students do not see staff-only notices', async () => {
    const l = await call('student', 'GET', '/r/notices?limit=100');
    ok(l.rows.length && l.rows.every((n) => ['All', 'Students'].includes(n.audience)), 'staff notice visible');
    const staff = (await call('admin', 'GET', '/r/notices?audience=Staff')).rows[0];
    await call('student', 'GET', `/r/notices/${staff.id}`, null, 404);
  });
  await t('a student cannot publish a notice', () => call('student', 'POST', '/r/notices', { title: 'x', audience: 'All' }, 403));
  await t('a new notice reaches its audience as a notification', async () => {
    await call('admin', 'POST', '/r/notices', { title: 'Feature test notice', body: 'Hello', audience: 'Students' });
    ok((await call('student', 'GET', '/auth/notifications')).some((n) => n.title.includes('Feature test notice')));
    ok(!(await call('teacher', 'GET', '/auth/notifications')).some((n) => n.title.includes('Feature test notice')), 'staff got a student notice');
  });

  console.log('School calendar');
  let hol;
  await t('holiday blocks attendance, removing it allows it again', async () => {
    hol = await call('admin', 'POST', '/r/calendar_events', { title: 'Test holiday', event_type: 'Holiday', start_date: attDay, audience: 'Students' });
    ok(hol.end_date === attDay, 'end date defaults to start');
    const sheet = await call('teacher', 'GET', `/attendance/sheet?course_id=10&section=A&date=${attDay}`);
    ok(sheet.closed && sheet.closed.includes('Test holiday'), 'sheet not closed');
    await call('teacher', 'POST', '/attendance/mark', { date: attDay, records: [{ student_id: sheet.rows[0].student_id, status: 'Present' }] }, 400);
    await call('admin', 'DELETE', `/r/calendar_events/${hol.id}`);
    await call('teacher', 'POST', '/attendance/mark', { date: attDay, records: [{ student_id: sheet.rows[0].student_id, status: 'Present' }] });
  });
  await t('weekly off day blocks attendance', async () => {
    await call('admin', 'PUT', '/system/settings', { weekly_off: `${dow}` });
    const sheet = await call('teacher', 'GET', `/attendance/sheet?course_id=10&section=A&date=${today}`);
    await call('teacher', 'POST', '/attendance/mark', { date: today, records: [{ student_id: sheet.rows[0].student_id, status: 'Present' }] }, 400);
    await call('admin', 'PUT', '/system/settings', { weekly_off: '7' });
  });
  await t('bad events rejected (end before start, unknown type)', async () => {
    await call('admin', 'POST', '/r/calendar_events', { title: 'x', start_date: today, end_date: addDays(-1) }, 400);
    await call('admin', 'POST', '/r/calendar_events', { title: 'x', start_date: today, event_type: 'Party' }, 400);
  });
  await t('students see school events but not staff-only ones; teachers cannot add events', async () => {
    const c = await call('student', 'GET', `/calendar?from=${today}&to=${addDays(40)}`);
    ok(c.events.length && c.events.every((e) => e.audience !== 'Staff'), 'staff event visible');
    ok(Array.isArray(c.weekly_off) && c.weekly_off.includes(7));
    await call('teacher', 'POST', '/r/calendar_events', { title: 'x', start_date: today }, 403);
  });
  await t('dashboard shows upcoming events', async () => { ok((await call('parent', 'GET', '/dashboard')).upcoming.length); });
  await t('leave days skip the weekly off and holidays', async () => {
    const mon = nextDow(1, 10);
    const h = await call('admin', 'POST', '/r/calendar_events', { title: 'Staff holiday', event_type: 'Holiday', start_date: addDays(2, new Date(mon + 'T00:00')), audience: 'All' });
    // Monday .. next Monday = 8 days, minus Sunday, minus the Wednesday holiday = 6 (and minus any other staff holiday of the demo calendar then)
    const end = addDays(7, new Date(mon + 'T00:00'));
    const cal = await call('admin', 'GET', `/calendar?from=${mon}&to=${end}`);
    const other = new Set();
    for (const e of cal.events) if (e.event_type === 'Holiday' && e.audience !== 'Students' && e.id !== h.id) {
      for (let d = e.start_date; d <= e.end_date; d = addDays(1, new Date(d + 'T00:00'))) if (d >= mon && d <= end && new Date(d + 'T00:00').getDay() !== 0 && d !== addDays(2, new Date(mon + 'T00:00'))) other.add(d);
    }
    const l = await call('teacher', 'POST', '/me/leaves', { leave_type: 'Casual', start_date: mon, end_date: end, reason: 'test' });
    ok(l.days === 6 - other.size, 'days = ' + l.days + ', expected ' + (6 - other.size));
    await call('admin', 'DELETE', `/r/leaves/${l.id}`);
    await call('admin', 'DELETE', `/r/calendar_events/${h.id}`);
  });

  console.log('Teachers work only with their own classes');
  await t('teacher cannot mark attendance of a class they do not teach', async () => {
    const sheet = await call('teacher', 'GET', `/attendance/sheet?course_id=12&date=${attDay}`);
    ok(sheet.allowed === false);
    await call('teacher', 'POST', '/attendance/mark', { date: attDay, records: [{ student_id: sheet.rows[0].student_id, status: 'Present' }] }, 403);
  });
  await t('teacher cannot enter marks of another teacher\'s subject', async () => {
    const ex = (await call('admin', 'GET', '/lookup/exams?course_id=10'))[0];
    // the class teacher of 10-A may enter any subject of 10-A, but not of 10-B
    const b = (await call('admin', 'GET', '/lookup/students?course_id=10&section=B'))[0];
    await call('teacher', 'POST', '/exams/marks', { exam_id: ex.id, subject_id: science10.id, records: [{ student_id: b.id, obtained: 50 }] }, 403);
    await call('teacher', 'POST', '/exams/marks', { exam_id: ex.id, subject_id: maths10.id, records: [{ student_id: me.id, obtained: 77 }] });
  });
  await t('the limit can be switched off in Settings', async () => {
    await call('admin', 'PUT', '/system/settings', { restrict_teachers: false });
    const sheet = await call('teacher', 'GET', `/attendance/sheet?course_id=12&date=${today}`);
    ok(sheet.allowed === true);
    await call('admin', 'PUT', '/system/settings', { restrict_teachers: true });
  });

  console.log('Homework');
  let hw;
  await t('teacher gives homework to own class; not to another class', async () => {
    hw = await call('teacher', 'POST', '/r/homework', { course_id: 10, section: 'A', subject_id: maths10.id, title: 'Feature test homework', due_date: addDays(2) });
    ok(hw.staff_id && hw.assigned_date === today);
    await call('teacher', 'POST', '/r/homework', { course_id: 12, title: 'x', due_date: addDays(2) }, 403);
    await call('teacher', 'POST', '/r/homework', { course_id: 10, section: 'B', subject_id: science10.id, title: 'x', due_date: addDays(2) }, 403);
    await call('teacher', 'POST', '/r/homework', { course_id: 10, section: 'A', title: 'x', due_date: addDays(-3) }, 400);
  });
  await t('student sees homework of own class only (and got a notification)', async () => {
    const mine = await call('student', 'GET', '/homework/mine');
    ok(mine.some((h) => h.id === hw.id));
    const list = await call('student', 'GET', '/r/homework?limit=200');
    ok(list.rows.every((h) => h.course_id === me.course_id && (!h.section || h.section === me.section)), 'other class visible');
    ok((await call('student', 'GET', '/auth/notifications')).some((n) => n.title.includes('Feature test homework')));
  });
  await t('teacher ticks "not done" and the parent is told', async () => {
    const st = await call('teacher', 'GET', `/homework/${hw.id}/status`);
    ok(st.rows.length && st.rows.every((r) => r.section === 'A'));
    await call('teacher', 'PUT', `/homework/${hw.id}/status`, { records: [{ student_id: me.id, status: 'Not Done', remarks: 'Notebook missing' }] });
    const mine = await call('parent', 'GET', '/homework/mine');
    ok(mine.find((h) => h.id === hw.id).my_status === 'Not Done');
    ok((await call('parent', 'GET', '/auth/notifications')).some((n) => n.title === 'Homework not done'));
  });
  await t('a student cannot add homework', () => call('student', 'POST', '/r/homework', { course_id: 10, title: 'x', due_date: today }, 403));

  console.log('Substitute teachers');
  await t('an absent teacher\'s periods can be given to a free teacher', async () => {
    const tt = await call('admin', 'GET', '/timetable?course_id=10&section=A');
    const day = nextDow(tt.entries.find((e) => e.day_of_week <= 6).day_of_week, 1);
    const slot = tt.entries.find((e) => e.day_of_week === ((new Date(day + 'T00:00').getDay()) || 7) && e.period_no >= 6);
    const sub = await call('admin', 'GET', `/substitutions?date=${day}&staff_ids=${slot.staff_id}`);
    const teacher = sub.teachers.find((x) => x.id === slot.staff_id);
    const s = teacher.slots.find((x) => x.course_id === 10 && x.section === 'A' && x.period_no === slot.period_no);
    ok(s && s.free.length, 'no free teacher');
    const free = s.free[0].id;
    await call('admin', 'POST', '/substitutions', { date: day, course_id: 10, section: 'A', period_no: slot.period_no, substitute_staff_id: free, reason: 'Absent' }, 201);
    const after = await call('admin', 'GET', `/substitutions?date=${day}`);
    ok(after.arranged.some((a) => a.substitute_staff_id === free && a.period_no === slot.period_no));
    // the same teacher cannot be in two classes at once
    const other = tt.entries.length && (await call('admin', 'GET', '/timetable?course_id=9&section=A')).entries.find((e) => e.day_of_week === slot.day_of_week && e.period_no === slot.period_no);
    if (other) await call('admin', 'POST', '/substitutions', { date: day, course_id: 9, section: 'A', period_no: slot.period_no, substitute_staff_id: free }, 400);
    // the usual teacher is not a "substitute"
    await call('admin', 'POST', '/substitutions', { date: day, course_id: 10, section: 'A', period_no: slot.period_no, substitute_staff_id: slot.staff_id }, 400);
    await call('admin', 'POST', '/substitutions', { date: addDays(-2), course_id: 10, section: 'A', period_no: slot.period_no, substitute_staff_id: free }, 400);
    await call('teacher', 'POST', '/substitutions', { date: day, course_id: 10, section: 'A', period_no: slot.period_no, substitute_staff_id: free }, 403);
    // clearing
    await call('admin', 'POST', '/substitutions', { date: day, course_id: 10, section: 'A', period_no: slot.period_no, substitute_staff_id: null });
    ok(!(await call('admin', 'GET', `/substitutions?date=${day}`)).arranged.length);
  });

  console.log('Exam datesheet, admit card, results');
  let exam;
  await t('datesheet: clashes and Sundays rejected, a good one saved', async () => {
    exam = await call('admin', 'POST', '/r/exams', { name: 'Feature Test Exam', course_id: 10 });
    ok(exam.results_published === false, 'new exam published');
    const d1 = nextDow(2, 3), d2 = nextDow(3, 3), sun = nextDow(7, 3);
    await call('admin', 'PUT', `/exams/${exam.id}/schedule`, { papers: [{ subject_id: maths10.id, exam_date: d1, start_time: '09:00', end_time: '12:00' }, { subject_id: science10.id, exam_date: d1, start_time: '11:00', end_time: '13:00' }] }, 400);
    await call('admin', 'PUT', `/exams/${exam.id}/schedule`, { papers: [{ subject_id: maths10.id, exam_date: sun, start_time: '09:00', end_time: '12:00' }] }, 400);
    await call('admin', 'PUT', `/exams/${exam.id}/schedule`, { papers: [{ subject_id: maths10.id, exam_date: d1, start_time: '12:00', end_time: '09:00' }] }, 400);
    const s = await call('admin', 'PUT', `/exams/${exam.id}/schedule`, { papers: [
      { subject_id: maths10.id, exam_date: d1, start_time: '09:00', end_time: '12:00', max_marks: 80, pass_marks: 27, room: 'Hall 1' },
      { subject_id: science10.id, exam_date: d2, start_time: '09:00', end_time: '12:00', max_marks: 80, pass_marks: 27 }] });
    ok(s.subjects.filter((x) => x.exam_date).length === 2);
    await call('teacher', 'PUT', `/exams/${exam.id}/schedule`, { papers: [] }, 403);
  });
  await t('admit cards for the class; student can open their own', async () => {
    const a = await call('admin', 'GET', `/exams/${exam.id}/admit-cards?section=A`);
    ok(a.papers.length === 2 && a.students.length && a.students.every((s) => s.section === 'A'));
    const mine = await call('student', 'GET', `/my-exams/${exam.id}/admit-card`);
    ok(mine.students.length === 1 && mine.students[0].id === me.id);
    ok((await call('student', 'GET', '/my-exams')).some((e) => e.id === exam.id && e.papers.length === 2));
  });
  await t('marks: maximum comes from the datesheet, absent is recorded', async () => {
    await call('teacher', 'POST', '/exams/marks', { exam_id: exam.id, subject_id: maths10.id, max_marks: 100, records: [{ student_id: me.id, obtained: 90 }] }, 400);
    const r = await call('teacher', 'POST', '/exams/marks', { exam_id: exam.id, subject_id: maths10.id, max_marks: 100, records: [{ student_id: me.id, obtained: 70 }] });
    ok(r.max_marks === 80);
    const sheet = await call('admin', 'GET', `/exams/marks-sheet?exam_id=${exam.id}&subject_id=${science10.id}&section=A`);
    const other = sheet.rows.find((x) => x.student_id !== me.id);
    await call('admin', 'POST', '/exams/marks', { exam_id: exam.id, subject_id: science10.id, records: [{ student_id: me.id, obtained: 60 }, { student_id: other.student_id, absent: true }] });
    const rep = await call('admin', 'GET', `/exams/report/class/${exam.id}?section=A`);
    const meRow = rep.rows.find((x) => x.id === me.id), otherRow = rep.rows.find((x) => x.id === other.student_id);
    ok(meRow.result === 'Pass' && meRow.grade && otherRow.subjects[science10.id] === 'AB' && otherRow.result === 'Fail', JSON.stringify([meRow.result, otherRow.subjects, otherRow.result]));
    ok(rep.summary.passed >= 1 && rep.summary.failed >= 1);
  });
  await t('students see the result only after it is published', async () => {
    ok(!(await call('student', 'GET', '/me/reports')).some((e) => e.exam_id === exam.id), 'visible before publish');
    await call('student', 'GET', `/my-exams/${exam.id}/report-card`, null, 404);
    await call('teacher', 'PUT', `/exams/${exam.id}/publish`, { published: true }, 403);
    await call('admin', 'PUT', `/exams/${exam.id}/publish`, { published: true });
    ok((await call('student', 'GET', '/me/reports')).some((e) => e.exam_id === exam.id));
    const rc = await call('parent', 'GET', `/my-exams/${exam.id}/report-card`);
    ok(rc.cards.length === 1 && rc.cards[0].subjects.length >= 2 && rc.cards[0].result === 'Pass' && rc.school);
    ok((await call('student', 'GET', '/auth/notifications')).some((n) => n.title === 'Result published'));
  });
  await t('report cards for a whole section', async () => {
    const rc = await call('admin', 'GET', `/exams/${exam.id}/report-cards?section=A`);
    ok(rc.cards.length > 1 && rc.cards.every((c) => c.section === 'A') && rc.scale.length);
  });
  await t('the school\'s own grading is used', async () => {
    const scale = (await call('admin', 'GET', '/r/grading_scale?limit=50')).rows;
    const top = scale[0];
    await call('admin', 'PUT', `/r/grading_scale/${top.id}`, { grade: 'O' });
    const rep = await call('admin', 'GET', `/exams/report/class/${exam.id}?section=A`);
    await call('admin', 'PUT', `/r/grading_scale/${top.id}`, { grade: top.grade });
    ok(scale.length >= 2 && rep.rows.some((r) => r.percentage >= top.min_percent) ? rep.rows.filter((r) => r.percentage >= top.min_percent).every((r) => r.grade === 'O') : true);
    await call('admin', 'POST', '/r/grading_scale', { min_percent: top.min_percent, grade: 'X' }, 400);
    await call('admin', 'PUT', '/exams-settings', { pass_percent: 150 }, 400);
  });
  await t('an exam with marks cannot be deleted; marks of a paper keep its maximum', async () => {
    await call('admin', 'DELETE', `/r/exams/${exam.id}`, null, 400);
    await call('admin', 'PUT', `/exams/${exam.id}/schedule`, { papers: [{ subject_id: maths10.id, exam_date: nextDow(2, 3), max_marks: 100 }, { subject_id: science10.id, exam_date: nextDow(3, 3), max_marks: 80 }] }, 400);
    await call('admin', 'PUT', `/exams/${exam.id}/schedule`, { papers: [{ subject_id: maths10.id, exam_date: nextDow(2, 3), max_marks: 80 }] }, 400);
  });

  console.log('Fees: monthly invoices, concession, late fee');
  let stu;
  await t('a new student for fee tests', async () => {
    stu = (await call('admin', 'POST', '/students', { first_name: 'Fee', last_name: 'Tester', course_id: 10, section: 'B', gender: 'F', father_name: 'FT Father', father_phone: '9822200011', generate_fees: false })).student;
  });
  await t('monthly fee: every month gets its own invoice', async () => {
    const a = await call('accountant', 'POST', '/fees/generate', { student_id: stu.id, fee_type: 'Tuition Fee', due_date: addDays(5) });
    const b = await call('accountant', 'POST', '/fees/generate', { student_id: stu.id, fee_type: 'Tuition Fee', due_date: addDays(40) });
    const again = await call('accountant', 'POST', '/fees/generate', { student_id: stu.id, fee_type: 'Tuition Fee', due_date: addDays(40) });
    ok(a.created === 1 && b.created === 1 && again.skipped === 1, JSON.stringify([a, b, again]));
  });
  await t('concession lowers open invoices at once, and future ones; removing it restores them', async () => {
    const before = (await call('accountant', 'GET', `/fees/student/${stu.id}`)).invoices.filter((i) => i.fee_type === 'Tuition Fee');
    const c = await call('accountant', 'POST', '/r/fee_concessions', { student_id: stu.id, fee_type: 'Tuition Fee', category: 'Scholarship', kind: 'Percent', value: 25, reason: 'Merit' });
    const after = (await call('accountant', 'GET', `/fees/student/${stu.id}`)).invoices.filter((i) => i.fee_type === 'Tuition Fee');
    ok(after.every((i, k) => Math.abs(i.amount - before[k].amount * 0.75) < 0.01 && +i.concession > 0), 'not applied');
    const g = await call('accountant', 'POST', '/fees/generate', { student_id: stu.id, fee_type: 'Tuition Fee', due_date: addDays(70) });
    ok(g.concessions === 1);
    await call('accountant', 'POST', '/r/fee_concessions', { student_id: stu.id, kind: 'Percent', value: 120 }, 400);
    await call('accountant', 'DELETE', `/r/fee_concessions/${c.id}`);
    const back = (await call('accountant', 'GET', `/fees/student/${stu.id}`)).invoices.filter((i) => i.fee_type === 'Tuition Fee');
    ok(back.every((i) => +i.concession === 0 && +i.amount === +i.gross_amount), 'not restored');
    await call('teacher', 'POST', '/r/fee_concessions', { student_id: stu.id, kind: 'Fixed', value: 100 }, 403);
  });
  await t('late fee: worked out after the due date, collected once', async () => {
    await call('accountant', 'PUT', '/fees/settings', { late_fee_enabled: true, late_fee_mode: 'Per Day', late_fee_amount: 10, late_fee_grace_days: 2, late_fee_max: 50 });
    const inv = await call('accountant', 'POST', '/r/fee_invoices', { student_id: stu.id, fee_type: 'Exam Fee', amount: 1000, due_date: addDays(-10) });
    const d = await call('accountant', 'GET', `/fees/student/${stu.id}`);
    const line = d.invoices.find((i) => i.id === inv.id);
    ok(line.late_fee === 50, 'late fee ' + line.late_fee); // 8 late days x 10 = 80, capped at 50
    ok(d.dues.late_fee >= 50);
    const r = await call('accountant', 'POST', '/fees/collect', { student_id: stu.id, allocations: [{ invoice_id: inv.id, amount: 400 }], payment_mode: 'Cash' }, 201);
    const rc = await call('accountant', 'GET', `/fees/receipt/${r.receipt_no}`);
    ok(+rc.fine === 50 && rc.total === 450, JSON.stringify([rc.fine, rc.total]));
    const d2 = await call('accountant', 'GET', `/fees/student/${stu.id}`);
    ok(d2.invoices.find((i) => i.id === inv.id).late_fee === 0, 'charged twice');
    await call('accountant', 'PUT', '/fees/settings', { late_fee_mode: 'Weekly' }, 400);
    await call('accountant', 'PUT', '/fees/settings', { late_fee_enabled: false });
  });

  console.log('Student import (Excel / CSV)');
  const before = (await call('admin', 'GET', '/students?limit=1')).total;
  const good = [
    { first_name: 'Imran', last_name: 'Ali', gender: 'Male', dob: '12-05-2012', class: 'Class 10', section: 'a', father_name: 'Salim Ali', father_phone: '9876500001' },
    { first_name: 'Sara', last_name: 'Ali', gender: 'F', dob: '2014/03/02'.replace(/\//g, '-'), class: 'Class 8', section: 'B', father_name: 'Salim Ali', father_phone: '9876500001', roll_no: '77' },
  ];
  await t('trial run finds the problems row by row and saves nothing', async () => {
    const r = await call('admin', 'POST', '/students/import', { dry_run: true, rows: [...good, { first_name: 'X', class: 'Class 99' }, { first_name: 'Y', class: 'Class 10', section: 'A', dob: '31-02-2012' }, { class: 'Class 10' }] });
    ok(r.errors.length === 3 && r.valid === 2 && r.errors.map((e) => e.row).join() === '4,5,6', JSON.stringify(r.errors));
    ok((await call('admin', 'GET', '/students?limit=1')).total === before, 'saved on trial');
  });
  await t('a real import with any bad row saves nothing', async () => {
    const r = await call('admin', 'POST', '/students/import', { dry_run: false, rows: [...good, { first_name: 'X', class: 'Class 99' }] }, 400);
    ok(r.errors.length === 1 && r.error);
    ok((await call('admin', 'GET', '/students?limit=1')).total === before);
  });
  let imported;
  await t('import creates students, logins and links siblings to one parent login', async () => {
    imported = await call('admin', 'POST', '/students/import', { dry_run: false, rows: good });
    ok(imported.imported === 2 && imported.students[0].student_password && imported.students[0].parent_password);
    ok(imported.students[1].parent_username === imported.students[0].parent_username, 'sibling got a new parent login');
    ok(imported.students[0].section === 'A' && imported.students[1].roll_no === 77);
    ok((await call('admin', 'GET', '/students?limit=1')).total === before + 2);
    await call(null, 'POST', '/auth/login', { username: imported.students[0].student_username, password: imported.students[0].student_password });
  });
  await t('duplicate admission numbers are caught; teachers cannot import', async () => {
    const r = await call('admin', 'POST', '/students/import', { dry_run: true, rows: [{ first_name: 'A', class: 'Class 10', section: 'A', admission_no: imported.students[0].admission_no }, { first_name: 'B', class: 'Class 10', section: 'A', admission_no: 'ZZ1' }, { first_name: 'C', class: 'Class 10', section: 'A', admission_no: 'zz1' }] });
    ok(r.errors.length === 2, JSON.stringify(r.errors));
    await call('teacher', 'POST', '/students/import', { rows: good }, 403);
  });
  await t('parent login closes when the last child leaves', async () => {
    const p = imported.students[0];
    await call('admin', 'DELETE', `/students/${imported.students[0].id}`);
    await call(null, 'POST', '/auth/login', { username: p.parent_username, password: p.parent_password }); // the sister is still here
    await call('admin', 'DELETE', `/students/${imported.students[1].id}`);
    await call(null, 'POST', '/auth/login', { username: p.parent_username, password: p.parent_password }, 403);
  });

  console.log('Time table');
  await t('overlapping periods are refused; a break period takes no subject', async () => {
    await call('admin', 'POST', '/r/periods', { period_no: 20, start_time: '08:30', end_time: '09:00' }, 400);
    const p = await call('admin', 'POST', '/r/periods', { period_no: 20, start_time: '17:00', end_time: '17:30', label: 'Evening break', is_break: true });
    await call('admin', 'PUT', '/timetable/cell', { course_id: 10, section: 'A', day_of_week: 1, period_no: 20, subject_id: maths10.id }, 400);
    await call('admin', 'DELETE', `/r/periods/${p.id}`);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
