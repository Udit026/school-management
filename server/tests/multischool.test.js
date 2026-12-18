/* Multi-school (multi-tenant) tests: school creation, data isolation, tokens, suspend, quota, backups, subdomain.
   Run with the server running:  npm run test:multi
   It creates two temporary schools (tmpa, tmpb) and deletes them again at the end. */
const http = require('http');
const BASE = process.env.API || 'http://localhost:5000/api';
let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ✔', name); } catch (e) { fail++; console.log('  ✘', name, '\n     ', e.message); }
}
const ok = (c, m) => { if (!c) throw new Error(m || 'assertion failed'); };

async function call({ school, token, method = 'GET', url, body, expect }) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(school ? { 'X-School': school } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : await res.text();
  if (expect ? res.status !== expect : !res.ok) throw new Error(`${method} ${url} -> ${res.status} ${JSON.stringify(data).slice(0, 200)}`);
  return data;
}
// request with a custom Host header (subdomain test) - fetch() does not allow overriding Host
const withHost = (host, url) => new Promise((resolve, reject) => {
  const u = new URL(BASE + url);
  http.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers: { Host: host } }, (res) => {
    let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(d || '{}') }));
  }).on('error', reject);
});

(async () => {
  let SA, a, b, adminA, adminB, demoAdmin;
  console.log('Super admin');
  await t('login with wrong password rejected', () => call({ method: 'POST', url: '/platform/login', body: { username: 'superadmin', password: 'nope' }, expect: 401 }));
  await t('super admin login', async () => { SA = (await call({ method: 'POST', url: '/platform/login', body: { username: 'superadmin', password: 'super123' } })).token; ok(SA); });
  await t('schools API needs super admin token', () => call({ url: '/platform/schools', expect: 401 }));

  console.log('School creation');
  await t('validation: bad code / short password / reserved code', async () => {
    await call({ token: SA, method: 'POST', url: '/platform/schools', body: { code: 'A b', name: 'X', admin_password: 'secret1' }, expect: 400 });
    await call({ token: SA, method: 'POST', url: '/platform/schools', body: { code: 'tmpx', name: 'X', admin_password: '123' }, expect: 400 });
    await call({ token: SA, method: 'POST', url: '/platform/schools', body: { code: 'super', name: 'X', admin_password: 'secret1' }, expect: 400 });
  });
  await t('create blank school A (quota 2)', async () => {
    const r = await call({ token: SA, method: 'POST', url: '/platform/schools', body: { code: 'tmpa', name: 'Alpha Public School', admin_name: 'Alpha Admin', admin_username: 'alpha', admin_password: 'alpha123', max_students: 2 } });
    a = r.school; ok(a.schema_name === 's_tmpa');
  });
  await t('create school B with demo data', async () => {
    const r = await call({ token: SA, method: 'POST', url: '/platform/schools', body: { code: 'tmpb', name: 'Beta Academy', admin_username: 'beta', admin_password: 'beta1234', demo_data: true } });
    b = r.school;
  });
  await t('duplicate code rejected', () => call({ token: SA, method: 'POST', url: '/platform/schools', body: { code: 'tmpa', name: 'Dup', admin_password: 'secret1' }, expect: 400 }));
  await t('schools appear in list with stats', async () => {
    const list = await call({ token: SA, url: '/platform/schools' });
    const sb = list.find((x) => x.code === 'tmpb'); const sa = list.find((x) => x.code === 'tmpa');
    ok(sb.stats.students > 50, 'demo school B should have students'); ok(sa.stats.students === 0, 'blank school A has no students');
  });

  console.log('Login & isolation');
  await t('each school admin can login only in own school', async () => {
    adminA = (await call({ school: 'tmpa', method: 'POST', url: '/auth/login', body: { username: 'alpha', password: 'alpha123' } })).token;
    adminB = (await call({ school: 'tmpb', method: 'POST', url: '/auth/login', body: { username: 'beta', password: 'beta1234' } })).token;
    demoAdmin = (await call({ school: 'demo', method: 'POST', url: '/auth/login', body: { username: 'admin', password: 'admin123' } })).token;
    await call({ school: 'tmpa', method: 'POST', url: '/auth/login', body: { username: 'beta', password: 'beta1234' }, expect: 401 });
    await call({ school: 'tmpb', method: 'POST', url: '/auth/login', body: { username: 'alpha', password: 'alpha123' }, expect: 401 });
  });
  await t('school token is rejected in another school', async () => {
    await call({ school: 'tmpb', token: adminA, url: '/students', expect: 401 });
    await call({ school: 'demo', token: adminB, url: '/students', expect: 401 });
    await call({ school: 'tmpa', token: demoAdmin, url: '/students', expect: 401 });
  });
  await t('school token cannot open the super admin API (and vice versa)', async () => {
    await call({ token: adminA, url: '/platform/schools', expect: 401 });
    await call({ school: 'tmpa', token: SA, url: '/students', expect: 401 });
  });
  await t('unknown school -> 404, none selected -> 400', async () => {
    await call({ school: 'nosuchschool', url: '/public/tenant', expect: 404 });
    await call({ url: '/public/tenant', expect: 400 });
  });
  await t('branding is per school', async () => {
    const x = await call({ school: 'tmpa', url: '/public/tenant' }); const y = await call({ school: 'tmpb', url: '/public/tenant' });
    ok(x.name === 'Alpha Public School' && y.name === 'Beta Academy' && x.code === 'tmpa', JSON.stringify([x, y]));
  });
  await t('data is separate: A empty, B and demo have own students', async () => {
    const sa = await call({ school: 'tmpa', token: adminA, url: '/students' });
    const sb = await call({ school: 'tmpb', token: adminB, url: '/students' });
    const sd = await call({ school: 'demo', token: demoAdmin, url: '/students' });
    ok(sa.rows.length === 0 && sb.rows.length > 0 && sd.rows.length > 0, 'counts wrong');
  });
  await t('writes in one school never show in another', async () => {
    const c = await call({ school: 'tmpa', token: adminA, method: 'POST', url: '/r/courses', body: { name: 'Only In Alpha', code: 'OIA' } });
    const inB = await call({ school: 'tmpb', token: adminB, url: '/r/courses' });
    const rowsB = inB.rows || inB;
    ok(!rowsB.some((x) => x.name === 'Only In Alpha'), 'leak!');
    const inA = await call({ school: 'tmpa', token: adminA, url: '/r/courses' });
    ok((inA.rows || inA).some((x) => x.id === c.id));
  });
  await t('permission matrix changes stay inside one school', async () => {
    const before = await call({ school: 'tmpb', token: adminB, url: '/system/permissions' });
    const row = before.rows.find((r) => r.role === 'librarian' && r.module === 'fees');
    await call({ school: 'tmpa', token: adminA, method: 'PUT', url: '/system/permissions', body: { rows: [{ role: 'librarian', module: 'fees', can_view: true, can_edit: true }] } });
    const afterB = await call({ school: 'tmpb', token: adminB, url: '/system/permissions' });
    const rowB = afterB.rows.find((r) => r.role === 'librarian' && r.module === 'fees');
    ok(rowB.can_view === row.can_view && rowB.can_edit === row.can_edit, 'permission leaked to school B');
  });

  console.log('Student limit & codes');
  let courseA;
  await t('student quota (max 2) is enforced', async () => {
    courseA = ((await call({ school: 'tmpa', token: adminA, url: '/r/courses' })).rows || []).find((x) => x.name === 'Only In Alpha').id;
    // a new school starts with no sections: it defines its own
    const beforeB = (await call({ school: 'tmpb', token: adminB, url: '/r/sections' })).total;
    await call({ school: 'tmpa', token: adminA, method: 'POST', url: '/r/sections', body: { course_id: courseA, name: 'A' } });
    ok((await call({ school: 'tmpb', token: adminB, url: '/r/sections' })).total === beforeB, 'section leaked to school B');
    const mk = (n) => call({ school: 'tmpa', token: adminA, method: 'POST', url: '/students', body: { first_name: n, last_name: 'T', course_id: courseA, section: 'A', gender: 'M', father_name: 'F', father_phone: '98111111' + n.length }, expect: undefined });
    const s1 = await mk('One'); await mk('Two');
    ok(/^TMPA\d{7}$/.test(s1.student.admission_no), 'admission no ' + s1.student.admission_no);
    await call({ school: 'tmpa', token: adminA, method: 'POST', url: '/students', body: { first_name: 'Three', course_id: courseA, father_name: 'F', father_phone: '9811111111' }, expect: 403 });
  });
  await t('admission numbers are counted per school (A starts fresh)', async () => {
    const list = await call({ school: 'tmpa', token: adminA, url: '/students' });
    const nums = list.rows.map((r) => r.admission_no).sort();
    ok(nums.length === 2 && /001$/.test(nums[0]), 'A numbers: ' + nums);
  });

  console.log('Subdomain / suspend / backup');
  await t('subdomain on localhost picks the school (tmpa.localhost)', async () => {
    const r = await withHost('tmpa.localhost:5173', '/public/tenant');
    ok(r.status === 200 && r.body.code === 'tmpa', JSON.stringify(r));
    const r2 = await withHost('tmpb.localhost:5173', '/public/tenant');
    ok(r2.body.code === 'tmpb');
  });
  await t('suspended school is blocked, then re-activated', async () => {
    await call({ token: SA, method: 'POST', url: `/platform/schools/${a.id}/status`, body: { status: 'suspended' } });
    await call({ school: 'tmpa', token: adminA, url: '/students', expect: 403 });
    await call({ school: 'tmpa', method: 'POST', url: '/auth/login', body: { username: 'alpha', password: 'alpha123' }, expect: 403 });
    await call({ school: 'tmpb', token: adminB, url: '/students' }); // other school unaffected
    await call({ token: SA, method: 'POST', url: `/platform/schools/${a.id}/status`, body: { status: 'active' } });
    await call({ school: 'tmpa', token: adminA, url: '/students' });
  });
  await t('expired subscription is blocked', async () => {
    await call({ token: SA, method: 'PUT', url: `/platform/schools/${a.id}`, body: { name: a.name, max_students: 2, expires_at: '2020-01-01' } });
    await call({ school: 'tmpa', token: adminA, url: '/students', expect: 403 });
    await call({ token: SA, method: 'PUT', url: `/platform/schools/${a.id}`, body: { name: a.name, max_students: 2, expires_at: null } });
    await call({ school: 'tmpa', token: adminA, url: '/students' });
  });
  await t('backup & restore stay inside the school', async () => {
    const bk = await call({ school: 'tmpa', token: adminA, method: 'POST', url: '/system/backups' });
    await call({ school: 'tmpa', token: adminA, method: 'POST', url: '/r/courses', body: { name: 'Temp After Backup', code: 'TAB' } });
    await call({ school: 'tmpa', token: adminA, method: 'POST', url: `/system/backups/${bk.id}/restore` });
    const inA = await call({ school: 'tmpa', token: adminA, url: '/r/courses' });
    ok(!(inA.rows || inA).some((x) => x.name === 'Temp After Backup') && (inA.rows || inA).some((x) => x.name === 'Only In Alpha'), 'restore result wrong');
    const listB = await call({ school: 'tmpb', token: adminB, url: '/system/backups' });
    ok(!listB.some((x) => x.filename === bk.filename), 'backup list of school B must not contain A backups');
    const sb = await call({ school: 'tmpb', token: adminB, url: '/students' }); ok(sb.rows.length > 0, 'school B data must be untouched');
  });

  console.log('Uploads');
  await t('file uploads go to the school own folder (and keep the school context)', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const fd = new FormData(); fd.append('file', new Blob([png], { type: 'image/png' }), 'x.png');
    const res = await fetch(BASE + '/upload', { method: 'POST', headers: { 'X-School': 'tmpa', Authorization: 'Bearer ' + adminA }, body: fd });
    const j = await res.json(); ok(res.ok && j.url.startsWith('/uploads/tmpa/'), JSON.stringify(j));
    const file = await fetch(BASE.replace('/api', '') + j.url); ok(file.ok, 'uploaded file not served');
    const st = (await call({ school: 'tmpa', token: adminA, url: '/students' })).rows[0];
    const fd2 = new FormData(); fd2.append('photo', new Blob([png], { type: 'image/png' }), 'p.png');
    const r2 = await fetch(BASE + `/students/${st.id}/photo`, { method: 'POST', headers: { 'X-School': 'tmpa', Authorization: 'Bearer ' + adminA }, body: fd2 });
    const j2 = await r2.json(); ok(r2.ok && j2.photo_url.startsWith('/uploads/tmpa/'), JSON.stringify(j2));
  });

  console.log('Support tools');
  await t('reset school admin password', async () => {
    const r = await call({ token: SA, method: 'POST', url: `/platform/schools/${a.id}/reset-admin`, body: { password: 'newpass99' } });
    ok(r.username === 'alpha');
    await call({ school: 'tmpa', method: 'POST', url: '/auth/login', body: { username: 'alpha', password: 'alpha123' }, expect: 401 });
    await call({ school: 'tmpa', method: 'POST', url: '/auth/login', body: { username: 'alpha', password: 'newpass99' } });
  });
  await t('open as school admin (impersonate)', async () => {
    const r = await call({ token: SA, method: 'POST', url: `/platform/schools/${b.id}/impersonate` });
    const me = await call({ school: 'tmpb', token: r.token, url: '/auth/me' });
    ok(me.user.role === 'admin' && me.school.code === 'tmpb');
  });
  await t('rename school updates the name on the login page too', async () => {
    await call({ token: SA, method: 'PUT', url: `/platform/schools/${b.id}`, body: { name: 'Beta Academy Renamed' } });
    const x = await call({ school: 'tmpb', url: '/public/tenant' }); ok(x.name === 'Beta Academy Renamed', x.name);
  });

  console.log('Cleanup');
  await t('delete needs the school code typed, then removes everything', async () => {
    await call({ token: SA, method: 'DELETE', url: `/platform/schools/${a.id}`, body: { confirm_code: 'wrong' }, expect: 400 });
    await call({ token: SA, method: 'DELETE', url: `/platform/schools/${a.id}`, body: { confirm_code: 'tmpa' } });
    await call({ token: SA, method: 'DELETE', url: `/platform/schools/${b.id}`, body: { confirm_code: 'tmpb' } });
    await call({ school: 'tmpa', url: '/public/tenant', expect: 404 });
    const list = await call({ token: SA, url: '/platform/schools' });
    ok(!list.some((x) => x.code === 'tmpa' || x.code === 'tmpb'));
    await call({ school: 'demo', token: demoAdmin, url: '/students' }); // demo school untouched
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
