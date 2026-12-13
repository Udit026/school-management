/* Initializes the database: creates DB (if missing), runs schema.sql and inserts demo data.
   Usage: npm run db:init */
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');
require('dotenv').config();
const { defaultPermissionRows } = require('./permissions');

const { pgConfig, setTimezone } = require('./dbconfig');
const cfg = pgConfig();
const DB_NAME = process.env.DB_NAME || 'school_db';

// deterministic random
let _s = 42;
const rnd = () => ((_s = (_s * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const rint = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pad = (n, l = 3) => String(n).padStart(l, '0');
const today = new Date();
const iso = (d) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const AY = '2026-27';

// local PostgreSQL: create the database if it is missing (a hosted database such as Supabase already exists)
async function ensureDb() {
  if (cfg.connectionString) return;
  const c = new Client({ ...cfg, database: 'postgres' });
  await c.connect();
  const r = await c.query('SELECT 1 FROM pg_database WHERE datname=$1', [DB_NAME]);
  if (!r.rowCount) {
    await c.query(`CREATE DATABASE "${DB_NAME}"`);
    console.log('Created database', DB_NAME);
  }
  await c.end();
}

// Inserts the full demo data set (Greenwood International School) into the schema the connection points to.
// `db` is a pg Client whose search_path is already set to the target school schema and whose tables exist.
async function populateDemo(db, opts = {}) {
  const q = (t, p) => db.query(t, p);
  const ins = async (table, obj) => {
    const keys = Object.keys(obj);
    const r = await q(
      `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`,
      keys.map((k) => obj[k])
    );
    return r.rows[0];
  };

  const hash = (p) => bcrypt.hashSync(p, 8);
  const H = {
    admin: hash('admin123'), teacher: hash('teacher123'), accountant: hash('account123'),
    librarian: hash('library123'), student: hash('student123'), parent: hash('parent123'),
  };

  // permissions
  for (const p of defaultPermissionRows()) await ins('role_permissions', p);
  await ins('settings', { key: 'auto_backup', value: 'daily' });
  await ins('settings', { key: 'sms_on_attendance', value: 'true' });
  await ins('settings', { key: 'current_academic_year', value: AY });
  await ins('settings', { key: 'admission_prefix', value: 'GW' });

  // users (core)
  const admin = await ins('users', { name: 'Sunil Semwal', username: 'admin', email: 'admin@greenwood.edu', phone: '9876500001', password_hash: H.admin, role: 'admin' });
  const accUser = await ins('users', { name: 'Rakesh Gupta', username: 'accountant', email: 'accounts@greenwood.edu', phone: '9876500002', password_hash: H.accountant, role: 'accountant' });
  const libUser = await ins('users', { name: 'Meena Joshi', username: 'librarian', email: 'library@greenwood.edu', phone: '9876500003', password_hash: H.librarian, role: 'librarian' });

  // school info
  await ins('school_info', {
    id: 1, name: 'Greenwood International School', tagline: 'Nurturing Minds, Shaping Futures',
    address: '42 Rajpur Road, Dehradun, Uttarakhand 248001', phone: '+91 135 274 0000', email: 'info@greenwood.edu',
    website: 'www.greenwood.edu', established: '1998', principal: 'Dr. Anjali Mehra',
  });

  // periods
  const periodTimes = [['08:00', '08:45'], ['08:45', '09:30'], ['09:30', '10:15'], ['10:30', '11:15'], ['11:15', '12:00'], ['12:30', '13:15'], ['13:15', '14:00']];
  for (const [i, t] of periodTimes.entries()) await ins('periods', { period_no: i + 1, start_time: t[0], end_time: t[1], label: `Period ${i + 1}` });

  // courses
  const courseNames = ['Class 1', 'Class 2', 'Class 3', 'Class 4', 'Class 5', 'Class 6', 'Class 7', 'Class 8', 'Class 9', 'Class 10', 'Class 11 (Science)', 'Class 12 (Science)'];
  const courses = [];
  for (const [i, n] of courseNames.entries()) {
    courses.push(await ins('courses', { name: n, code: 'C' + pad(i + 1, 2), description: `${n} curriculum as per CBSE guidelines.`, duration: '1 Year', capacity: 40, sort_order: i + 1 }));
  }

  // staff
  const tNames = [
    ['Priya', 'Sharma', 'F', 'Mathematics'], ['Amit', 'Verma', 'M', 'Science'], ['Neha', 'Kapoor', 'F', 'English'],
    ['Rahul', 'Singh', 'M', 'Hindi'], ['Kavita', 'Rawat', 'F', 'Social Studies'], ['Vikram', 'Negi', 'M', 'Computer Science'],
    ['Sonia', 'Bisht', 'F', 'Physics'], ['Manoj', 'Thapa', 'M', 'Chemistry'], ['Ritu', 'Chauhan', 'F', 'Biology'],
    ['Deepak', 'Pant', 'M', 'Physical Education'], ['Anita', 'Joshi', 'F', 'Art & Craft'], ['Suresh', 'Kumar', 'M', 'Mathematics'],
  ];
  const staff = [];
  for (const [i, t] of tNames.entries()) {
    const u = await ins('users', {
      name: `${t[0]} ${t[1]}`, username: i === 0 ? 'teacher' : `teacher${i + 1}`, email: `${t[0].toLowerCase()}@greenwood.edu`,
      phone: '98760' + pad(10000 + i, 5), password_hash: H.teacher, role: 'teacher',
    });
    staff.push(await ins('staff', {
      staff_no: 'EMP' + pad(i + 1), ic_number: 'IC' + rint(100000, 999999), first_name: t[0], last_name: t[1], gender: t[2],
      email: u.email, phone: u.phone, dob: `${rint(1975, 1994)}-0${rint(1, 9)}-${rint(10, 28)}`,
      designation: i < 3 ? 'Senior Teacher (PGT)' : 'Teacher (TGT)', department: t[3], staff_type: i === 11 ? 'Guest' : 'Permanent',
      qualification: pick(['M.Sc, B.Ed', 'M.A, B.Ed', 'M.Tech', 'Ph.D', 'B.Sc, B.Ed']), university: pick(['HNB Garhwal University', 'Delhi University', 'Kumaun University', 'IIT Roorkee']),
      years_of_service: rint(2, 18), joining_date: `${rint(2008, 2022)}-0${rint(1, 9)}-01`, basic_salary: rint(35, 70) * 1000, allowances: rint(5, 12) * 1000,
      bank_account: 'SBIN000' + rint(100000, 999999), address: 'Dehradun, Uttarakhand', user_id: u.id,
    }));
  }
  const accStaff = await ins('staff', { staff_no: 'EMP101', first_name: 'Rakesh', last_name: 'Gupta', gender: 'M', designation: 'Accountant', department: 'Accounts', basic_salary: 40000, allowances: 6000, joining_date: '2015-04-01', years_of_service: 11, qualification: 'M.Com', user_id: accUser.id, email: accUser.email, phone: accUser.phone });
  const libStaff = await ins('staff', { staff_no: 'EMP102', first_name: 'Meena', last_name: 'Joshi', gender: 'F', designation: 'Librarian', department: 'Library', basic_salary: 38000, allowances: 5000, joining_date: '2016-07-01', years_of_service: 10, qualification: 'M.Lib.Sc', user_id: libUser.id, email: libUser.email, phone: libUser.phone });
  const allStaff = [...staff, accStaff, libStaff];

  // sections: every class has A and B (schools can name them anything - Rose / Lily, Science / Commerce ...)
  for (const [i, c] of courses.entries()) {
    // the demo teacher login (staff[0]) is the class teacher of Class 10 - A, where the demo student studies
    await ins('sections', { course_id: c.id, name: 'A', capacity: 40, class_teacher_id: c.name === 'Class 10' ? staff[0].id : staff[i % staff.length].id, room: 'R-' + (100 + c.sort_order), sort_order: 1 });
    await ins('sections', { course_id: c.id, name: 'B', capacity: 40, class_teacher_id: staff[(i + 6) % staff.length].id, room: 'R-' + (200 + c.sort_order), sort_order: 2 });
  }

  // subjects per course
  const subjectsByCourse = {};
  const deptTeacher = (d) => staff.find((s) => s.department === d) || staff[0];
  for (const c of courses) {
    let list;
    if (c.sort_order <= 5) list = [['English', 'English'], ['Hindi', 'Hindi'], ['Mathematics', 'Mathematics'], ['EVS', 'Science'], ['Art & Craft', 'Art & Craft'], ['Computer', 'Computer Science']];
    else if (c.sort_order <= 10) list = [['English', 'English'], ['Hindi', 'Hindi'], ['Mathematics', 'Mathematics'], ['Science', 'Science'], ['Social Studies', 'Social Studies'], ['Computer Science', 'Computer Science']];
    else list = [['English', 'English'], ['Physics', 'Physics'], ['Chemistry', 'Chemistry'], ['Mathematics', 'Mathematics'], ['Biology', 'Biology'], ['Computer Science', 'Computer Science']];
    subjectsByCourse[c.id] = [];
    for (const [j, s] of list.entries()) {
      const t = c.name === 'Class 10' && s[1] === 'Mathematics' ? staff[0] : c.sort_order % 2 === 0 && s[1] === 'Mathematics' ? staff[11] : deptTeacher(s[1]);
      subjectsByCourse[c.id].push(await ins('subjects', { course_id: c.id, name: s[0], code: `${c.code}-${s[0].slice(0, 3).toUpperCase()}`, teacher_id: t.id }));
    }
  }
  // syllabus
  const units = {
    Mathematics: ['Number Systems', 'Algebra', 'Geometry', 'Mensuration', 'Statistics & Probability'],
    Science: ['Matter & Its Nature', 'Living World', 'Motion & Force', 'Natural Resources', 'Light & Sound'],
    English: ['Prose', 'Poetry', 'Grammar', 'Writing Skills', 'Supplementary Reader'],
    Physics: ['Electrostatics', 'Current Electricity', 'Magnetism', 'Optics', 'Modern Physics'],
    Chemistry: ['Solid State', 'Solutions', 'Electrochemistry', 'Organic Chemistry', 'Coordination Compounds'],
    Biology: ['Reproduction', 'Genetics', 'Evolution', 'Ecology', 'Biotechnology'],
    'Computer Science': ['Computer Fundamentals', 'Programming Basics', 'Python', 'Databases', 'Networking'],
    Computer: ['Parts of Computer', 'MS Paint', 'Typing Skills', 'Internet Basics', 'Scratch'],
    Hindi: ['गद्य खंड', 'पद्य खंड', 'व्याकरण', 'लेखन', 'पूरक पाठ'],
    'Social Studies': ['History', 'Geography', 'Civics', 'Economics', 'Map Work'],
    EVS: ['My Family', 'Plants', 'Animals', 'Water', 'Our Earth'],
    'Art & Craft': ['Drawing', 'Colouring', 'Clay Modelling', 'Paper Craft', 'Collage'],
  };
  for (const c of courses) for (const s of subjectsByCourse[c.id]) {
    for (const [k, u] of (units[s.name] || ['Unit A', 'Unit B']).entries()) {
      await ins('syllabus', { subject_id: s.id, unit_no: k + 1, title: u, description: `Detailed study of ${u.toLowerCase()} for ${c.name}.`, hours: rint(8, 20) });
    }
  }
  // fee structures
  for (const c of courses) {
    const base = 2000 + c.sort_order * 300;
    await ins('fee_structures', { course_id: c.id, fee_type: 'Admission Fee', amount: 5000, frequency: 'One-time', refundable: false });
    await ins('fee_structures', { course_id: c.id, fee_type: 'Tuition Fee', amount: base, frequency: 'Monthly', refundable: false });
    await ins('fee_structures', { course_id: c.id, fee_type: 'Exam Fee', amount: 1500, frequency: 'Yearly', refundable: false });
    await ins('fee_structures', { course_id: c.id, fee_type: 'Security Deposit', amount: 3000, frequency: 'One-time', refundable: true });
    if (c.sort_order >= 9) await ins('fee_structures', { course_id: c.id, fee_type: 'Project / Lab Fee', amount: 2000, frequency: 'Yearly', refundable: false });
  }

  // students
  const firstM = ['Aarav', 'Vivaan', 'Aditya', 'Arjun', 'Reyansh', 'Krishna', 'Ishaan', 'Kabir', 'Rohan', 'Yash', 'Dhruv', 'Ansh', 'Karan', 'Shaurya'];
  const firstF = ['Ananya', 'Diya', 'Aadhya', 'Saanvi', 'Myra', 'Ira', 'Kiara', 'Pari', 'Riya', 'Navya', 'Sara', 'Tanvi', 'Avni', 'Kavya'];
  const lasts = ['Sharma', 'Rawat', 'Negi', 'Bisht', 'Joshi', 'Pandey', 'Gupta', 'Chauhan', 'Thapa', 'Verma', 'Singh', 'Kumar', 'Mehta', 'Bhatt'];
  const students = [];
  let adm = 1;
  for (const c of courses) {
    for (let r = 1; r <= 6; r++) {
      const g = rnd() < 0.5 ? 'M' : 'F';
      const fn = g === 'M' ? pick(firstM) : pick(firstF);
      const ln = pick(lasts);
      const admNo = 'GW2026' + pad(adm++);
      const u = await ins('users', { name: `${fn} ${ln}`, username: admNo.toLowerCase(), email: `${fn.toLowerCase()}.${admNo.toLowerCase()}@student.greenwood.edu`, password_hash: H.student, role: 'student' });
      const st = await ins('students', {
        admission_no: admNo, first_name: fn, last_name: ln, gender: g,
        dob: `${2020 - c.sort_order}-${pad(rint(1, 12), 2)}-${pad(rint(1, 28), 2)}`,
        blood_group: pick(['A+', 'B+', 'O+', 'AB+', 'O-', 'A-']), religion: 'Hindu', category: pick(['General', 'OBC', 'SC', 'ST']),
        email: u.email, phone: '97' + rint(10000000, 99999999), course_id: c.id, section: r <= 4 ? 'A' : 'B', roll_no: r <= 4 ? r : r - 4, academic_year: AY,
        admission_date: `${rint(2018, 2026)}-04-0${rint(1, 9)}`,
        father_name: `${pick(['Rajesh', 'Sanjay', 'Mukesh', 'Ajay', 'Vinod', 'Pankaj'])} ${ln}`, father_phone: '98' + rint(10000000, 99999999), father_occupation: pick(['Business', 'Govt. Service', 'Engineer', 'Doctor', 'Farmer']),
        mother_name: `${pick(['Sunita', 'Rekha', 'Pooja', 'Asha', 'Geeta', 'Seema'])} ${ln}`, mother_phone: '99' + rint(10000000, 99999999), mother_occupation: pick(['Homemaker', 'Teacher', 'Nurse', 'Business']),
        address_line: `${rint(1, 300)}, ${pick(['Rajpur Road', 'Clement Town', 'Prem Nagar', 'Ballupur', 'Jakhan', 'Vasant Vihar'])}`, city: 'Dehradun', state: 'Uttarakhand', pincode: '2480' + rint(10, 99),
        prev_school: c.sort_order > 1 ? pick(['St. Joseph Academy', 'Kendriya Vidyalaya', 'DPS Dehradun', '-']) : null,
        prev_class: c.sort_order > 1 ? courses[c.sort_order - 2].name : 'Nursery', prev_percentage: rint(60, 98),
        status: 'Active', user_id: u.id,
      });
      students.push(st);
      if (rnd() < 0.3) await ins('student_siblings', { student_id: st.id, name: `${pick(firstF)} ${ln}`, age: rint(4, 16), class_name: pick(courseNames), school: 'Greenwood International School' });
    }
  }
  // demo parent linked to first two students of Class 10
  const c10 = courses[9];
  const c10Students = students.filter((s) => s.course_id === c10.id);
  const parent = await ins('users', { name: c10Students[0].father_name, username: 'parent', email: 'parent@example.com', phone: c10Students[0].father_phone, password_hash: H.parent, role: 'parent' });
  await ins('parent_students', { parent_user_id: parent.id, student_id: c10Students[0].id });
  // convenient demo student login: "student" -> first class 10 student
  await q(`UPDATE users SET username='student' WHERE id=$1`, [c10Students[0].user_id]);

  // timetable for all courses (Mon-Sat, 7 periods) — no teacher double-booking
  for (let d = 1; d <= 6; d++) {
    for (let p = 1; p <= 7; p++) {
      const busy = new Set();
      for (const c of courses) {
        if (c.sort_order <= 2 && p >= 6) continue; // the youngest classes go home after period 5 (so some teachers are free then)
        const subs = subjectsByCourse[c.id];
        let s = null, teacher = null;
        for (let k = 0; k < subs.length && !s; k++) {
          const cand = subs[(d + p + c.sort_order + k) % subs.length];
          if (!busy.has(cand.teacher_id)) { s = cand; teacher = cand.teacher_id; }
        }
        if (!s) { // substitute: any free teacher
          s = subs[(d + p + c.sort_order) % subs.length];
          const free = staff.find((t) => !busy.has(t.id));
          teacher = free ? free.id : null;
        }
        if (teacher) busy.add(teacher);
        await ins('timetable', { course_id: c.id, section: 'A', day_of_week: d, period_no: p, subject_id: s.id, staff_id: teacher, room: 'R-' + (100 + c.sort_order) });
      }
    }
  }

  // attendance: last 20 school days (daily, subject_id null)
  let d = new Date(today);
  let count = 0;
  const firstTeacherUser = staff[0].user_id;
  while (count < 20) {
    d = addDays(d, -1);
    if (d.getDay() === 0) continue;
    count++;
    for (const st of students) {
      const r = rnd();
      const status = r < 0.86 ? 'Present' : r < 0.93 ? 'Absent' : r < 0.97 ? 'Late' : 'Leave';
      await ins('attendance', { student_id: st.id, att_date: iso(d), status, marked_by: firstTeacherUser });
    }
  }
  // sms log samples
  for (const st of c10Students.slice(0, 4)) {
    await ins('sms_log', { phone: st.father_phone, student_id: st.id, message: `Dear Parent, your ward ${st.first_name} ${st.last_name} has reached school safely. - Greenwood` });
  }

  // exams & marks
  for (const c of courses) {
    const ex = await ins('exams', { name: 'Half Yearly Examination', course_id: c.id, academic_year: AY, exam_date: iso(addDays(today, -40)), results_published: true });
    const ut = await ins('exams', { name: 'Unit Test 1', course_id: c.id, academic_year: AY, exam_date: iso(addDays(today, -90)), results_published: true });
    // datesheet of the half yearly exam: one paper a day (Sundays skipped)
    let pd = addDays(today, -46);
    for (const s of subjectsByCourse[c.id]) {
      if (pd.getDay() === 0) pd = addDays(pd, 1);
      await ins('exam_schedule', { exam_id: ex.id, subject_id: s.id, exam_date: iso(pd), start_time: '09:00', end_time: '12:00', room: 'Hall ' + (1 + (c.sort_order % 3)), max_marks: 100, pass_marks: 33 });
      pd = addDays(pd, 1);
    }
    for (const st of students.filter((x) => x.course_id === c.id)) {
      const ability = rint(45, 95);
      for (const s of subjectsByCourse[c.id]) {
        await ins('marks', { exam_id: ex.id, student_id: st.id, subject_id: s.id, topic: 'Overall', max_marks: 100, obtained: Math.min(100, Math.max(20, ability + rint(-15, 10))) });
        await ins('marks', { exam_id: ut.id, student_id: st.id, subject_id: s.id, topic: 'Unit 1', max_marks: 25, obtained: Math.min(25, Math.max(5, Math.round(ability / 4) + rint(-4, 3))) });
      }
    }
  }
  // library
  const authorNames = ['R.K. Narayan', 'Ruskin Bond', 'H.C. Verma', 'R.D. Sharma', 'J.K. Rowling', 'APJ Abdul Kalam', 'N.C.E.R.T.', 'Sudha Murty', 'Chetan Bhagat', 'Premchand'];
  const authors = []; for (const a of authorNames) authors.push(await ins('authors', { name: a, country: a === 'J.K. Rowling' ? 'UK' : 'India' }));
  const catNames = ['Fiction', 'Science', 'Mathematics', 'Biography', 'Reference', 'Hindi Literature', 'Children', 'Periodicals', 'Multimedia'];
  const cats = []; for (const c of catNames) cats.push(await ins('book_categories', { name: c }));
  const pubNames = ['Penguin India', 'Bharati Bhawan', 'Dhanpat Rai', 'NCERT', 'Rupa Publications', 'Bloomsbury', 'Times Group', 'Arihant'];
  const pubs = []; for (const p of pubNames) pubs.push(await ins('publishers', { name: p, address: 'New Delhi', phone: '011-' + rint(2000000, 2999999) }));
  const bookList = [
    ['Malgudi Days', 0, 0, 0, 250], ['The Room on the Roof', 1, 0, 0, 199], ['Concepts of Physics Vol 1', 2, 1, 1, 650], ['Concepts of Physics Vol 2', 2, 1, 1, 650],
    ['Mathematics Class 10', 3, 2, 2, 540], ['Mathematics Class 12 Vol 1', 3, 2, 2, 720], ['Harry Potter and the Philosopher\'s Stone', 4, 0, 5, 499],
    ['Wings of Fire', 5, 3, 4, 350], ['Ignited Minds', 5, 3, 4, 299], ['Science Textbook Class 9', 6, 1, 3, 180], ['Science Textbook Class 10', 6, 1, 3, 190],
    ['Wise and Otherwise', 7, 3, 0, 250], ['Grandma\'s Bag of Stories', 7, 6, 0, 225], ['Five Point Someone', 8, 0, 4, 199], ['Godaan', 9, 5, 7, 320],
    ['Idgah aur Anya Kahaniyan', 9, 5, 7, 150], ['The Blue Umbrella', 1, 6, 0, 120], ['Oxford Student Atlas', 6, 4, 3, 450], ['Chemistry Part 1 Class 12', 6, 1, 3, 210], ['Biology Class 11', 6, 1, 3, 230],
  ];
  const books = [];
  for (const [i, b] of bookList.entries()) {
    const total = rint(3, 8);
    books.push(await ins('books', { item_type: 'Book', accession_no: 'ACC' + pad(i + 1, 4), isbn: '978-' + rint(1000000000, 9999999999), title: b[0], author_id: authors[b[1]].id, category_id: cats[b[2]].id, publisher_id: pubs[b[3]].id, edition: pick(['1st', '2nd', '3rd', '2023']), pub_year: rint(2005, 2024), price: b[4], for_sale: i % 3 === 0 || b[2] === 2 || b[2] === 1, sale_price: Math.round(b[4] * 0.9), total_copies: total, available_copies: total, rack: 'R' + rint(1, 12) + '-S' + rint(1, 5) }));
  }
  const periodicals = [
    ['Magazine', 'India Today', 'Weekly', 'Issue #48, 2026'], ['Magazine', 'National Geographic Kids', 'Monthly', 'Nov 2026'], ['Magazine', 'Competition Success Review', 'Monthly', 'Dec 2026'],
    ['Newspaper', 'The Times of India', 'Daily', 'Today'], ['Newspaper', 'Dainik Jagran', 'Daily', 'Today'], ['Newspaper', 'The Hindu', 'Daily', 'Today'],
    ['CD', 'Interactive Physics Lab (CD-ROM)', null, 'CD-ROM'], ['CD', 'Learn Python Video Course (DVD)', null, 'DVD'], ['CD', 'Encyclopedia Britannica 2024', null, 'DVD'],
  ];
  for (const [i, p] of periodicals.entries()) {
    books.push(await ins('books', { item_type: p[0], accession_no: (p[0] === 'CD' ? 'CD' : 'PER') + pad(i + 1, 4), title: p[1], frequency: p[2], issue_info: p[3], category_id: p[0] === 'CD' ? cats[8].id : cats[7].id, publisher_id: pubs[6].id, price: rint(50, 900), total_copies: 2, available_copies: 2, rack: 'P-' + (i + 1) }));
  }
  await ins('library_settings', { id: 1 });
  // issues
  const libBooks = books.filter((b) => b.item_type === 'Book');
  for (let k = 0; k < 18; k++) {
    const b = libBooks[k % libBooks.length];
    const isStaff = k % 6 === 5;
    const issueDate = addDays(today, -rint(3, 30));
    const due = addDays(issueDate, isStaff ? 30 : 14);
    const returned = k < 6;
    const retDate = returned ? addDays(issueDate, rint(5, 20)) : null;
    let fine = 0;
    if (returned && retDate > due) fine = Math.round((retDate - due) / 86400000) * 2;
    await ins('book_issues', { book_id: b.id, borrower_type: isStaff ? 'Staff' : 'Student', student_id: isStaff ? null : students[(k * 7) % students.length].id, staff_id: isStaff ? staff[k % 12].id : null, issue_date: iso(issueDate), due_date: iso(due), return_date: retDate ? iso(retDate) : null, fine, status: returned ? 'Returned' : 'Issued', fine_paid: fine > 0, issued_by: libUser.id });
    if (!returned) await q('UPDATE books SET available_copies = available_copies - 1 WHERE id=$1', [b.id]);
  }
  // make sure demo student has an issued book
  await ins('book_issues', { book_id: libBooks[6].id, borrower_type: 'Student', student_id: c10Students[0].id, issue_date: iso(addDays(today, -20)), due_date: iso(addDays(today, -6)), status: 'Issued', issued_by: libUser.id });
  await q('UPDATE books SET available_copies = available_copies - 1 WHERE id=$1', [libBooks[6].id]);
  for (let k = 0; k < 6; k++) {
    const b = libBooks[k * 3]; const qty = rint(2, 5);
    await ins('book_purchases', { book_id: b.id, vendor: pick(['Doon Book Depot', 'Natraj Publishers', 'Amazon Business']), invoice_no: 'INV-' + rint(1000, 9999), quantity: qty, unit_price: b.price, total: qty * b.price, purchase_date: iso(addDays(today, -rint(10, 200))) });
  }
  // shop order
  const ord = await ins('book_orders', { student_id: c10Students[0].id, order_no: 'ORD' + pad(1, 5), contact_name: c10Students[0].father_name, contact_phone: c10Students[0].father_phone, total: 0, status: 'Pending' });
  const saleBooks = books.filter((b) => b.for_sale);
  let tot = 0;
  for (const b of saleBooks.slice(0, 2)) { await ins('book_order_items', { order_id: ord.id, book_id: b.id, quantity: 1, price: b.sale_price }); tot += +b.sale_price; }
  await q('UPDATE book_orders SET total=$1 WHERE id=$2', [tot, ord.id]);

  // inventory
  const inv = [
    ['Whiteboard Markers', 'Stationery', 'General', 'box', 40, 180, 10], ['A4 Paper Ream', 'Stationery', 'General', 'ream', 120, 260, 30], ['Chalk Box', 'Stationery', 'General', 'box', 8, 45, 15],
    ['Beakers 250ml', 'Lab', 'Science Lab', 'pcs', 60, 85, 20], ['Microscope Slides', 'Lab', 'Science Lab', 'box', 15, 220, 5], ['Football', 'Sports', 'Sports', 'pcs', 12, 650, 4],
    ['Cricket Kit', 'Sports', 'Sports', 'set', 3, 4500, 2], ['Student Desk', 'Furniture', 'General', 'pcs', 25, 3200, 5], ['Rice (25kg)', 'Canteen', 'Canteen', 'bag', 6, 1450, 4],
    ['Cooking Oil (15L)', 'Canteen', 'Canteen', 'tin', 2, 2100, 3], ['Book Covers', 'Library', 'Library', 'pack', 30, 120, 10], ['Barcode Labels', 'Library', 'Library', 'roll', 4, 350, 5],
    ['School Uniform Shirt', 'Uniform', 'Store', 'pcs', 150, 380, 40], ['Toner Cartridge', 'IT', 'Office', 'pcs', 3, 2800, 2],
  ];
  for (const [i, it] of inv.entries()) {
    const item = await ins('inventory_items', { sku: 'SKU' + pad(i + 1, 4), name: it[0], category: it[1], module: it[2], unit: it[3], quantity: it[4], unit_price: it[5], reorder_level: it[6], location: pick(['Main Store', 'Lab Store', 'Sports Room', 'Canteen Store', 'Library']), supplier: pick(['Doon Traders', 'Himalaya Suppliers', 'Office Mart']) });
    await ins('inventory_transactions', { item_id: item.id, txn_type: 'IN', quantity: it[4] + 10, unit_price: it[5], txn_date: iso(addDays(today, -60)), reference: 'Opening Stock', created_by: admin.id });
    await ins('inventory_transactions', { item_id: item.id, txn_type: 'OUT', quantity: 10, txn_date: iso(addDays(today, -rint(1, 30))), issued_to: pick(['Class 10', 'Science Lab', 'Sports Dept', 'Canteen', 'Office']), reference: 'Issue', created_by: admin.id });
  }

  // transport
  const vehicles = [];
  const vdata = [['UK07-PA-1234', 'Bus', 'Tata Starbus', 52, 'Ramesh Thapa'], ['UK07-PA-5678', 'Bus', 'Ashok Leyland Lynx', 40, 'Gopal Singh'], ['UK07-TA-4321', 'Van', 'Force Traveller', 17, 'Mohan Lal'], ['UK07-PA-9090', 'Bus', 'Eicher Skyline', 45, 'Bhupendra Negi']];
  for (const v of vdata) vehicles.push(await ins('vehicles', { vehicle_no: v[0], vehicle_type: v[1], model: v[2], capacity: v[3], driver_name: v[4], driver_phone: '94' + rint(10000000, 99999999), driver_license: 'UK07' + rint(2010, 2020) + rint(100000, 999999), insurance_expiry: iso(addDays(today, rint(-10, 300))), fitness_expiry: iso(addDays(today, rint(30, 400))) }));
  const rdata = [['Route 1 - Rajpur Road', 'ISBT, Clock Tower, Rajpur Road, Jakhan', 1500], ['Route 2 - Prem Nagar', 'Ballupur, IMA, Prem Nagar, Selaqui', 1800], ['Route 3 - Clement Town', 'Clement Town, Mothrowala, Ajabpur', 1300], ['Route 4 - Raipur', 'Raipur, Ring Road, Sahastradhara', 1600]];
  const routes = [];
  for (const [i, r] of rdata.entries()) routes.push(await ins('transport_routes', { name: r[0], vehicle_id: vehicles[i].id, stops: r[1], monthly_fee: r[2], pickup_time: '07:00', drop_time: '14:30' }));
  let passNo = 1;
  for (const st of students.filter((_, i) => i % 3 === 0)) {
    const r = pick(routes);
    const start = addDays(today, -rint(30, 200));
    const valid = rnd() < 0.15 ? addDays(today, -rint(1, 20)) : addDays(today, rint(30, 200));
    await ins('transport_enrollments', { pass_no: 'TP' + pad(passNo++, 4), student_id: st.id, route_id: r.id, pickup_point: r.stops.split(',')[rint(0, 2)].trim(), start_date: iso(start), valid_till: iso(valid), monthly_fee: r.monthly_fee, fee_paid: r.monthly_fee * rint(2, 6), status: valid < today ? 'Expired' : 'Active' });
  }

  // fee invoices & payments
  let invNo = 1, rcpNo = 1;
  const modes = ['Cash', 'UPI', 'Card', 'Cheque', 'Bank Transfer', 'Online'];
  const feeStructs = (await q('SELECT * FROM fee_structures')).rows;
  for (const st of students) {
    const fs_ = feeStructs.filter((f) => f.course_id === st.course_id);
    for (const f of fs_) {
      const months = f.frequency === 'Monthly' ? [4, 5, 6, 7, 8, 9, 10, 11, 12] : [4];
      for (const m of months) {
        const due = `${m >= 4 ? 2026 : 2027}-${pad(m, 2)}-10`;
        const desc = f.frequency === 'Monthly' ? `${f.fee_type} - ${new Date(2026, m - 1, 1).toLocaleString('en', { month: 'long' })} 2026` : f.fee_type;
        const invc = await ins('fee_invoices', { invoice_no: 'INV' + pad(invNo++, 6), student_id: st.id, fee_type: f.fee_type, description: desc, amount: f.amount, due_date: due, academic_year: AY, refundable: f.refundable });
        // payment probability: older months paid
        const pr = m <= 9 ? 0.92 : m === 10 ? 0.75 : m === 11 ? 0.55 : 0.2;
        if (rnd() < pr) {
          const partial = rnd() < 0.06;
          const amt = partial ? Math.round(f.amount / 2) : +f.amount;
          const pdate = due > iso(today) ? iso(addDays(today, -rint(0, 5))) : iso(addDays(new Date(due), rint(-8, 6)));
          await ins('fee_payments', { receipt_no: 'RCP' + pad(rcpNo++, 6), student_id: st.id, invoice_id: invc.id, fee_type: f.fee_type, amount: amt, payment_mode: pick(modes), payment_date: pdate > iso(today) ? iso(today) : pdate, collected_by: accUser.id, reference_no: rnd() < 0.5 ? 'TXN' + rint(100000, 999999) : null });
          await q(`UPDATE fee_invoices SET paid_amount=$1, status=$2 WHERE id=$3`, [amt, partial ? 'Partial' : 'Paid', invc.id]);
        }
      }
    }
  }
  // one refund example (security deposit of a transferred student)
  const tStu = students[students.length - 1];
  const sdInv = (await q(`SELECT * FROM fee_invoices WHERE student_id=$1 AND fee_type='Security Deposit'`, [tStu.id])).rows[0];
  if (sdInv) {
    if (sdInv.status !== 'Paid') {
      await ins('fee_payments', { receipt_no: 'RCP' + pad(rcpNo++, 6), student_id: tStu.id, invoice_id: sdInv.id, fee_type: 'Security Deposit', amount: sdInv.amount, payment_mode: 'Cash', payment_date: iso(addDays(today, -100)), collected_by: accUser.id });
    }
    await ins('fee_payments', { receipt_no: 'RCP' + pad(rcpNo++, 6), student_id: tStu.id, invoice_id: sdInv.id, fee_type: 'Security Deposit', amount: sdInv.amount, payment_mode: 'Bank Transfer', payment_date: iso(addDays(today, -3)), is_refund: true, remarks: 'Refund on Transfer Certificate', collected_by: accUser.id });
    await q(`UPDATE fee_invoices SET paid_amount=amount, status='Refunded' WHERE id=$1`, [sdInv.id]);
  }

  // HR: staff attendance, development, leaves, advances, payroll
  let dd = new Date(today); let sc = 0;
  while (sc < 20) {
    dd = addDays(dd, -1);
    if (dd.getDay() === 0) continue; sc++;
    for (const s of allStaff) {
      const r = rnd();
      const status = r < 0.9 ? 'Present' : r < 0.95 ? 'On Leave' : r < 0.98 ? 'Attending Course' : 'Absent';
      await ins('staff_attendance', { staff_id: s.id, att_date: iso(dd), status, time_in: status === 'Present' ? `07:${rint(30, 59)}` : null, time_out: status === 'Present' ? `14:${pad(rint(15, 59), 2)}` : null });
    }
  }
  for (const s of staff.slice(0, 8)) {
    await ins('staff_development', { staff_id: s.id, dev_type: pick(['Workshop', 'Skill Development', 'Course', 'Further Study']), title: pick(['CBSE Capacity Building Programme', 'Digital Pedagogy Workshop', 'NEP 2020 Orientation', 'Ph.D. Research (Part-time)', 'Google Certified Educator']), institute: pick(['CBSE COE Dehradun', 'NCERT', 'Google for Education', 'HNB Garhwal University']), start_date: iso(addDays(today, -rint(60, 400))), end_date: iso(addDays(today, -rint(5, 50))), status: pick(['Completed', 'Completed', 'In Progress']) });
  }
  const lt = ['Casual', 'Sick', 'Earned', 'Unpaid', 'Duty'];
  for (let k = 0; k < 10; k++) {
    const s = staff[k % 12]; const st = addDays(today, rint(-40, 15)); const days = rint(1, 3);
    await ins('leaves', { staff_id: s.id, leave_type: lt[k % 5], start_date: iso(st), end_date: iso(addDays(st, days - 1)), days, reason: pick(['Family function', 'Fever', 'Personal work', 'Attending seminar', 'Medical checkup']), status: k < 6 ? 'Approved' : k < 8 ? 'Pending' : 'Rejected', approved_by: k < 6 || k >= 8 ? admin.id : null });
  }
  await ins('salary_advances', { staff_id: staff[2].id, amount: 10000, advance_date: iso(addDays(today, -25)), reason: 'Medical emergency', status: 'Open' });
  await ins('salary_advances', { staff_id: staff[4].id, amount: 5000, advance_date: iso(addDays(today, -50)), reason: 'Festival advance', recovered: 5000, status: 'Recovered' });
  const prevMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const pm = `${prevMonth.getFullYear()}-${pad(prevMonth.getMonth() + 1, 2)}`;
  for (const s of allStaff) {
    const basic = +s.basic_salary, allw = +s.allowances;
    await ins('payroll', { staff_id: s.id, pay_month: pm, working_days: 26, present_days: 26, unpaid_leave_days: 0, basic, allowances: allw, leave_deduction: 0, advance_deduction: 0, net_salary: basic + allw, status: 'Paid', transfer_ref: 'NEFT' + rint(100000, 999999), paid_date: iso(new Date(today.getFullYear(), today.getMonth(), 1)) });
  }

  // certificates
  const ctypes = [];
  for (const [n, desc] of [['Merit Certificate', 'Awarded for academic excellence (90%+)'], ['Sports Excellence', 'Awarded for outstanding performance in sports'], ['Character Certificate', 'Issued on leaving school'], ['Course Completion - Class 10', 'Completion of secondary education'], ['Science Olympiad Participation', 'Participation in National Science Olympiad']]) {
    ctypes.push(await ins('certificate_types', { name: n, description: desc, course_id: n.includes('Class 10') ? c10.id : null }));
  }
  for (let k = 0; k < 14; k++) {
    await ins('certificates_awarded', { certificate_no: 'CERT' + pad(k + 1, 5), student_id: students[(k * 5) % students.length].id, certificate_type_id: ctypes[k % ctypes.length].id, award_date: iso(addDays(today, -rint(5, 300))), remarks: pick(['Annual Day 2026', 'Sports Meet', 'Olympiad 2026', '']) });
  }
  await ins('certificates_awarded', { certificate_no: 'CERT' + pad(99, 5), student_id: c10Students[0].id, certificate_type_id: ctypes[0].id, award_date: iso(addDays(today, -30)), remarks: 'Half yearly topper' });

  // finance journal entries
  const je = [['Expense', 'Electricity', 18500], ['Expense', 'Water Charges', 3200], ['Expense', 'Internet & Phone', 4500], ['Expense', 'Stationery Purchase', 7800], ['Income', 'Donation', 50000], ['Expense', 'Repairs & Maintenance', 12500], ['Income', 'Hall Rent', 15000], ['Expense', 'Events & Functions', 22000], ['Expense', 'Electricity', 17200], ['Expense', 'Diesel (Transport)', 38000]];
  for (const [i, j] of je.entries()) await ins('journal_entries', { entry_date: iso(addDays(today, -i * 9 - 2)), entry_type: j[0], category: j[1], amount: j[2], payment_mode: pick(['Bank Transfer', 'Cash', 'Cheque']), reference: 'JV' + pad(i + 1, 4), description: `${j[1]} - ${j[0] === 'Income' ? 'received' : 'paid'}`, created_by: accUser.id });

  // assets
  const adata = [
    ['Dell OptiPlex Desktop', 'IT', 'Computer Lab 1', 'IT Dept', 52000, 20], ['HP LaserJet Printer', 'IT', 'Office', 'Administration', 28000, 20], ['Epson Projector EB-X51', 'IT', 'Smart Class 10A', 'Academics', 45000, 20],
    ['Interactive Smart Board', 'IT', 'Class 12', 'Academics', 120000, 15], ['School Bus - Tata Starbus', 'Vehicle', 'Transport Yard', 'Transport', 2800000, 15], ['Compound Microscope (Set of 10)', 'Lab Equipment', 'Biology Lab', 'Science Dept', 85000, 10],
    ['Steel Almirah', 'Furniture', 'Staff Room', 'Administration', 14000, 10], ['Generator 62.5 KVA', 'Electrical', 'Power House', 'Maintenance', 650000, 10], ['RO Water Purifier', 'Electrical', 'Canteen', 'Canteen', 35000, 15],
    ['Treadmill', 'Sports', 'Gym', 'Sports Dept', 95000, 15], ['CCTV System (32 cams)', 'Security', 'Campus', 'Security', 240000, 20], ['Server Rack + NAS', 'IT', 'Server Room', 'IT Dept', 180000, 25],
  ];
  for (const [i, a] of adata.entries()) {
    const pd = addDays(today, -rint(120, 1800));
    const asset = await ins('assets', { asset_code: 'AST' + pad(i + 1, 4), name: a[0], category: a[1], location: a[2], cost_center: a[3], owner: pick(['Admin Office', 'Principal', 'HOD Science', 'IT Incharge']), vendor: pick(['Dell India', 'Croma Business', 'Local Vendor', 'Tata Motors', 'Kirloskar']), serial_no: 'SN' + rint(10000000, 99999999), purchase_date: iso(pd), purchase_price: a[4], depreciation_rate: a[5], warranty_expiry: iso(addDays(pd, 365 * rint(1, 4))), next_maintenance: iso(addDays(today, rint(-5, 90))), status: i === 2 ? 'Under Repair' : 'In Use' });
    if (a[1] === 'IT') {
      await ins('asset_components', { asset_id: asset.id, name: pick(['Power Adapter', 'Keyboard & Mouse', 'Remote Control', 'HDMI Cable', 'UPS 1KVA']), serial_no: 'C' + rint(100000, 999999), cost: rint(5, 60) * 100 });
    }
    for (let m = 0; m < rint(1, 3); m++) await ins('asset_maintenance', { asset_id: asset.id, maint_date: iso(addDays(today, -rint(10, 400))), maint_type: pick(['Service', 'Repair', 'AMC', 'Inspection']), description: pick(['Routine servicing', 'Replaced faulty part', 'Annual maintenance contract visit', 'Cleaning & calibration']), cost: rint(5, 80) * 100, vendor: pick(['AMC Vendor', 'Authorized Service Center', 'In-house']) });
  }

  // canteen
  let cno = 1;
  for (let k = 0; k < 60; k++) {
    const val = pick([20, 50, 100]);
    const code = 'CPN' + pad(cno++, 5);
    let status = 'Available', sid = null, issued = null, consumed = null, camount = null;
    if (k < 45) { status = 'Issued'; sid = students[k % 24].id; issued = iso(addDays(today, -rint(5, 30))); }
    if (k < 28) { status = 'Consumed'; consumed = addDays(today, -rint(0, 4)); camount = val; }
    if (k >= 40 && k < 44) sid = c10Students[0].id;
    const cp = await ins('canteen_coupons', { code, value: val, student_id: sid, status, issued_date: issued, consumed_date: consumed, consumed_amount: camount });
    if (status === 'Consumed') await ins('canteen_receipts', { receipt_no: 'CR' + pad(k + 1, 5), receipt_type: 'Coupon', coupon_id: cp.id, description: pick(['Veg Thali', 'Sandwich & Juice', 'Samosa + Tea', 'Pasta', 'Rajma Chawal']), amount: val, payment_mode: 'Coupon', receipt_date: consumed });
  }
  for (let k = 0; k < 15; k++) await ins('canteen_receipts', { receipt_no: 'CR' + pad(100 + k, 5), receipt_type: 'Non-Coupon', description: pick(['Staff lunch', 'Visitor snacks', 'Tea & Coffee', 'Party order - Class 5', 'Cold drinks']), amount: rint(3, 60) * 10, payment_mode: pick(['Cash', 'UPI']), receipt_date: addDays(today, -rint(0, 20)), created_by: accUser.id });

  // communication
  const tUser = staff[0].user_id; const stUser = c10Students[0].user_id;
  const mathC10 = subjectsByCourse[c10.id].find((s) => s.name === 'Mathematics');
  await ins('messages', { from_user: parent.id, to_user: tUser, body: 'Good morning ma\'am, how is my son doing in Mathematics this term?', created_at: addDays(today, -2) });
  await ins('messages', { from_user: tUser, to_user: parent.id, body: 'Hello! He is doing well, but needs to practice geometry more. I have shared extra worksheets.', created_at: addDays(today, -1) });
  await ins('messages', { from_user: admin.id, to_user: tUser, body: 'Please submit the half-yearly result analysis by Friday.', created_at: addDays(today, -3) });
  await ins('qa_questions', { user_id: stUser, subject_id: mathC10.id, question: 'What is the difference between rational and irrational numbers?', answer: 'Rational numbers can be written as p/q (q≠0) like 3/4; irrational numbers cannot, e.g. √2 and π. Their decimals are non-terminating and non-repeating.', answered_by: tUser, answered_at: addDays(today, -1) });
  await ins('qa_questions', { user_id: stUser, subject_id: mathC10.id, question: 'How do I find the HCF of two numbers using Euclid\'s algorithm?' });
  const qz = await ins('quizzes', { title: 'Real Numbers - Practice Test', description: 'Quick 5-question test on Chapter 1', course_id: c10.id, subject_id: mathC10.id, duration_min: 10, created_by: tUser });
  const qq = [
    ['Which of these is irrational?', ['0.75', '√2', '22/7', '1.5'], 1], ['HCF of 12 and 18 is', ['3', '6', '9', '36'], 1], ['LCM of 4 and 6 is', ['12', '24', '6', '2'], 0],
    ['Every composite number can be expressed as a product of', ['Even numbers', 'Odd numbers', 'Primes', 'Fractions'], 2], ['Decimal of 1/8 is', ['0.125', '0.8', '0.18', '1.8'], 0],
  ];
  for (const x of qq) await ins('quiz_questions', { quiz_id: qz.id, question: x[0], options: JSON.stringify(x[1]), correct_index: x[2], marks: 1 });
  const sciC10 = subjectsByCourse[c10.id].find((s) => s.name === 'Science');
  const qz2 = await ins('quizzes', { title: 'Chemical Reactions Quiz', description: 'Test your understanding of chemical reactions', course_id: c10.id, subject_id: sciC10.id, duration_min: 8, created_by: staff[1].user_id });
  for (const x of [['Rusting of iron is a', ['Physical change', 'Chemical change', 'Both', 'None'], 1], ['Formula of quick lime', ['CaO', 'CaCO3', 'Ca(OH)2', 'CaCl2'], 0], ['Which gas is released when Zn reacts with HCl?', ['O2', 'CO2', 'H2', 'N2'], 2]]) {
    await ins('quiz_questions', { quiz_id: qz2.id, question: x[0], options: JSON.stringify(x[1]), correct_index: x[2], marks: 1 });
  }
  for (const st of c10Students.slice(1, 5)) await ins('quiz_attempts', { quiz_id: qz.id, student_id: st.id, answers: JSON.stringify([1, 1, 0, 2, rint(0, 1)]), score: rint(3, 5), total: 5 });

  for (const s of subjectsByCourse[c10.id].slice(0, 4)) {
    await ins('classrooms', { name: `${c10.name} - ${s.name}`, course_id: c10.id, subject_id: s.id, staff_id: s.teacher_id, schedule_day: rint(1, 6), start_time: '16:00', end_time: '17:00', topic: pick(['Doubt clearing session', 'Revision class', 'Chapter discussion']), meeting_link: 'https://meet.jit.si/greenwood-' + s.code.toLowerCase(), is_live: s.name === 'Mathematics' || s.name === 'English' });
  }
  const room1 = (await q('SELECT * FROM classrooms ORDER BY id LIMIT 1')).rows[0];
  await ins('classroom_messages', { classroom_id: room1.id, user_id: staff.find((s) => s.id === room1.staff_id).user_id, body: 'Welcome everyone! Today we will revise the chapter. Ask your doubts here.' });
  await ins('classroom_messages', { classroom_id: room1.id, user_id: stUser, body: 'Good evening! Can we discuss question 5 from the exercise?' });

  const t1 = await ins('forum_topics', { user_id: stUser, category: 'Academics', title: 'Best way to prepare for Class 10 board exams?', body: 'Seniors and teachers, please share tips for time management and revision.' });
  await ins('forum_replies', { topic_id: t1.id, user_id: tUser, body: 'Make a weekly timetable, solve last 5 years papers and revise NCERT thoroughly.' });
  await ins('forum_replies', { topic_id: t1.id, user_id: c10Students[1].user_id, body: 'Group study on weekends helped me a lot!' });
  const t2 = await ins('forum_topics', { user_id: parent.id, category: 'Transport', title: 'Bus timing on Route 1 changed?', body: 'The bus arrived 15 mins late this week. Is there a new schedule?' });
  await ins('forum_replies', { topic_id: t2.id, user_id: admin.id, body: 'Due to road work near Clock Tower the bus is taking a detour. Normal timing will resume next week.' });
  await ins('forum_topics', { user_id: staff[5].user_id, category: 'Events', title: 'Science Exhibition 2026 - Project ideas', body: 'Students interested in participating, share your project ideas here.' });

  const rm = await ins('remarks', { student_id: c10Students[0].id, user_id: tUser, remark_type: 'Suggestion', title: 'Geometry practice needed', body: 'Needs to practice constructions and theorems. Please ensure 30 mins daily practice at home.' });
  await ins('remark_comments', { remark_id: rm.id, user_id: parent.id, body: 'Thank you ma\'am, we will make sure he practices daily.' });
  await ins('remarks', { student_id: c10Students[0].id, user_id: staff[1].user_id, remark_type: 'Appreciation', title: 'Excellent science project', body: 'Very creative working model on renewable energy. Keep it up!' });

  const notices = [['Winter Vacation Notice', 'School will remain closed from 25 Dec to 5 Jan for winter break.', 'All', true], ['Parent Teacher Meeting', 'PTM for classes 6-12 on Saturday 10 AM - 1 PM.', 'Parents', true], ['Half Yearly Results Declared', 'Results are available in the student portal under Reports.', 'Students', false], ['Staff Meeting', 'All teaching staff to assemble in the conference hall at 2:30 PM on Friday.', 'Staff', false]];
  for (const n of notices) await ins('notices', { title: n[0], body: n[1], audience: n[2], created_by: admin.id });

  await ins('inquiries', { name: 'Ramesh Pundir', email: 'ramesh@example.com', phone: '9897012345', course_id: courses[5].id, inquiry_type: 'Admission', message: 'Want admission for my daughter in Class 6. What is the fee structure?', status: 'New' });
  await ins('inquiries', { name: 'Kiran Bhatt', email: 'kiran@example.com', phone: '9897054321', course_id: courses[10].id, inquiry_type: 'Counseling', message: 'Need counseling on PCM vs PCB stream choice.', status: 'In Progress', counseling_date: iso(addDays(today, 3)) });
  await ins('inquiries', { name: 'Sameer Khan', email: 'sameer@example.com', phone: '9897011111', inquiry_type: 'Inquiry', message: 'Do you provide transport from Raipur area?', status: 'Closed', response: 'Yes, Route 4 covers Raipur. Monthly fee is Rs 1600.' });

  // school calendar: holidays & events around today
  const nextMonday = (k) => { let x = addDays(today, k); while (x.getDay() !== 1) x = addDays(x, 1); return x; };
  await ins('calendar_events', { title: 'Founders\' Day', event_type: 'Holiday', start_date: iso(nextMonday(9)), end_date: iso(nextMonday(9)), audience: 'All', description: 'School closed.', created_by: admin.id });
  await ins('calendar_events', { title: 'Annual Sports Meet', event_type: 'Event', start_date: iso(addDays(today, 5)), end_date: iso(addDays(today, 6)), audience: 'All', description: 'Track & field events on the main ground.', created_by: admin.id });
  await ins('calendar_events', { title: 'Parent Teacher Meeting', event_type: 'Meeting', start_date: iso(addDays(today, 12)), end_date: iso(addDays(today, 12)), audience: 'All', description: '10 AM - 1 PM, classrooms.', created_by: admin.id });
  await ins('calendar_events', { title: 'Staff Training Workshop', event_type: 'Event', start_date: iso(addDays(today, 3)), end_date: iso(addDays(today, 3)), audience: 'Staff', created_by: admin.id });
  // homework for class 10
  for (const [i, s] of subjectsByCourse[c10.id].slice(0, 3).entries()) {
    const hw = await ins('homework', { course_id: c10.id, section: 'A', subject_id: s.id, title: ['Exercise 4.2 - all questions', 'Write a 200-word essay on "My Role Model"', 'Draw and label the human heart'][i], description: 'Submit in your notebook.',
      assigned_date: iso(addDays(today, -i)), due_date: iso(addDays(today, 2 - i)), staff_id: s.teacher_id, created_by: staff.find((x) => x.id === s.teacher_id)?.user_id || admin.id });
    if (i === 2) for (const [k, st] of c10Students.filter((x) => x.section === 'A').slice(0, 3).entries()) await ins('homework_status', { homework_id: hw.id, student_id: st.id, status: k === 1 ? 'Not Done' : 'Done' });
  }
  // a sibling concession for the demo student
  await ins('fee_concessions', { student_id: c10Students[0].id, category: 'Sibling', kind: 'Percent', value: 10, fee_type: 'Tuition Fee', reason: 'Younger sibling studies here', created_by: admin.id });
  await q(`UPDATE fee_invoices SET gross_amount=amount, concession=ROUND(amount*0.10, 2), amount=amount-ROUND(amount*0.10, 2) WHERE student_id=$1 AND fee_type='Tuition Fee' AND status='Unpaid' AND paid_amount=0`, [c10Students[0].id]);
  await ins('settings', { key: 'weekly_off', value: '7' });

  await ins('notifications', { user_id: tUser, title: 'New message', message: 'You have a new message from a parent.', link: '/messages' });
  await ins('notifications', { user_id: stUser, title: 'Book overdue', message: 'Your library book is overdue. Please return it.', link: '/my/library' });

  if (opts.schoolName) await q('UPDATE school_info SET name=$1 WHERE id=1', [opts.schoolName]);
}

// Minimal, empty-but-working school: permissions, settings, one admin, school profile, default periods.
async function populateBlank(db, o) {
  const q = (t, p) => db.query(t, p);
  for (const p of defaultPermissionRows()) await q('INSERT INTO role_permissions (role, module, can_view, can_edit) VALUES ($1,$2,$3,$4)', [p.role, p.module, p.can_view, p.can_edit]);
  for (const [k, v] of [['auto_backup', 'daily'], ['sms_on_attendance', 'true'], ['current_academic_year', o.academicYear || defaultAcademicYear()], ['admission_prefix', o.admissionPrefix || 'ADM']]) await q('INSERT INTO settings (key, value) VALUES ($1,$2)', [k, v]);
  await q('INSERT INTO users (name, username, email, phone, password_hash, role) VALUES ($1,$2,$3,$4,$5,$6)', [o.adminName, o.adminUsername.toLowerCase(), o.adminEmail || null, o.adminPhone || null, bcrypt.hashSync(o.adminPassword, 8), 'admin']);
  await q('INSERT INTO school_info (id, name, tagline, email, phone) VALUES (1,$1,$2,$3,$4)', [o.name, o.tagline || null, o.adminEmail || null, o.adminPhone || null]);
  const periodTimes = [['08:00', '08:45'], ['08:45', '09:30'], ['09:30', '10:15'], ['10:30', '11:15'], ['11:15', '12:00'], ['12:30', '13:15'], ['13:15', '14:00']];
  for (const [i, t] of periodTimes.entries()) await q('INSERT INTO periods (period_no, start_time, end_time, label) VALUES ($1,$2,$3,$4)', [i + 1, t[0], t[1], `Period ${i + 1}`]);
}

const { defaultAcademicYear } = require('./services');

module.exports = { populateDemo, populateBlank, defaultAcademicYear, cfg, DB_NAME };

// ---------------- CLI: full reset (npm run db:init) ----------------
async function main() {
  const platform = require('./platform');
  await ensureDb();
  const db = new Client(cfg);
  await db.connect();
  await setTimezone(db);
  const force = process.argv.includes('--force');
  const exists = await db.query(`SELECT to_regclass('platform.schools') AS t`);
  if (exists.rows[0].t && !force) {
    const others = await db.query(`SELECT code FROM platform.schools WHERE code <> 'demo'`);
    if (others.rowCount) {
      console.error(`\n✘ Refusing to reset: this database has ${others.rowCount} school(s) besides "demo" (${others.rows.map((r) => r.code).join(', ')}).`);
      console.error('  db:init deletes ALL schools and data. If you really want that, run:  npm run db:init -- --force\n');
      await db.end();
      process.exit(1);
    }
  }
  console.log('Resetting database...');
  // only this app's schemas are removed (never Supabase's own schemas such as auth / storage)
  const old = await db.query(`SELECT nspname FROM pg_namespace n WHERE nspname LIKE 's\\_%' ESCAPE '\\'
    AND EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = n.oid AND c.relname = 'students')`);
  for (const r of old.rows) await db.query(`DROP SCHEMA "${r.nspname}" CASCADE`);
  await db.query('DROP SCHEMA IF EXISTS platform CASCADE');
  // older versions kept the demo school in "public": remove only those tables
  const sqlTables = [...fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8').matchAll(/CREATE TABLE (\w+)/g)].map((m) => m[1]);
  if ((await db.query(`SELECT to_regclass('public.school_info') AS t`)).rows[0].t) {
    await db.query(`DROP TABLE IF EXISTS ${[...sqlTables, 'facilities', 'cms_pages', 'results'].map((t) => 'public.' + t).join(', ')} CASCADE`);
  }
  await platform.createPlatformTables(db);

  // the demo school lives in its own schema like every other school (never in "public", which Supabase publishes through its API)
  console.log('Creating demo school (code: demo)...');
  await db.query('BEGIN');
  await db.query('CREATE SCHEMA s_demo');
  await db.query('SET LOCAL search_path TO s_demo');
  await db.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  await populateDemo(db);
  await require('./migrate').setVersion(db);
  await platform.registerSchool(db, { code: 'demo', name: 'Greenwood International School', schema_name: 's_demo', plan: 'Demo', admin_username: 'admin' });
  await db.query('COMMIT');
  await platform.ensureSuperAdmin(db);

  console.log('✔ Database ready.');
  console.log('  Super Admin panel : http://localhost:5173/super   (superadmin / super123)');
  console.log('  Demo school logins: admin/admin123 | teacher/teacher123 | accountant/account123 | librarian/library123');
  console.log('                      student/student123 | parent/parent123');
  await db.end();
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
