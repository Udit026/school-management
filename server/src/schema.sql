-- ---------- SYSTEM / USERS ----------
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  username VARCHAR(80) UNIQUE NOT NULL,
  email VARCHAR(150),
  phone VARCHAR(30),
  password_hash TEXT NOT NULL,
  role VARCHAR(30) NOT NULL CONSTRAINT users_role_check CHECK (role IN ('admin','teacher','accountant','librarian','student','parent')),
  is_active BOOLEAN DEFAULT TRUE,
  last_login TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE role_permissions (
  role VARCHAR(30) NOT NULL,
  module VARCHAR(50) NOT NULL,
  can_view BOOLEAN DEFAULT FALSE,
  can_edit BOOLEAN DEFAULT FALSE,
  PRIMARY KEY (role, module)
);

CREATE TABLE backups (
  id SERIAL PRIMARY KEY,
  filename TEXT NOT NULL,
  size_bytes BIGINT,
  kind VARCHAR(20) DEFAULT 'manual',
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE settings (
  key VARCHAR(80) PRIMARY KEY,
  value TEXT
);

CREATE TABLE notifications (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(200),
  message TEXT,
  link VARCHAR(200),
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW()
);

-- ---------- INSTITUTE PROFILE (printed on ID cards, receipts, certificates) ----------
CREATE TABLE school_info (
  id INT PRIMARY KEY DEFAULT 1,
  name VARCHAR(200), tagline VARCHAR(250),
  address TEXT, phone VARCHAR(50), email VARCHAR(150), website VARCHAR(150),
  established VARCHAR(10), principal VARCHAR(150), logo_url TEXT
);

-- ---------- ACADEMICS ----------
CREATE TABLE courses (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(30) UNIQUE,
  description TEXT,
  duration VARCHAR(50) DEFAULT '1 Year',
  capacity INT DEFAULT 40,
  sort_order INT DEFAULT 0
);

CREATE TABLE staff (
  id SERIAL PRIMARY KEY,
  staff_no VARCHAR(30) UNIQUE NOT NULL,
  ic_number VARCHAR(40),
  first_name VARCHAR(80) NOT NULL,
  last_name VARCHAR(80),
  email VARCHAR(150), phone VARCHAR(30), gender VARCHAR(10), dob DATE,
  designation VARCHAR(100), department VARCHAR(100),
  staff_type VARCHAR(20) DEFAULT 'Permanent', -- Permanent / Guest / Contract
  qualification VARCHAR(150), university VARCHAR(150), years_of_service INT DEFAULT 0,
  joining_date DATE, basic_salary NUMERIC(12,2) DEFAULT 0, allowances NUMERIC(12,2) DEFAULT 0,
  bank_account VARCHAR(50), address TEXT,
  status VARCHAR(20) DEFAULT 'Active',
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

-- Sections are defined by every school itself, per class (A/B/C, Rose/Lotus, Science/Commerce ...).
-- A class without any section simply has no rows here (its students have section = NULL).
-- Renaming a section automatically renames it on its students and time table (ON UPDATE CASCADE).
CREATE TABLE sections (
  id SERIAL PRIMARY KEY,
  course_id INT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name VARCHAR(30) NOT NULL CHECK (name = BTRIM(name) AND name <> ''),
  capacity INT CHECK (capacity IS NULL OR capacity > 0),
  class_teacher_id INT REFERENCES staff(id) ON DELETE SET NULL,
  room VARCHAR(30),
  sort_order INT DEFAULT 0,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (course_id, name)
);
CREATE UNIQUE INDEX sections_name_ci ON sections (course_id, LOWER(name));

CREATE TABLE subjects (
  id SERIAL PRIMARY KEY,
  course_id INT REFERENCES courses(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  code VARCHAR(30),
  teacher_id INT REFERENCES staff(id) ON DELETE SET NULL,
  max_marks INT DEFAULT 100,
  periods_per_week INT CHECK (periods_per_week IS NULL OR (periods_per_week >= 0 AND periods_per_week <= 60)) -- for the time table generator
);

CREATE TABLE syllabus (
  id SERIAL PRIMARY KEY,
  subject_id INT REFERENCES subjects(id) ON DELETE CASCADE,
  unit_no INT DEFAULT 1,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  hours INT
);

CREATE TABLE fee_structures (
  id SERIAL PRIMARY KEY,
  course_id INT REFERENCES courses(id) ON DELETE CASCADE,
  fee_type VARCHAR(60) NOT NULL, -- Tuition / Admission / Exam / Security Deposit / Project / Lab
  amount NUMERIC(12,2) NOT NULL,
  frequency VARCHAR(20) DEFAULT 'Yearly', -- One-time / Monthly / Quarterly / Yearly
  refundable BOOLEAN DEFAULT FALSE,
  description TEXT
);

-- ---------- STUDENTS ----------
CREATE TABLE students (
  id SERIAL PRIMARY KEY,
  admission_no VARCHAR(30) UNIQUE NOT NULL,
  first_name VARCHAR(80) NOT NULL, last_name VARCHAR(80),
  dob DATE, gender VARCHAR(10), blood_group VARCHAR(5), religion VARCHAR(40), category VARCHAR(40),
  email VARCHAR(150), phone VARCHAR(30), photo_url TEXT,
  course_id INT REFERENCES courses(id) ON DELETE SET NULL,
  section VARCHAR(30), roll_no INT CHECK (roll_no IS NULL OR roll_no > 0),
  academic_year VARCHAR(12),
  admission_date DATE DEFAULT CURRENT_DATE,
  -- parent info
  father_name VARCHAR(120), father_phone VARCHAR(30), father_occupation VARCHAR(100), father_email VARCHAR(150),
  mother_name VARCHAR(120), mother_phone VARCHAR(30), mother_occupation VARCHAR(100),
  guardian_name VARCHAR(120), guardian_relation VARCHAR(50), guardian_phone VARCHAR(30),
  -- address info
  address_line TEXT, city VARCHAR(80), state VARCHAR(80), pincode VARCHAR(12),
  perm_address TEXT,
  -- academic info
  prev_school VARCHAR(200), prev_class VARCHAR(50), prev_percentage NUMERIC(5,2), prev_board VARCHAR(80),
  status VARCHAR(20) DEFAULT 'Active', -- Active / Inactive / Transferred / Alumni
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  CONSTRAINT students_section_fk FOREIGN KEY (course_id, section) REFERENCES sections (course_id, name) ON UPDATE CASCADE
);

CREATE TABLE student_siblings (
  id SERIAL PRIMARY KEY,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  name VARCHAR(120), age INT, class_name VARCHAR(60), school VARCHAR(150)
);

CREATE TABLE parent_students (
  parent_user_id INT REFERENCES users(id) ON DELETE CASCADE,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  PRIMARY KEY (parent_user_id, student_id)
);

CREATE TABLE student_movements (
  id SERIAL PRIMARY KEY,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  movement_type VARCHAR(20) NOT NULL, -- Promotion / Graduated / Transfer / Section Change / TC
  from_course_id INT REFERENCES courses(id) ON DELETE SET NULL, from_section VARCHAR(30),
  to_course_id INT REFERENCES courses(id) ON DELETE SET NULL, to_section VARCHAR(30),
  academic_year VARCHAR(12), movement_date DATE DEFAULT CURRENT_DATE,
  remarks TEXT, created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE inquiries (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL, email VARCHAR(150), phone VARCHAR(30),
  course_id INT REFERENCES courses(id) ON DELETE SET NULL,
  inquiry_type VARCHAR(30) DEFAULT 'Inquiry', -- Inquiry / Counseling / Admission
  message TEXT, status VARCHAR(20) DEFAULT 'New', -- New / In Progress / Closed
  response TEXT, counseling_date DATE,
  -- filled by the online admission form
  parent_name VARCHAR(150), dob DATE, gender VARCHAR(1), address TEXT, prev_school VARCHAR(200),
  source VARCHAR(20) NOT NULL DEFAULT 'Office', -- Office / Online
  created_at TIMESTAMP DEFAULT NOW()
);

-- ---------- TIMETABLE ----------
CREATE TABLE periods (
  id SERIAL PRIMARY KEY,
  period_no INT UNIQUE NOT NULL,
  start_time TIME NOT NULL, end_time TIME NOT NULL,
  label VARCHAR(40),
  is_break BOOLEAN NOT NULL DEFAULT FALSE -- lunch / recess: shown in the time table, no subject can be put in it
);

CREATE TABLE timetable (
  id SERIAL PRIMARY KEY,
  course_id INT REFERENCES courses(id) ON DELETE CASCADE,
  section VARCHAR(30), -- NULL for a class that has no sections
  day_of_week INT NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  period_no INT NOT NULL,
  subject_id INT REFERENCES subjects(id) ON DELETE SET NULL,
  staff_id INT REFERENCES staff(id) ON DELETE SET NULL,
  room VARCHAR(30),
  CONSTRAINT timetable_section_fk FOREIGN KEY (course_id, section) REFERENCES sections (course_id, name) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE UNIQUE INDEX timetable_slot_uniq ON timetable (course_id, COALESCE(section, ''), day_of_week, period_no);

-- ---------- ATTENDANCE ----------
CREATE TABLE attendance (
  id SERIAL PRIMARY KEY,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  att_date DATE NOT NULL,
  subject_id INT REFERENCES subjects(id) ON DELETE CASCADE,
  status VARCHAR(10) NOT NULL CHECK (status IN ('Present','Absent','Late','Leave')),
  remarks VARCHAR(200),
  marked_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE UNIQUE INDEX attendance_uniq ON attendance (student_id, att_date, COALESCE(subject_id, 0));

CREATE TABLE sms_log (
  id SERIAL PRIMARY KEY,
  phone VARCHAR(30), student_id INT REFERENCES students(id) ON DELETE CASCADE,
  message TEXT, status VARCHAR(20) DEFAULT 'Sent', sent_at TIMESTAMP DEFAULT NOW()
);

-- ---------- EXAMS / MARKS (Instructor reports) ----------
CREATE TABLE exams (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  course_id INT REFERENCES courses(id) ON DELETE CASCADE,
  academic_year VARCHAR(12), exam_date DATE,
  results_published BOOLEAN NOT NULL DEFAULT FALSE, -- students / parents see the marks only after this
  instructions TEXT                                  -- printed on the admit card
);

CREATE TABLE marks (
  id SERIAL PRIMARY KEY,
  exam_id INT REFERENCES exams(id) ON DELETE CASCADE,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  subject_id INT REFERENCES subjects(id) ON DELETE CASCADE,
  topic VARCHAR(150),
  max_marks NUMERIC(6,2) DEFAULT 100,
  obtained NUMERIC(6,2) DEFAULT 0,
  is_absent BOOLEAN NOT NULL DEFAULT FALSE,
  remarks VARCHAR(200),
  UNIQUE (exam_id, student_id, subject_id, topic)
);

-- ---------- LIBRARY ----------
CREATE TABLE authors (id SERIAL PRIMARY KEY, name VARCHAR(150) NOT NULL, bio TEXT, country VARCHAR(80));
CREATE TABLE book_categories (id SERIAL PRIMARY KEY, name VARCHAR(100) NOT NULL, description TEXT);
CREATE TABLE publishers (id SERIAL PRIMARY KEY, name VARCHAR(150) NOT NULL, address TEXT, phone VARCHAR(30), email VARCHAR(150));

CREATE TABLE books (
  id SERIAL PRIMARY KEY,
  item_type VARCHAR(20) DEFAULT 'Book', -- Book / Magazine / Newspaper / CD
  accession_no VARCHAR(40) UNIQUE,
  isbn VARCHAR(30),
  title VARCHAR(250) NOT NULL,
  author_id INT REFERENCES authors(id) ON DELETE SET NULL,
  category_id INT REFERENCES book_categories(id) ON DELETE SET NULL,
  publisher_id INT REFERENCES publishers(id) ON DELETE SET NULL,
  edition VARCHAR(30), pub_year INT, language VARCHAR(30) DEFAULT 'English',
  issue_info VARCHAR(100), -- for magazine/newspaper issue / CD format
  frequency VARCHAR(30),   -- for magazine/newspaper
  price NUMERIC(10,2) DEFAULT 0,
  for_sale BOOLEAN DEFAULT FALSE,
  sale_price NUMERIC(10,2) DEFAULT 0,
  total_copies INT DEFAULT 1,
  available_copies INT DEFAULT 1,
  rack VARCHAR(30),
  description TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE library_settings (
  id INT PRIMARY KEY DEFAULT 1,
  max_books_student INT DEFAULT 3,
  max_books_staff INT DEFAULT 6,
  loan_days_student INT DEFAULT 14,
  loan_days_staff INT DEFAULT 30,
  fine_per_day NUMERIC(8,2) DEFAULT 2,
  max_fine NUMERIC(8,2) DEFAULT 500
);

CREATE TABLE book_issues (
  id SERIAL PRIMARY KEY,
  book_id INT REFERENCES books(id) ON DELETE CASCADE,
  borrower_type VARCHAR(10) NOT NULL CHECK (borrower_type IN ('Student','Staff')),
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  staff_id INT REFERENCES staff(id) ON DELETE CASCADE,
  issue_date DATE DEFAULT CURRENT_DATE,
  due_date DATE NOT NULL,
  return_date DATE,
  fine NUMERIC(8,2) DEFAULT 0,
  fine_discount NUMERIC(8,2) DEFAULT 0,
  fine_paid BOOLEAN DEFAULT FALSE,
  status VARCHAR(15) DEFAULT 'Issued', -- Issued / Returned / Lost
  issued_by INT REFERENCES users(id) ON DELETE SET NULL,
  remarks VARCHAR(200)
);

CREATE TABLE book_purchases (
  id SERIAL PRIMARY KEY,
  book_id INT REFERENCES books(id) ON DELETE CASCADE,
  vendor VARCHAR(150), invoice_no VARCHAR(50),
  quantity INT NOT NULL, unit_price NUMERIC(10,2) NOT NULL,
  total NUMERIC(12,2), purchase_date DATE DEFAULT CURRENT_DATE
);

CREATE TABLE book_orders (
  id SERIAL PRIMARY KEY,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  order_no VARCHAR(30) UNIQUE,
  contact_name VARCHAR(150), contact_phone VARCHAR(30), notes TEXT,
  total NUMERIC(12,2) DEFAULT 0,
  payment_mode VARCHAR(30) DEFAULT 'Cash on Delivery',
  status VARCHAR(20) DEFAULT 'Pending', -- Pending / Approved / Delivered / Cancelled
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE TABLE book_order_items (
  id SERIAL PRIMARY KEY,
  order_id INT REFERENCES book_orders(id) ON DELETE CASCADE,
  book_id INT REFERENCES books(id) ON DELETE SET NULL,
  quantity INT DEFAULT 1, price NUMERIC(10,2)
);

-- ---------- INVENTORY ----------
CREATE TABLE inventory_items (
  id SERIAL PRIMARY KEY,
  sku VARCHAR(40) UNIQUE,
  name VARCHAR(150) NOT NULL,
  category VARCHAR(60), -- Stationery / Lab / Sports / Furniture / Canteen / Library / Uniform
  module VARCHAR(40) DEFAULT 'General',
  unit VARCHAR(20) DEFAULT 'pcs',
  quantity INT DEFAULT 0,
  unit_price NUMERIC(10,2) DEFAULT 0,
  reorder_level INT DEFAULT 5,
  location VARCHAR(100), supplier VARCHAR(150),
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE TABLE inventory_transactions (
  id SERIAL PRIMARY KEY,
  item_id INT REFERENCES inventory_items(id) ON DELETE CASCADE,
  txn_type VARCHAR(5) NOT NULL CHECK (txn_type IN ('IN','OUT')),
  quantity INT NOT NULL, unit_price NUMERIC(10,2) DEFAULT 0,
  txn_date DATE DEFAULT CURRENT_DATE,
  reference VARCHAR(100), issued_to VARCHAR(150), notes TEXT,
  created_by INT REFERENCES users(id) ON DELETE SET NULL
);

-- ---------- TRANSPORT ----------
CREATE TABLE vehicles (
  id SERIAL PRIMARY KEY,
  vehicle_no VARCHAR(30) UNIQUE NOT NULL,
  vehicle_type VARCHAR(30) DEFAULT 'Bus', model VARCHAR(80),
  capacity INT DEFAULT 40,
  driver_name VARCHAR(120), driver_phone VARCHAR(30), driver_license VARCHAR(50),
  insurance_expiry DATE, fitness_expiry DATE,
  status VARCHAR(20) DEFAULT 'Active'
);
CREATE TABLE transport_routes (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  vehicle_id INT REFERENCES vehicles(id) ON DELETE SET NULL,
  stops TEXT,
  monthly_fee NUMERIC(10,2) DEFAULT 0,
  pickup_time TIME, drop_time TIME
);
CREATE TABLE transport_enrollments (
  id SERIAL PRIMARY KEY,
  pass_no VARCHAR(30) UNIQUE,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  route_id INT REFERENCES transport_routes(id) ON DELETE SET NULL,
  pickup_point VARCHAR(150),
  start_date DATE DEFAULT CURRENT_DATE,
  valid_till DATE,
  monthly_fee NUMERIC(10,2) DEFAULT 0,
  fee_paid NUMERIC(12,2) DEFAULT 0,
  status VARCHAR(20) DEFAULT 'Active'
);

-- ---------- FEES ----------
CREATE TABLE fee_invoices (
  id SERIAL PRIMARY KEY,
  invoice_no VARCHAR(30) UNIQUE,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  fee_type VARCHAR(60) NOT NULL,
  description VARCHAR(200),
  amount NUMERIC(12,2) NOT NULL,              -- payable (after concession)
  gross_amount NUMERIC(12,2),                 -- before concession
  concession NUMERIC(12,2) NOT NULL DEFAULT 0,
  late_fee_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  paid_amount NUMERIC(12,2) DEFAULT 0,
  due_date DATE,
  academic_year VARCHAR(12),
  refundable BOOLEAN DEFAULT FALSE,
  status VARCHAR(15) DEFAULT 'Unpaid', -- Unpaid / Partial / Paid / Refunded
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE TABLE fee_payments (
  id SERIAL PRIMARY KEY,
  receipt_no VARCHAR(30),
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  invoice_id INT REFERENCES fee_invoices(id) ON DELETE SET NULL,
  fee_type VARCHAR(60),
  amount NUMERIC(12,2) NOT NULL,
  fine NUMERIC(10,2) DEFAULT 0,
  discount NUMERIC(10,2) DEFAULT 0,
  payment_mode VARCHAR(20) DEFAULT 'Cash', -- Cash / Card / UPI / Cheque / Bank Transfer / Online
  reference_no VARCHAR(80),
  payment_date DATE DEFAULT CURRENT_DATE,
  is_refund BOOLEAN DEFAULT FALSE,
  remarks VARCHAR(250),
  collected_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

-- ---------- HR ----------
CREATE TABLE staff_attendance (
  id SERIAL PRIMARY KEY,
  staff_id INT REFERENCES staff(id) ON DELETE CASCADE,
  att_date DATE NOT NULL,
  time_in TIME, time_out TIME,
  status VARCHAR(20) DEFAULT 'Present', -- Present / Absent / On Leave / Attending Course / Half Day
  remarks VARCHAR(200),
  UNIQUE (staff_id, att_date)
);
CREATE TABLE staff_development (
  id SERIAL PRIMARY KEY,
  staff_id INT REFERENCES staff(id) ON DELETE CASCADE,
  dev_type VARCHAR(40) DEFAULT 'Skill Development', -- Skill Development / Course / Further Study / Workshop
  title VARCHAR(200) NOT NULL, institute VARCHAR(200),
  start_date DATE, end_date DATE, status VARCHAR(20) DEFAULT 'Completed', notes TEXT
);
CREATE TABLE leaves (
  id SERIAL PRIMARY KEY,
  staff_id INT REFERENCES staff(id) ON DELETE CASCADE,
  leave_type VARCHAR(40) NOT NULL, -- Casual / Sick / Earned / Maternity / Unpaid / Duty
  start_date DATE NOT NULL, end_date DATE NOT NULL,
  days NUMERIC(5,1),
  reason TEXT,
  status VARCHAR(15) DEFAULT 'Pending', -- Pending / Approved / Rejected
  approved_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE TABLE salary_advances (
  id SERIAL PRIMARY KEY,
  staff_id INT REFERENCES staff(id) ON DELETE CASCADE,
  amount NUMERIC(12,2) NOT NULL,
  advance_date DATE DEFAULT CURRENT_DATE,
  reason TEXT,
  recovered NUMERIC(12,2) DEFAULT 0,
  status VARCHAR(15) DEFAULT 'Open' -- Open / Recovered
);
CREATE TABLE payroll (
  id SERIAL PRIMARY KEY,
  staff_id INT REFERENCES staff(id) ON DELETE CASCADE,
  pay_month VARCHAR(7) NOT NULL, -- YYYY-MM
  working_days INT, present_days NUMERIC(5,1), unpaid_leave_days NUMERIC(5,1),
  basic NUMERIC(12,2), allowances NUMERIC(12,2), bonus NUMERIC(12,2) DEFAULT 0,
  leave_deduction NUMERIC(12,2) DEFAULT 0, advance_deduction NUMERIC(12,2) DEFAULT 0,
  other_deduction NUMERIC(12,2) DEFAULT 0,
  net_salary NUMERIC(12,2),
  status VARCHAR(15) DEFAULT 'Generated', -- Generated / Paid
  transfer_ref VARCHAR(80), paid_date DATE,
  created_at TIMESTAMP DEFAULT NOW(),
  UNIQUE (staff_id, pay_month)
);

-- ---------- CERTIFICATES ----------
CREATE TABLE certificate_types (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  course_id INT REFERENCES courses(id) ON DELETE SET NULL,
  description TEXT
);
CREATE TABLE certificates_awarded (
  id SERIAL PRIMARY KEY,
  certificate_no VARCHAR(40) UNIQUE,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  certificate_type_id INT REFERENCES certificate_types(id) ON DELETE SET NULL,
  award_date DATE DEFAULT CURRENT_DATE,
  remarks TEXT
);

-- ---------- FINANCE ----------
CREATE TABLE journal_entries (
  id SERIAL PRIMARY KEY,
  entry_date DATE DEFAULT CURRENT_DATE,
  entry_type VARCHAR(10) NOT NULL CHECK (entry_type IN ('Income','Expense')),
  category VARCHAR(80) NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  payment_mode VARCHAR(30) DEFAULT 'Cash',
  reference VARCHAR(80), description TEXT,
  created_by INT REFERENCES users(id) ON DELETE SET NULL
);

-- ---------- ASSETS ----------
CREATE TABLE assets (
  id SERIAL PRIMARY KEY,
  asset_code VARCHAR(40) UNIQUE,
  name VARCHAR(150) NOT NULL,
  category VARCHAR(60), -- IT / Furniture / Lab Equipment / Vehicle / Building / Sports
  location VARCHAR(100), cost_center VARCHAR(100), owner VARCHAR(120),
  vendor VARCHAR(150), serial_no VARCHAR(80),
  purchase_date DATE, purchase_price NUMERIC(12,2) DEFAULT 0,
  depreciation_rate NUMERIC(5,2) DEFAULT 10, -- % per year (straight line)
  warranty_expiry DATE, next_maintenance DATE,
  status VARCHAR(20) DEFAULT 'In Use', -- In Use / Under Repair / Disposed / In Store
  notes TEXT
);
CREATE TABLE asset_components (
  id SERIAL PRIMARY KEY,
  asset_id INT REFERENCES assets(id) ON DELETE CASCADE,
  name VARCHAR(150) NOT NULL, serial_no VARCHAR(80), cost NUMERIC(12,2) DEFAULT 0, notes TEXT
);
CREATE TABLE asset_maintenance (
  id SERIAL PRIMARY KEY,
  asset_id INT REFERENCES assets(id) ON DELETE CASCADE,
  maint_date DATE DEFAULT CURRENT_DATE,
  maint_type VARCHAR(40) DEFAULT 'Service', -- Service / Repair / AMC / Inspection
  description TEXT, cost NUMERIC(12,2) DEFAULT 0, vendor VARCHAR(150), next_due DATE
);

-- ---------- CANTEEN ----------
CREATE TABLE canteen_coupons (
  id SERIAL PRIMARY KEY,
  code VARCHAR(30) UNIQUE NOT NULL,
  value NUMERIC(8,2) NOT NULL,
  student_id INT REFERENCES students(id) ON DELETE SET NULL,
  status VARCHAR(15) DEFAULT 'Available', -- Available / Issued / Consumed
  created_at TIMESTAMP DEFAULT NOW(),
  issued_date DATE, consumed_date TIMESTAMP, consumed_amount NUMERIC(8,2)
);
CREATE TABLE canteen_receipts (
  id SERIAL PRIMARY KEY,
  receipt_no VARCHAR(30) UNIQUE,
  receipt_type VARCHAR(15) NOT NULL CHECK (receipt_type IN ('Coupon','Non-Coupon')),
  coupon_id INT REFERENCES canteen_coupons(id) ON DELETE SET NULL,
  description VARCHAR(250),
  amount NUMERIC(10,2) NOT NULL,
  payment_mode VARCHAR(20) DEFAULT 'Cash',
  receipt_date TIMESTAMP DEFAULT NOW(),
  created_by INT REFERENCES users(id) ON DELETE SET NULL
);

-- ---------- COMMUNICATION ----------
CREATE TABLE messages (
  id SERIAL PRIMARY KEY,
  from_user INT REFERENCES users(id) ON DELETE CASCADE,
  to_user INT REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE qa_questions (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  subject_id INT REFERENCES subjects(id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  answer TEXT,
  answered_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(), answered_at TIMESTAMP
);

CREATE TABLE quizzes (
  id SERIAL PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  course_id INT REFERENCES courses(id) ON DELETE CASCADE,
  subject_id INT REFERENCES subjects(id) ON DELETE SET NULL,
  duration_min INT DEFAULT 15,
  published BOOLEAN DEFAULT TRUE,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE TABLE quiz_questions (
  id SERIAL PRIMARY KEY,
  quiz_id INT REFERENCES quizzes(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  options JSONB NOT NULL,
  correct_index INT NOT NULL,
  marks INT DEFAULT 1
);
CREATE TABLE quiz_attempts (
  id SERIAL PRIMARY KEY,
  quiz_id INT REFERENCES quizzes(id) ON DELETE CASCADE,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  answers JSONB, score INT, total INT,
  submitted_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE classrooms (
  id SERIAL PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  course_id INT REFERENCES courses(id) ON DELETE CASCADE,
  subject_id INT REFERENCES subjects(id) ON DELETE SET NULL,
  staff_id INT REFERENCES staff(id) ON DELETE SET NULL,
  schedule_day INT, start_time TIME, end_time TIME,
  meeting_link TEXT, topic VARCHAR(200),
  is_live BOOLEAN DEFAULT FALSE
);
CREATE TABLE classroom_messages (
  id SERIAL PRIMARY KEY,
  classroom_id INT REFERENCES classrooms(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  to_user INT REFERENCES users(id) ON DELETE CASCADE, -- NULL = everyone; set = private
  body TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE forum_topics (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  category VARCHAR(60) DEFAULT 'General',
  title VARCHAR(250) NOT NULL,
  body TEXT,
  is_solved BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE TABLE forum_replies (
  id SERIAL PRIMARY KEY,
  topic_id INT REFERENCES forum_topics(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE remarks (
  id SERIAL PRIMARY KEY,
  student_id INT REFERENCES students(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE SET NULL,
  remark_type VARCHAR(20) DEFAULT 'Remark', -- Remark / Suggestion / Appreciation / Warning
  title VARCHAR(200), body TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);
CREATE TABLE remark_comments (
  id SERIAL PRIMARY KEY,
  remark_id INT REFERENCES remarks(id) ON DELETE CASCADE,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE notices (
  id SERIAL PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  body TEXT,
  audience VARCHAR(30) DEFAULT 'All', -- All / Students / Staff / Parents
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW()
);

-- ---------- SCHOOL CALENDAR (holidays & events) ----------
CREATE TABLE calendar_events (
  id SERIAL PRIMARY KEY,
  title VARCHAR(150) NOT NULL,
  event_type VARCHAR(20) NOT NULL DEFAULT 'Event' CHECK (event_type IN ('Holiday','Event','Exam','Meeting','Other')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  audience VARCHAR(20) NOT NULL DEFAULT 'All' CHECK (audience IN ('All','Students','Staff')), -- a Holiday for "Students" = staff still work
  description TEXT,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

-- ---------- HOMEWORK / DAILY DIARY ----------
CREATE TABLE homework (
  id SERIAL PRIMARY KEY,
  course_id INT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  section VARCHAR(30), -- NULL = every section of the class
  subject_id INT REFERENCES subjects(id) ON DELETE SET NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  attachment_url TEXT,
  assigned_date DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date DATE NOT NULL,
  staff_id INT REFERENCES staff(id) ON DELETE SET NULL,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  CHECK (due_date >= assigned_date),
  CONSTRAINT homework_section_fk FOREIGN KEY (course_id, section) REFERENCES sections (course_id, name) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE TABLE homework_status (
  homework_id INT NOT NULL REFERENCES homework(id) ON DELETE CASCADE,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  status VARCHAR(12) NOT NULL CHECK (status IN ('Done','Not Done','Late','Excused')),
  remarks VARCHAR(200),
  checked_by INT REFERENCES users(id) ON DELETE SET NULL,
  checked_at TIMESTAMP DEFAULT NOW(),
  PRIMARY KEY (homework_id, student_id)
);

-- ---------- SUBSTITUTE TEACHERS (time table arrangement for one day) ----------
CREATE TABLE substitutions (
  id SERIAL PRIMARY KEY,
  sub_date DATE NOT NULL,
  course_id INT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  section VARCHAR(30),
  period_no INT NOT NULL,
  subject_id INT REFERENCES subjects(id) ON DELETE SET NULL,
  original_staff_id INT REFERENCES staff(id) ON DELETE SET NULL,
  substitute_staff_id INT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  reason VARCHAR(200),
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  CONSTRAINT substitutions_section_fk FOREIGN KEY (course_id, section) REFERENCES sections (course_id, name) ON UPDATE CASCADE ON DELETE CASCADE
);
CREATE UNIQUE INDEX substitutions_slot_uniq ON substitutions (sub_date, course_id, COALESCE(section, ''), period_no);
CREATE UNIQUE INDEX substitutions_teacher_uniq ON substitutions (sub_date, substitute_staff_id, period_no);

-- ---------- EXAM DATESHEET & GRADING ----------
CREATE TABLE exam_schedule (
  id SERIAL PRIMARY KEY,
  exam_id INT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  subject_id INT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  exam_date DATE NOT NULL,
  start_time TIME,
  end_time TIME,
  room VARCHAR(40),
  max_marks NUMERIC(6,2) NOT NULL DEFAULT 100 CHECK (max_marks > 0),
  pass_marks NUMERIC(6,2) CHECK (pass_marks IS NULL OR pass_marks >= 0),
  UNIQUE (exam_id, subject_id),
  CHECK (end_time IS NULL OR start_time IS NULL OR end_time > start_time),
  CHECK (pass_marks IS NULL OR pass_marks <= max_marks)
);
-- the school's own grades (the lowest percentage that earns each grade)
CREATE TABLE grading_scale (
  id SERIAL PRIMARY KEY,
  min_percent NUMERIC(5,2) NOT NULL UNIQUE CHECK (min_percent >= 0 AND min_percent <= 100),
  grade VARCHAR(10) NOT NULL,
  grade_point NUMERIC(4,2),
  remark VARCHAR(60)
);

-- ---------- FEE CONCESSIONS (scholarship, sibling, staff ward ...) ----------
CREATE TABLE fee_concessions (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  fee_type VARCHAR(60), -- NULL = every fee type
  category VARCHAR(30) NOT NULL DEFAULT 'Other' CHECK (category IN ('Sibling','Staff Ward','Scholarship','Merit','Financial Aid','Other')),
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('Percent','Fixed')),
  value NUMERIC(10,2) NOT NULL CHECK (value > 0),
  academic_year VARCHAR(12), -- NULL = every year
  reason TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  CHECK (kind <> 'Percent' OR value <= 100)
);

-- ---------- LEAVE REQUESTS OF STUDENTS (applied by the parent / student) ----------
CREATE TABLE student_leaves (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  reason TEXT NOT NULL,
  status VARCHAR(12) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Approved','Rejected','Cancelled')),
  remarks VARCHAR(300),
  applied_by INT REFERENCES users(id) ON DELETE SET NULL,
  decided_by INT REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT NOW(),
  CHECK (to_date >= from_date)
);

-- ---------- DOCUMENT REQUESTS (TC, bonafide ... asked for by the parent / student) ----------
CREATE TABLE document_requests (
  id SERIAL PRIMARY KEY,
  student_id INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  doc_type VARCHAR(60) NOT NULL,
  purpose TEXT,
  status VARCHAR(12) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending','Ready','Issued','Rejected','Cancelled')),
  remarks VARCHAR(300),
  requested_by INT REFERENCES users(id) ON DELETE SET NULL,
  handled_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- ---------- AUDIT LOG (who changed what; no foreign keys, so it survives deletions and restores) ----------
CREATE TABLE audit_log (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMP NOT NULL DEFAULT NOW(),
  user_id INT,
  user_name VARCHAR(150),
  role VARCHAR(20),
  method VARCHAR(8) NOT NULL,
  path VARCHAR(300) NOT NULL,
  action VARCHAR(150) NOT NULL,
  entity VARCHAR(60),
  entity_id VARCHAR(40),
  status INT,
  ip VARCHAR(60),
  details JSONB
);

CREATE INDEX idx_students_course ON students(course_id, section);
CREATE INDEX idx_student_leaves ON student_leaves(student_id, from_date);
CREATE INDEX idx_doc_requests ON document_requests(status, created_at);
CREATE INDEX idx_audit_at ON audit_log(at);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);
CREATE INDEX idx_cal_dates ON calendar_events(start_date, end_date);
CREATE INDEX idx_homework_class ON homework(course_id, due_date);
CREATE INDEX idx_subs_date ON substitutions(sub_date);
CREATE INDEX idx_concession_student ON fee_concessions(student_id);
CREATE INDEX idx_att_date ON attendance(att_date);
CREATE INDEX idx_pay_date ON fee_payments(payment_date);
CREATE INDEX idx_inv_student ON fee_invoices(student_id);

-- default grading (CBSE style); every school can change it in Exams → Grading
INSERT INTO grading_scale (min_percent, grade, grade_point, remark) VALUES
  (91, 'A1', 10, 'Outstanding'), (81, 'A2', 9, 'Excellent'), (71, 'B1', 8, 'Very Good'), (61, 'B2', 7, 'Good'),
  (51, 'C1', 6, 'Above Average'), (41, 'C2', 5, 'Average'), (33, 'D', 4, 'Pass'), (0, 'E', 0, 'Needs Improvement');
