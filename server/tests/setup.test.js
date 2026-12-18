/* Tests of Quick Setup: classes & sections from a list, subjects for many classes, teachers grid, fees grid,
   student import that makes missing classes, and copying a school's structure (Super Admin).
   Run with the server running on a freshly seeded database:  npm run test:setup */
const BASE = process.env.API || 'http://localhost:5000/api';
let pass = 0, fail = 0;
const tok = {};
async function call(role, method, url, body, expect, school = 'demo') {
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

(async () => {
  for (const [u, p] of [['admin', 'admin123'], ['teacher', 'teacher123'], ['accountant', 'account123']]) tok[u] = (await call(null, 'POST', '/auth/login', { username: u, password: p })).token;
  const items = [
    { name: 'Nursery QS', sections: ['A', 'B'] }, { name: 'LKG QS', sections: 'A, B' },
    { name: 'Grade 11 Science QS', sections: ['A'] }, { name: 'Grade 11 Commerce QS', sections: [] },
  ];
  let classes;

  console.log('Classes & sections');
  await t('a preview shows what will be made and makes nothing', async () => {
    const before = (await call('admin', 'GET', '/r/courses?limit=500')).total;
    const r = await call('admin', 'POST', '/setup/structure', { items });
    ok(r.dry_run && r.classes_created.length === 4 && r.sections_created.length === 5, JSON.stringify(r));
    ok((await call('admin', 'GET', '/r/courses?limit=500')).total === before, 'preview saved something');
  });
  await t('saving makes the classes and sections, with short unique codes', async () => {
    const r = await call('admin', 'POST', '/setup/structure', { items, dry_run: false });
    ok(!r.dry_run && r.classes_created.length === 4 && r.sections_created.length === 5, JSON.stringify(r));
    classes = (await call('admin', 'GET', '/r/courses?limit=500')).rows.filter((c) => c.name.endsWith(' QS'));
    ok(classes.length === 4);
    const codes = classes.map((c) => c.code);
    ok(new Set(codes).size === 4 && codes.every((c) => c && c.length <= 30), codes.join(','));
    const secs = (await call('admin', 'GET', '/r/sections?limit=500')).rows.filter((s) => classes.some((c) => c.id === s.course_id));
    ok(secs.length === 5);
  });
  await t('running it again makes nothing twice; new sections are added to existing classes', async () => {
    const r = await call('admin', 'POST', '/setup/structure', { items: [...items, { name: 'nursery qs', sections: ['A', 'C'] }], dry_run: false });
    ok(r.classes_created.length === 0 && r.sections_created.length === 1 && r.sections_created[0] === 'Nursery QS – C', JSON.stringify(r));
  });
  await t('bad names are refused and nothing is saved', async () => {
    const before = (await call('admin', 'GET', '/r/courses?limit=500')).total;
    await call('admin', 'POST', '/setup/structure', { items: [{ name: 'Good QS2', sections: ['A'] }, { name: 'Bad QS2', sections: ['<b>'] }], dry_run: false }, 400);
    await call('admin', 'POST', '/setup/structure', { items: [{ name: '' }], dry_run: false }, 400);
    await call('admin', 'POST', '/setup/structure', { items: [], dry_run: false }, 400);
    await call('admin', 'POST', '/setup/structure', { items: [{ name: 'Cap QS', capacity: -3 }], dry_run: false }, 400);
    ok((await call('admin', 'GET', '/r/courses?limit=500')).total === before, 'half saved');
  });
  await t('a class without sections: its students move into the first section added later', async () => {
    const r = await call('admin', 'POST', '/setup/structure', { items: [{ name: 'Lonely QS' }], dry_run: false });
    ok(r.classes_created[0] === 'Lonely QS');
    const c = (await call('admin', 'GET', '/r/courses?limit=500')).rows.find((x) => x.name === 'Lonely QS');
    const s = await call('admin', 'POST', '/students', { first_name: 'Solo', course_id: c.id, generate_fees: false }, 201);
    await call('admin', 'POST', '/setup/structure', { items: [{ name: 'Lonely QS', sections: ['X', 'Y'] }], dry_run: false });
    ok((await call('admin', 'GET', `/students/${s.student.id}`)).section === 'X', 'student not moved');
  });
  await t('only those who may change classes can use it', async () => {
    await call('teacher', 'POST', '/setup/structure', { items, dry_run: false }, 403);
    await call('accountant', 'POST', '/setup/structure', { items, dry_run: false }, 403);
    await call('teacher', 'GET', '/setup/status', null, 403);
  });

  console.log('Subjects');
  await t('the same subjects in many classes, once each', async () => {
    const ids = classes.map((c) => c.id);
    const p = await call('admin', 'POST', '/setup/subjects', { course_ids: ids, names: 'English, Hindi, Maths, english' });
    ok(p.dry_run && p.created.length === 12, 'preview: ' + p.created.length);
    const r = await call('admin', 'POST', '/setup/subjects', { course_ids: ids, names: ['English', 'Hindi', 'Maths'], max_marks: 80, dry_run: false });
    ok(r.created.length === 12, JSON.stringify(r).slice(0, 200));
    const again = await call('admin', 'POST', '/setup/subjects', { course_ids: ids, names: 'English, EVS', dry_run: false });
    ok(again.created.length === 4 && again.existing.length === 4, JSON.stringify(again).slice(0, 200));
    await call('admin', 'POST', '/setup/subjects', { course_ids: [], names: 'X', dry_run: false }, 400);
    await call('admin', 'POST', '/setup/subjects', { course_ids: ids, names: '', dry_run: false }, 400);
  });
  await t('teachers, periods per week and max marks of many subjects at once', async () => {
    const subs = (await call('admin', 'GET', `/r/subjects?course_id=${classes[0].id}&limit=50`)).rows;
    const staff = (await call('admin', 'GET', '/r/staff?limit=5')).rows;
    const r = await call('admin', 'PUT', '/setup/subjects', { rows: subs.map((s, i) => ({ id: s.id, teacher_id: staff[i % staff.length].id, periods_per_week: 6, max_marks: 100 })) });
    ok(r.saved === subs.length);
    const after = (await call('admin', 'GET', `/r/subjects?course_id=${classes[0].id}&limit=50`)).rows;
    ok(after.every((s) => s.teacher_id && s.periods_per_week === 6 && s.max_marks === 100), 'not saved');
    await call('admin', 'PUT', '/setup/subjects', { rows: [{ id: subs[0].id, teacher_id: 99999999 }] }, 400);
    await call('admin', 'PUT', '/setup/subjects', { rows: [{ id: subs[0].id, periods_per_week: 99 }] }, 400);
    await call('admin', 'PUT', '/setup/subjects', { rows: [{ id: 99999999, max_marks: 50 }] }, 400);
    ok((await call('admin', 'GET', `/r/subjects/${subs[0].id}`)).periods_per_week === 6, 'a refused save changed something');
  });

  console.log('Periods of the day');
  await t('a standard day is previewed, refused over a used time table, and checked', async () => {
    const pv = await call('admin', 'POST', '/setup/periods', { start: '08:00', minutes: 45, count: 8, breaks: [{ after: 4, minutes: 30, label: 'Lunch' }], dry_run: true });
    ok(pv.dry_run && pv.periods.length === 9 && pv.ends_at === '14:30' && pv.periods[4].is_break, JSON.stringify(pv).slice(0, 200));
    await call('admin', 'POST', '/setup/periods', { start: '08:00', minutes: 45, count: 8, replace: true }, 400); // demo time table uses them
    await call('admin', 'POST', '/setup/periods', { start: '8am', minutes: 45, count: 8, dry_run: true }, 400);
    await call('admin', 'POST', '/setup/periods', { start: '08:00', minutes: 45, count: 0, dry_run: true }, 400);
    await call('admin', 'POST', '/setup/periods', { start: '08:00', minutes: 45, count: 8, breaks: [{ after: 8, minutes: 20 }], dry_run: true }, 400);
    await call('admin', 'POST', '/setup/periods', { start: '22:00', minutes: 60, count: 8, dry_run: true }, 400);
    await call('teacher', 'POST', '/setup/periods', { start: '08:00', minutes: 45, count: 8, dry_run: true }, 403);
  });

  console.log('Fees grid');
  await t('the grid shows every class and fee type', async () => {
    const g = await call('accountant', 'GET', '/setup/fees');
    ok(g.classes.length >= 4 && g.columns.some((c) => c.fee_type === 'Tuition Fee'), JSON.stringify(g.columns));
  });
  await t('typing amounts makes or changes fees; empty cells change nothing', async () => {
    const cells = classes.flatMap((c, i) => [{ course_id: c.id, fee_type: 'Tuition Fee', amount: 1000 + i * 100 }, { course_id: c.id, fee_type: 'Smart Class Fee', amount: i === 0 ? '' : 300 }]);
    const r = await call('accountant', 'PUT', '/setup/fees', { columns: [{ fee_type: 'Tuition Fee', frequency: 'Monthly' }, { fee_type: 'Smart Class Fee', frequency: 'Quarterly' }], cells });
    ok(r.created === 7 && r.updated === 0, JSON.stringify(r));
    const r2 = await call('accountant', 'PUT', '/setup/fees', { columns: [], cells: [{ course_id: classes[0].id, fee_type: 'Tuition Fee', amount: 1500 }, { course_id: classes[1].id, fee_type: 'Tuition Fee', amount: 1100 }] });
    ok(r2.updated === 1 && r2.unchanged === 1, JSON.stringify(r2));
    const fs = (await call('admin', 'GET', `/r/fee_structures?limit=500`)).rows.filter((f) => f.course_id === classes[0].id);
    ok(fs.length === 1 && +fs[0].amount === 1500 && fs[0].frequency === 'Monthly', JSON.stringify(fs));
  });
  await t('a new fee type needs "how often"; bad amounts are refused', async () => {
    await call('accountant', 'PUT', '/setup/fees', { columns: [], cells: [{ course_id: classes[0].id, fee_type: 'Picnic Fee', amount: 500 }] }, 400);
    await call('accountant', 'PUT', '/setup/fees', { columns: [{ fee_type: 'Picnic Fee', frequency: 'Daily' }], cells: [] }, 400);
    await call('accountant', 'PUT', '/setup/fees', { columns: [{ fee_type: 'Picnic Fee', frequency: 'Yearly' }], cells: [{ course_id: classes[0].id, fee_type: 'Picnic Fee', amount: -5 }] }, 400);
    await call('teacher', 'PUT', '/setup/fees', { columns: [], cells: [] }, 403);
  });

  console.log('Student import that makes missing classes');
  const rows = [
    { first_name: 'Imp', last_name: 'One', class: 'Class 13 QS', section: 'Blue', gender: 'M' },
    { first_name: 'Imp', last_name: 'Two', class: 'Class 13 QS', section: 'Green', gender: 'F' },
    { first_name: 'Imp', last_name: 'Three', class: 'Nursery QS', section: 'Z', gender: 'F' },
  ];
  await t('the check lists the classes and sections that are missing', async () => {
    const r = await call('admin', 'POST', '/students/import', { rows, dry_run: true });
    ok(r.missing.classes.join() === 'Class 13 QS' && r.missing.sections.length === 3, JSON.stringify(r.missing));
    ok(r.errors.length === 3, 'errors: ' + r.errors.length);
  });
  await t('with "create missing" the check passes and still saves nothing', async () => {
    const r = await call('admin', 'POST', '/students/import', { rows, dry_run: true, create_missing: true });
    ok(!r.errors.length && r.created.classes.length === 1 && r.created.sections.length === 3, JSON.stringify(r).slice(0, 300));
    ok(!(await call('admin', 'GET', '/r/courses?limit=500')).rows.some((c) => c.name === 'Class 13 QS'), 'check saved the class');
  });
  await t('the import makes the classes, sections and students together', async () => {
    const r = await call('admin', 'POST', '/students/import', { rows, dry_run: false, create_missing: true, create_logins: false });
    ok(r.imported === 3, JSON.stringify(r).slice(0, 300));
    const c = (await call('admin', 'GET', '/r/courses?limit=500')).rows.find((x) => x.name === 'Class 13 QS');
    ok(c, 'class not made');
    const st = (await call('admin', 'GET', `/students?course_id=${c.id}&limit=50`)).rows;
    ok(st.length === 2 && st.map((s) => s.section).sort().join() === 'Blue,Green', JSON.stringify(st.map((s) => s.section)));
  });

  console.log('Copy the structure of a school');
  let sa, made;
  await t('a new school can start with the classes, subjects and fees of another school', async () => {
    sa = (await call(null, 'POST', '/platform/login', { username: 'superadmin', password: 'super123' }, null, null)).token;
    tok.sa = sa;
    const list = await call('sa', 'GET', '/platform/schools', null, null, null);
    const demo = list.find((s) => s.code === 'demo');
    await call('sa', 'POST', '/platform/schools', { code: 'copytest1', name: 'X', admin_password: 'admin123', demo_data: true, copy_from: demo.id }, 400, null);
    const r = await call('sa', 'POST', '/platform/schools', { code: 'copytest' + Math.floor(Math.random() * 1e5), name: 'Copy Test School', admin_username: 'admin', admin_password: 'admin123', copy_from: demo.id }, 201, null);
    made = r.school;
    ok(r.copied && r.copied.classes > 10 && r.copied.subjects > 20 && r.copied.fees > 10, JSON.stringify(r.copied));
    tok.c = (await call(null, 'POST', '/auth/login', { username: 'admin', password: 'admin123' }, null, made.code)).token;
    const demoClasses = (await call('admin', 'GET', '/r/courses?limit=500')).total;
    ok((await call('c', 'GET', '/r/courses?limit=500', null, null, made.code)).total === demoClasses, 'classes differ');
    ok((await call('c', 'GET', '/students?limit=5', null, null, made.code)).total === 0, 'students copied');
    ok((await call('c', 'GET', '/r/staff?limit=5', null, null, made.code)).total === 0, 'staff copied');
    const subs = (await call('c', 'GET', '/r/subjects?limit=500', null, null, made.code)).rows;
    ok(subs.length && subs.every((s) => !s.teacher_id), 'teachers copied');
    const secs = (await call('c', 'GET', '/r/sections?limit=500', null, null, made.code)).rows;
    ok(secs.length && secs.every((s) => !s.class_teacher_id), 'class teachers copied');
  });
  if (made) await call('sa', 'DELETE', `/platform/schools/${made.id}`, { confirm_code: made.code }, null, null).catch(() => {});

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
