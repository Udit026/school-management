const jwt = require('jsonwebtoken');
const { many, one, tenant } = require('./db');

const SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';

// token is bound to one school: it is rejected on any other school
const sign = (user, schoolCode) => jwt.sign({ id: user.id, role: user.role, name: user.name, school: schoolCode || (tenant() && tenant().code) }, SECRET, { expiresIn: '12h' });
const PLATFORM_SECRET = SECRET + ':platform';
const signPlatform = (sa) => jwt.sign({ sa: true, id: sa.id, name: sa.name || sa.username }, PLATFORM_SECRET, { expiresIn: '12h' });

// cache permissions for 30s (separately for every school)
const permCaches = new Map();
async function getPermMap() {
  const key = tenant().schema;
  const permCache = permCaches.get(key);
  if (permCache && Date.now() - permCache.at < 30000) return permCache.map;
  const rows = await many('SELECT * FROM role_permissions');
  const map = {};
  for (const r of rows) {
    map[r.role] = map[r.role] || {};
    map[r.role][r.module] = { view: r.can_view, edit: r.can_edit };
  }
  permCaches.set(key, { at: Date.now(), map });
  return map;
}
const clearPermCache = () => { const t = tenant(); if (t) permCaches.delete(t.schema); };

async function authRequired(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.query.token;
  if (!token) return res.status(401).json({ error: 'Login required' });
  try {
    const payload = jwt.verify(token, SECRET);
    const t = tenant();
    if (!t || payload.school !== t.code) return res.status(401).json({ error: 'Session expired, please login again' });
    const u = await one('SELECT id, name, username, email, phone, role, is_active FROM users WHERE id=$1', [payload.id]);
    if (!u || !u.is_active) return res.status(401).json({ error: 'Account disabled or not found' });
    req.user = u;
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Session expired, please login again' });
  }
}

async function can(user, module, edit = false) {
  if (!user) return false;
  // a module the school has not bought is closed for everyone, the administrator too
  const t = tenant();
  if (t && !require('./modules').moduleOn(module, t.modules)) return false;
  if (user.role === 'admin') return true;
  const map = await getPermMap();
  const p = map[user.role] && map[user.role][module];
  if (!p) return false;
  return edit ? p.edit : p.view;
}

// middleware: perm('library') for view, perm('library', true) for edit
const perm = (module, edit = false) => async (req, res, next) => {
  if (await can(req.user, module, edit)) return next();
  return res.status(403).json({ error: `You do not have ${edit ? 'edit' : 'view'} access to ${module}` });
};

// any of modules
const permAny = (modules, edit = false) => async (req, res, next) => {
  for (const m of modules) if (await can(req.user, m, edit)) return next();
  return res.status(403).json({ error: 'Access denied' });
};

const roles = (...allowed) => (req, res, next) => {
  if (allowed.includes(req.user.role)) return next();
  return res.status(403).json({ error: 'Access denied for your role' });
};

const STAFF_ROLES = ['admin', 'teacher', 'accountant', 'librarian'];

module.exports = { sign, signPlatform, PLATFORM_SECRET, authRequired, perm, permAny, roles, can, getPermMap, clearPermCache, STAFF_ROLES };
