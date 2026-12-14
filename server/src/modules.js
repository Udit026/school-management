// Modules a school has bought. The Super Admin chooses them per school (Schools → Edit → Modules).
// platform.schools.modules = NULL means the full system (every school made before this feature keeps everything).
// Some modules are always on, because the others need them: dashboard, classes & sections, students, system settings.
const { MODULES } = require('./permissions');

const CORE = ['dashboard', 'info', 'students', 'system'];
// a module that needs another one to be useful (the time table needs teachers, who live in HR → Faculty / Staff)
const NEEDS = { timetable: ['hr'] };
const OPTIONAL = MODULES.map((m) => m.key).filter((k) => !CORE.includes(k));

// ready-made sets the Super Admin can start from
const PACKS = {
  full: { label: 'Full system', modules: null },
  fees: { label: 'Fees only', modules: ['fees'] },
  academic: { label: 'Academic (attendance, time table, homework, exams)', modules: ['attendance', 'timetable', 'hr', 'calendar', 'homework', 'exams', 'promotion', 'certificates', 'communication'] },
  office: { label: 'Office (fees, accounts, HR & payroll)', modules: ['fees', 'finance', 'hr', 'assets', 'inventory'] },
};

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

// what is stored: null for "everything", otherwise the sorted list of optional modules (with what they need)
function normalizeModules(input) {
  if (input == null || input === 'all' || input === 'full') return null;
  if (!Array.isArray(input)) throw bad('Modules must be a list');
  const set = new Set();
  for (const k of input) {
    if (CORE.includes(k)) continue;
    if (!OPTIONAL.includes(k)) throw bad(`Unknown module "${k}"`);
    set.add(k);
    for (const n of NEEDS[k] || []) set.add(n);
  }
  if (!set.size) throw bad('Choose at least one module (or the full system)');
  if (OPTIONAL.every((k) => set.has(k))) return null;
  return OPTIONAL.filter((k) => set.has(k));
}

// is a module part of this school's plan? (list = the school's stored list; null/undefined = everything)
const moduleOn = (key, list) => !list || CORE.includes(key) || list.includes(key);
const enabledModules = (list) => MODULES.map((m) => m.key).filter((k) => moduleOn(k, list));

module.exports = { CORE, NEEDS, OPTIONAL, PACKS, normalizeModules, moduleOn, enabledModules };
