// Quick Setup: makes a school's structure in one go instead of one record at a time.
//  - classes and sections from a list (the page builds the list from a template, or from an Excel file)
//  - the same subjects in many classes, and teachers / periods / max marks of many subjects at once
//  - the fee structure of every class as one grid
// Nothing that already exists is changed or made twice: an existing class / section / subject / fee is skipped
// (fees: an amount typed in the grid updates that class's fee). Every call can first be run as a preview (dry_run).
const express = require('express');
const { many, one, tx } = require('../db');
const { perm } = require('../auth');
const { bad, money } = require('../services');

const r = express.Router();
const DRY = Symbol('dry run');
const clean = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const SECTION_RE = /^[\p{L}\p{N} ._()&/-]+$/u;
const FREQS = ['One-time', 'Monthly', 'Quarterly', 'Yearly'];

// a short class code from its name: "Class 10" → C10, "Class 11 Science" → C11SC, "LKG" → LKG, "Grade 3" → G3
function codeFor(name) {
  const w = name.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  if (!w.length) return 'CLS';
  if (w.length === 1) return w[0].slice(0, 8);
  const num = w.find((x) => /^\d+$/.test(x));
  const head = /^(CLASS|GRADE|STD|STANDARD)$/.test(w[0]) ? w[0][0] : w[0].slice(0, 3);
  const rest = w.slice(1).filter((x) => x !== num).map((x) => x.slice(0, 2)).join('');
  return (head + (num || '') + rest).slice(0, 12);
}
async function uniqueCode(c, base, taken) {
  let code = base; let i = 2;
  while (taken.has(code.toLowerCase()) || (await c.query('SELECT 1 FROM courses WHERE LOWER(code)=LOWER($1)', [code])).rowCount) code = `${base}-${i++}`;
  taken.add(code.toLowerCase());
  return code;
}

// Creates the classes and sections that are missing. items: [{ name, code?, sections?: [names], capacity? }]
// Returns what was made and what already existed. Used by Quick Setup, the structure Excel and the student import.
async function ensureStructure(c, items) {
  const out = { classes_created: [], sections_created: [], classes_existing: [], sections_existing: [] };
  if (!Array.isArray(items) || !items.length) throw bad('Nothing to create: add at least one class');
  if (items.length > 200) throw bad('At most 200 classes at a time');
  const taken = new Set();
  let sort = +(await c.query('SELECT COALESCE(MAX(sort_order),0) AS m FROM courses')).rows[0].m;
  // the same class twice in the list (any case): its sections are joined
  const merged = new Map();
  for (const it of items) {
    if (!it || typeof it !== 'object') throw bad('A class in the list is not valid');
    const k = clean(it.name, 100).toLowerCase();
    const secs = Array.isArray(it.sections) ? it.sections : String(it.sections || '').split(',');
    if (k && merged.has(k)) { const m = merged.get(k); m.sections = [...m.sections, ...secs]; continue; }
    merged.set(k || Symbol('blank'), { ...it, sections: secs });
  }
  items = [...merged.values()];
  const seen = new Set();
  for (const it of items) {
    const name = clean(it.name, 100);
    if (!name) throw bad('A class has no name');
    if (seen.has(name.toLowerCase())) continue; // the same class twice in the list
    seen.add(name.toLowerCase());
    const secNames = [];
    for (const s of Array.isArray(it.sections) ? it.sections : String(it.sections || '').split(',')) {
      const n = clean(s, 31);
      if (!n) continue;
      if (n.length > 30) throw bad(`Section name "${n}" is too long (at most 30 characters)`);
      if (!SECTION_RE.test(n)) throw bad(`Section name "${n}" can contain letters, numbers, spaces and . - _ / ( ) & only`);
      if (!secNames.some((x) => x.toLowerCase() === n.toLowerCase())) secNames.push(n);
    }
    const cap = it.capacity === '' || it.capacity == null ? null : Number(it.capacity);
    if (cap != null && !(Number.isInteger(cap) && cap > 0 && cap <= 1000)) throw bad(`Capacity of ${name} must be a whole number from 1 to 1000`);
    let course = (await c.query('SELECT * FROM courses WHERE LOWER(name)=LOWER($1)', [name])).rows[0];
    if (course) out.classes_existing.push(course.name);
    else {
      const wantCode = clean(it.code, 30);
      if (wantCode && (await c.query('SELECT 1 FROM courses WHERE LOWER(code)=LOWER($1)', [wantCode])).rowCount) throw bad(`Class code "${wantCode}" is already used by another class`);
      const code = wantCode ? (taken.add(wantCode.toLowerCase()), wantCode) : await uniqueCode(c, codeFor(name), taken);
      sort += 1;
      // the class's seats = seats of one section × number of sections (a class without sections: the seats given)
      const classCap = (cap || 40) * Math.max(1, secNames.length);
      course = (await c.query('INSERT INTO courses (name, code, sort_order, capacity) VALUES ($1,$2,$3,$4) RETURNING *', [name, code, it.sort_order != null && Number.isInteger(+it.sort_order) ? +it.sort_order : sort, classCap])).rows[0];
      out.classes_created.push(course.name);
    }
    const existing = (await c.query('SELECT name FROM sections WHERE course_id=$1', [course.id])).rows.map((x) => x.name);
    let order = existing.length;
    const hadNone = !existing.length;
    let first = null;
    for (const n of secNames) {
      const have = existing.find((x) => x.toLowerCase() === n.toLowerCase());
      if (have) { out.sections_existing.push(`${course.name} – ${have}`); continue; }
      order += 1;
      await c.query('INSERT INTO sections (course_id, name, capacity, sort_order) VALUES ($1,$2,$3,$4)', [course.id, n, cap, order]);
      out.sections_created.push(`${course.name} – ${n}`);
      if (!first) first = n;
    }
    // a class that had no sections: its students and time table move into the first new section (as when adding one by hand)
    if (hadNone && first) {
      await c.query('UPDATE students SET section=$2 WHERE course_id=$1 AND section IS NULL', [course.id, first]);
      await c.query('UPDATE timetable SET section=$2 WHERE course_id=$1 AND section IS NULL', [course.id, first]);
    }
  }
  return out;
}

