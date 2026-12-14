const express = require('express');
const { one, many } = require('../db');
const { can } = require('../auth');
const { todayISO, staffForUser, resolveStudentId, studentFull, libSettings, calcFine, closedReason } = require('../services');

const r = express.Router();

r.get('/', async (req, res, next) => {
  try {
    const u = req.user;
    const out = { role: u.role };
    const today = todayISO();
    const dow = new Date().getDay() || 7;

    if (['student', 'parent'].includes(u.role)) {
      const sid = await resolveStudentId(req);
      if (sid) {
        const s = await studentFull(sid);
        out.student = { id: s.id, name: `${s.first_name} ${s.last_name || ''}`, admission_no: s.admission_no, course_name: s.course_name, section: s.section, roll_no: s.roll_no, photo_url: s.photo_url };
        out.attendance = s.attendance;
        out.dues = s.dues;
        out.issues = s.issues.filter((i) => i.status === 'Issued');
        out.upcomingFees = s.invoices.filter((i) => ['Unpaid', 'Partial'].includes(i.status)).slice(0, 5);
        out.coupons = s.coupons.filter((c) => c.status === 'Issued').length;
        // today's periods; a substitute teacher (if arranged) replaces the usual one
        out.today = await many(`SELECT t.period_no, x.name AS subject_name, COALESCE(ss.first_name || ' ' || COALESCE(ss.last_name,''), st.first_name || ' ' || COALESCE(st.last_name,'')) AS teacher_name,
            (sub.id IS NOT NULL) AS substitute, p.start_time, p.end_time, t.room
          FROM timetable t LEFT JOIN subjects x ON x.id=t.subject_id LEFT JOIN staff st ON st.id=t.staff_id LEFT JOIN periods p ON p.period_no=t.period_no
          LEFT JOIN substitutions sub ON sub.sub_date=$4 AND sub.course_id=t.course_id AND sub.section IS NOT DISTINCT FROM t.section AND sub.period_no=t.period_no
          LEFT JOIN staff ss ON ss.id=sub.substitute_staff_id
          WHERE t.course_id=$1 AND t.section IS NOT DISTINCT FROM $2 AND t.day_of_week=$3 ORDER BY t.period_no`, [s.course_id, s.section, dow, today]);
        out.homework = await many(`SELECT h.id, h.title, h.due_date, h.assigned_date, x.name AS subject_name, hs.status AS my_status FROM homework h LEFT JOIN subjects x ON x.id=h.subject_id
          LEFT JOIN homework_status hs ON hs.homework_id=h.id AND hs.student_id=$3
          WHERE h.course_id=$1 AND (h.section IS NULL OR h.section IS NOT DISTINCT FROM $2) AND h.due_date >= CURRENT_DATE ORDER BY h.due_date, h.id LIMIT 8`, [s.course_id, s.section, sid]);
        out.recentMarks = await many(`SELECT e.name AS exam_name, x.name AS subject, m.obtained, m.max_marks FROM marks m JOIN exams e ON e.id=m.exam_id JOIN subjects x ON x.id=m.subject_id WHERE m.student_id=$1 AND m.topic='Overall' AND e.results_published ORDER BY e.exam_date DESC, x.id LIMIT 6`, [sid]);
        out.attTrend = await many(`SELECT att_date, status FROM attendance WHERE student_id=$1 AND subject_id IS NULL ORDER BY att_date DESC LIMIT 20`, [sid]);
      }
    }

    if (u.role === 'teacher') {
      const st = await staffForUser(u.id);
      out.staff = st;
      // own periods (minus the ones given to a substitute today) + periods this teacher takes as a substitute today
      out.today = await many(`SELECT * FROM (
          SELECT t.period_no, t.course_id, t.section, c.name AS course_name, x.name AS subject_name, p.start_time, p.end_time, t.room, FALSE AS substitute
          FROM timetable t JOIN courses c ON c.id=t.course_id LEFT JOIN subjects x ON x.id=t.subject_id LEFT JOIN periods p ON p.period_no=t.period_no
          WHERE t.staff_id=$1 AND t.day_of_week=$2 AND NOT EXISTS (SELECT 1 FROM substitutions z WHERE z.sub_date=$3 AND z.course_id=t.course_id AND z.section IS NOT DISTINCT FROM t.section AND z.period_no=t.period_no)
          UNION ALL
          SELECT z.period_no, z.course_id, z.section, c.name, x.name, p.start_time, p.end_time, NULL, TRUE
          FROM substitutions z JOIN courses c ON c.id=z.course_id LEFT JOIN subjects x ON x.id=z.subject_id LEFT JOIN periods p ON p.period_no=z.period_no
          WHERE z.substitute_staff_id=$1 AND z.sub_date=$3) q ORDER BY period_no`, [st ? st.id : 0, dow, today]);
      out.myClasses = await many(`SELECT DISTINCT c.id, c.name, c.sort_order, (SELECT COUNT(*) FROM students s WHERE s.course_id=c.id AND s.status='Active') AS students,
          (SELECT COUNT(*) FROM attendance a JOIN students s ON s.id=a.student_id WHERE s.course_id=c.id AND a.att_date=$2 AND a.subject_id IS NULL) AS marked_today
        FROM subjects x JOIN courses c ON c.id=x.course_id WHERE x.teacher_id=$1 ORDER BY c.sort_order`, [st ? st.id : 0, today]);
      out.openQuestions = (await one(`SELECT COUNT(*) AS n FROM qa_questions q JOIN subjects x ON x.id=q.subject_id WHERE q.answer IS NULL AND x.teacher_id=$1`, [st ? st.id : 0])).n;
      out.myLeaves = await many('SELECT * FROM leaves WHERE staff_id=$1 ORDER BY id DESC LIMIT 5', [st ? st.id : 0]);
      // sections where this teacher is the class teacher
      out.classTeacherOf = await many(`SELECT x.course_id, x.name AS section, c.name AS course_name,
          (SELECT COUNT(*) FROM students s WHERE s.course_id=x.course_id AND s.section=x.name AND s.status='Active')::int AS students,
          (SELECT COUNT(*) FROM attendance a JOIN students s ON s.id=a.student_id WHERE s.course_id=x.course_id AND s.section=x.name AND a.att_date=$2 AND a.subject_id IS NULL)::int AS marked_today
        FROM sections x JOIN courses c ON c.id=x.course_id WHERE x.class_teacher_id=$1 AND x.is_active ORDER BY c.sort_order, x.sort_order`, [st ? st.id : 0, today]);
    }

    if (await can(u, 'students') && ['admin', 'accountant', 'librarian'].includes(u.role) || u.role === 'admin') {
      out.counts = await one(`SELECT (SELECT COUNT(*) FROM students WHERE status='Active') AS students, (SELECT COUNT(*) FROM staff WHERE status='Active') AS staff,
        (SELECT COUNT(*) FROM courses) AS courses, (SELECT COUNT(*) FROM sections WHERE is_active) AS sections,
        (SELECT COUNT(*) FROM inquiries WHERE status='New') AS new_inquiries, (SELECT COUNT(*) FROM leaves WHERE status='Pending') AS pending_leaves,
        (SELECT COUNT(*) FROM inventory_items WHERE quantity<=reorder_level) AS low_stock,
        (SELECT COUNT(*) FROM users WHERE is_active) AS users`);
    }
    if (u.role === 'admin') {
      out.attendanceToday = await one(`SELECT COUNT(*) FILTER (WHERE status IN ('Present','Late')) AS present, COUNT(*) AS marked FROM attendance WHERE att_date=$1 AND subject_id IS NULL`, [today]);
      out.attTrend = await many(`SELECT att_date, ROUND(100.0*COUNT(*) FILTER (WHERE status IN ('Present','Late'))/NULLIF(COUNT(*),0),1) AS percentage FROM attendance WHERE subject_id IS NULL AND att_date >= CURRENT_DATE - 21 GROUP BY att_date ORDER BY att_date`);
      out.classStrength = await many(`SELECT c.name, COUNT(s.id) FILTER (WHERE s.gender='M') AS boys, COUNT(s.id) FILTER (WHERE s.gender='F') AS girls FROM courses c LEFT JOIN students s ON s.course_id=c.id AND s.status='Active' GROUP BY c.name, c.sort_order ORDER BY c.sort_order`);
      out.recentInquiries = await many(`SELECT i.*, c.name AS course_name FROM inquiries i LEFT JOIN courses c ON c.id=i.course_id ORDER BY i.id DESC LIMIT 5`);
    }
    if (await can(u, 'fees') && u.role !== 'student' && u.role !== 'parent') {
      out.fees = await one(`SELECT COALESCE(SUM(amount) FILTER (WHERE NOT is_refund AND payment_date >= date_trunc('month', CURRENT_DATE)),0) AS this_month,
        COALESCE(SUM(amount) FILTER (WHERE NOT is_refund AND payment_date = CURRENT_DATE),0) AS today,
        (SELECT COALESCE(SUM(amount - paid_amount),0) FROM fee_invoices WHERE status IN ('Unpaid','Partial')) AS pending,
        (SELECT COALESCE(SUM(amount - paid_amount),0) FROM fee_invoices WHERE status IN ('Unpaid','Partial') AND due_date < CURRENT_DATE) AS overdue FROM fee_payments`);
      out.feeTrend = await many(`SELECT TO_CHAR(payment_date,'Mon YY') AS label, TO_CHAR(payment_date,'YYYY-MM') AS m, SUM(amount) AS amount FROM fee_payments WHERE NOT is_refund AND payment_date >= date_trunc('month', CURRENT_DATE) - INTERVAL '8 months' GROUP BY 1,2 ORDER BY 2`);
      out.recentPayments = await many(`SELECT p.receipt_no, p.amount, p.payment_mode, p.payment_date, p.fee_type, s.first_name || ' ' || COALESCE(s.last_name,'') AS student_name FROM fee_payments p JOIN students s ON s.id=p.student_id WHERE NOT p.is_refund ORDER BY p.id DESC LIMIT 6`);
    }
    if (await can(u, 'library') && !['student', 'parent'].includes(u.role)) {
      const settings = await libSettings();
      out.library = await one(`SELECT (SELECT COUNT(*) FROM books) AS titles, (SELECT COALESCE(SUM(total_copies),0) FROM books) AS copies, (SELECT COUNT(*) FROM book_issues WHERE status='Issued') AS issued,
        (SELECT COUNT(*) FROM book_issues WHERE status='Issued' AND due_date < CURRENT_DATE) AS overdue, (SELECT COUNT(*) FROM book_orders WHERE status='Pending') AS pending_orders`);
      if (u.role === 'librarian') {
        out.overdueList = await many(`SELECT i.*, b.title, COALESCE(s.first_name || ' ' || COALESCE(s.last_name,''), st.first_name || ' ' || COALESCE(st.last_name,'')) AS borrower_name FROM book_issues i JOIN books b ON b.id=i.book_id LEFT JOIN students s ON s.id=i.student_id LEFT JOIN staff st ON st.id=i.staff_id WHERE i.status='Issued' AND i.due_date < CURRENT_DATE ORDER BY i.due_date LIMIT 8`);
        out.overdueList.forEach((i) => { i.current_fine = calcFine(i, settings); });
      }
    }
    if (await can(u, 'finance') && u.role !== 'admin') {
      out.canteen = await one(`SELECT COALESCE(SUM(amount) FILTER (WHERE receipt_date::date = CURRENT_DATE),0) AS today, COUNT(*) FILTER (WHERE receipt_date::date = CURRENT_DATE) AS receipts FROM canteen_receipts`);
    }
    // school calendar: is today a holiday, and what is coming up
    const who = ['student', 'parent'].includes(u.role) ? 'Students' : 'Staff';
    out.closedToday = await closedReason(today, who);
    out.upcoming = await many(`SELECT id, title, event_type, start_date, end_date, audience FROM calendar_events WHERE end_date >= $1 AND start_date <= $1::date + 30
      AND ($2 OR audience IN ('All', $3)) ORDER BY start_date, id LIMIT 6`, [today, u.role === 'admin', who]);
    const aud = { student: 'Students', parent: 'Parents', teacher: 'Staff', accountant: 'Staff', librarian: 'Staff' }[u.role] || 'All';
    out.notices = await many(`SELECT id, title, body, audience, created_at FROM notices WHERE audience='All' OR audience=$1 OR $2 ORDER BY id DESC LIMIT 5`, [aud, u.role === 'admin']);
    res.json(out);
  } catch (e) { next(e); }
});

// the principal's "today at school" numbers (administrators only)
r.get('/summary', async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Only an administrator can see the school summary' });
    const { isISODate } = require('../services');
    const date = isISODate(req.query.date) ? req.query.date : todayISO();
    const { dailySummary, summaryText } = require('../automation');
    const d = await dailySummary(date);
    res.json({ ...d, text: summaryText(d) });
  } catch (e) { next(e); }
});

module.exports = r;
