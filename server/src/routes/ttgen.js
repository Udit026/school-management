// Time table generator: fills the weekly time table of the chosen classes / sections by itself.
// Rules: a teacher is never in two places in the same period (other classes' time tables are respected), no subject in
// a break or on the weekly off, each subject gets its "periods per week" (Subjects) or an equal share of the week,
// a subject is spread over the week (not piled on one day) and, where possible, not in two periods one after another.
// The result is first shown as a preview; nothing is saved until the school presses Save.
const express = require('express');
const { many, tx } = require('../db');
const { perm } = require('../auth');
const { bad, weeklyOff } = require('../services');

const r = express.Router();
const key = (course, section) => `${course}|${section || ''}`;
const classLabel = (course, section) => `${course}${section ? ' – ' + section : ''}`;

// a small random number generator with a seed, so a preview can be made again exactly
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

async function loadContext(groupsIn, mode) {
  const off = await weeklyOff();
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => !off.includes(d));
  const periods = (await many('SELECT period_no, is_break FROM periods ORDER BY period_no')).filter((p) => !p.is_break).map((p) => p.period_no);
  if (!days.length) throw bad('Every day is a weekly off; set the weekly off in Settings first');
  if (!periods.length) throw bad('No teaching periods are defined. Add them with "Periods & timings" first.');
  const courses = await many('SELECT id, name, sort_order FROM courses ORDER BY sort_order, id');
  const sections = await many('SELECT course_id, name, room FROM sections WHERE is_active ORDER BY sort_order, name');
  const subjects = await many(`SELECT x.id, x.course_id, x.name, x.teacher_id, x.periods_per_week, st.first_name, st.last_name, st.status AS teacher_status
    FROM subjects x LEFT JOIN staff st ON st.id=x.teacher_id ORDER BY x.course_id, x.id`);
  // every class-section (a class without sections is one group)
  const all = [];
  for (const c of courses) {
    const secs = sections.filter((s) => s.course_id === c.id);
    if (secs.length) for (const s of secs) all.push({ course_id: c.id, section: s.name, room: s.room, course_name: c.name });
    else all.push({ course_id: c.id, section: null, room: null, course_name: c.name });
  }
  let groups = all;
  if (Array.isArray(groupsIn) && groupsIn.length) {
    const want = new Set(groupsIn.map((g) => key(+g.course_id, g.section || null)));
    groups = all.filter((g) => want.has(key(g.course_id, g.section)));
    if (groups.length !== want.size) throw bad('One of the chosen classes / sections does not exist (or is closed)');
  }
  groups = groups.filter((g) => subjects.some((x) => x.course_id === g.course_id));
  if (!groups.length) throw bad('The chosen classes have no subjects. Add subjects (with their teachers) first.');
  const chosen = new Set(groups.map((g) => key(g.course_id, g.section)));
  const existing = await many('SELECT course_id, section, day_of_week, period_no, subject_id, staff_id, room FROM timetable');
  // what stays as it is: other classes always; in "fill empty" mode also the cells of the chosen classes that are filled
  const kept = existing.filter((e) => !chosen.has(key(e.course_id, e.section)) || mode === 'empty');
  return { days, periods, groups, subjects, kept, chosen };
}

