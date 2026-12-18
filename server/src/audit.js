// Audit log: every change made through the API (add, edit, delete, fees, marks, attendance, settings ...) is written
// down with who did it, when, from where and what was sent. Edits and deletes of ordinary records also keep the old values.
// Passwords and similar secrets are never written. Only administrators can read it (System Management → Audit Log).
const { one, query } = require('./db');

const SKIP = [
  /^\/api\/auth\/notifications\/read$/, // marking notifications as read
  /^\/api\/timetable\/generate$/, // only a preview, nothing is saved
  /^\/api\/comm\/messages/, // private messages are not copied into the log
  /^\/api\/comm\/classrooms\/\d+\/messages$/,
  /^\/api\/upload$/,
];
const SECRET = /pass|token|secret|otp|pin$/i;

// readable names of the actions that are not plain add / edit / delete
const ACTIONS = [
  [/^POST \/fees\/collect$/, 'Fees collected'], [/^POST \/fees\/refund$/, 'Fee refunded'], [/^POST \/fees\/generate$/, 'Fee invoices generated'],
  [/^PUT \/fees\/settings$/, 'Late fee rule changed'], [/^POST \/attendance\/mark$/, 'Attendance marked'], [/^POST \/exams\/marks$/, 'Marks entered'],
  [/^PUT \/exams\/\d+\/publish$/, 'Result published / hidden'], [/^PUT \/exams\/\d+\/schedule$/, 'Datesheet saved'], [/^PUT \/exams-settings$/, 'Grading settings changed'],
  [/^PUT \/timetable\/cell$/, 'Time table changed'], [/^POST \/timetable\/generate\/save$/, 'Time table generated'],
  [/^POST \/substitutions\/auto$/, 'Substitutes arranged automatically'], [/^POST \/substitutions$/, 'Substitute arranged'],
  [/^POST \/promotion\/promote$/, 'Students promoted'], [/^POST \/promotion\/transfer$/, 'Transfer / section change / TC'],
  [/^PUT \/system\/settings$/, 'Settings changed'], [/^POST \/system\/automation\/run$/, 'Automatic jobs run'], [/^PUT \/system\/permissions$/, 'Permissions changed'], [/^POST \/system\/users$/, 'Login created'],
  [/^PUT \/system\/users\/\d+$/, 'Login changed'], [/^POST \/system\/users\/\d+\/reset-password$/, 'Password reset'], [/^POST \/system\/backups$/, 'Backup taken'],
  [/^POST \/system\/backups\/\d+\/restore$/, 'Backup restored'], [/^DELETE \/system\/backups\/\d+$/, 'Backup deleted'],
  [/^POST \/hr\/payroll\/generate$/, 'Payroll generated'], [/^POST \/hr\/payroll\/\d+\/pay$/, 'Salary paid'], [/^PUT \/hr\/leaves\/\d+\/decision$/, 'Staff leave decided'],
  [/^POST \/hr\/staff\/\d+\/account$/, 'Staff login given / changed'], [/^POST \/hr\/attendance\/bulk$/, 'Staff attendance marked'],
  [/^POST \/students\/import$/, 'Students imported'], [/^POST \/students$/, 'Student admitted'], [/^PUT \/students\/\d+$/, 'Student details changed'],
  [/^POST \/r\/\w+\/bulk-delete$/, 'Deleted many records'], [/^POST \/students\/bulk-deactivate$/, 'Students deactivated (many)'], [/^DELETE \/students\/\d+$/, 'Student deleted'], [/^POST \/students\/\d+\/reset-password$/, 'Student password reset'], [/^POST \/students\/\d+\/photo$/, 'Student photo changed'],
  [/^POST \/students\/\d+\/generate-fees$/, 'Student invoices generated'], [/^PUT \/homework\/\d+\/status$/, 'Homework checked'],
  [/^PUT \/student-leaves\/\d+\/decision$/, 'Student leave decided'], [/^PUT \/document-requests\/\d+$/, 'Document request updated'],
  [/^POST \/me\/student-leaves$/, 'Leave asked for (student)'], [/^POST \/me\/document-requests$/, 'Document asked for'],
  [/^POST \/library\/issue$/, 'Book issued'], [/^POST \/library\/return\/\d+$/, 'Book returned'], [/^POST \/library\/fine-paid\/\d+$/, 'Library fine paid'],
  [/^POST \/inventory\/transactions$/, 'Stock moved'], [/^POST \/transport\/enrollments\/\d+\/collect$/, 'Transport fee collected'],
  [/^POST \/canteen\/coupons\/\w+$/, 'Canteen coupons'], [/^PUT \/info\/school$/, 'School profile changed'], [/^POST \/sections\/bulk$/, 'Sections created'],
  [/^POST \/sections\/renumber$/, 'Roll numbers given again'], [/^POST \/setup\/structure$/, 'Classes & sections made (Quick Setup)'],
  [/^POST \/setup\/subjects$/, 'Subjects made (Quick Setup)'], [/^PUT \/setup\/subjects$/, 'Subject teachers / periods changed'], [/^PUT \/setup\/fees$/, 'Fee structure saved (grid)'], [/^POST \/setup\/periods$/, 'Periods of the day made (Quick Setup)'], [/^PUT \/auth\/password$/, 'Own password changed'], [/^PUT \/auth\/profile$/, 'Own profile changed'],
];
const VERB = { POST: 'Added', PUT: 'Changed', PATCH: 'Changed', DELETE: 'Deleted' };

