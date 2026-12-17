// The whole web application (API + uploaded files). src/index.js runs it as a normal server;
// on Vercel, api/index.js hands it to a Vercel Function.
require('dotenv').config();
const { TIMEZONE } = require('./dbconfig');
// "today", due dates and month ends are worked out in the school's time zone, also on servers that run in UTC (Vercel)
if (process.platform !== 'win32' && !process.env.KEEP_TZ) process.env.TZ = TIMEZONE;
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');

const { authRequired, STAFF_ROLES } = require('./auth');
const { crudRouter } = require('./crud');
const { resources } = require('./resources');
const { runScheduledBackups } = require('./backup');
const { tenantMiddleware } = require('./tenant');
const { ensurePlatform } = require('./platform');
const { storage, contentTypeOf } = require('./storage');

// Database set-up / upgrades run once, before the first request is served (a failed attempt is retried next time)
let readyP = null;
const ready = () => {
  if (!readyP) readyP = ensurePlatform().catch((e) => { readyP = null; throw e; });
  return readyP;
};

const app = express();
app.disable('x-powered-by');
// behind Vercel the visitor's real address comes in X-Forwarded-For (Vercel sets it, visitors cannot fake it);
// elsewhere only when TRUST_PROXY is set (e.g. TRUST_PROXY=1 behind one nginx)
if (process.env.VERCEL) app.set('trust proxy', true);
else if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? +process.env.TRUST_PROXY : process.env.TRUST_PROXY);
app.use(cors());
app.use(express.json({ limit: '5mb' }));

// ---------- Public ----------
app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date() }));

// uploaded images, from file storage; served as plain files that can never run as a page
app.get('/uploads/:school/:file', async (req, res, next) => {
  try {
    const { school, file } = req.params;
    if (!/^[a-z0-9_-]+$/i.test(school) || !/^[\w-]+\.(jpe?g|png|webp|gif)$/i.test(file)) return res.status(404).end();
    const buf = await storage.get(`uploads/${school}/${file}`);
    if (!buf) return res.status(404).end();
    res.set({
      'Content-Type': contentTypeOf(file), 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; sandbox",
      // every upload gets a new unique name, so a copy can be kept for a long time
      'Cache-Control': 'public, max-age=31536000, immutable',
    });
    res.send(buf);
  } catch (e) { next(e); }
});

// automatic backups on Vercel: a Cron Job calls this every hour (it sends "Authorization: Bearer <CRON_SECRET>")
app.get('/api/cron/backups', async (req, res, next) => {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== 'Bearer ' + secret) return res.status(401).json({ error: 'Not allowed' });
    await ready();
    res.json(await runScheduledBackups());
  } catch (e) { next(e); }
});

// automatic jobs (monthly invoices, payroll, daily summary): a Cron Job calls this every hour on Vercel
app.get('/api/cron/automation', async (req, res, next) => {
  try {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== 'Bearer ' + secret) return res.status(401).json({ error: 'Not allowed' });
    await ready();
    res.json(await require('./automation').runAutomation());
  } catch (e) { next(e); }
});

// everything else needs the database to be ready
app.use((req, res, next) => ready().then(() => next(), (e) => {
  console.error('✘ Database not ready: ' + e.message);
  res.status(503).json({ error: 'The server cannot reach the database right now. Please try again in a minute.' });
}));
// Super Admin (platform owner) - manages all schools, not tied to a school
app.use('/api/platform', require('./routes/platform'));

// Everything below belongs to ONE school, picked from subdomain / X-School header / ?school=
app.use('/api', tenantMiddleware);
app.use('/api/auth', require('./routes/auth'));
app.use('/api/public', require('./routes/public'));

