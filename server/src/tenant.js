// Resolves which school a request belongs to and puts it in the request context.
const { pone, pmany, runInSchool } = require('./db');

const TTL = 30000;
let cache = { at: 0, bySchoolCode: new Map(), byDomain: new Map() };
const clearSchoolCache = () => { cache = { at: 0, bySchoolCode: new Map(), byDomain: new Map() }; };

async function loadCache() {
  if (Date.now() - cache.at < TTL && cache.bySchoolCode.size) return cache;
  const rows = await pmany('SELECT * FROM platform.schools');
  const bySchoolCode = new Map(), byDomain = new Map();
  for (const r of rows) {
    bySchoolCode.set(r.code, r);
    if (r.custom_domain) byDomain.set(r.custom_domain.toLowerCase(), r);
  }
  cache = { at: Date.now(), bySchoolCode, byDomain };
  return cache;
}

const RESERVED = ['www', 'app', 'api', 'super', 'platform', 'admin', 'public', 'static', 'mail', 'localhost'];

function hostInfo(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
  let sub = null;
  const base = (process.env.BASE_DOMAIN || '').toLowerCase().replace(/^\./, '');
  if (host.endsWith('.localhost')) sub = host.slice(0, -'.localhost'.length);
  else if (base && host.endsWith('.' + base)) sub = host.slice(0, -(base.length + 1));
  if (sub && sub.includes('.')) sub = null; // only one level of subdomain
  if (sub && RESERVED.includes(sub)) sub = null;
  return { host, sub };
}

async function resolveSchool(req) {
  const c = await loadCache();
  const { host, sub } = hostInfo(req);
  const explicit = String(req.headers['x-school'] || '').trim().toLowerCase();
  let row = null, wanted = null;
  if (explicit) wanted = explicit;
  else if (c.byDomain.has(host)) row = c.byDomain.get(host);
  else if (sub) wanted = sub;
  else if (req.query && req.query.school) wanted = String(req.query.school).trim().toLowerCase();
  else if (process.env.DEFAULT_SCHOOL) wanted = process.env.DEFAULT_SCHOOL.toLowerCase();
  else if (c.bySchoolCode.size === 1) row = [...c.bySchoolCode.values()][0];
  if (!row && wanted) row = c.bySchoolCode.get(wanted) || null;
  return { row, wanted };
}

async function tenantMiddleware(req, res, next) {
  try {
    const { row, wanted } = await resolveSchool(req);
    if (!row) {
      if (wanted) return res.status(404).json({ error: `School "${wanted}" was not found. Check the school code.`, code: 'SCHOOL_NOT_FOUND' });
      return res.status(400).json({ error: 'Please select your school', code: 'NO_SCHOOL' });
    }
    if (row.status !== 'active') return res.status(403).json({ error: 'This school account is suspended. Please contact support.', code: 'SCHOOL_SUSPENDED' });
    if (row.expires_at && new Date(row.expires_at + 'T23:59:59') < new Date()) return res.status(403).json({ error: 'This school subscription has expired. Please contact support.', code: 'SCHOOL_EXPIRED' });
    req.school = { id: row.id, code: row.code, name: row.name, schema: row.schema_name, max_students: row.max_students, modules: row.modules || null };
    runInSchool({ schema: row.schema_name, code: row.code, name: row.name, modules: row.modules || null }, () => next());
  } catch (e) { next(e); }
}

module.exports = { tenantMiddleware, clearSchoolCache, loadCache, RESERVED };
