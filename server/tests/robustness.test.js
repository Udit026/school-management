/* Bad input must get a clear "400" answer, never a server error. Run with the server running: npm run test:robustness */
const BASE = process.env.API || 'http://localhost:5000/api';
let pass = 0, fail = 0;
(async () => {
  const login = async (u, p) => (await (await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-School': 'demo' }, body: JSON.stringify({ username: u, password: p }) })).json()).token;
  const tok = { admin: await login('admin', 'admin123'), student: await login('student', 'student123') };
  const cases = [
    ['student', 'POST', '/me/orders', { items: 'x', contact_name: 'a', contact_phone: '1' }],
    ['admin', 'GET', '/system/audit?from=bad&q=x'], ['admin', 'GET', '/system/audit?from=2026-01-01&q=fees'],
    ['admin', 'PUT', '/comm/classrooms/1', {}], ['admin', 'PUT', '/comm/classrooms/99999999', { topic: 'x' }],
    ['admin', 'PUT', '/exams/1/schedule', { papers: 'x' }], ['admin', 'POST', '/fees/collect', { student_id: 1, allocations: 'x' }],
    ['admin', 'POST', '/fees/collect', { student_id: 1, allocations: [null] }], ['admin', 'POST', '/comm/quizzes', { title: 'q', course_id: 1, questions: 'x' }],
    ['admin', 'POST', '/hr/attendance/bulk', { records: [null] }], ['admin', 'PUT', '/system/permissions', { rows: [null] }],
    ['admin', 'POST', '/timetable/generate/save', { groups: [{ course_id: 1 }], entries: [null] }],
  ];
  for (const [role, m, u, b] of cases) {
    const r = await fetch(BASE + u, { method: m, headers: { 'Content-Type': 'application/json', 'X-School': 'demo', Authorization: 'Bearer ' + tok[role] }, body: b ? JSON.stringify(b) : undefined });
    if (r.status < 500) { pass++; console.log('  ✔', m, u, '→', r.status); } else { fail++; console.log('  ✘', m, u, '→', r.status, (await r.text()).slice(0, 150)); }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