// ---------- Authenticated ----------
app.use('/api', authRequired);
app.use('/api', require('./audit').auditMiddleware(resources));
// pages of the student / parent / staff portal that belong to a module the school has not bought
const MODULE_PATHS = [
  [/^\/api\/me\/timetable/, 'timetable'], [/^\/api\/substitutions\/mine/, 'timetable'], [/^\/api\/me\/attendance/, 'attendance'], [/^\/api\/me\/student-leaves/, 'attendance'],
  [/^\/api\/me\/reports/, 'exams'], [/^\/api\/my-exams/, 'exams'], [/^\/api\/me\/receipt/, 'fees'], [/^\/api\/me\/(catalogue|orders)/, 'library'],
  [/^\/api\/me\/(staff|leaves)/, 'hr'], [/^\/api\/calendar/, 'calendar'], [/^\/api\/homework\/mine/, 'homework'], [/^\/api\/me\/document-requests/, 'certificates'],
  [/^\/api\/comm\/(?!notices\/feed)/, 'communication'],
];
app.use('/api', (req, res, next) => {
  const { moduleOn } = require('./modules');
  const hit = MODULE_PATHS.find(([re]) => re.test(req.originalUrl));
  if (hit && !moduleOn(hit[1], req.school && req.school.modules)) return res.status(403).json({ error: 'This module is not part of your school\'s plan', code: 'MODULE_OFF' });
  next();
});
app.use('/api/lookup', require('./routes/lookup'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/me', require('./routes/me'));
app.use('/api/students', require('./routes/students').router);
app.use('/api/system', require('./routes/system'));
app.use('/api/comm', require('./routes/communication'));
app.use('/api', require('./routes/academics').router);
app.use('/api', require('./routes/planner'));
app.use('/api', require('./routes/ttgen'));
app.use('/api', require('./routes/requests'));
app.use('/api', require('./routes/setup'));
app.use('/api', require('./routes/operations'));
app.use('/api', require('./routes/finance').router);

// generic image upload (staff only)
const { upload } = require('./routes/students');
app.post('/api/upload', (req, res, next) => (STAFF_ROLES.includes(req.user.role) ? next() : res.status(403).json({ error: 'Access denied' })), upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'A JPG, PNG, WEBP or GIF image is required (max 3MB)' });
  res.json({ url: '/uploads/' + req.school.code + '/' + req.file.filename });
});

// generic CRUD resources: /api/r/<name>
for (const [name, def] of Object.entries(resources)) app.use(`/api/r/${name}`, crudRouter(def));

app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found' }));

// ---------- Serve built React app (production) ----------
const dist = path.join(__dirname, '..', '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api|\/uploads).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// ---------- Error handler ----------
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.status) return res.status(err.status).json({ error: err.message });
  if (err.constraint && /section/.test(err.constraint)) {
    if (err.code === '23505') return res.status(400).json({ error: 'This section already exists in the class' });
    if (err.code === '23503') return res.status(400).json({ error: 'That section does not exist in the selected class. Create it in Courses → Sections first.' });
  }
  if (err.code === '23505') return res.status(400).json({ error: 'Duplicate value: ' + (err.detail || 'record already exists') });
  if (err.code === '23503') return res.status(400).json({ error: 'This record is linked to other data and cannot be removed/used' });
  if (err.code === '22P02' || err.code === '22007' || err.code === '22008') return res.status(400).json({ error: 'Invalid input format' });
  if (err.code === '23502') return res.status(400).json({ error: `Missing required field: ${err.column}` });
  if (err.code === '23514') return res.status(400).json({ error: 'Invalid value for a field' });
  if (err.code === '22001') return res.status(400).json({ error: 'A value is too long for its field' });
  if (err.code === '22003') return res.status(400).json({ error: 'A number is too large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request data' });
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'File is too large (max 3MB)' });
  console.error(err);
  res.status(500).json({ error: 'Server error: ' + err.message });
});


if (!process.env.JWT_SECRET || /change_this|dev_secret/.test(process.env.JWT_SECRET)) {
  console.warn('⚠ JWT_SECRET is missing or still the default. Set a long random value before going live.');
}

module.exports = app;
module.exports.ready = ready;