// one attempt: walk through the week period by period and give every class the subject that needs it most
function attempt(ctx, rand) {
  const { days, periods, groups, subjects, kept, chosen } = ctx;
  const busy = new Set(); // teacher:day:period
  for (const e of kept) if (e.staff_id && days.includes(e.day_of_week)) busy.add(`${e.staff_id}:${e.day_of_week}:${e.period_no}`);
  const G = groups.map((g) => {
    const gk = key(g.course_id, g.section);
    const subs = subjects.filter((x) => x.course_id === g.course_id);
    const cells = {}; // day:period -> subject_id (kept or new)
    for (const e of kept) if (key(e.course_id, e.section) === gk && days.includes(e.day_of_week) && periods.includes(e.period_no)) cells[`${e.day_of_week}:${e.period_no}`] = e.subject_id;
    const total = days.length * periods.length;
    // weekly need of each subject
    const fixed = subs.filter((x) => x.periods_per_week != null);
    const fixedSum = fixed.reduce((a, x) => a + +x.periods_per_week, 0);
    const flex = subs.filter((x) => x.periods_per_week == null);
    const left = Math.max(0, total - fixedSum);
    const need = {};
    for (const x of fixed) need[x.id] = +x.periods_per_week;
    flex.forEach((x, i) => { need[x.id] = Math.floor(left / Math.max(1, flex.length)) + (i < left % Math.max(1, flex.length) ? 1 : 0); });
    // cells that stay count towards the need
    for (const sid of Object.values(cells)) if (sid in need) need[sid] = Math.max(0, need[sid] - 1);
    const target = { ...need };
    for (const x of subs) target[x.id] = (target[x.id] || 0) + Object.values(cells).filter((v) => v === x.id).length;
    return { ...g, gk, subs, cells, need, target, perDay: {} };
  });
  let soft = 0;
  for (const d of days) {
    for (let pi = 0; pi < periods.length; pi++) {
      const p = periods[pi];
      const order = G.map((g, i) => [rand(), i]).sort((a, b) => a[0] - b[0]).map((x) => G[x[1]]);
      for (const g of order) {
        if (g.cells[`${d}:${p}`] !== undefined) continue;
        const daysLeft = days.length - days.indexOf(d);
        const prev = pi > 0 ? g.cells[`${d}:${periods[pi - 1]}`] : undefined;
        let best = null;
        for (const x of g.subs) {
          if (!(g.need[x.id] > 0)) continue;
          if (x.teacher_id && busy.has(`${x.teacher_id}:${d}:${p}`)) continue;
          const today = g.perDay[`${d}:${x.id}`] || 0;
          const cap = Math.ceil(g.target[x.id] / days.length);
          let score = g.need[x.id] / daysLeft + rand() * 0.3;
          if (today >= cap) score -= 5;
          if (prev === x.id) score -= 2;
          if (!best || score > best.score) best = { x, score, over: today >= cap, twice: prev === x.id };
        }
        if (!best) continue;
        g.cells[`${d}:${p}`] = best.x.id;
        g.need[best.x.id]--;
        g.perDay[`${d}:${best.x.id}`] = (g.perDay[`${d}:${best.x.id}`] || 0) + 1;
        if (best.x.teacher_id) busy.add(`${best.x.teacher_id}:${d}:${p}`);
        if (best.over) soft += 3;
        if (best.twice) soft += 1;
      }
    }
  }
  const unplaced = G.reduce((a, g) => a + Object.values(g.need).reduce((s, n) => s + Math.max(0, n), 0), 0);
  return { G, unplaced, soft, chosen };
}

function generate(ctx, seed) {
  const rand = rng(seed);
  let best = null;
  const tries = Math.max(20, Math.min(300, Math.floor(30000 / (ctx.groups.length * ctx.days.length * ctx.periods.length + 1))));
  for (let i = 0; i < tries; i++) {
    const a = attempt(ctx, rand);
    if (!best || a.unplaced < best.unplaced || (a.unplaced === best.unplaced && a.soft < best.soft)) best = a;
    if (best.unplaced === 0 && best.soft === 0) break;
  }
  return best;
}

function proposal(ctx, best) {
  const subById = new Map(ctx.subjects.map((x) => [x.id, x]));
  const keptKeys = new Set(ctx.kept.map((e) => `${key(e.course_id, e.section)}:${e.day_of_week}:${e.period_no}`));
  const entries = [];
  const unplaced = [];
  for (const g of best.G) {
    for (const [dp, sid] of Object.entries(g.cells)) {
      const [d, p] = dp.split(':').map(Number);
      const x = subById.get(sid);
      entries.push({ course_id: g.course_id, section: g.section, day_of_week: d, period_no: p, subject_id: sid, staff_id: x ? x.teacher_id : null, room: g.room,
        subject_name: x ? x.name : '', teacher_name: x && x.first_name ? `${x.first_name} ${x.last_name || ''}`.trim() : '', kept: keptKeys.has(`${g.gk}:${d}:${p}`) });
    }
    for (const x of g.subs) if (g.need[x.id] > 0) unplaced.push({ class_label: classLabel(g.course_name, g.section), subject: x.name, short_by: g.need[x.id] });
  }
  const noTeacher = [...new Set(ctx.subjects.filter((x) => ctx.groups.some((g) => g.course_id === x.course_id) && !x.teacher_id).map((x) => x.name))];
  return {
    days: ctx.days, periods: ctx.periods,
    groups: best.G.map((g) => ({ course_id: g.course_id, section: g.section, class_label: classLabel(g.course_name, g.section), filled: Object.keys(g.cells).length, slots: ctx.days.length * ctx.periods.length })),
    entries, unplaced, warnings: noTeacher.length ? [`No teacher is set for: ${noTeacher.join(', ')}. These are placed without checking a teacher's other classes.`] : [],
  };
}