// what was sent, without secrets and without long lists (a list is kept as its length)
function cleanBody(v, depth = 0) {
  if (v == null || typeof v !== 'object') return typeof v === 'string' && v.length > 300 ? v.slice(0, 300) + '…' : v;
  if (Array.isArray(v)) return v.length > 15 ? `[${v.length} items]` : v.map((x) => cleanBody(x, depth + 1));
  if (depth > 3) return '{…}';
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = SECRET.test(k) ? '***' : cleanBody(x, depth + 1);
  return out;
}
function changes(before, after) {
  if (!before || !after || typeof after !== 'object') return null;
  const diff = {};
  for (const [k, v] of Object.entries(after)) {
    if (!(k in before) || SECRET.test(k) || k === 'created_at' || k === 'updated_at') continue;
    const a = before[k] instanceof Date ? before[k].toISOString() : before[k];
    const b = v instanceof Date ? v.toISOString() : v;
    if (JSON.stringify(a) !== JSON.stringify(b)) diff[k] = [cleanBody(a), cleanBody(b)];
  }
  return diff;
}

function detailsJson(d) {
  const s = JSON.stringify(d);
  return s.length <= 20000 ? s : JSON.stringify({ truncated: true, text: s.slice(0, 19000) });
}

function auditMiddleware(resources) {
  return async (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) || !req.user) return next();
    const path = req.originalUrl.split('?')[0];
    if (SKIP.some((re) => re.test(path))) return next();
    // a preview (dry run) changes nothing, so it is not written down
    const dryByDefault = req.method === 'POST' && /^\/api\/(setup\/(structure|subjects)|students\/import)$/.test(path);
    if (req.body && (req.body.dry_run === true || req.body.dry_run === 'true' || (dryByDefault && req.body.dry_run !== false))) return next();
    const short = path.replace(/^\/api/, '');
    let entity = null, entityId = null, before = null;
    const crud = /^\/r\/(\w+)(?:\/(\d+|bulk-delete))?$/.exec(short);
    try {
      if (crud) {
        entity = crud[1]; entityId = crud[2] && crud[2] !== 'bulk-delete' ? crud[2] : null;
        const def = resources[entity];
        if (def && entityId && req.method !== 'POST') before = await one(`SELECT * FROM ${def.table} WHERE id=$1`, [entityId]);
      } else {
        const parts = short.split('/').filter(Boolean);
        entity = parts[0] === 'me' ? parts[1] || 'me' : parts[0] || null;
        entityId = (parts.find((p) => /^\d+$/.test(p))) || null;
      }
    } catch { /* the log never stops the real work */ }
    const sig = `${req.method} ${short}`;
    const named = ACTIONS.find(([re]) => re.test(sig));
    const action = named ? named[1] : crud ? `${VERB[req.method]} ${entity.replace(/_/g, ' ')}` : sig;
    const write = async (body) => {
      const id = entityId || (body && typeof body === 'object' && !Array.isArray(body) && body.id != null ? String(body.id) : null);
      const details = { sent: cleanBody(req.body) };
      if (before && req.method === 'DELETE') details.removed = cleanBody(before);
      if (/\/bulk-delete$/.test(short) && body) details.result = { deleted_ids: body.deleted_ids, failed: body.failed && body.failed.length };
      if (before && req.method !== 'DELETE') details.changes = changes(before, body);
      await query(`INSERT INTO audit_log (user_id, user_name, role, method, path, action, entity, entity_id, status, ip, details) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [req.user.id, req.user.name, req.user.role, req.method, short.slice(0, 300), action.slice(0, 150), entity && entity.slice(0, 60), id && String(id).slice(0, 40), res.statusCode, String(req.ip || '').slice(0, 60), detailsJson(details)]);
    };
    const json = res.json.bind(res);
    res.json = (body) => {
      res.json = json;
      if (res.statusCode >= 400) return json(body);
      write(body).catch((e) => console.error('[audit] not written:', e.message)).finally(() => json(body));
      return res;
    };
    next();
  };
}

module.exports = { auditMiddleware, cleanBody, changes };
