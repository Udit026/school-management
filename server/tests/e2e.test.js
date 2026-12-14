/* End-to-end API test of all modules & workflows.
   Run with server running:  npm test   (re-seed afterwards with npm run db:init) */
const BASE = process.env.API || 'http://localhost:5000/api';
const SCHOOL = process.env.SCHOOL || 'demo'; // which school to test (the demo school has the sample data)
let pass = 0, fail = 0;
const tok = {};
async function call(role, method, url, body, expectStatus) {
  const res = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', 'X-School': SCHOOL, ...(tok[role] ? { Authorization: 'Bearer ' + tok[role] } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
  if (expectStatus ? res.status !== expectStatus : !res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(data).slice(0, 200)}`);
  return data;
}
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); }
}
const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const today = new Date().toISOString().slice(0, 10);
// attendance can be marked only on a working day: the latest day up to today that is not a Sunday (the demo school's weekly off)
const attDay = (() => { const d = new Date(); if (d.getDay() === 0) d.setDate(d.getDate() - 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();

(async () => {
  console.log('Auth');
  for (const [u, p] of [['admin', 'admin123'], ['teacher', 'teacher123'], ['accountant', 'account123'], ['librarian', 'library123'], ['student', 'student123'], ['parent', 'parent123']]) {
    await t(`login ${u}`, async () => { tok[u] = (await call(null, 'POST', '/auth/login', { username: u, password: p })).token; });
  }
  await t('wrong password rejected', () => call(null, 'POST', '/auth/login', { username: 'admin', password: 'x' }, 401));
  await t('RBAC: student cannot list students', () => call('student', 'GET', '/students', null, 403));
  await t('RBAC: teacher cannot collect fees', () => call('teacher', 'POST', '/fees/collect', { student_id: 1, allocations: [{ invoice_id: 1, amount: 1 }] }, 403));
  await t('RBAC: librarian cannot open payroll', () => call('librarian', 'GET', '/r/payroll', null, 403));

  console.log('No-login API');
  await t('school branding for login page', async () => { const d = await call(null, 'GET', '/public/tenant'); ok(d.name && d.code === SCHOOL && 'address' in d); });
  await t('old public website / online apply are gone', async () => { await call(null, 'GET', '/public/school', null, 401); await call(null, 'POST', '/public/apply', { first_name: 'x' }, 401); });
  await t('guest role does not exist any more', async () => call('admin', 'POST', '/system/users', { name: 'G', username: 'guestx', role: 'guest' }, 400));

  console.log('Student registration');
  let sid, creds;
  await t('admission wizard creates student, logins, invoices', async () => {
    const r = await call('admin', 'POST', '/students', { first_name: 'Test', last_name: 'Student', course_id: 10, section: 'A', gender: 'M', admission_date: attDay, father_name: 'Father T', father_phone: '9811111111', siblings: [{ name: 'Bro', age: 8 }] });
    sid = r.student.id; creds = r.credentials; ok(r.invoices > 0 && creds.student.password && creds.parent);
  });
  await t('new student can login', async () => { tok.newstu = (await call(null, 'POST', '/auth/login', { username: creds.student.username, password: creds.student.password })).token; });
  await t('student profile linked to fees/library/transport', async () => { const s = await call('admin', 'GET', '/students/' + sid); ok(s.siblings.length === 1 && s.invoices.length && s.dues); });
  await t('update student', () => call('admin', 'PUT', '/students/' + sid, { city: 'Mussoorie', siblings: [] }));
  await t('admission number uses the school prefix', async () => ok(/^GW\d{7}$/.test((await call('admin', 'GET', '/students/' + sid)).admission_no)));
  await t('section is checked against the class', async () => {
    await call('admin', 'POST', '/students', { first_name: 'X', course_id: 10, section: 'Z' }, 400);  // does not exist
    await call('admin', 'POST', '/students', { first_name: 'X', course_id: 10 }, 400);               // class has sections -> required
    const r = await call('admin', 'POST', '/students', { first_name: 'Case', course_id: 10, section: 'b' }); ok(r.student.section === 'B', 'case not normalised');
  });
  await t('roll no: auto per section, duplicates blocked', async () => {
    const s = await call('admin', 'GET', '/students/' + sid); ok(s.roll_no === 5, 'roll ' + s.roll_no);
    await call('admin', 'POST', '/students', { first_name: 'Dup', course_id: 10, section: 'A', roll_no: 1 }, 400);
  });
  await t('future date of birth rejected', () => call('admin', 'POST', '/students', { first_name: 'Y', course_id: 10, section: 'A', dob: '2999-01-01' }, 400));
  await t('class change from edit form is recorded', async () => {
    const r = await call('admin', 'POST', '/students', { first_name: 'Mover', course_id: 10, section: 'A' });
    await call('admin', 'PUT', '/students/' + r.student.id, { section: 'B' });
    const s = await call('admin', 'GET', '/students/' + r.student.id); ok(s.section === 'B' && s.movements[0].movement_type === 'Section Change');
  });
  await t('reset student password', async () => ok((await call('admin', 'POST', `/students/${sid}/reset-password`, {})).password));

  console.log('Courses / Sections / Info');
  for (const [res, body] of [['courses', { name: 'Nursery', code: 'NUR' }], ['notices', { title: 'Test notice', audience: 'All' }]]) {
    await t(`CRUD ${res}`, async () => { const r = await call('admin', 'POST', '/r/' + res, body); await call('admin', 'PUT', `/r/${res}/${r.id}`, body); await call('admin', 'DELETE', `/r/${res}/${r.id}`); });
  }
  await t('class with students cannot be deleted', () => call('admin', 'DELETE', '/r/courses/10', null, 400));
  await t('school defines its own sections (any names, per class)', async () => {
    const c = await call('admin', 'POST', '/r/courses', { name: 'Pre-School', code: 'PRE' });
    // no sections yet: students are admitted without a section, a section is refused
    const k1 = (await call('admin', 'POST', '/students', { first_name: 'Tiny', course_id: c.id, generate_fees: false })).student; ok(k1.section === null);
    await call('admin', 'POST', '/students', { first_name: 'Tiny2', course_id: c.id, section: 'A' }, 400);
    // first section created: existing students of the class move into it
    const s1 = await call('admin', 'POST', '/r/sections', { course_id: c.id, name: 'Rose', capacity: 2 });
    ok((await call('admin', 'GET', '/students/' + k1.id)).section === 'Rose', 'not adopted');
    await call('admin', 'POST', '/r/sections', { course_id: c.id, name: 'rose' }, 400); // duplicate (case-insensitive)
    await call('admin', 'POST', '/r/sections', { course_id: c.id, name: 'Lily' });
    await call('admin', 'POST', '/students', { first_name: 'Tiny3', course_id: c.id, section: 'Rose', generate_fees: false });
    await call('admin', 'POST', '/students', { first_name: 'Tiny4', course_id: c.id, section: 'Rose' }, 400); // capacity 2 reached
    await call('admin', 'PUT', '/r/sections/' + s1.id, { capacity: 1 }, 400); // below current strength
    // rename follows the students
    await call('admin', 'PUT', '/r/sections/' + s1.id, { name: 'Red Rose' });
    ok((await call('admin', 'GET', '/students/' + k1.id)).section === 'Red Rose', 'rename did not cascade');
    await call('admin', 'DELETE', '/r/sections/' + s1.id, null, 400); // has students
    // closed section: kept for history, no new admissions
    await call('admin', 'PUT', '/r/sections/' + s1.id, { is_active: false });
    await call('admin', 'POST', '/students', { first_name: 'Tiny5', course_id: c.id, section: 'Red Rose' }, 400);
    ok((await call('admin', 'GET', '/lookup/sections?course_id=' + c.id)).length === 1, 'closed section listed');
  });
  await t('bulk sections + renumber roll numbers', async () => {
    const c = await call('admin', 'POST', '/r/courses', { name: 'Class 13' });
    const r = await call('admin', 'POST', '/sections/bulk', { course_ids: [c.id], names: 'Science, Commerce, Arts' }); ok(r.created === 3);
    ok((await call('admin', 'POST', '/sections/bulk', { course_ids: [c.id], names: 'science' })).skipped === 1);
    await call('admin', 'POST', '/students', { first_name: 'Zed', course_id: c.id, section: 'Science', generate_fees: false });
    await call('admin', 'POST', '/students', { first_name: 'Amy', course_id: c.id, section: 'Science', generate_fees: false });
    await call('admin', 'POST', '/sections/renumber', { course_id: c.id, section: 'Science', order: 'name' });
    const list = (await call('admin', 'GET', `/students?course_id=${c.id}&section=Science`)).rows; ok(list[0].first_name === 'Amy' && list[0].roll_no === 1);
  });
  await t('update school profile', () => call('admin', 'PUT', '/info/school', { tagline: 'Nurturing Minds, Shaping Futures' }));
  await t('subject + syllabus + fee structure', async () => {
    const s = await call('admin', 'POST', '/r/subjects', { course_id: 1, name: 'Music' });
    await call('admin', 'POST', '/r/syllabus', { subject_id: s.id, unit_no: 1, title: 'Rhythm' });
    await call('admin', 'POST', '/r/fee_structures', { course_id: 1, fee_type: 'Activity Fee', amount: 500, frequency: 'Yearly' });
  });

  console.log('Time table');
  await t('assign cell', async () => { const tt = await call('admin', 'GET', '/timetable?course_id=1&section=A'); const e = tt.entries[0]; await call('admin', 'PUT', '/timetable/cell', { course_id: 1, section: 'A', day_of_week: e.day_of_week, period_no: e.period_no, subject_id: e.subject_id, staff_id: e.staff_id, room: 'Lab-1' }); });
  await t('teacher / room clash detected', async () => {
    const tt = await call('admin', 'GET', '/timetable?course_id=10&section=A');
    const busy = tt.entries.find((x) => x.staff_id);
    const sub9 = (await call('admin', 'GET', '/lookup/subjects?course_id=9'))[0];
    // class 9 section B, same slot, with the teacher who is busy in class 10-A
    await call('admin', 'PUT', '/timetable/cell', { course_id: 9, section: 'B', day_of_week: busy.day_of_week, period_no: busy.period_no, subject_id: sub9.id, staff_id: busy.staff_id }, 409);
    await call('admin', 'PUT', '/timetable/cell', { course_id: 9, section: 'B', day_of_week: busy.day_of_week, period_no: busy.period_no, subject_id: sub9.id, staff_id: null, room: busy.room }, 409);
    await call('admin', 'PUT', '/timetable/cell', { course_id: 9, section: 'B', day_of_week: 1, period_no: 1, subject_id: busy.subject_id }, 400); // subject of another class
    await call('admin', 'PUT', '/timetable/cell', { course_id: 9, section: 'X', day_of_week: 1, period_no: 1, subject_id: sub9.id }, 400); // unknown section
  });
  await t('teacher-wise view', async () => ok((await call('teacher', 'GET', '/me/timetable')).entries.length > 0));

  console.log('Attendance');
  await t('mark attendance + parent SMS', async () => {
    const sheet = await call('teacher', 'GET', `/attendance/sheet?course_id=10&section=A&date=${attDay}`);
    const r = await call('teacher', 'POST', '/attendance/mark', { date: attDay, records: sheet.rows.map((x, i) => ({ student_id: x.student_id, status: i === 0 ? 'Absent' : 'Present' })) });
    // parents are told only about today's attendance (on a Sunday the test marks Saturday, so no message then)
    ok(attDay === today ? r.sms_sent > 0 : r.sms_sent === 0, 'sms_sent = ' + r.sms_sent);
  });
  await t('subject-wise attendance', () => call('teacher', 'POST', '/attendance/mark', { date: attDay, subject_id: 57, records: [{ student_id: sid, status: 'Present' }] }));
  await t('attendance in the future / bad status rejected', async () => {
    await call('teacher', 'POST', '/attendance/mark', { date: '2999-01-01', records: [{ student_id: sid, status: 'Present' }] }, 400);
    await call('teacher', 'POST', '/attendance/mark', { date: attDay, records: [{ student_id: sid, status: 'Holiday' }] }, 400);
  });
  await t('whole class sheet (all sections) and one section', async () => {
    const all = await call('teacher', 'GET', '/attendance/sheet?course_id=10'); const a = await call('teacher', 'GET', '/attendance/sheet?course_id=10&section=A');
    ok(all.rows.length > a.rows.length && a.rows.every((x) => x.section === 'A'));
  });
  await t('reports (class/student/summary)', async () => {
    await call('admin', 'GET', '/attendance/report/class?course_id=10&section=A');
    const s = await call('admin', 'GET', `/attendance/report/student/${sid}`); ok(s.summary.total >= 1);
    const sum = await call('admin', 'GET', `/attendance/report/summary?from=${attDay}&to=${attDay}`); ok(sum.classWise.length && sum.subjectWise.length);
  });
  await t('parent got notification', async () => ok(attDay !== today || (await call('parent', 'GET', '/auth/notifications')).some((n) => n.title === 'Attendance update')));

  console.log('Exams');
  await t('marks entry & class report', async () => {
    const ex = await call('teacher', 'POST', '/r/exams', { name: 'Unit Test 2', course_id: 10, exam_date: today });
    await call('teacher', 'POST', '/exams/marks', { exam_id: ex.id, subject_id: 57, topic: 'Overall', max_marks: 50, records: [{ student_id: sid, obtained: 44 }] });
    await call('teacher', 'POST', '/exams/marks', { exam_id: ex.id, subject_id: 57, max_marks: 50, records: [{ student_id: sid, obtained: 60 }] }, 400);
    await call('teacher', 'POST', '/exams/marks', { exam_id: ex.id, subject_id: 57, max_marks: 50, records: [{ student_id: sid, obtained: -5 }] }, 400);
    await call('teacher', 'POST', '/exams/marks', { exam_id: ex.id, subject_id: 1, max_marks: 50, records: [{ student_id: sid, obtained: 5 }] }, 400); // subject of class 1
    ok((await call('teacher', 'GET', `/exams/report/class/${ex.id}?section=B`)).rows.every((x) => x.section === 'B'));
    const r = await call('teacher', 'GET', '/exams/report/class/' + ex.id); ok(r.rows.find((x) => x.id === sid).rank === 1);
  });
  await t('student sees own reports', async () => ok((await call('student', 'GET', '/me/reports')).length > 0));

  console.log('Library');
  let issueId;
  await t('add book', async () => { const b = await call('librarian', 'POST', '/r/books', { title: 'Test Book', item_type: 'Book', total_copies: 2, price: 300, for_sale: true, sale_price: 250 }); ok(b.accession_no && b.available_copies === 2); });
  await t('add magazine / newspaper / CD', async () => { for (const ty of ['Magazine', 'Newspaper', 'CD']) await call('librarian', 'POST', '/r/books', { title: 'T ' + ty, item_type: ty, total_copies: 1 }); });
  await t('issue book', async () => { const r = await call('librarian', 'POST', '/library/issue', { book_id: 1, borrower_type: 'Student', student_id: sid }); issueId = r.id; });
  await t('duplicate issue blocked', () => call('librarian', 'POST', '/library/issue', { book_id: 1, borrower_type: 'Student', student_id: sid }, 400));
  await t('return in the future rejected', () => call('librarian', 'POST', `/library/return/${issueId}`, { return_date: '2999-01-01' }, 400));
  await t('return late with fine & discount', async () => {
    const od = (await call('librarian', 'GET', '/library/issues?overdue=true'))[0];
    const r = await call('librarian', 'POST', `/library/return/${od.id}`, { fine_discount: 2, fine_paid: true });
    ok(r.fine > 0 && r.status === 'Returned');
    await call('librarian', 'POST', `/library/return/${issueId}`, {});
  });
  await t('issue to staff', async () => { const b = await call('librarian', 'POST', '/r/books', { title: 'Staff Book', total_copies: 1 }); await call('librarian', 'POST', '/library/issue', { book_id: b.id, borrower_type: 'Staff', staff_id: 1 }); await call('librarian', 'DELETE', '/r/books/' + b.id, null, 400); });
  await t('members & dues', async () => ok((await call('librarian', 'GET', '/library/members?type=Staff')).length));
  await t('purchase increases stock', async () => {
    const before = (await call('librarian', 'GET', '/r/books/3')).total_copies;
    await call('librarian', 'POST', '/library/purchases', { book_id: 3, quantity: 4, unit_price: 100 });
    ok((await call('librarian', 'GET', '/r/books/3')).total_copies === before + 4);
  });
  await t('fine settings', () => call('librarian', 'PUT', '/library/settings', { fine_per_day: 3 }));
  await t('student catalogue search', async () => ok((await call('student', 'GET', '/me/catalogue?q=physics')).length));
  await t('shopping cart order → approve → deliver', async () => {
    const book = (await call('student', 'GET', '/me/catalogue?for_sale=true'))[0];
    const o = await call('student', 'POST', '/me/orders', { items: [{ book_id: book.id, quantity: 1 }], contact_name: 'A', contact_phone: '1' });
    await call('librarian', 'PUT', `/library/orders/${o.id}/status`, { status: 'Approved' });
    await call('librarian', 'PUT', `/library/orders/${o.id}/status`, { status: 'Delivered' });
  });

  console.log('Inventory');
  await t('item + stock in/out + over-issue blocked', async () => {
    const it = await call('accountant', 'POST', '/r/inventory_items', { name: 'Test Chairs', category: 'Furniture', quantity: 5, unit_price: 1000 });
    await call('accountant', 'POST', '/inventory/transactions', { item_id: it.id, txn_type: 'IN', quantity: 10 });
    await call('accountant', 'POST', '/inventory/transactions', { item_id: it.id, txn_type: 'OUT', quantity: 3, issued_to: 'Class 5' });
    ok((await call('accountant', 'GET', '/r/inventory_items/' + it.id)).quantity === 12);
    await call('accountant', 'POST', '/inventory/transactions', { item_id: it.id, txn_type: 'OUT', quantity: 100 }, 400);
  });
  await t('summary incl. library stock', async () => ok((await call('accountant', 'GET', '/inventory/summary')).library.copies > 0));

  console.log('Transport');
  await t('vehicle + route + enroll + collect', async () => {
    const v = await call('accountant', 'POST', '/r/vehicles', { vehicle_no: 'UK07-TEST-1', capacity: 30 });
    const r = await call('accountant', 'POST', '/r/transport_routes', { name: 'Test Route', vehicle_id: v.id, monthly_fee: 1000 });
    const e = await call('accountant', 'POST', '/r/transport_enrollments', { student_id: sid, route_id: r.id, start_date: today, valid_till: today });
    ok(e.pass_no && e.monthly_fee === 1000);
    await call('accountant', 'POST', `/transport/enrollments/${e.id}/collect`, { amount: 3000, months: 3, extend: true });
    const e2 = await call('accountant', 'GET', '/r/transport_enrollments/' + e.id); ok(e2.fee_paid === 3000 && e2.valid_till > today);
  });

  console.log('Fees');
  let rcp;
  await t('collect partial + full payment', async () => {
    const d = await call('accountant', 'GET', '/fees/student/' + sid);
    const inv = d.invoices.filter((i) => i.status === 'Unpaid');
    const r = await call('accountant', 'POST', '/fees/collect', { student_id: sid, payment_mode: 'UPI', reference_no: 'UPI1', fine: 50, allocations: [{ invoice_id: inv[0].id, amount: inv[0].amount }, { invoice_id: inv[1].id, amount: 100 }] });
    rcp = r.receipt_no;
    const d2 = await call('accountant', 'GET', '/fees/student/' + sid);
    ok(d2.invoices.find((i) => i.id === inv[0].id).status === 'Paid' && d2.invoices.find((i) => i.id === inv[1].id).status === 'Partial');
  });
  await t('negative discount / future date / paid invoice edit blocked', async () => {
    const d = await call('accountant', 'GET', '/fees/student/' + sid); const i = d.invoices.find((x) => x.status === 'Unpaid');
    await call('accountant', 'POST', '/fees/collect', { student_id: sid, discount: -500, allocations: [{ invoice_id: i.id, amount: 1 }] }, 400);
    await call('accountant', 'POST', '/fees/collect', { student_id: sid, payment_date: '2999-01-01', allocations: [{ invoice_id: i.id, amount: 1 }] }, 400);
    const paid = d.invoices.find((x) => x.status === 'Paid');
    await call('accountant', 'PUT', '/r/fee_invoices/' + paid.id, { amount: 1 }, 400);
    await call('accountant', 'DELETE', '/r/fee_invoices/' + paid.id, null, 400);
    await call('accountant', 'DELETE', '/r/fee_payments/1', null, 405);
  });
  await t('overpayment blocked', async () => {
    const d = await call('accountant', 'GET', '/fees/student/' + sid); const i = d.invoices.find((x) => x.status === 'Unpaid');
    await call('accountant', 'POST', '/fees/collect', { student_id: sid, allocations: [{ invoice_id: i.id, amount: i.amount + 1 }] }, 400);
  });
  await t('receipt', async () => ok((await call('accountant', 'GET', '/fees/receipt/' + rcp)).lines.length === 2));
  await t('student views own receipt', async () => { const r = await fetch(BASE + '/me/receipt/' + rcp, { headers: { 'X-School': SCHOOL, Authorization: 'Bearer ' + tok.newstu } }); ok(r.ok); });
  await t('security deposit refund', async () => {
    const d = await call('accountant', 'GET', '/fees/student/' + sid); const dep = d.invoices.find((i) => i.fee_type === 'Security Deposit');
    await call('accountant', 'POST', '/fees/collect', { student_id: sid, allocations: [{ invoice_id: dep.id, amount: dep.amount }] });
    await call('accountant', 'POST', '/fees/refund', { invoice_id: dep.id });
    await call('accountant', 'POST', '/fees/refund', { invoice_id: dep.id }, 400);
  });
  await t('generate invoices for class', async () => { const r = await call('accountant', 'POST', '/fees/generate', { course_id: 10, fee_type: 'Tuition Fee', description: 'Tuition Fee - January 2027', due_date: '2027-01-10' }); ok(r.created > 0); });
  await t('fee reports', async () => { const s = await call('accountant', 'GET', '/fees/reports/summary'); ok(s.totals.collected > 0 && s.byCourse.length && s.byMode.length); await call('accountant', 'GET', '/fees/reports/pending'); await call('accountant', 'GET', '/fees/reports/deposits'); });

  console.log('HR & Payroll');
  let staffId;
  await t('new appointment + login', async () => {
    const s = await call('admin', 'POST', '/r/staff', { first_name: 'New', last_name: 'Teacher', basic_salary: 30000, allowances: 5000, staff_type: 'Guest' }); staffId = s.id; ok(s.staff_no);
    const c = await call('admin', 'POST', `/hr/staff/${s.id}/account`, { role: 'teacher' }); tok.newt = (await call(null, 'POST', '/auth/login', { username: c.username, password: c.password })).token;
  });
  await t('staff attendance bulk', () => call('admin', 'POST', '/hr/attendance/bulk', { date: attDay, records: [{ staff_id: staffId, status: 'Absent' }] }));
  await t('teacher applies leave → admin approves', async () => {
    const res = await fetch(BASE + '/me/leaves', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-School': SCHOOL, Authorization: 'Bearer ' + tok.newt }, body: JSON.stringify({ leave_type: 'Unpaid', start_date: today.slice(0, 8) + '01', end_date: today.slice(0, 8) + '02' }) });
    const l = await res.json(); ok(res.ok, JSON.stringify(l));
    await call('admin', 'PUT', `/hr/leaves/${l.id}/decision`, { status: 'Approved' });
  });
  await t('development record + advance', async () => {
    await call('admin', 'POST', '/r/staff_development', { staff_id: staffId, title: 'B.Ed', dev_type: 'Further Study' });
    await call('admin', 'POST', '/r/salary_advances', { staff_id: staffId, amount: 4000 });
  });
  await t('payroll: leave deduction + advance recovery + pay', async () => {
    await call('accountant', 'POST', '/hr/payroll/generate', { month: today.slice(0, 7) });
    const p = (await call('accountant', 'GET', `/r/payroll?pay_month=${today.slice(0, 7)}&staff_id=${staffId}`)).rows[0];
    ok(p.leave_deduction > 0 && p.advance_deduction === 4000, JSON.stringify(p));
    await call('accountant', 'POST', `/hr/payroll/${p.id}/pay`, { transfer_ref: 'NEFT1' });
    const adv = (await call('accountant', 'GET', `/r/salary_advances?staff_id=${staffId}`)).rows[0]; ok(adv.status === 'Recovered');
    await call('accountant', 'GET', `/hr/payroll/${p.id}/slip`);
  });
  await t('HR reports', () => call('admin', 'GET', '/hr/reports'));

  console.log('Promotion / Transfer');
  await t('section change & TC', async () => {
    await call('admin', 'POST', '/promotion/transfer', { student_id: sid, movement_type: 'Section Change', to_section: 'B' });
    ok((await call('admin', 'GET', '/students/' + sid)).section === 'B');
  });
  await t('bulk promotion', async () => {
    const r = await call('admin', 'POST', '/promotion/promote', { student_ids: [sid], to_course_id: 11, to_section: 'A', academic_year: '2027-28' }); ok(r.count === 1);
    ok((await call('admin', 'GET', '/promotion/history?student_id=' + sid)).length >= 2);
    const s = await call('admin', 'GET', '/students/' + sid); ok(s.course_id === 11 && s.section === 'A' && s.academic_year === '2027-28');
  });
  await t('promotion keeping each section (A→A, B→B) with new roll numbers', async () => {
    const c9 = (await call('admin', 'GET', '/students?course_id=9&limit=100')).rows;
    const r = await call('admin', 'POST', '/promotion/promote', { student_ids: c9.map((x) => x.id), to_course_id: 10, keep_section: true, academic_year: '2027-28' }); ok(r.count === c9.length);
    const c10 = (await call('admin', 'GET', '/students?course_id=10&limit=100')).rows;
    for (const sec of ['A', 'B']) { const rolls = c10.filter((x) => x.section === sec).map((x) => x.roll_no); ok(new Set(rolls).size === rolls.length, 'duplicate roll in ' + sec); }
    await call('admin', 'POST', '/promotion/promote', { student_ids: [c9[0].id], to_course_id: 10, to_section: 'Nope', academic_year: '2027-28' }, 400);
  });
  await t('TC is blocked while dues are pending (unless forced)', async () => {
    const mine = [(await call('student', 'GET', '/auth/me')).student.id, ...(await call('parent', 'GET', '/auth/me')).children.map((c) => c.id), sid];
    const st = (await call('admin', 'GET', '/fees/reports/pending')).find((x) => !mine.includes(x.student_id));
    const r = await fetch(BASE + '/promotion/transfer', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-School': SCHOOL, Authorization: 'Bearer ' + tok.admin }, body: JSON.stringify({ student_id: st.student_id, movement_type: 'TC' }) });
    ok(r.status === 409);
    await call('admin', 'POST', '/promotion/transfer', { student_id: st.student_id, movement_type: 'TC', force: true });
    ok((await call('admin', 'GET', '/students/' + st.student_id)).status === 'Transferred');
    await call('admin', 'POST', '/promotion/transfer', { student_id: st.student_id, movement_type: 'Section Change', to_section: 'A' }, 400); // not active any more
  });

  console.log('Certificates / Finance / Assets');
  await t('award certificate', async () => ok((await call('admin', 'POST', '/r/certificates_awarded', { student_id: sid, certificate_type_id: 1, award_date: today })).certificate_no));
  await t('journal entry + ledger + summary', async () => {
    await call('accountant', 'POST', '/r/journal_entries', { entry_type: 'Expense', category: 'Test', amount: 100, entry_date: today });
    ok((await call('accountant', 'GET', '/finance/ledger')).length > 100);
    const s = await call('accountant', 'GET', '/finance/summary'); ok(s.totals.income > 0 && s.bySource.length > 3);
  });
  await t('asset + component + maintenance', async () => {
    const a = await call('accountant', 'POST', '/r/assets', { name: 'Laptop', category: 'IT', purchase_price: 60000, purchase_date: '2025-01-01', depreciation_rate: 20 });
    await call('accountant', 'POST', '/r/asset_components', { asset_id: a.id, name: 'Charger', cost: 2000 });
    await call('accountant', 'POST', '/r/asset_maintenance', { asset_id: a.id, cost: 1500, next_due: '2027-06-01' });
    const a2 = await call('accountant', 'GET', '/r/assets/' + a.id); ok(a2.current_value < 60000 && a2.next_maintenance === '2027-06-01');
    await call('accountant', 'GET', '/assets/report');
  });

  console.log('Canteen');
  await t('generate → issue → consume → reports', async () => {
    const g = await call('accountant', 'POST', '/canteen/coupons/generate', { count: 3, value: 40 });
    await call('accountant', 'POST', '/canteen/coupons/issue', { student_id: sid, count: 2, value: 40 });
    const code = (await call('accountant', 'GET', `/r/canteen_coupons?student_id=${sid}&status=Issued`)).rows[0].code;
    await call('accountant', 'POST', '/canteen/coupons/consume', { code, amount: 30 }, 400); // wrong value
    await call('accountant', 'POST', '/canteen/coupons/consume', { code, amount: 40 });
    await call('accountant', 'POST', '/canteen/coupons/consume', { code, amount: 40 }, 400); // reuse
    await call('accountant', 'POST', '/canteen/coupons/consume', { code: g.codes[2], amount: 40 }, 400); // not issued
    await call('accountant', 'POST', '/r/canteen_receipts', { description: 'Tea', amount: 20 });
    const r = await call('accountant', 'GET', '/canteen/report'); ok(r.receipts.non_coupon_count > 0);
  });

  console.log('Communication');
  await t('messages two-way (parent ↔ teacher)', async () => {
    const contacts = await call('parent', 'GET', '/comm/contacts'); const tch = contacts.find((c) => c.role === 'teacher'); ok(tch);
    await call('parent', 'POST', '/comm/messages', { to_user: tch.id, body: 'Hello' });
  });
  await t('student cannot message another student', async () => {
    const u = await call('admin', 'GET', '/system/users?role=student'); await call('student', 'POST', '/comm/messages', { to_user: u[0].id, body: 'hi' }, 403);
  });
  await t('Q&A ask & answer', async () => { const q = await call('student', 'POST', '/comm/qa', { question: 'What is pi?', subject_id: 57 }); await call('teacher', 'PUT', `/comm/qa/${q.id}/answer`, { answer: '3.14159' }); });
  await t('online test create & attempt', async () => {
    const q = await call('teacher', 'POST', '/comm/quizzes', { title: 'T', course_id: 10, questions: [{ question: '1+1', options: ['1', '2'], correct_index: 1 }] });
    const s = await call('student', 'GET', '/comm/quizzes/' + q.id); ok(s.questions[0].correct_index === undefined, 'answer leaked');
    const r = await call('student', 'POST', `/comm/quizzes/${q.id}/attempt`, { answers: [1] }); ok(r.score === 1);
  });
  await t('virtual classroom chat (public & private)', async () => {
    const rooms = await call('student', 'GET', '/comm/classrooms'); ok(rooms.length);
    await call('student', 'POST', `/comm/classrooms/${rooms[0].id}/messages`, { body: 'Doubt' });
    await call('student', 'POST', `/comm/classrooms/${rooms[0].id}/messages`, { body: 'Private doubt', to_user: 'tutor' });
    const other = await call('parent', 'GET', `/comm/classrooms/${rooms[0].id}/messages`); // parent of same class student
    ok(!other.some((m) => m.body === 'Private doubt'), 'private leaked');
  });
  await t('forum topic & replies (all roles)', async () => { const tp = await call('parent', 'POST', '/comm/forum', { title: 'Q', body: 'x' }); await call('student', 'POST', `/comm/forum/${tp.id}/replies`, { body: 'ans' }); await call('parent', 'PUT', `/comm/forum/${tp.id}/solved`); });
  await t('parent-teacher remark & reply', async () => {
    const kids = (await call('parent', 'GET', '/auth/me')).children; const rm = await call('teacher', 'POST', '/comm/remarks', { student_id: kids[0].id, body: 'Good work' });
    await call('parent', 'POST', `/comm/remarks/${rm.id}/comments`, { body: 'Thanks' });
  });

  console.log('Self-service');
  await t('student updates contact (cannot change class)', async () => {
    const s = await call('student', 'PUT', '/me/student', { phone: '9000011111', course_id: 1 }); ok(s.phone === '9000011111' && s.course_id === 10);
  });
  await t('dashboards for all roles', async () => { for (const r of ['admin', 'teacher', 'accountant', 'librarian', 'student', 'parent']) await call(r, 'GET', '/dashboard'); });

  console.log('System management');
  await t('create user, reset, deactivate', async () => {
    const u = await call('admin', 'POST', '/system/users', { name: 'Parent Two', username: 'parent2', role: 'parent', email: 'p2@x.com', phone: '900' });
    await call('admin', 'PUT', '/system/users/' + u.id, { is_active: true });
    ok((await call('admin', 'GET', '/system/users?q=parent2'))[0].email === 'p2@x.com', 'email wiped by toggle');
    await call('admin', 'POST', `/system/users/${u.id}/reset-password`, {}); await call('admin', 'DELETE', '/system/users/' + u.id);
    await call(null, 'POST', '/auth/login', { username: 'parent2', password: u.password }, 401);
  });
  await t('no privilege escalation by non-admins', async () => {
    await call('accountant', 'POST', `/hr/staff/${staffId}/account`, { role: 'admin' }, 403);   // accountant has HR edit by default
    await call('admin', 'PUT', '/system/permissions', { rows: [{ role: 'accountant', module: 'system', can_view: true, can_edit: true }] });
    await call('accountant', 'PUT', '/system/permissions', { rows: [{ role: 'accountant', module: 'students', can_view: true, can_edit: true }] }, 403);
    await call('accountant', 'POST', '/system/users', { name: 'Evil', username: 'evil', role: 'admin' }, 403);
    await call('admin', 'PUT', '/system/permissions', { rows: [{ role: 'accountant', module: 'system', can_view: false, can_edit: false }] });
  });
  await t('payroll / leave / payment records cannot be tampered with', async () => {
    const p = (await call('accountant', 'GET', `/r/payroll?status=Paid&limit=1`)).rows[0];
    await call('accountant', 'PUT', '/r/payroll/' + p.id, { bonus: 99999 }, 400);
    await call('accountant', 'DELETE', '/r/payroll/' + p.id, null, 400);
    const l = (await call('admin', 'GET', '/r/leaves?status=Approved&limit=1')).rows[0];
    await call('admin', 'DELETE', '/r/leaves/' + l.id, null, 400);
    await call('admin', 'PUT', `/hr/leaves/${l.id}/decision`, { status: 'Rejected' }, 400);
  });
  await t('only real images can be uploaded', async () => {
    const fd = new FormData(); fd.append('file', new Blob(['<svg onload="alert(1)"/>'], { type: 'image/svg+xml' }), 'x.svg');
    const r = await fetch(BASE + '/upload', { method: 'POST', headers: { 'X-School': SCHOOL, Authorization: 'Bearer ' + tok.admin }, body: fd }); ok(r.status === 400);
  });
  await t('settings: only known keys, validated', async () => {
    await call('admin', 'PUT', '/system/settings', { current_academic_year: '2026-2027' }, 400);
    await call('admin', 'PUT', '/system/settings', { admission_prefix: 'gw' });
    ok(!('schema_version' in (await call('admin', 'GET', '/system/settings'))));
  });
  await t('permission change takes effect', async () => {
    await call('admin', 'PUT', '/system/permissions', { rows: [{ role: 'librarian', module: 'canteen', can_view: true, can_edit: false }] });
    await call('librarian', 'GET', '/canteen/report');
    await call('admin', 'PUT', '/system/permissions', { rows: [{ role: 'librarian', module: 'canteen', can_view: false, can_edit: false }] });
    await call('librarian', 'GET', '/canteen/report', null, 403);
  });
  await t('backup create → restore', async () => {
    const b = await call('admin', 'POST', '/system/backups');
    const before = (await call('admin', 'GET', '/students?limit=1')).total;
    await call('admin', 'POST', '/students', { first_name: 'Temp', course_id: 1, section: 'A' });
    await call('admin', 'POST', `/system/backups/${b.id}/restore`);
    tok.admin = (await call(null, 'POST', '/auth/login', { username: 'admin', password: 'admin123' })).token;
    ok((await call('admin', 'GET', '/students?limit=1')).total === before, 'restore mismatch');
    await call('admin', 'POST', '/students', { first_name: 'AfterRestore', course_id: 1, section: 'A' }); // sequences OK
  });
  await t('soft delete student', async () => { await call('admin', 'DELETE', '/students/' + sid); ok((await call('admin', 'GET', '/students/' + sid)).status === 'Inactive'); });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