// runs fn in a transaction; a preview (dry_run) is rolled back at the end, so it shows exactly what would happen
async function maybeDry(dryRun, fn) {
  let result;
  try {
    await tx(async (c) => { result = await fn(c); if (dryRun) throw DRY; });
  } catch (e) { if (e !== DRY) throw e; }
  return { dry_run: !!dryRun, ...result };
}

/* ---------- classes & sections ---------- */
r.post('/setup/structure', perm('info', true), async (req, res, next) => {
  try {
    const b = req.body || {};
    res.json(await maybeDry(b.dry_run !== false, (c) => ensureStructure(c, b.items)));
  } catch (e) { next(e); }
});

/* ---------- subjects ---------- */
// the same subjects in many classes: { course_ids:[..], names:"English, Hindi" or [..], max_marks?, dry_run? }
r.post('/setup/subjects', perm('info', true), async (req, res, next) => {
  try {
    const b = req.body || {};
    const ids = (Array.isArray(b.course_ids) ? b.course_ids : []).map((x) => parseInt(x, 10)).filter(Boolean);
    if (!ids.length) throw bad('Choose the classes');
    const names = [];
    for (const n of Array.isArray(b.names) ? b.names : String(b.names || '').split(/[,\n]/)) {
      const v = clean(n, 100);
      if (v && !names.some((x) => x.toLowerCase() === v.toLowerCase())) names.push(v);
    }
    if (!names.length) throw bad('Write the subjects, separated by commas');
    if (names.length > 40) throw bad('At most 40 subjects at a time');
    const max = b.max_marks === '' || b.max_marks == null ? 100 : Number(b.max_marks);
    if (!(Number.isInteger(max) && max > 0 && max <= 1000)) throw bad('Max marks must be a whole number from 1 to 1000');
    res.json(await maybeDry(b.dry_run !== false, async (c) => {
      const out = { created: [], existing: [] };
      for (const id of ids) {
        const course = (await c.query('SELECT id, name, code FROM courses WHERE id=$1', [id])).rows[0];
        if (!course) throw bad('One of the chosen classes does not exist');
        for (const n of names) {
          if ((await c.query('SELECT 1 FROM subjects WHERE course_id=$1 AND LOWER(name)=LOWER($2)', [id, n])).rowCount) { out.existing.push(`${course.name}: ${n}`); continue; }
          const code = `${course.code || 'C' + id}-${n.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase()}`.slice(0, 30);
          await c.query('INSERT INTO subjects (course_id, name, code, max_marks) VALUES ($1,$2,$3,$4)', [id, n, code, max]);
          out.created.push(`${course.name}: ${n}`);
        }
      }
      return out;
    }));
  } catch (e) { next(e); }
});

