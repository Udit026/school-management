/* Tests of the automation features: monthly invoices, payroll, daily summary, automatic substitutes, time table generator,
   online admission form, leave / document requests of students, audit log.
   Run with the server running on a freshly seeded database:  npm run test:automation   (re-seed afterwards with npm run db:init) */
const BASE = process.env.API || 'http://localhost:5000/api';
const SCHOOL = process.env.SCHOOL || 'demo';
let pass = 0, fail = 0;
const tok = {};
async function call(role, method, url, body, expectStatus, headers = {}) {
  const res = await fetch(BASE + url, { method, headers: { 'Content-Type': 'application/json', 'X-School': SCHOOL, ...(tok[role] ? { Authorization: 'Bearer ' + tok[role] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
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
const month = today.slice(0, 7);
const prevMonth = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return iso(d).slice(0, 7); })();
// next working day (not Sunday, not a holiday of the demo calendar) from n days ahead
async function nextWorkDay(n = 1) {
  const cal = await call('admin', 'GET', `/calendar?from=${addDays(n)}&to=${addDays(n + 20)}`);
  for (let i = n; i < n + 20; i++) {
    const d = addDays(i); const wd = new Date(d + 'T00:00').getDay();
    if (wd === 0) continue;
    if (cal.events.some((e) => e.event_type === 'Holiday' && e.audience !== 'Staff' && d >= e.start_date && d <= e.end_date)) continue;
    return d;
  }
}

(async () => {
  for (const [u, p] of [['admin', 'admin123'], ['teacher', 'teacher123'], ['accountant', 'account123'], ['student', 'student123'], ['parent', 'parent123'], ['librarian', 'library123']]) {
    await t(`login ${u}`, async () => { tok[u] = (await call(null, 'POST', '/auth/login', { username: u, password: p })).token; });
  }
  const me = await call('student', 'GET', '/me/student');

  console.log('Settings');
  await t('automation is off by default and its settings are checked', async () => {
    const s = await call('admin', 'GET', '/system/settings');
    ok(s.auto_invoices === 'false' && s.auto_payroll === 'false' && s.auto_substitute === 'false' && s.daily_summary === 'false' && s.online_admission === 'false', 'not off');
    await call('admin', 'PUT', '/system/settings', { auto_invoice_day: '29' }, 400);
    await call('admin', 'PUT', '/system/settings', { daily_summary_hour: '5' }, 400);
    await call('teacher', 'POST', '/system/automation/run', null, 403);
  });
  await t('nothing runs while everything is off', async () => {
    const r = await call('admin', 'POST', '/system/automation/run');
    ok(!r.invoices && !r.payroll && !r.summary, JSON.stringify(r));
  });

  console.log('Monthly invoices');
  let inv1;
  await t('switched on: this month\'s monthly fees are made once, for every student who does not have them', async () => {
    const before = (await call('admin', 'GET', `/r/fee_invoices?limit=2000`)).rows;
    await call('admin', 'PUT', '/system/settings', { auto_invoices: true, auto_invoice_day: '1', auto_invoice_due_days: '10' });
    const r = await call('admin', 'POST', '/system/automation/run');
    ok(r.invoices && r.invoices.month === month, JSON.stringify(r));
    inv1 = r.invoices;
    const after = (await call('admin', 'GET', `/r/fee_invoices?limit=2000`)).rows;
    ok(after.length === before.length + r.invoices.created, `created ${r.invoices.created}, rows ${before.length} -> ${after.length}`);
    // nobody has two invoices of the same monthly fee for this month
    const label = new Date(month + '-01T00:00').toLocaleString('en-IN', { month: 'long', year: 'numeric' });
    const seen = new Set();
    for (const i of after.filter((x) => (x.description || '').endsWith(label))) { const k = i.student_id + '|' + i.fee_type; ok(!seen.has(k), 'twice: ' + k); seen.add(k); }
  });
  await t('running again this month does nothing', async () => {
    const r = await call('admin', 'POST', '/system/automation/run');
    ok(!r.invoices, JSON.stringify(r));
    const s = await call('admin', 'GET', '/system/settings');
    ok(s.automation_status.auto_invoice_last === month);
  });
  await t('fee types due: monthly every month, quarterly in Apr/Jul/Oct/Jan, yearly in April', async () => {
    const { feeTypesDueIn } = require('../src/automation');
    const fs = [{ fee_type: 'T', frequency: 'Monthly' }, { fee_type: 'Q', frequency: 'Quarterly' }, { fee_type: 'Y', frequency: 'Yearly' }, { fee_type: 'O', frequency: 'One-time' }];
    ok(JSON.stringify(feeTypesDueIn(fs, '2026-12')) === '["T"]');
    ok(JSON.stringify(feeTypesDueIn(fs, '2027-01')) === '["T","Q"]');
    ok(JSON.stringify(feeTypesDueIn(fs, '2026-04')) === '["T","Q","Y"]');
  });
  await t('manual "Generate invoices" works as before', async () => {
    const r = await call('accountant', 'POST', '/fees/generate', { fee_type: 'Tuition Fee', due_date: `${month}-10` });
    ok(r.created === 0 && r.skipped > 0, JSON.stringify(r));
    await call('accountant', 'POST', '/fees/generate', { fee_type: 'Tuition Fee' }, 400);
  });

  console.log('Payroll');
  await t('payroll of last month is made once; a month HR already worked on is not touched', async () => {
    await call('admin', 'PUT', '/system/settings', { auto_payroll: true, auto_payroll_day: '1' });
    const before = (await call('admin', 'GET', `/r/payroll?pay_month=${prevMonth}&limit=500`)).rows;
    const r = await call('admin', 'POST', '/system/automation/run');
    ok(r.payroll && r.payroll.month === prevMonth, JSON.stringify(r));
    const after = (await call('admin', 'GET', `/r/payroll?pay_month=${prevMonth}&limit=500`)).rows;
    if (before.length) ok(r.payroll.already && after.length === before.length && JSON.stringify(after.map((x) => x.net_salary)) === JSON.stringify(before.map((x) => x.net_salary)), 'existing payroll changed');
    else ok(r.payroll.generated > 0 && after.length === r.payroll.generated, 'not generated');
    ok(!(await call('admin', 'POST', '/system/automation/run')).payroll, 'ran twice');
  });
  await t('manual payroll still checks the month', async () => {
    await call('accountant', 'POST', '/hr/payroll/generate', { month: '2999-01' }, 400);
    await call('accountant', 'POST', '/hr/payroll/generate', { month: 'x' }, 400);
  });

  console.log('Daily summary');
  await t('the principal sees today in numbers; others cannot', async () => {
    const d = await call('admin', 'GET', '/dashboard/summary');
    ok(d.date === today && typeof d.students === 'number' && d.attendance && d.fees && d.pending && d.text, JSON.stringify(d).slice(0, 200));
    await call('teacher', 'GET', '/dashboard/summary', null, 403);
  });
  await t('switched on: the summary goes to the administrators once a day', async () => {
    await call('admin', 'PUT', '/system/settings', { daily_summary: true, daily_summary_hour: '12' });
    const hour = new Date().getHours();
    const r = await call('admin', 'POST', '/system/automation/run');
    if (hour >= 12) {
      ok(r.summary && r.summary.sent, JSON.stringify(r));
      ok((await call('admin', 'GET', '/auth/notifications')).some((n) => n.title.startsWith('Today at school')), 'no notification');
      ok(!(await call('admin', 'POST', '/system/automation/run')).summary, 'sent twice');
    } else ok(!r.summary, 'sent before the time');
  });

  console.log('Automatic substitutes');
  const subDay = await nextWorkDay(2);
  const dowSub = new Date(subDay + 'T00:00').getDay() || 7;
  const staffList = (await call('admin', 'GET', '/r/staff?limit=500')).rows;
  const tt = await call('admin', 'GET', `/timetable?staff_id=${staffList[0].id}`);
  // a teacher who has periods that day
  let away = null;
  for (const s of staffList) {
    const e = (await call('admin', 'GET', `/timetable?staff_id=${s.id}`)).entries.filter((x) => x.day_of_week === dowSub);
    if (e.length >= 2 && s.user_role === 'teacher') { away = { ...s, periods: e.length }; break; }
  }
  void tt;
  await t('approving a leave arranges substitutes for the periods (when switched on)', async () => {
    ok(away, 'no teacher with periods on ' + subDay);
    await call('admin', 'PUT', '/system/settings', { auto_substitute: true });
    const l = await call('admin', 'POST', '/r/leaves', { staff_id: away.id, leave_type: 'Casual', start_date: subDay, end_date: subDay, reason: 'automation test' });
    const d = await call('admin', 'PUT', `/hr/leaves/${l.id}/decision`, { status: 'Approved' });
    ok(d.substitutes && d.substitutes.arranged + d.substitutes.unfilled.length === away.periods, JSON.stringify(d.substitutes));
    ok(d.substitutes.arranged > 0, 'none arranged');
    const s = await call('admin', 'GET', `/substitutions?date=${subDay}`);
    const mine = s.teachers.find((x) => x.id === away.id);
    ok(mine && mine.slots.filter((x) => x.substitution_id).length === d.substitutes.arranged, 'not shown in the list');
    // no substitute is in two places at once
    const seen = new Set();
    for (const a of s.arranged) { const k = a.substitute_staff_id + ':' + a.period_no; ok(!seen.has(k), 'double booked'); seen.add(k); }
  });
  await t('"arrange automatically" fills only what is still open, and not for a past date', async () => {
    const r = await call('admin', 'POST', '/substitutions/auto', { date: subDay });
    ok(r.arranged.length === 0, 'arranged again: ' + JSON.stringify(r));
    await call('admin', 'POST', '/substitutions/auto', { date: addDays(-3) }, 400);
    await call('teacher', 'POST', '/substitutions/auto', { date: subDay }, 403);
  });
  await t('switched off: approving a leave arranges nothing', async () => {
    await call('admin', 'PUT', '/system/settings', { auto_substitute: false });
    const other = staffList.find((s) => s.id !== away.id && s.user_role === 'teacher');
    const l = await call('admin', 'POST', '/r/leaves', { staff_id: other.id, leave_type: 'Casual', start_date: subDay, end_date: subDay, reason: 'x' });
    const d = await call('admin', 'PUT', `/hr/leaves/${l.id}/decision`, { status: 'Approved' });
    ok(!d.substitutes, 'arranged while off');
  });

  console.log('Time table generator');
  let gen, genClass;
  await t('a new class gets a full time table without any teacher clash', async () => {
    genClass = await call('admin', 'POST', '/r/courses', { name: 'Generator Test Class', code: 'GTC', sort_order: 99 });
    await call('admin', 'POST', '/sections/bulk', { course_ids: [genClass.id], names: 'X, Y' });
    // the demo teachers are busy almost all week, so the new class gets four new teachers (and one busy demo teacher for Art)
    const teachers = [];
    for (let i = 1; i <= 3; i++) teachers.push(await call('admin', 'POST', '/r/staff', { first_name: 'Gen' + i, last_name: 'Teacher', staff_type: 'Permanent', status: 'Active', basic_salary: 10000 }));
    teachers.push(staffList.find((s) => s.id === 12) || staffList[staffList.length - 1]);
    const names = ['English', 'Maths', 'Science', 'Art'];
    for (let i = 0; i < 4; i++) await call('admin', 'POST', '/r/subjects', { course_id: genClass.id, name: names[i], teacher_id: teachers[i].id, periods_per_week: i === 3 ? 2 : null });
    await call('admin', 'POST', '/r/subjects', { course_id: genClass.id, name: 'Bad', periods_per_week: 99 }, 400);
    gen = await call('admin', 'POST', '/timetable/generate', { groups: [{ course_id: genClass.id, section: 'X' }, { course_id: genClass.id, section: 'Y' }], mode: 'empty', seed: 7 });
    ok(gen.entries.length > 0 && gen.groups.length === 2, JSON.stringify(gen).slice(0, 300));
    // nothing is saved by the preview
    ok((await call('admin', 'GET', `/timetable?course_id=${genClass.id}&section=X`)).entries.length === 0, 'preview saved');
    // the same seed gives the same preview
    const again = await call('admin', 'POST', '/timetable/generate', { groups: [{ course_id: genClass.id, section: 'X' }, { course_id: genClass.id, section: 'Y' }], mode: 'empty', seed: 7 });
    ok(JSON.stringify(again.entries) === JSON.stringify(gen.entries), 'not repeatable');
    // Art needs 2 periods a week in each section, but its teacher is free only in a few periods: what cannot be placed is reported
    const artPlaced = gen.entries.filter((e) => e.subject_name === 'Art').length;
    const artShort = gen.unplaced.filter((u) => u.subject === 'Art').reduce((a, u) => a + u.short_by, 0);
    ok(artPlaced + artShort === 4, `Art placed ${artPlaced}, short ${artShort}`);
    // the three free teachers get all their periods: 42 slots - 2 Art = 40 shared, no gaps
    for (const sec of ['X', 'Y']) ok(gen.entries.filter((e) => e.section === sec && e.subject_name !== 'Art').length === 40, 'gaps in ' + sec);
  });
  await t('saving the preview: no teacher in two classes at once, nothing in breaks or on Sunday', async () => {
    const r = await call('admin', 'POST', '/timetable/generate/save', { groups: gen.groups.map((g) => ({ course_id: g.course_id, section: g.section })), mode: 'empty', entries: gen.entries });
    ok(r.saved > 0, JSON.stringify(r));
    const all = [];
    for (const s of (await call('admin', 'GET', '/r/staff?limit=500')).rows) all.push(...(await call('admin', 'GET', `/timetable?staff_id=${s.id}`)).entries);
    const seen = new Set();
    for (const e of all) { const k = `${e.staff_id}:${e.day_of_week}:${e.period_no}`; ok(!seen.has(k), 'teacher clash ' + k); seen.add(k); }
    const per = (await call('admin', 'GET', '/timetable?course_id=' + genClass.id + '&section=X'));
    const breaks = per.periods.filter((p) => p.is_break).map((p) => p.period_no);
    ok(per.entries.every((e) => e.day_of_week !== 7 && !breaks.includes(e.period_no)), 'break / Sunday used');
  });
  await t('"fill empty only" again adds nothing; "replace" makes it again', async () => {
    const g2 = await call('admin', 'POST', '/timetable/generate', { groups: [{ course_id: genClass.id, section: 'X' }], mode: 'empty', seed: 3 });
    ok(g2.entries.every((e) => e.kept), 'new cells in a full time table');
    const g3 = await call('admin', 'POST', '/timetable/generate', { groups: [{ course_id: genClass.id, section: 'X' }], mode: 'replace', seed: 3 });
    ok(g3.entries.length && g3.entries.every((e) => !e.kept), 'kept cells in replace');
    const r = await call('admin', 'POST', '/timetable/generate/save', { groups: [{ course_id: genClass.id, section: 'X' }], mode: 'replace', entries: g3.entries });
    ok(r.saved > 0);
  });
  await t('a preview with a wrong class or subject is refused; teachers cannot generate', async () => {
    await call('admin', 'POST', '/timetable/generate/save', { groups: [{ course_id: genClass.id, section: 'X' }], mode: 'empty', entries: [{ course_id: 10, section: 'A', day_of_week: 1, period_no: 1, subject_id: 1 }] }, 400);
    await call('admin', 'POST', '/timetable/generate', { groups: [{ course_id: genClass.id, section: 'Nope' }] }, 400);
    await call('teacher', 'POST', '/timetable/generate', { groups: [{ course_id: genClass.id, section: 'X' }] }, 403);
  });

  console.log('Online admission form');
  const pub = (method, url, body, status, headers) => call(null, method, '/public' + url, body, status, headers);
  const form = (o = {}) => ({ child_name: 'Online Child', parent_name: 'Online Parent', phone: '98765 43210', email: 'p@example.com', course_id: 10, dob: '2015-04-01', gender: 'F', address: 'Delhi', ...o });
  await t('closed until the school switches it on', async () => {
    ok((await pub('GET', '/admission-form')).open === false);
    await pub('POST', '/admission-form', form(), 403);
  });
  await t('a form becomes an admission inquiry and the office is told', async () => {
    await call('admin', 'PUT', '/system/settings', { online_admission: true });
    const f = await pub('GET', '/admission-form');
    ok(f.open && f.classes.length, 'not open');
    const r = await pub('POST', '/admission-form', form(), 201);
    ok(/^ADM-\d+$/.test(r.reference));
    const q = await call('admin', 'GET', '/r/inquiries/' + r.reference.slice(4));
    ok(q.source === 'Online' && q.inquiry_type === 'Admission' && q.parent_name === 'Online Parent' && q.phone === '9876543210' && q.dob === '2015-04-01', JSON.stringify(q));
    ok((await call('admin', 'GET', '/auth/notifications')).some((n) => n.title === 'New online admission form'));
  });
  await t('bad forms are refused; robots are ignored; one number at most 3 times a day', async () => {
    await pub('POST', '/admission-form', form({ phone: '12345' }), 400);
    await pub('POST', '/admission-form', form({ child_name: '' }), 400);
    await pub('POST', '/admission-form', form({ course_id: 999999 }), 400);
    await pub('POST', '/admission-form', form({ dob: '2999-01-01' }), 400);
    const before = (await call('admin', 'GET', '/r/inquiries?source=Online&limit=500')).total;
    await pub('POST', '/admission-form', form({ website: 'http://spam' }), 201);
    ok((await call('admin', 'GET', '/r/inquiries?source=Online&limit=500')).total === before, 'robot form saved');
    await pub('POST', '/admission-form', form(), 201);
    await pub('POST', '/admission-form', form(), 201);
    await pub('POST', '/admission-form', form(), 429);
  });

  console.log('Leave of a student');
  let lv;
  const leaveDay = await nextWorkDay(1);
  await t('the parent asks for leave; the class teacher is told', async () => {
    lv = await call('parent', 'POST', '/me/student-leaves', { from_date: leaveDay, to_date: leaveDay, reason: 'Family wedding' });
    ok(lv.status === 'Pending');
    ok((await call('teacher', 'GET', '/auth/notifications')).some((n) => n.title === 'Leave request'), 'class teacher not told');
    await call('parent', 'POST', '/me/student-leaves', { from_date: leaveDay, reason: 'again' }, 400); // overlaps
    await call('parent', 'POST', '/me/student-leaves', { from_date: leaveDay, to_date: addDays(-1), reason: 'bad' }, 400);
    await call('parent', 'POST', '/me/student-leaves', { from_date: leaveDay, reason: '' }, 400);
    await call('teacher', 'POST', '/me/student-leaves', { from_date: leaveDay, reason: 'x' }, 403);
  });
  await t('the class teacher approves; the family is told; the attendance sheet shows the leave', async () => {
    const list = await call('teacher', 'GET', '/student-leaves?status=Pending');
    ok(list.some((x) => x.id === lv.id), 'not in the teacher list');
    await call('student', 'PUT', `/student-leaves/${lv.id}/decision`, { status: 'Approved' }, 403);
    const d = await call('teacher', 'PUT', `/student-leaves/${lv.id}/decision`, { status: 'Approved' });
    ok(d.status === 'Approved');
    await call('teacher', 'PUT', `/student-leaves/${lv.id}/decision`, { status: 'Rejected' }, 400);
    ok((await call('parent', 'GET', '/auth/notifications')).some((n) => n.title === 'Leave Approved'));
    const sheet = await call('teacher', 'GET', `/attendance/sheet?course_id=${me.course_id}&section=${me.section}&date=${leaveDay}`);
    ok(sheet.rows.find((r) => r.student_id === me.id).leave_reason === 'Family wedding', 'sheet does not show the leave');
  });
  await t('a pending request can be cancelled by the family', async () => {
    const x = await call('student', 'POST', '/me/student-leaves', { from_date: addDays(40), reason: 'Trip' });
    await call('student', 'DELETE', `/me/student-leaves/${x.id}`);
    await call('student', 'DELETE', `/me/student-leaves/${lv.id}`, null, 400); // already approved
    ok((await call('parent', 'GET', '/me/student-leaves')).length >= 2);
  });

  console.log('Document requests');
  let dr;
  await t('the parent asks for a TC; the office is told', async () => {
    const opts = await call('parent', 'GET', '/me/document-requests');
    ok(opts.types.includes('Transfer Certificate'));
    dr = await call('parent', 'POST', '/me/document-requests', { doc_type: 'Transfer Certificate', purpose: 'Moving to another city' });
    await call('parent', 'POST', '/me/document-requests', { doc_type: 'Transfer Certificate' }, 400); // already open
    await call('parent', 'POST', '/me/document-requests', { doc_type: 'Driving licence' }, 400);
    ok((await call('admin', 'GET', '/auth/notifications')).some((n) => n.title === 'Document request'));
  });
  await t('the office marks it ready, then issued; the family is told', async () => {
    ok((await call('admin', 'GET', '/document-requests?status=Pending')).some((x) => x.id === dr.id));
    await call('teacher', 'PUT', `/document-requests/${dr.id}`, { status: 'Ready' }, 403);
    await call('admin', 'PUT', `/document-requests/${dr.id}`, { status: 'Rejected' }, 400); // needs a reason
    await call('admin', 'PUT', `/document-requests/${dr.id}`, { status: 'Ready', remarks: 'Collect after 2 pm' });
    await call('admin', 'PUT', `/document-requests/${dr.id}`, { status: 'Issued' });
    await call('admin', 'PUT', `/document-requests/${dr.id}`, { status: 'Ready' }, 400); // already issued
    ok((await call('parent', 'GET', '/auth/notifications')).some((n) => n.title === 'Document ready'));
    ok((await call('parent', 'GET', '/me/document-requests')).rows.find((x) => x.id === dr.id).status === 'Issued');
  });

  console.log('Audit log');
  await t('changes are written down with who did them; passwords never', async () => {
    await call('admin', 'POST', `/students/${me.id}/reset-password`, { password: 'student123' });
    const a = await call('admin', 'GET', '/system/audit?limit=200');
    ok(a.total > 0);
    ok(a.rows.some((x) => x.action === 'Settings changed' && x.user_name), 'settings change missing');
    ok(a.rows.some((x) => x.action === 'Student leave decided' && x.role === 'teacher'), 'leave decision missing');
    ok(a.rows.some((x) => x.action === 'Time table generated'), 'generator missing');
    ok(!a.rows.some((x) => x.path === '/timetable/generate'), 'preview logged');
    const pw = a.rows.find((x) => x.action === 'Student password reset');
    ok(pw && pw.details.sent.password === '***', 'password written: ' + JSON.stringify(pw && pw.details));
    ok(!JSON.stringify(a.rows).includes('student123'), 'password text in the log');
  });
  await t('an edit keeps the old and new values; a delete keeps the removed record', async () => {
    const c = await call('admin', 'PUT', `/r/courses/${genClass.id}`, { description: 'changed for the audit test' });
    void c;
    const a = await call('admin', 'GET', `/system/audit?entity=courses&entity_id=${genClass.id}`);
    const e = a.rows.find((x) => x.method === 'PUT');
    ok(e && e.details.changes && e.details.changes.description && e.details.changes.description[1] === 'changed for the audit test', JSON.stringify(e && e.details));
    const n = await call('admin', 'POST', '/r/notices', { title: 'Audit delete test', body: 'x', audience: 'Staff' });
    await call('admin', 'DELETE', `/r/notices/${n.id}`);
    const d = (await call('admin', 'GET', `/system/audit?entity=notices&entity_id=${n.id}`)).rows.find((x) => x.method === 'DELETE');
    ok(d && d.details.removed && d.details.removed.title === 'Audit delete test', 'removed record not kept');
  });
  await t('only an administrator can read it; failed attempts are not written', async () => {
    await call('teacher', 'GET', '/system/audit', null, 403);
    await call('accountant', 'GET', '/system/audit', null, 403);
    await call('admin', 'POST', '/r/courses', { name: '' }, 400);
    const a = await call('admin', 'GET', '/system/audit?limit=5');
    ok(!a.rows.some((x) => x.status >= 400), 'failed request written');
  });
  await t('a backup restore keeps the audit log', async () => {
    const before = (await call('admin', 'GET', '/system/audit?limit=1')).total;
    const b = await call('admin', 'POST', '/system/backups');
    await call('admin', 'POST', '/r/notices', { title: 'after backup', body: 'x', audience: 'Staff' });
    await call('admin', 'POST', `/system/backups/${b.id}/restore`);
    const after = (await call('admin', 'GET', '/system/audit?limit=1')).total;
    ok(after >= before + 3, `audit ${before} -> ${after}`);
    const s = await call('admin', 'GET', '/system/settings');
    ok(s.online_admission === 'true', 'settings lost');
  });

  console.log('Receipts at the same moment');
  await t('five fee payments at the same moment get five different receipt numbers', async () => {
    const open = (await call('accountant', 'GET', `/fees/student/${me.id}`)).invoices.filter((i) => ['Unpaid', 'Partial'].includes(i.status) && +i.amount - +(i.paid_amount || 0) >= 5);
    ok(open.length, 'no open invoice');
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => call('accountant', 'POST', '/fees/collect', { student_id: me.id, allocations: [{ invoice_id: open[0].id, amount: 1 }], payment_mode: 'Cash' })));
    const nos = rs.map((x) => x.receipt_no);
    ok(new Set(nos).size === 5, 'numbers: ' + nos.join(', '));
  });

  // switch everything off again so the demo school is as before
  await call('admin', 'PUT', '/system/settings', { auto_invoices: false, auto_payroll: false, daily_summary: false, online_admission: false, auto_substitute: false }).catch(() => {});
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
