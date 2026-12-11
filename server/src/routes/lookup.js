// Small id/label lists used by dropdowns across the app
const express = require('express');
const { many } = require('../db');
const { STAFF_ROLES } = require('../auth');

const r = express.Router();

const L = {
  courses: { sql: `SELECT c.id, c.name AS label, c.code, (SELECT COUNT(*) FROM sections x WHERE x.course_id=c.id AND x.is_active)::int AS sections FROM courses c ORDER BY c.sort_order, c.id`, open: true },
  // sections of a class; id = the section name (that is what students / time table store). ?all=1 also lists closed ones
  sections: { sql: `SELECT x.name AS id, x.name AS label, x.course_id, x.is_active, x.capacity, x.room,
      (SELECT COUNT(*) FROM students s WHERE s.course_id=x.course_id AND s.section=x.name AND s.status='Active')::int AS students
      FROM sections x WHERE (x.is_active OR $all) ORDER BY x.course_id, x.sort_order, x.name`, filter: { course_id: 'x.course_id' } },
  subjects: { sql: `SELECT s.id, s.name || ' (' || c.name || ')' AS label, s.name, s.course_id, s.teacher_id FROM subjects s JOIN courses c ON c.id=s.course_id ORDER BY c.sort_order, s.id`, filter: { course_id: 's.course_id' }, open: true },
  staff: { sql: `SELECT id, first_name || ' ' || COALESCE(last_name,'') || ' (' || staff_no || ')' AS label, department, user_id FROM staff WHERE status='Active' ORDER BY first_name` },
  teachers: { sql: `SELECT st.id, st.first_name || ' ' || COALESCE(st.last_name,'') AS label, st.department FROM staff st JOIN users u ON u.id=st.user_id WHERE u.role='teacher' AND st.status='Active' ORDER BY st.first_name`, open: true },
  students: { sql: `SELECT s.id, s.first_name || ' ' || COALESCE(s.last_name,'') || ' - ' || s.admission_no || ' (' || COALESCE(c.name,'') || COALESCE(' – ' || s.section,'') || ')' AS label, s.course_id, s.section, s.admission_no FROM students s LEFT JOIN courses c ON c.id=s.course_id WHERE s.status='Active' ORDER BY c.sort_order, s.section NULLS FIRST, s.roll_no`, filter: { course_id: 's.course_id', section: 's.section' } },
  books: { sql: `SELECT id, title || ' [' || COALESCE(accession_no,'') || '] - ' || available_copies || ' avl' AS label, available_copies, item_type FROM books ORDER BY title` },
  authors: { sql: 'SELECT id, name AS label FROM authors ORDER BY name' },
  book_categories: { sql: 'SELECT id, name AS label FROM book_categories ORDER BY name' },
  publishers: { sql: 'SELECT id, name AS label FROM publishers ORDER BY name' },
  routes: { sql: `SELECT id, name || ' (₹' || monthly_fee || '/month)' AS label, monthly_fee, stops FROM transport_routes ORDER BY id` },
  vehicles: { sql: `SELECT id, vehicle_no || ' - ' || COALESCE(model,'') AS label FROM vehicles ORDER BY id` },
  inventory_items: { sql: `SELECT id, name || ' (' || quantity || ' ' || unit || ')' AS label, quantity, unit_price FROM inventory_items ORDER BY name` },
  certificate_types: { sql: 'SELECT id, name AS label FROM certificate_types ORDER BY name' },
  exams: { sql: `SELECT e.id, e.name || ' - ' || c.name AS label, e.course_id FROM exams e JOIN courses c ON c.id=e.course_id ORDER BY e.exam_date DESC, c.sort_order`, filter: { course_id: 'e.course_id' } },
  assets: { sql: `SELECT id, asset_code || ' - ' || name AS label FROM assets ORDER BY asset_code` },
  fee_types: { sql: `SELECT DISTINCT fee_type AS id, fee_type AS label FROM fee_structures UNION SELECT 'Transport Fee','Transport Fee' UNION SELECT 'Library Fine','Library Fine' UNION SELECT 'Other','Other' ORDER BY 1` },
  users: { sql: `SELECT id, name || ' (' || role || ')' AS label, role FROM users WHERE is_active ORDER BY name` },
};

r.get('/:name', async (req, res, next) => {
  try {
    const def = L[req.params.name];
    if (!def) return res.status(404).json({ error: 'Unknown lookup' });
    if (!def.open && !STAFF_ROLES.includes(req.user.role)) return res.status(403).json({ error: 'Access denied' });
    let sql = def.sql; const params = [];
    if (sql.includes('$all')) sql = sql.replace('$all', req.query.all === '1' ? 'TRUE' : 'FALSE');
    const where = [];
    for (const [k, col] of Object.entries(def.filter || {})) {
      if (req.query[k]) { params.push(req.query[k]); where.push(`${col}=$${params.length}`); }
    }
    if (where.length) {
      // inject filters before ORDER BY
      const idx = sql.lastIndexOf('ORDER BY');
      const hasWhere = /\bWHERE\b/i.test(sql.slice(0, idx));
      sql = sql.slice(0, idx) + (hasWhere ? ' AND ' : ' WHERE ') + where.join(' AND ') + ' ' + sql.slice(idx);
    }
    res.json(await many(sql, params));
  } catch (e) { next(e); }
});

module.exports = r;