// teacher / periods per week / max marks of many subjects at once: { rows:[{ id, teacher_id?, periods_per_week?, max_marks? }] }
r.put('/setup/subjects', perm('info', true), async (req, res, next) => {
  try {
    const rows = (req.body && req.body.rows) || [];
    if (!Array.isArray(rows) || !rows.length || !rows.every((x) => x && typeof x === 'object' && Number.isInteger(+x.id))) throw bad('Nothing to save');
    if (rows.length > 1000) throw bad('Too many subjects at a time');
    let saved = 0;
    await tx(async (c) => {
      for (const x of rows) {
        const sets = []; const vals = [];
        if ('teacher_id' in x) {
          const t = x.teacher_id === '' || x.teacher_id == null ? null : parseInt(x.teacher_id, 10);
          if (t && !(await c.query('SELECT 1 FROM staff WHERE id=$1', [t])).rowCount) throw bad('A chosen teacher does not exist');
          vals.push(t); sets.push(`teacher_id=$${vals.length}`);
        }
        if ('periods_per_week' in x) {
          const p = x.periods_per_week === '' || x.periods_per_week == null ? null : Number(x.periods_per_week);
          if (p != null && !(Number.isInteger(p) && p >= 0 && p <= 60)) throw bad('Periods per week must be a whole number from 0 to 60');
          vals.push(p); sets.push(`periods_per_week=$${vals.length}`);
        }
        if ('max_marks' in x && x.max_marks !== '' && x.max_marks != null) {
          const m = Number(x.max_marks);
          if (!(Number.isInteger(m) && m > 0 && m <= 1000)) throw bad('Max marks must be a whole number from 1 to 1000');
          vals.push(m); sets.push(`max_marks=$${vals.length}`);
        }
        if (!sets.length) continue;
        vals.push(+x.id);
        const u = await c.query(`UPDATE subjects SET ${sets.join(',')} WHERE id=$${vals.length}`, vals);
        if (!u.rowCount) throw bad('One of the subjects does not exist');
        saved++;
      }
    });
    res.json({ saved });
  } catch (e) { next(e); }
});

/* ---------- fees grid ---------- */
r.get('/setup/fees', perm('fees'), async (req, res, next) => {
  try {
    const classes = await many('SELECT id, name, code FROM courses ORDER BY sort_order, id');
    const rows = await many('SELECT id, course_id, fee_type, amount, frequency, refundable FROM fee_structures ORDER BY fee_type');
    // one column per fee type, with the frequency most classes use
    const cols = new Map();
    for (const f of rows) {
      const k = f.fee_type.toLowerCase();
      if (!cols.has(k)) cols.set(k, { fee_type: f.fee_type, freq: {}, refundable: false });
      const col = cols.get(k);
      col.freq[f.frequency] = (col.freq[f.frequency] || 0) + 1;
      col.refundable = col.refundable || f.refundable;
    }
    const columns = [...cols.values()].map((x) => ({ fee_type: x.fee_type, frequency: Object.entries(x.freq).sort((a, b) => b[1] - a[1])[0][0], refundable: x.refundable }));
    res.json({ classes, columns, cells: rows });
  } catch (e) { next(e); }
});
// { columns:[{ fee_type, frequency, refundable }], cells:[{ course_id, fee_type, amount }] }
// An amount makes that class's fee (or changes its amount); an empty cell changes nothing. Nothing is deleted here.
r.put('/setup/fees', perm('fees', true), async (req, res, next) => {
  try {
    const b = req.body || {};
    const columns = Array.isArray(b.columns) ? b.columns : [];
    const cells = Array.isArray(b.cells) ? b.cells : null;
    if (!cells || !cells.every((x) => x && typeof x === 'object')) throw bad('Nothing to save');
    const colOf = new Map();
    for (const col of columns) {
      if (!col || typeof col !== 'object') throw bad('A fee column is not valid');
      const ft = clean(col.fee_type, 60);
      if (!ft) throw bad('A fee column has no name');
      if (!FREQS.includes(col.frequency)) throw bad(`How often is "${ft}" paid? Choose One-time, Monthly, Quarterly or Yearly`);
      colOf.set(ft.toLowerCase(), { fee_type: ft, frequency: col.frequency, refundable: !!col.refundable });
    }
    const out = { created: 0, updated: 0, unchanged: 0 };
    await tx(async (c) => {
      const classIds = new Set((await c.query('SELECT id FROM courses')).rows.map((x) => x.id));
      for (const x of cells) {
        if (x.amount === '' || x.amount == null) continue;
        const ft = clean(x.fee_type, 60);
        if (!classIds.has(+x.course_id)) throw bad('One of the classes does not exist');
        const amount = money(x.amount, `Amount of ${ft}`);
        const have = (await c.query('SELECT id, amount FROM fee_structures WHERE course_id=$1 AND LOWER(fee_type)=LOWER($2)', [x.course_id, ft])).rows[0];
        if (have) {
          if (+have.amount === +amount) { out.unchanged++; continue; }
          await c.query('UPDATE fee_structures SET amount=$1 WHERE id=$2', [amount, have.id]);
          out.updated++;
        } else {
          const col = colOf.get(ft.toLowerCase());
          if (!col) throw bad(`Say how often "${ft}" is paid (Monthly, Quarterly, Yearly or One-time)`);
          await c.query('INSERT INTO fee_structures (course_id, fee_type, amount, frequency, refundable) VALUES ($1,$2,$3,$4,$5)', [x.course_id, col.fee_type, amount, col.frequency, col.refundable]);
          out.created++;
        }
      }
    });
    res.json(out);
  } catch (e) { next(e); }
});

