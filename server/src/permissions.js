// Module keys used for role-based access control
const MODULES = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'students', label: 'Student Registration & Management' },
  { key: 'info', label: 'Courses / Sections / Syllabus / Inquiries / Institute profile' },
  { key: 'timetable', label: 'Time Table & Substitutions' },
  { key: 'calendar', label: 'School Calendar (holidays & events)' },
  { key: 'homework', label: 'Homework / Daily Diary' },
  { key: 'library', label: 'Library Management' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'transport', label: 'Transport' },
  { key: 'fees', label: 'Fees Management' },
  { key: 'attendance', label: 'Student Attendance' },
  { key: 'promotion', label: 'Transfer / Promotion' },
  { key: 'communication', label: 'Chat / Communication' },
  { key: 'exams', label: 'Exams & Instructor Reports' },
  { key: 'hr', label: 'HR (Faculty & Payroll)' },
  { key: 'certificates', label: 'Certificates' },
  { key: 'finance', label: 'Financial Accounting' },
  { key: 'assets', label: 'Assets Management' },
  { key: 'canteen', label: 'Canteen' },
  { key: 'system', label: 'System Management' },
];

const ROLES = ['admin', 'teacher', 'accountant', 'librarian', 'student', 'parent'];

// [view, edit]
const V = [true, false];
const E = [true, true];
const DEFAULTS = {
  teacher: { dashboard: V, students: V, info: V, timetable: V, calendar: V, homework: E, library: V, attendance: E, promotion: V, communication: E, exams: E, certificates: V },
  accountant: { dashboard: V, students: V, info: V, calendar: V, fees: E, finance: E, transport: E, canteen: E, hr: E, assets: E, inventory: E, communication: V },
  librarian: { dashboard: V, students: V, calendar: V, library: E, inventory: E, communication: V, info: V },
  student: { dashboard: V, communication: V, timetable: V, calendar: V, homework: V, info: V },
  parent: { dashboard: V, communication: V, timetable: V, calendar: V, homework: V, info: V },
};

function defaultPermissionRows() {
  const rows = [];
  for (const role of ROLES) {
    for (const m of MODULES) {
      let p = [false, false];
      if (role === 'admin') p = E;
      else if (DEFAULTS[role] && DEFAULTS[role][m.key]) p = DEFAULTS[role][m.key];
      rows.push({ role, module: m.key, can_view: p[0], can_edit: p[1] });
    }
  }
  return rows;
}

module.exports = { MODULES, ROLES, defaultPermissionRows };
