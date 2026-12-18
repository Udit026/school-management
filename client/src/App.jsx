import { Navigate, Route, Routes } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from './lib/auth';
import { Loading, Toaster, ConfirmHost } from './lib/ui';
import Layout from './components/Layout';
import { Login } from './pages/Public';
import Dashboard from './pages/Dashboard';
import { StudentList, StudentForm, StudentProfile } from './pages/Students';
import { Courses, Sections, Subjects, Syllabus, FeeStructure, Timetable, MarkAttendance, AttendanceReports, SmsLog, MarksEntry, InstructorReports, Promotion, Certificates } from './pages/Academics';
import { CalendarPage, HomeworkPage, MyHomework, Substitutions, ExamsPage, ReportCards, Grading, MyExams } from './pages/Planner';
import { StudentImport } from './pages/Import';
import { QuickSetup } from './pages/QuickSetup';
import { SchoolProfilePage, Inquiries, Notices } from './pages/FrontOffice';
import { LibraryBooks, Circulation, LibraryMembers, LibraryPurchases, LibraryOrders, LibraryMasters, LibrarySettings, Inventory, Transport, Canteen } from './pages/Operations';
import { CollectFees, FeeInvoices, FeePayments, FeeReports, FinancePage, Assets, Concessions, LateFeeSettings } from './pages/Finance';
import { Staff, StaffAttendance, Leaves, Development, Advances, Payroll, HRReports } from './pages/HR';
import { Messages, QA, Tests, Classrooms, Forum, Remarks } from './pages/Communication';
import { Users, Permissions, Backups, Settings, Account } from './pages/System';
import { SuperLogin, SuperPanel } from './pages/Super';
import { AuditLog, StudentLeaveRequests, DocumentRequests, MyLeave, MyRequests, AdmissionForm } from './pages/Automation';
import { MyTimetable, MyAttendance, MyReports, MyFees, MyLibrary, MyShop, MyTransport, MyCertificates, MyCoupons, MyStaff } from './pages/MyPortal';

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" replace />;
  if (!ROLES.includes(user.role)) return <NoAccess />;
  return children;
}

const ROLES = ['admin', 'teacher', 'accountant', 'librarian', 'student', 'parent'];

// There is no public website: the address of a school opens its login page
function Entry() {
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  return <Navigate to={user && ROLES.includes(user.role) ? '/app' : '/login'} replace />;
}

function NoAccess() {
  const { logout } = useAuth();
  return <div className="card card-pad center" style={{ maxWidth: 520, margin: '80px auto' }}><ShieldAlert size={44} color="var(--danger)" /><h2>No access</h2><p className="muted">This account cannot use the portal. Please contact the school administrator.</p><button className="btn btn-primary" onClick={() => { logout(); location.href = '/login'; }}>Logout</button></div>;
}

function Guard({ module, edit, roles, feature, children }) {
  const { can, user, moduleOn } = useAuth();
  if ((module && !moduleOn(module)) || (feature && !moduleOn(feature))) {
    return <div className="card card-pad center" style={{ maxWidth: 520, margin: '40px auto' }}><ShieldAlert size={44} color="var(--muted)" /><h2>Module not available</h2><p className="muted">This module is not turned on for your school. Please contact the school administrator.</p></div>;
  }
  if ((module && !can(module, edit)) || (roles && !roles.includes(user.role))) {
    return <div className="card card-pad center" style={{ maxWidth: 520, margin: '40px auto' }}><ShieldAlert size={44} color="var(--danger)" /><h2>Access denied</h2><p className="muted">Your role ({user.role}) does not have permission to {edit ? 'edit' : 'view'} this module. Contact the administrator.</p></div>;
  }
  return children;
}

const G = (module, el, edit) => <Guard module={module} edit={edit}>{el}</Guard>;
const R = (roles, el, feature) => <Guard roles={roles} feature={feature}>{el}</Guard>;
const SP = ['student', 'parent'];