/* ---------- periods of the day ---------- */
// { start:"08:00", minutes:40, count:8, breaks:[{ after:4, minutes:30, label:"Lunch" }], replace?, dry_run? }
r.post('/setup/periods', perm('timetable', true), async (req, res, next) => {
  try {
    const b = req.body || {};
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(b.start || ''));
    if (!m) throw bad('Start time must be like 08:00');
    const minutes = Number(b.minutes); const count = Number(b.count);
    if (!(Number.isInteger(minutes) && minutes >= 10 && minutes <= 120)) throw bad('A period must be 10 to 120 minutes');
    if (!(Number.isInteger(count) && count >= 1 && count <= 15)) throw bad('Periods in a day must be 1 to 15');
    const breaks = Array.isArray(b.breaks) ? b.breaks : [];
    for (const x of breaks) {
      if (!x || !(Number.isInteger(+x.after) && +x.after >= 1 && +x.after < count)) throw bad('A break must come after one of the periods (not after the last)');
      if (!(Number.isInteger(+x.minutes) && +x.minutes >= 5 && +x.minutes <= 120)) throw bad('A break must be 5 to 120 minutes');
    }
    if (new Set(breaks.map((x) => +x.after)).size !== breaks.length) throw bad('Two breaks after the same period');
    let t = +m[1] * 60 + +m[2];
    const hm = (x) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
    const rows = []; let no = 0;
    for (let i = 1; i <= count; i++) {
      no++; rows.push({ period_no: no, start_time: hm(t), end_time: hm(t + minutes), label: `Period ${i}`, is_break: false }); t += minutes;
      const br = breaks.find((x) => +x.after === i);
      if (br) { no++; rows.push({ period_no: no, start_time: hm(t), end_time: hm(t + +br.minutes), label: clean(br.label, 40) || 'Break', is_break: true }); t += +br.minutes; }
    }
    if (t > 24 * 60) throw bad('The day would end after midnight: start earlier or use fewer / shorter periods');
    res.json(await maybeDry(!!b.dry_run, async (c) => {
      const have = +(await c.query('SELECT COUNT(*) AS n FROM periods')).rows[0].n;
      if (have) {
        if (!b.replace) {
          if (b.dry_run) return { periods: rows, ends_at: hm(t), existing: have, needs_replace: true };
          throw bad(`This school already has ${have} periods. Tick "replace" to make them again`);
        }
        const used = +(await c.query('SELECT (SELECT COUNT(*) FROM timetable) + (SELECT COUNT(*) FROM substitutions) AS n')).rows[0].n;
        if (used) throw bad('The time table already uses the periods. Change them one by one in Time Table → Periods & timings');
        await c.query('DELETE FROM periods');
      }
      for (const x of rows) await c.query('INSERT INTO periods (period_no, start_time, end_time, label, is_break) VALUES ($1,$2,$3,$4,$5)', [x.period_no, x.start_time, x.end_time, x.label, x.is_break]);
      return { periods: rows, ends_at: hm(t) };
    }));
  } catch (e) { next(e); }
});

/* ---------- does this school still need setting up? (for the dashboard's "get started" card) ---------- */
r.get('/setup/status', perm('info', true), async (req, res, next) => {
  try {
    const n = await one(`SELECT (SELECT COUNT(*) FROM courses)::int AS classes, (SELECT COUNT(*) FROM sections)::int AS sections,
      (SELECT COUNT(*) FROM subjects)::int AS subjects, (SELECT COUNT(*) FROM fee_structures)::int AS fees,
      (SELECT COUNT(*) FROM staff WHERE status='Active')::int AS staff, (SELECT COUNT(*) FROM students WHERE status='Active')::int AS students,
      (SELECT COUNT(*) FROM periods WHERE NOT is_break)::int AS periods,
      (SELECT COUNT(*) FROM subjects WHERE teacher_id IS NULL)::int AS subjects_without_teacher`);
    res.json(n);
  } catch (e) { next(e); }
});

module.exports = r;
module.exports.ensureStructure = ensureStructure;
module.exports.codeFor = codeFor;
