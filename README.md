# School Management System (multi-school)

A full web-based School Management System built from the *School Management System* specification (by Sunil Semwal).

**Stack:** PostgreSQL · Express (Node.js) · React 19 + Vite

---

## 1. Requirements (Windows)

| Software | Version | Download |
|---|---|---|
| Node.js | 18 or newer (LTS recommended) | https://nodejs.org |
| PostgreSQL | 13 or newer | https://www.postgresql.org/download/windows/ |

While installing PostgreSQL, remember the password you set for the `postgres` user.

## 2. Configure the database connection

Copy `server\.env.example` to `server\.env` (`setup.bat` does this automatically) and set your PostgreSQL password in it:

```
DB_HOST=localhost
DB_PORT=5432
DB_USER=postgres
DB_PASSWORD=postgres      <-- change to your password
DB_NAME=school_db
JWT_SECRET=change_this_secret_in_production
```

The database `school_db` is created automatically — you don't need to create it yourself.

## 3. Setup (one time)

Double-click **`setup.bat`**, or run in a terminal in this folder:

```bash
npm run install-all     # installs server + client packages
npm run db:init         # creates DB, all tables and demo data (school code: demo)
```

> ⚠ `npm run db:init` **resets the database** to fresh demo data. Run it only the first time (or when you want a reset).

## 4. Run

Double-click **`start.bat`** — or open two terminals:

```bash
cd server && npm run dev     # API  -> http://localhost:5000
cd client && npm run dev     # Web  -> http://localhost:5173
```

Open **http://localhost:5173**

**Production mode (single server):** `npm run build` then `npm start` → everything on http://localhost:5000

## Multi-school (SaaS) mode

One installation serves **many schools**. All schools share one PostgreSQL database, but every school has its own
private set of tables (PostgreSQL schema `s_<code>`), its own admin, users, sections, branding, uploads and backups.
Nothing is shared between schools; a login token only works inside its own school.

**Super Admin panel (you, the platform owner):** `http://localhost:5173/super`  (default login `superadmin` / `super123` - change it
from the panel). From there you can:

* add a new school (name, code, admin login, modules, max students, valid-till date, own domain) - clean and empty (the school then creates its own classes and sections), or with demo data
* open any school as its admin, reset the school admin password, edit its modules and limits, suspend / activate, delete a school
* see students / staff / data size / last login of every school

**How a school is opened**

| Way | Example |
| --- | --- |
| Subdomain (best for live) | `dps.yourdomain.com` - set `BASE_DOMAIN=yourdomain.com` in `server/.env` |
| Own domain of the school | `portal.dpsschool.com` - enter it in the school's settings in the Super Admin panel |
| School code (works everywhere) | `http://localhost:5173/login?school=dps` or type the code on the first page |
| Local testing subdomain | `http://dps.localhost:5173` |

There is no public website: a school address opens that school's login page. If only one school exists, it opens directly. With more schools the first page asks for the school code.
You can set `DEFAULT_SCHOOL=<code>` in `server/.env` to always open one school on the plain address.

**Existing data:** the first start after upgrading registers the old single-school data as school `demo` automatically.
`npm run db:init` now deletes ALL schools; it refuses to run when real schools exist unless you add `-- --force`.

**Automatic upgrades:** every time the server starts it checks every school's tables and upgrades them to the current version
(a backup of that school is saved first in `server/backups/<code>/`, shown as *Before upgrade* in System → Backups).
Old backups can still be restored: they are converted to the current structure while restoring.

## Sections (defined by every school)

Each school creates its own sections per class in **Classes & Sections → Sections** — any names (A, B, C · Rose, Lily · Science, Commerce),
any number per class, or none at all (a class without sections works as one group).

* optional **capacity** per section (admission / promotion / transfer into a full section is refused), class teacher and room
* **rename** a section and all its students and its time table follow automatically
* **close** a section to stop new students going into it while keeping its history; a section with active students cannot be deleted
* "Create for many classes" adds e.g. `A, B, C` to many classes at once; adding the first section to a class puts that class's students into it
* roll numbers are given per section automatically, duplicates are refused, and "Roll nos" renumbers a section (alphabetical / admission no)
* time table, attendance, marks entry, result sheets, fee invoices and student lists work per section or for the whole class
* bulk promotion can keep each student's section name (A → A, B → B) or put everyone in one section; a class / section change made
  from the student edit form is also written to the student's history

## Using Supabase (hosted PostgreSQL)

Supabase is PostgreSQL, so the app works on it unchanged — only the connection changes.

