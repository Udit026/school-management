// Database access layer. Multi-school (multi-tenant): every school lives in its own PostgreSQL schema
// inside the same database. The active school is carried through the request with AsyncLocalStorage,
// so all existing code (`one`, `many`, `query`, `tx`) automatically reads/writes only that school's tables.
const { AsyncLocalStorage } = require('async_hooks');
const { Pool, types } = require('pg');
const { pgConfig, TIMEZONE } = require('./dbconfig');

// Return DATE columns as plain 'YYYY-MM-DD' strings (avoid timezone shifts)
types.setTypeParser(1082, (v) => v);
// NUMERIC -> JS number
types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
// BIGINT (count) -> number
types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));

// On Vercel many small copies of the server run at once and each has its own pool, so every pool stays small
// and lets go of idle connections quickly (the Supabase pooler has a fixed number of connections).
const ON_VERCEL = !!process.env.VERCEL;
const raw = new Pool({
  ...pgConfig(),
  max: +(process.env.DB_POOL_MAX || (ON_VERCEL ? 3 : 10)),
  idleTimeoutMillis: ON_VERCEL ? 5000 : 30000,
  connectionTimeoutMillis: 20000,
});
// a dropped idle connection (network blip, database restart) must not crash the server
raw.on('error', (e) => console.error('[db] idle connection error:', e.message));
// Vercel: close idle connections before the function is paused, so none are left hanging on the database
if (ON_VERCEL) {
  try { require('@vercel/functions').attachDatabasePool(raw); } catch (e) { console.warn('[db] @vercel/functions not available:', e.message); }
}

const als = new AsyncLocalStorage();

// quote an identifier safely
const qi = (s) => '"' + String(s).replace(/"/g, '""') + '"';

const tenant = () => als.getStore() || null;
function currentSchema() {
  const t = als.getStore();
  if (!t || !t.schema) throw new Error('No school selected for this request (internal error)');
  return t.schema;
}
// run fn with a school context (used by middleware, scheduler, scripts)
const runInSchool = (school, fn) => als.run({ schema: school.schema, code: school.code, name: school.name, modules: school.modules || null }, fn);
// keep the school context across callbacks that Node runs outside the request chain (e.g. file upload parsing)
const bindTenant = (mw) => (req, res, next) => {
  const store = als.getStore();
  mw(req, res, (err) => (store ? als.run(store, () => next(err)) : next(err)));
};

// check out a connection and point it at the current school's schema
async function checkout() {
  const schema = currentSchema();
  const c = await raw.connect();
  try {
    // every connection works in the school's time zone (hosted databases such as Supabase run in UTC)
    if (!c.__tz) { await c.query(`SET TIME ZONE '${TIMEZONE.replace(/'/g, "''")}'`); c.__tz = true; }
    if (c.__schema !== schema) {
      await c.query(`SET search_path TO ${qi(schema)}`);
      c.__schema = schema;
    }
  } catch (e) { c.release(true); throw e; }
  return c;
}

async function query(text, params) {
  const c = await checkout();
  try { return await c.query(text, params); } finally { c.release(); }
}
const one = async (text, params) => (await query(text, params)).rows[0] || null;
const many = async (text, params) => (await query(text, params)).rows;

async function tx(fn) {
  const client = await checkout();
  try {
    await client.query('BEGIN');
    const res = await fn(client);
    await client.query('COMMIT');
    return res;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  } finally {
    client.release();
  }
}

// ---- platform-level (not school specific): uses schema-qualified names, e.g. platform.schools ----
const pquery = (text, params) => raw.query(text, params);
const pone = async (text, params) => (await raw.query(text, params)).rows[0] || null;
const pmany = async (text, params) => (await raw.query(text, params)).rows;
async function ptx(fn) {
  const client = await raw.connect();
  try {
    await client.query('BEGIN');
    const res = await fn(client);
    await client.query('COMMIT');
    return res;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    throw e;
  } finally {
    client.release();
  }
}

// compatibility facade (old code used `pool.query` / `pool.connect`)
const pool = { query, connect: checkout };

module.exports = { pool, raw, query, one, many, tx, pquery, pone, pmany, ptx, qi, tenant, currentSchema, runInSchool, bindTenant };