export default function App() {
  return (
    <>
      <Routes>
        <Route path="/" element={<Entry />} />
        <Route path="/login" element={<Login />} />
        <Route path="/super/login" element={<SuperLogin />} />
        <Route path="/apply" element={<AdmissionForm />} />
        <Route path="/super" element={<SuperPanel />} />
        <Route path="/app" element={<RequireAuth><Layout /></RequireAuth>}>
          <Route index element={<Dashboard />} />
          <Route path="account" element={<Account />} />
          {/* Students */}
          <Route path="students" element={G('students', <StudentList />)} />
          <Route path="students/new" element={G('students', <StudentForm />, true)} />
          <Route path="students/import" element={G('students', <StudentImport />, true)} />
          <Route path="students/:id" element={G('students', <StudentProfile />)} />
          <Route path="students/:id/edit" element={G('students', <StudentForm />, true)} />
          {/* Info */}
          <Route path="setup" element={G('info', <QuickSetup />, true)} />
          <Route path="courses" element={G('info', <Courses />)} />
          <Route path="sections" element={G('info', <Sections />)} />
          <Route path="subjects" element={G('info', <Subjects />)} />
          <Route path="syllabus" element={G('info', <Syllabus />)} />
          <Route path="fee-structure" element={<Guard module="info" feature="fees"><FeeStructure /></Guard>} />
          <Route path="school-profile" element={G('info', <SchoolProfilePage />, true)} />
          <Route path="inquiries" element={G('info', <Inquiries />)} />
          <Route path="notices" element={G('communication', <Notices />)} />
          {/* Academics */}
          <Route path="timetable" element={G('timetable', <Timetable />)} />
          <Route path="timetable/substitutions" element={G('timetable', <Substitutions />)} />
          <Route path="calendar" element={G('calendar', <CalendarPage />)} />
          <Route path="homework" element={G('homework', <HomeworkPage />)} />
          <Route path="attendance" element={G('attendance', <MarkAttendance />, true)} />
          <Route path="attendance/reports" element={G('attendance', <AttendanceReports />)} />
          <Route path="attendance/sms" element={G('attendance', <SmsLog />)} />
          <Route path="attendance/leaves" element={G('attendance', <StudentLeaveRequests />)} />
          <Route path="exams" element={G('exams', <ExamsPage />)} />
          <Route path="exams/report-cards" element={G('exams', <ReportCards />)} />
          <Route path="exams/grading" element={G('exams', <Grading />)} />
          <Route path="exams/marks" element={G('exams', <MarksEntry />, true)} />
          <Route path="exams/reports" element={G('exams', <InstructorReports />)} />
          <Route path="promotion" element={G('promotion', <Promotion />)} />
          <Route path="certificates" element={G('certificates', <Certificates />)} />
          <Route path="certificates/requests" element={G('certificates', <DocumentRequests />)} />
          {/* Operations */}
          <Route path="library/books" element={G('library', <LibraryBooks />)} />
          <Route path="library/circulation" element={G('library', <Circulation />)} />
          <Route path="library/members" element={G('library', <LibraryMembers />)} />
          <Route path="library/purchases" element={G('library', <LibraryPurchases />)} />
          <Route path="library/orders" element={G('library', <LibraryOrders />)} />
          <Route path="library/masters" element={G('library', <LibraryMasters />)} />
          <Route path="library/settings" element={G('library', <LibrarySettings />)} />
          <Route path="inventory" element={G('inventory', <Inventory />)} />
          <Route path="transport" element={G('transport', <Transport />)} />
          <Route path="canteen" element={G('canteen', <Canteen />)} />
          {/* Finance */}
          <Route path="fees/collect" element={G('fees', <CollectFees />, true)} />
          <Route path="fees/invoices" element={G('fees', <FeeInvoices />)} />
          <Route path="fees/payments" element={G('fees', <FeePayments />)} />
          <Route path="fees/reports" element={G('fees', <FeeReports />)} />
          <Route path="fees/concessions" element={G('fees', <Concessions />)} />
          <Route path="fees/settings" element={G('fees', <LateFeeSettings />)} />
          <Route path="finance" element={G('finance', <FinancePage />)} />
          <Route path="assets" element={G('assets', <Assets />)} />
          {/* HR */}
          <Route path="hr/staff" element={G('hr', <Staff />)} />
          <Route path="hr/attendance" element={G('hr', <StaffAttendance />)} />
          <Route path="hr/leaves" element={G('hr', <Leaves />)} />
          <Route path="hr/development" element={G('hr', <Development />)} />
          <Route path="hr/advances" element={G('hr', <Advances />)} />
          <Route path="hr/payroll" element={G('hr', <Payroll />)} />
          <Route path="hr/reports" element={G('hr', <HRReports />)} />
          {/* Communication */}
          <Route path="comm/messages" element={G('communication', <Messages />)} />
          <Route path="comm/qa" element={G('communication', <QA />)} />
          <Route path="comm/tests" element={G('communication', <Tests />)} />
          <Route path="comm/classroom" element={G('communication', <Classrooms />)} />
          <Route path="comm/forum" element={G('communication', <Forum />)} />
          <Route path="comm/forum/:id" element={G('communication', <Forum />)} />
          <Route path="comm/remarks" element={G('communication', <Remarks />)} />
          {/* System */}
          <Route path="system/users" element={G('system', <Users />)} />
          <Route path="system/permissions" element={G('system', <Permissions />)} />
          <Route path="system/backups" element={G('system', <Backups />)} />
          <Route path="system/settings" element={G('system', <Settings />)} />
          <Route path="system/audit" element={R(['admin'], <AuditLog />)} />
          {/* Self-service */}
          <Route path="my/profile" element={R(SP, <StudentProfile self />)} />
          <Route path="my/timetable" element={R([...SP, 'teacher'], <MyTimetable />, 'timetable')} />
          <Route path="my/attendance" element={R(SP, <MyAttendance />, 'attendance')} />
          <Route path="my/homework" element={R(SP, <MyHomework />, 'homework')} />
          <Route path="my/exams" element={R(SP, <MyExams />, 'exams')} />
          <Route path="my/fees" element={R(SP, <MyFees />, 'fees')} />
          <Route path="my/reports" element={R(SP, <MyReports />, 'exams')} />
          <Route path="my/library" element={R(SP, <MyLibrary />, 'library')} />
          <Route path="my/shop" element={R(['student'], <MyShop />, 'library')} />
          <Route path="my/transport" element={R(SP, <MyTransport />, 'transport')} />
          <Route path="my/certificates" element={R(SP, <MyCertificates />, 'certificates')} />
          <Route path="my/coupons" element={R(SP, <MyCoupons />, 'canteen')} />
          <Route path="my/leave" element={R(SP, <MyLeave />, 'attendance')} />
          <Route path="my/requests" element={R(SP, <MyRequests />, 'certificates')} />
          <Route path="my/staff" element={R(['teacher', 'accountant', 'librarian'], <MyStaff />, 'hr')} />
          <Route path="*" element={<div className="card card-pad center"><h2>Page not found</h2></div>} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
      <ConfirmHost />
    </>
  );
}