1. Create a project on supabase.com (choose the region nearest to you, e.g. Mumbai) and note the database password.
2. Dashboard → **Connect** → copy the **Session pooler** string (port **5432**). Do **not** use the Transaction pooler (port 6543):
   every school has its own schema and needs a session (the app refuses a 6543 string with a clear message).
3. In `server/.env` add  `DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`
   (when `DATABASE_URL` is set it is used instead of the `DB_*` lines; SSL is switched on automatically).
4. **Brand-new start:** `npm run db:init` (creates the platform + demo school), or skip it and just `npm start` and add schools from the Super Admin panel.
   **Moving your existing data:** first start the server once on the old database (so every school is upgraded), stop it, then keep the old
   `DB_*` lines, add `DATABASE_URL` and run `npm run db:copy`. It copies the Super Admins and every school with all data in one transaction
   (if anything fails nothing is left half-copied). Afterwards remove the `DB_*` lines and start the server.
5. Keep the `server/uploads` and `server/backups` folders: photos and backup files are stored on the server's disk, not in the database
   (unless `STORAGE_DRIVER=supabase`, see Vercel below).

Notes: dates are worked out in `DB_TIMEZONE` (default `Asia/Kolkata`; Supabase itself runs in UTC). Every school lives in its own schema
(`s_<code>`), never in `public`, so nothing is exposed through Supabase's automatic REST API. On the free plan keep `DB_POOL_MAX` around 10.

## Deploying on Vercel (website + API together)

