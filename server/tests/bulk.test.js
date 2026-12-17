/* Tests of deleting many records at once ("Delete selected" / "Delete all") and deactivating many students.
   Run with the server running on a freshly seeded database:  npm run test:bulk */
const BASE = process.env.API || 'http://localhost:5000/api';
let pass = 0, fail = 0;
const tok = {};
async function call(role, method, url, body, expect) {
  const h = { 'Content-Type': 'application/json', 'X-School': 'demo' };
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

  await t('ticked records with no checks are deleted together', async () => {
    const ids = [];
    for (let i = 0; i < 5; i++) ids.push((await call('admin', 'POST', '/r/inquiries', { name: 'Bulk ' + i, phone: '98765' + String(10000 + i), course_id: null }, 201)).id);
    const r = await call('admin', 'POST', '/r/inquiries/bulk-delete', { ids });
    ok(r.deleted === 5 && !r.failed.length, JSON.stringify(r));
    for (const id of ids) await call('admin', 'GET', '/r/inquiries/' + id, null, 404);
  });
  await t('a record that may not go is skipped with its reason; the rest are deleted', async () => {
    const used = (await call('admin', 'GET', '/r/courses?limit=500')).rows.find((c) => +c.student_count > 0);
    const a = await call('admin', 'POST', '/r/courses', { name: 'Bulk Empty A', code: 'BEA' }, 201);
    const b = await call('admin', 'POST', '/r/courses', { name: 'Bulk Empty B', code: 'BEB' }, 201);
    const r = await call('admin', 'POST', '/r/courses/bulk-delete', { ids: [a.id, used.id, b.id] });
    ok(r.deleted === 2 && r.failed.length === 1 && r.failed[0].id === used.id && r.failed[0].error, JSON.stringify(r));
    await call('admin', 'GET', '/r/courses/' + used.id);
  });
  await t('linked records behave as with a single delete (books keep, their category is emptied)', async () => {
    const cat = await call('admin', 'POST', '/r/book_categories', { name: 'Bulk Cat ' + Date.now() }, 201);
    const free = await call('admin', 'POST', '/r/book_categories', { name: 'Bulk Free ' + Date.now() }, 201);
    const book = (await call('admin', 'GET', '/r/books?limit=1')).rows[0];
    await call('admin', 'PUT', '/r/books/' + book.id, { category_id: cat.id });
    const r = await call('admin', 'POST', '/r/book_categories/bulk-delete', { ids: [cat.id, free.id] });
    ok(r.deleted === 2 && !r.failed.length, JSON.stringify(r));
    ok((await call('admin', 'GET', '/r/books/' + book.id)).category_id == null, 'book changed wrongly');
  });
  await t('ids already gone are reported, and bad lists are refused', async () => {
    const r = await call('admin', 'POST', '/r/inquiries/bulk-delete', { ids: [99999991] });
    ok(r.deleted === 0 && r.failed.length === 1);
    await call('admin', 'POST', '/r/inquiries/bulk-delete', { ids: [] }, 400);
    await call('admin', 'POST', '/r/inquiries/bulk-delete', { ids: 'all' }, 400);
    await call('admin', 'POST', '/r/inquiries/bulk-delete', { ids: ['x'] }, 400);
    await call('admin', 'POST', '/r/inquiries/bulk-delete', { ids: Array.from({ length: 501 }, (_, i) => i + 1) }, 400);
  });
  await t('payments can never be deleted, in bulk either', async () => {
    const p = (await call('admin', 'GET', '/r/fee_payments?limit=2')).rows.map((x) => x.id);
    await call('admin', 'POST', '/r/fee_payments/bulk-delete', { ids: p }, 405);
  });
  await t('paid invoices stay; only those who may delete can use it', async () => {
    const paid = (await call('admin', 'GET', '/r/fee_invoices?limit=500')).rows.find((x) => +x.paid_amount > 0);
    const r = await call('accountant', 'POST', '/r/fee_invoices/bulk-delete', { ids: [paid.id] });
    ok(r.deleted === 0 && r.failed.length === 1, JSON.stringify(r));
    await call('teacher', 'POST', '/r/fee_invoices/bulk-delete', { ids: [paid.id] }, 403);
    await call('teacher', 'POST', '/r/courses/bulk-delete', { ids: [1] }, 403);
  });
  await t('it is written in the activity log', async () => {
    const a = await call('admin', 'GET', '/system/audit?q=Deleted many');
    ok(a.rows.some((x) => x.action === 'Deleted many records'), 'no audit row');
  });
  await t('many students are deactivated at once and their logins turned off', async () => {
    const st = (await call('admin', 'GET', '/students?limit=3')).rows;
    const r = await call('admin', 'POST', '/students/bulk-deactivate', { ids: st.map((s) => s.id).concat([99999992]) });
    ok(r.deleted === 3 && r.failed.length === 1, JSON.stringify(r));
    for (const s of st) ok((await call('admin', 'GET', '/students/' + s.id)).status === 'Inactive');
    const again = await call('admin', 'POST', '/students/bulk-deactivate', { ids: [st[0].id] });
    ok(again.deleted === 0 && again.failed[0].error === 'Already not active');
    await call('teacher', 'POST', '/students/bulk-deactivate', { ids: [st[0].id] }, 403);
    await call('admin', 'POST', '/students/bulk-deactivate', { ids: [] }, 400);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