r.post('/timetable/generate', perm('timetable', true), async (req, res, next) => {
  try {
    const { groups, mode = 'empty' } = req.body || {};
    if (!['empty', 'replace'].includes(mode)) throw bad('Mode must be "empty" (fill only empty periods) or "replace"');
    const seed = Number.isInteger(+req.body.seed) && +req.body.seed > 0 ? +req.body.seed : Math.floor(Math.random() * 1e9) + 1;
    const ctx = await loadContext(groups, mode);
    const best = generate(ctx, seed);
    res.json({ seed, mode, ...proposal(ctx, best) });
  } catch (e) { next(e); }
});

// save a preview: the cells are checked again (someone may have changed the time table meanwhile)
r.post('/timetable/generate/save', perm('timetable', true), async (req, res, next) => {
  try {
    const { groups, mode = 'empty', entries } = req.body || {};
    if (!['empty', 'replace'].includes(mode)) throw bad('Mode must be "empty" or "replace"');
    if (!Array.isArray(groups) || !groups.length) throw bad('Choose the classes / sections');
    if (!Array.isArray(entries) || !entries.every((e) => e && typeof e === 'object')) throw bad('Nothing to save');
    const off = await weeklyOff();
    const out = await tx(async (c) => {
      const breaks = new Set((await c.query('SELECT period_no FROM periods WHERE is_break')).rows.map((x) => x.period_no));
      const periodNos = new Set((await c.query('SELECT period_no FROM periods')).rows.map((x) => x.period_no));
      const want = new Set(groups.map((g) => key(+g.course_id, g.section || null)));
      for (const g of groups) {
        const ok = g.section
          ? (await c.query('SELECT 1 FROM sections WHERE course_id=$1 AND name=$2', [g.course_id, g.section])).rowCount
          : (await c.query('SELECT 1 FROM courses WHERE id=$1', [g.course_id])).rowCount;
        if (!ok) throw bad('One of the chosen classes / sections does not exist');
        if (mode === 'replace') await c.query('DELETE FROM timetable WHERE course_id=$1 AND section IS NOT DISTINCT FROM $2', [g.course_id, g.section || null]);
      }
      const subs = new Map((await c.query('SELECT id, course_id, teacher_id FROM subjects')).rows.map((x) => [x.id, x]));
      let saved = 0, skipped = 0;
      for (const e of entries) {
        if (e.kept) continue;
        const section = e.section || null;
        if (!want.has(key(+e.course_id, section))) throw bad('The preview has a class that was not chosen');
        const x = subs.get(+e.subject_id);
        if (!x || x.course_id !== +e.course_id) throw bad('The preview has a subject that is not taught in that class');
        if (!periodNos.has(+e.period_no) || breaks.has(+e.period_no) || off.includes(+e.day_of_week)) throw bad('The preview has a period in a break or on the weekly off');
        const taken = (await c.query('SELECT 1 FROM timetable WHERE course_id=$1 AND section IS NOT DISTINCT FROM $2 AND day_of_week=$3 AND period_no=$4', [e.course_id, section, e.day_of_week, e.period_no])).rowCount;
        if (taken) { skipped++; continue; } // filled meanwhile: left as it is
        const teacher = x.teacher_id || null;
        if (teacher && (await c.query('SELECT 1 FROM timetable WHERE staff_id=$1 AND day_of_week=$2 AND period_no=$3', [teacher, e.day_of_week, e.period_no])).rowCount) { skipped++; continue; }
        let room = e.room || null;
        if (room && (await c.query('SELECT 1 FROM timetable WHERE LOWER(room)=LOWER($1) AND day_of_week=$2 AND period_no=$3', [room, e.day_of_week, e.period_no])).rowCount) room = null;
        await c.query('INSERT INTO timetable (course_id, section, day_of_week, period_no, subject_id, staff_id, room) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [e.course_id, section, e.day_of_week, e.period_no, x.id, teacher, room]);
        saved++;
      }
      return { saved, skipped };
    });
    res.json(out);
  } catch (e) { next(e); }
});

module.exports = r;
module.exports.generateForTest = async (groups, mode, seed) => { const ctx = await loadContext(groups, mode); return proposal(ctx, generate(ctx, seed || 1)); };