The repository is ready for Vercel: `vercel.json` builds the React app (served from Vercel's CDN) and runs the Express app as one
Vercel Function (`api/index.js` → `server/src/app.js`) for `/api/*` and `/uploads/*`.

What is different from a normal server, and already handled:

| On a normal server | On Vercel |
| --- | --- |
| photos and backups in `server/uploads`, `server/backups` | a private **Supabase Storage** bucket (`STORAGE_DRIVER=supabase`, the default on Vercel) |
| automatic backups by a timer inside the server | a **Vercel Cron Job** calls `/api/cron/backups` every hour (protected by `CRON_SECRET`) |
| automatic jobs (invoices, payroll, summary) by the same timer | a second Cron Job calls `/api/cron/automation` every hour (same `CRON_SECRET`) |
| database upgrades when the server starts | before the first request of a new deployment |
| pool of 10 connections | 3 per server copy, idle ones closed quickly (`attachDatabasePool`) |
| wrong-password counter in memory | in the database (`platform.login_failures`), shared by all server copies |
| backup download through the server | a 5-minute direct link from Supabase Storage (no 4.5 MB limit) |

Steps:

1. Push the project to GitHub (`server/.env`, `server/uploads`, `server/backups` are ignored and must never be pushed).
2. Supabase → Project Settings → **API Keys** → create a **Secret key** (`sb_secret_…`). Note the project URL `https://<ref>.supabase.co`.
3. Once, from your computer, copy the existing photos and backup files into the bucket: add `SUPABASE_URL` and `SUPABASE_SECRET_KEY`
   to `server/.env`, then `npm run storage:sync` (safe to run again; it only copies what is missing).
4. Vercel → **Add New → Project** → import the repository. Leave the build settings as they are (they come from `vercel.json`).
5. Environment variables (Production): `DATABASE_URL` (Session pooler, port 5432), `JWT_SECRET`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`,
   `CRON_SECRET`, and when you have a domain `BASE_DOMAIN`. Optional: `DB_TIMEZONE`, `STORAGE_BUCKET`, `DB_POOL_MAX`.
6. Deploy. The function runs in Sydney (`syd1`, next to the Supabase project in ap-southeast-2). If the Supabase project is in
   another region, change `regions` in `vercel.json` to the nearest Vercel region.
7. Domain: Project → Settings → Domains → add `yourdomain.com` and `*.yourdomain.com` (school subdomains). A wildcard needs Vercel's
   nameservers (or the `_acme-challenge` delegation described by Vercel). Set `BASE_DOMAIN=yourdomain.com`.
8. Log in to `/super/login` and change the Super Admin password at once.

## 5. Demo logins

| Role | Username | Password |
|---|---|---|
| Admin | `admin` | `admin123` |
| Teacher | `teacher` | `teacher123` |
| Account person | `accountant` | `account123` |
| Library admin | `librarian` | `library123` |
| Student | `student` | `student123` |
| Parent | `parent` | `parent123` |

The login page also has one-click demo buttons.

## 6. Modules

| # | Module | Highlights |
|---|---|---|
| 1 | **Registration of Students** | 5-step admission wizard (profile, parent, address, siblings, academic), class + school-defined section, auto roll no, admission number with the school's own prefix, auto login for student + parent (a parent with the same phone gets the new child linked to the existing login), **ID card / registration summary / payment slip printing**, admission straight from an inquiry, soft delete (status only), search course-wise / section-wise / ID-wise |
| 2 | **Courses / Sections / Syllabus / Inquiry** | Classes, school-defined sections, subjects, unit-wise syllabus, fee structure, institute profile with logo, inquiry & counseling register |
| 3 | **Time Table** | Period-wise grid by class & section / teacher / subject, click-to-edit, **teacher and room clash detection**, print |
| 4 | **Library** | Books, magazines, newspapers, CDs; authors, categories, publishers; issue/return, limits, due dates, **fines with discounts**, members with dues & history, purchases (auto stock), catalogue search, fine settings |
| 5 | **Inventory** | Items by category/module, stock in/out, low-stock alerts, **integrated library stock** |
| 6 | **Transport** | Vehicles, routes & charges, enrollment with validity, dues, fee collection, **printable bus pass** |
| 7 | **Fees** | Invoices from fee structure, multi-invoice collection, fine/discount, 6 payment modes, receipts, refunds of security deposits; reports: total, course-wise, pending, project, refundable, fixed, security deposits, mode-wise, monthly |
| 8 | **Student Attendance** | Daily & subject-wise marking, **SMS to parents** (logged; plug any SMS gateway), class/student/subject reports |
| 9 | **Student Information** | Student/parent portal: profile (contact editable, class/fees/ID locked), linked fees, library, transport, dues |
| 10 | **Transfer / Promotion** | Bulk promotion (whole class or one section, keep sections or choose one, optional new fee invoices), graduation, transfer, section change, TC (blocked while fees / library books / deposits are pending, unless forced); history visible to students |
| 11 | **System Management** | Users & roles, **permission matrix (view/edit per module per role)**, settings (academic year, admission number prefix, backups, SMS), automated backups (hourly/daily/weekly) + manual backup, download, restore |
| 12 | **Chat / Communication** | Q&A, **online tests** (auto-graded), **book shopping cart**, **virtual classroom** (group + private chat, video link), **discussion forum**, **parent–teacher remarks** & messages, instructor reports by course/subject/topic, notices |
| 13 | **HR** | Faculty & guest faculty, IC no, attendance with time in/out & mobility, development records, leave tracking with approval |
| 14 | **Payroll** | New appointments, salary calculation from leaves/absence, advance salary & auto recovery, salary transfer records, payslips |
| 15 | **Certificates** | Certificate types per course, awarded list with dates, printable certificate |
| 16 | **Financial Accounting** | Unified ledger from all modules + journal entries, income vs expense, by source/category/month |
| 17 | **Assets** | Details, purchase price & **depreciated current value**, warranty/maintenance dates & costs, components, cost center & ownership, maintenance history |
| 18 | **Canteen** | Coupon codes & values, issue to students, consumption (code + value only), non-coupon receipts, reports; students see coupons in their login |

Plus: role-based dashboards with charts, notifications, dark mode, mobile-responsive design, CSV export on every list.

## Newer features (version 3)

| Feature | Where | What it does |
|---|---|---|
| School Calendar | School Calendar | Holidays, events, exams, meetings. A holiday (and the weekly off in Settings) closes attendance; leave and salary days skip them. |
| Homework / Daily Diary | Homework (staff), Homework (student / parent) | Teacher gives homework to a class or section, ticks who did not do it; students & parents are notified. |
| Substitute teachers | Time Table → Substitute Teachers | For an absent / on-leave teacher, each period goes to a teacher who is free then. Shows on the substitute's dashboard and the class's today schedule. |
| Datesheet & admit cards | Exams & Datesheet | Paper date, time, room, maximum and pass marks per subject (clashes and holidays refused). Printable admit cards (one per page). |
| Result publishing | Exams & Datesheet → Publish | Students / parents see marks and the report card only after the result is published. Marks entry has "Absent". |
| Report cards & grading | Exams → Report Cards, Grading | Printable report card per student (grade, pass / fail, rank, attendance); the school sets its own grade table and pass %. |
| Fee concessions | Fees → Concessions | % or fixed concession per student (sibling, staff ward, scholarship …), applied to open and future invoices. |
| Late fee | Fees → Late Fee Rule | Fixed / per day / per month after a grace period, with a maximum; filled in automatically at Collect Fees and charged once. |
| Student import | Students → Import from Excel | .xlsx / .csv with a template; every row is checked first, nothing is saved unless all rows are correct; logins for students and parents (siblings share one parent login). |
| Teachers limited to their classes | Settings | A teacher marks attendance, enters marks and gives homework only for their own classes / subjects (on for new schools; schools upgraded from version 2 switch it on themselves). |

Monthly / quarterly fee invoices now carry the month in their name, so "Generate invoices" works every month.

## Modules per school (what a school has bought)

Super Admin → Schools → Add / Edit → **Modules**. Choose "Full system" (the default, and what every school made
before this feature has) or tick only the modules the school pays for, e.g. **Fees only**. Ready-made sets: Full,
Fees only, Academic, Office. Dashboard, Classes & Sections, Students and System Management are always on.
The Time Table needs HR (teachers live in HR → Faculty / Staff), so it brings HR with it.

For a module the school does not have: its menu, pages, dashboard cards, portal pages and API are closed for
everyone, the school's administrator too (the API answers 403 `MODULE_OFF`). Nothing is deleted: giving the module
later opens it again with its data. Without Fees, admissions make no invoices and the fee options are hidden.

## Quick Setup (a new school in minutes)
Classes & Sections → **Quick Setup** (admin). Every step shows a preview first, and nothing that already exists is changed or made twice, so it is safe to run again.
- **Classes & sections from a template**: tick the levels (Pre-primary, Primary 1–5, Middle 6–8, Secondary 9–10, Senior Secondary 11–12), choose the naming (Class 1 / Grade 1 / Std 1 / Class I), the sections per level and the seats. Streams for 11–12 (Science / Commerce / Arts) become separate classes or sections.
- **Subjects**: the same subjects in many classes at once, with suggested lists per level and stream. Then a grid to give a class's subjects their teacher, periods per week and max marks.
- **Fees**: one grid of classes × fee types, with "same for all". An empty box changes nothing; nothing is deleted here.
- **Periods**: a normal school day in one go (start time, number of periods, minutes each, up to two breaks). A new school already has 7 standard periods; tick "replace" to make them again (only while the time table is empty).
- A checklist at the top shows what is done and what is left (classes, subjects, teachers, every subject's teacher, fees, periods, students).
- **From Excel**: one row per class with the columns Class, Sections, Capacity, Subjects and one column per fee titled like `Tuition Fee (Monthly)`.
- **Student import** can also make classes and sections that are in the file but not in the school yet (tick "Create missing classes and sections").
- **Super Admin → Add school**: "start with the classes, sections, subjects, fees, periods and grading of" another school. Students, staff, logins and money are never copied.

## Delete many at once
Every list that has a delete button now has tick boxes: tick rows (the box in the heading ticks the whole page) and press **Delete selected**, or press **Delete all** to remove every record the list shows with the current search and filters (you type DELETE to confirm). Each record goes through the same checks as a single delete: one that may not go (a class with students, a paid invoice, an approved leave…) is left as it is and listed with the reason. Students are **deactivated**, not deleted. Payments can never be deleted. Bulk deletes are written in the Activity Log.

## Automation (version 4)

Everything here is **off** until the school switches it on in System Management → Settings → Automation.
The jobs run every hour (timer in the server, or the Vercel Cron Job) and each one only once per month / day;
"Run due jobs now" runs them at once.

| Feature | Where | What it does |
|---|---|---|
| Monthly fee invoices | Settings → Automation | On the chosen date: monthly fees every month, quarterly fees in Apr / Jul / Oct / Jan, yearly fees in April. Never twice for the same month. Admin and accountant are notified. |
| Payroll | Settings → Automation | On the chosen date, last month's payroll from staff attendance and leave. A month that HR already worked on is never changed. |
| Substitutes on leave approval | Settings → Automation | Approving a teacher's leave gives every period of those days to a free teacher (one who teaches that class first). "Arrange automatically" in Substitute Teachers does the same for any day. |
| Evening summary | Settings → Automation, Dashboard | Attendance, classes not marked, staff away, fees today, overdue fees, pending requests: a card on the principal's dashboard and a notification in the evening. |
| Time table generator | Time Table → Make automatically | Fills the time table of the chosen classes / sections from Subjects (teacher, "periods per week"), periods and weekly off. No teacher clash (other classes are respected). Preview first; keeps filled periods or makes it again. |
| Online admission form | Settings → Automation (link), `/apply` | Parents fill a form on the school's link; it arrives in Inquiries as an Online admission inquiry; "Admit" fills the admission form from it. Spam protection: hidden field, 3 forms per mobile number a day, 10 per address in 15 minutes. |
| Leave of a student | Portal → Leave Request; Attendance → Leave Requests | Parent / student asks; class teacher approves or rejects; family notified; the attendance sheet marks those days as Leave. |
| TC / document requests | Portal → TC / Documents; Certificates → Document Requests | Parent asks for a TC, bonafide …; the office marks it ready / issued / rejected; family notified. |
| Audit log | System Management → Audit Log (administrators) | Every change: who, when, what was sent; edits keep old and new values, deletions keep the removed record. Passwords are never written. Kept across backup restores, pruned after ~400 days. |

## 7. Tests

With the server running:

```bash
npm test            # 95 end-to-end API tests for every module & workflow incl. sections and data-safety rules (demo school)
npm run test:multi  # 27 multi-school tests: isolation, tokens, student limits, suspend, backups
npm run test:features # 39 tests: calendar, homework, substitutes, datesheet / admit card / report card, grading, concessions, late fee, import
npm run test:modules # 12 tests: modules per school (fees-only school, closed modules, giving them back)
npm run test:robustness # 12 tests: bad input gets a clear 400, never a server error
npm run test:setup      # 15 tests: Quick Setup, fees grid, import that makes classes, copying a school
npm run test:bulk       # 8 tests: delete selected / delete all, students deactivated in bulk
npm run test:dayone     # 11 tests: a brand-new school from Super Admin to the first day (no demo data)
npm run test:automation # 36 tests: automatic invoices / payroll / summary / substitutes, time table generator, online admission, leave & document requests, audit log
npm run db:init   # reset demo data afterwards (run it before each suite)
```

## 8. Project structure

```
server/
  src/schema.sql        all tables
  src/migrate.js        upgrades existing schools to the current schema (runs on every start)
  src/seed.js           creates DB + demo data
  src/app.js            Express app (used by src/index.js and by Vercel)
  src/index.js          runs the app as a normal server + hourly backup timer
  src/storage.js        where photos / backups are kept (local folders or Supabase Storage)
  src/syncstorage.js    one-time copy of local photos / backups to Supabase Storage (npm run storage:sync)
  src/throttle.js       wrong-password lock, kept in the database
  src/routes/planner.js calendar, homework checking, substitute teachers, datesheet, admit cards, report cards
  src/resources.js      generic CRUD resources
  src/routes/*.js       module APIs (students, academics, operations, finance, communication, system, me…)
  src/backup.js         JSON backup/restore + scheduler
  tests/e2e.test.js
  tests/features.test.js
api/index.js            Vercel Function entry (hands requests to server/src/app.js)
vercel.json             Vercel build, routes, region, hourly backup cron
client/
  src/pages/*.jsx       all screens
  src/components/       layout, printables (ID card, receipts, pass, payslip, certificate)
  src/lib/              api, auth, UI kit, forms, tables, CRUD page
```

## Notes

- **SMS:** attendance SMS messages are generated and logged (Attendance → Parent SMS Log). To send real SMS, call your gateway (MSG91, Twilio…) where `sms_log` is inserted in `server/src/routes/academics.js`.
- **Backups** are stored in `server/backups/`, or in Supabase Storage when `STORAGE_DRIVER=supabase` (always on Vercel).
- Uploaded photos/images are stored in `server/uploads/`, or in Supabase Storage likewise.
- Change `JWT_SECRET` and all demo passwords before going live.

## Data safety rules (built in)

* money records cannot be edited or deleted directly: fee payments, paid invoices, paid salaries, coupon redemptions, recovered advances,
  transport passes with fees; stock quantities change only through stock-in / issue entries; book "available copies" is always total − issued
* amounts, fines and discounts cannot be negative; attendance, payments, returns and other "happened" dates cannot be in the future;
  marks must be between 0 and the maximum; leave dates cannot overlap and approved leaves cannot be edited or deleted
* only an administrator can create / change administrator logins, change the permission matrix, or restore / delete backups;
  the last active administrator cannot be disabled; nobody can approve their own leave
* 10 wrong passwords for a login lock it for 15 minutes; uploads accept only JPG / PNG / WEBP / GIF images
* a class with students, a subject with marks, a period used in the time table, staff with history or a book that is issued cannot be deleted
