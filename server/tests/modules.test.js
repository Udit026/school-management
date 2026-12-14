/* Tests of "modules per school": the Super Admin gives a school only some modules (e.g. Fees only).
   Run with the server running:  npm run test:modules   (it makes its own test school and deletes it at the end) */
const BASE = process.env.API || 'http://localhost:5000/api';
let pass = 0, fail = 0;
async function call(token, method, url, body, school, expect) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = 'Bearer ' + token;
  if (school) h['X-School'] = school;
  const res = await fetch(BASE + url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
  if (expect ? res.status !== expect : !res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(data).slice(0, 250)}`);
  return data;
}
async function t(name, fn) { try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); } }
const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };
const CODE = 'modtest' + Math.floor(Math.random() * 1e5);

(async () => {
  const sa = (await call(null, 'POST', '/platform/login', { username: 'superadmin', password: 'super123' })).token;
  let school, admin, student;

  console.log('Choosing modules');
  await t('the list of modules and ready-made sets', async () => {
    const m = await call(sa, 'GET', '/platform/modules');
    ok(m.modules.length >= 20 && m.core.includes('students') && m.packs.fees.modules.includes('fees') && m.needs.timetable.includes('hr'));
  });
  await t('a "Fees only" school is made with just that module (plus the always-on ones)', async () => {
    const r = await call(sa, 'POST', '/platform/schools', { code: CODE, name: 'Module Test School', admin_username: 'admin', admin_password: 'admin123', demo_data: true, modules: ['fees'] }, null, 201);
    school = r.school;
    ok(JSON.stringify(school.modules) === '["fees"]', JSON.stringify(school.modules));
  });
  await t('wrong module lists are refused; choosing every module means "full"', async () => {
    await call(sa, 'POST', '/platform/schools', { code: CODE + 'x', name: 'X', admin_password: 'admin123', modules: ['nope'] }, null, 400);
    await call(sa, 'POST', '/platform/schools', { code: CODE + 'y', name: 'Y', admin_password: 'admin123', modules: [] }, null, 400);
    const m = await call(sa, 'GET', '/platform/modules');
    const all = m.modules.map((x) => x.key).filter((k) => !m.core.includes(k));
    const u = await call(sa, 'PUT', `/platform/schools/${school.id}`, { modules: all });
    ok(u.modules === null, 'not full: ' + JSON.stringify(u.modules));
    const u2 = await call(sa, 'PUT', `/platform/schools/${school.id}`, { modules: ['timetable'] });
    ok(JSON.stringify(u2.modules) === '["timetable","hr"]' || JSON.stringify(u2.modules.sort()) === '["hr","timetable"]', 'time table without HR: ' + JSON.stringify(u2.modules));
    await call(sa, 'PUT', `/platform/schools/${school.id}`, { modules: ['fees'] });
  });
  await t('editing other details keeps the modules', async () => {
    const u = await call(sa, 'PUT', `/platform/schools/${school.id}`, { name: 'Module Test School', plan: 'Starter' });
    ok(JSON.stringify(u.modules) === '["fees"]', JSON.stringify(u.modules));
  });

  console.log('What the school sees');
  await t('the admin of the school sees only its modules', async () => {
    admin = (await call(null, 'POST', '/auth/login', { username: 'admin', password: 'admin123' }, CODE)).token;
    const me = await call(admin, 'GET', '/auth/me', null, CODE);
    ok(!me.school.full && me.school.modules.includes('fees') && me.school.modules.includes('students') && !me.school.modules.includes('library'), JSON.stringify(me.school));
    ok(me.permissions.fees.edit && !me.permissions.library.view && !me.permissions.attendance.view && me.permissions.students.edit, 'permissions');
    const p = await call(admin, 'GET', '/system/permissions', null, CODE);
    ok(p.modules.every((m) => ['dashboard', 'info', 'students', 'system', 'fees'].includes(m.key)), p.modules.map((m) => m.key).join(','));
  });
  await t('other modules are closed for the admin too', async () => {
    await call(admin, 'GET', '/r/books?limit=1', null, CODE, 403);
    await call(admin, 'GET', '/r/staff?limit=1', null, CODE, 403);
    await call(admin, 'GET', '/attendance/sheet?course_id=1&date=2026-12-12', null, CODE, 403);
    await call(admin, 'GET', '/r/exams?limit=1', null, CODE, 403);
    await call(admin, 'POST', '/timetable/generate', { groups: [] }, CODE, 403);
    await call(admin, 'GET', '/calendar', null, CODE, 403);
    await call(admin, 'GET', '/comm/conversations', null, CODE, 403);
  });
  await t('its own modules work as before', async () => {
    ok((await call(admin, 'GET', '/r/fee_invoices?limit=5', null, CODE)).rows.length > 0, 'no invoices');
    ok((await call(admin, 'GET', '/students?limit=5', null, CODE)).rows.length > 0, 'no students');
    await call(admin, 'GET', '/r/courses?limit=5', null, CODE);
    await call(admin, 'GET', '/system/settings', null, CODE);
    const d = await call(admin, 'GET', '/dashboard', null, CODE);
    ok(d.fees && !d.library, 'dashboard: ' + Object.keys(d).join(','));
    await call(admin, 'GET', '/comm/notices/feed', null, CODE);
  });
  await t('the student portal: fees yes, attendance / exams / library no', async () => {
    student = (await call(null, 'POST', '/auth/login', { username: 'student', password: 'student123' }, CODE)).token;
    await call(student, 'GET', '/me/student', null, CODE);
    const e = await call(student, 'GET', '/me/attendance', null, CODE, 403);
    ok(e.code === 'MODULE_OFF');
    await call(student, 'GET', '/my-exams', null, CODE, 403);
    await call(student, 'GET', '/me/catalogue', null, CODE, 403);
    await call(student, 'GET', '/homework/mine', null, CODE, 403);
    await call(student, 'GET', '/me/document-requests', null, CODE, 403);
  });
  await t('an admission makes fee invoices only while Fees is a module', async () => {
    const c = (await call(admin, 'GET', '/r/courses?limit=1', null, CODE)).rows[0];
    const a = await call(admin, 'POST', '/students', { first_name: 'With', last_name: 'Fees', course_id: c.id, section: 'A', generate_fees: true }, CODE, 201);
    ok(a.invoices > 0, 'invoices: ' + a.invoices);
    await call(sa, 'PUT', `/platform/schools/${school.id}`, { modules: ['library'] });
    await new Promise((r) => setTimeout(r, 200));
    const b = await call(admin, 'POST', '/students', { first_name: 'No', last_name: 'Fees', course_id: c.id, section: 'A', generate_fees: true }, CODE, 201);
    ok(!b.invoices, 'invoices made without the Fees module: ' + b.invoices);
    await call(admin, 'GET', '/r/fee_invoices?limit=1', null, CODE, 403);
    await call(admin, 'GET', '/r/books?limit=1', null, CODE);
  });
  await t('automatic payroll does not run without HR', async () => {
    await call(admin, 'PUT', '/system/settings', { auto_payroll: true, auto_payroll_day: '1', auto_invoices: true, auto_invoice_day: '1' }, CODE);
    const r = await call(admin, 'POST', '/system/automation/run', null, CODE);
    ok(!r.payroll && !r.invoices, JSON.stringify(r));
  });
  await t('giving the full system back opens everything again; nothing was lost', async () => {
    await call(sa, 'PUT', `/platform/schools/${school.id}`, { modules: null });
    await new Promise((r) => setTimeout(r, 200));
    const me = await call(admin, 'GET', '/auth/me', null, CODE);
    ok(me.school.full && me.permissions.attendance.edit && me.permissions.library.edit);
    ok((await call(admin, 'GET', '/r/staff?limit=5', null, CODE)).rows.length > 0, 'staff lost');
    ok((await call(admin, 'GET', '/r/fee_invoices?limit=5', null, CODE)).rows.length > 0, 'invoices lost');
    await call(student, 'GET', '/me/attendance', null, CODE);
  });

  console.log('Schools made before this feature');
  await t('the demo school has the full system', async () => {
    const a = (await call(null, 'POST', '/auth/login', { username: 'admin', password: 'admin123' }, 'demo')).token;
    const me = await call(a, 'GET', '/auth/me', null, 'demo');
    ok(me.school.full && me.school.modules.length >= 20 && Object.values(me.permissions).every((p) => p.view), 'demo not full');
    const list = await call(sa, 'GET', '/platform/schools');
    ok(list.find((s) => s.code === 'demo').modules === null, 'demo has a module list');
  });

  await call(sa, 'DELETE', `/platform/schools/${school.id}`, { confirm_code: CODE }).catch((e) => console.log('  (could not delete the test school: ' + e.message + ')'));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
