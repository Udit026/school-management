import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  GraduationCap, LayoutDashboard, Users, BookOpen, CalendarDays, CalendarCheck, ClipboardList, ArrowRightLeft, Award, Mail, Library, Package, Bus,
  UtensilsCrossed, Wallet, Landmark, Building2, Briefcase, MessagesSquare, ShieldCheck, LogOut, Bell, Moon, Sun, Menu, ChevronRight, User, IdCard,
  Receipt, ShoppingCart, BarChart3, Ticket, Search, KeyRound, NotebookPen, CalendarRange, FileText, CalendarX,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useSchool } from '../lib/school';
import { api, timeAgo } from '../lib/api';
import { Avatar, useClickOutside } from '../lib/ui';

const NAV = [
  { label: 'Dashboard', icon: LayoutDashboard, to: '/app', end: true },
  { section: 'My Portal', roles: ['student', 'parent'] },
  { label: 'My Profile & ID', icon: IdCard, to: '/app/my/profile', roles: ['student', 'parent'] },
  { label: 'Time Table', icon: CalendarDays, to: '/app/my/timetable', feature: 'timetable', roles: ['student', 'parent'] },
  { label: 'Homework', icon: NotebookPen, to: '/app/my/homework', feature: 'homework', roles: ['student', 'parent'] },
  { label: 'Exams & Admit Card', icon: FileText, to: '/app/my/exams', feature: 'exams', roles: ['student', 'parent'] },
  { label: 'School Calendar', icon: CalendarRange, to: '/app/calendar', roles: ['student', 'parent'], module: 'calendar' },
  { label: 'Attendance', icon: CalendarCheck, to: '/app/my/attendance', feature: 'attendance', roles: ['student', 'parent'] },
  { label: 'Fees', icon: Receipt, to: '/app/my/fees', feature: 'fees', roles: ['student', 'parent'] },
  { label: 'Reports & Marks', icon: BarChart3, to: '/app/my/reports', feature: 'exams', roles: ['student', 'parent'] },
  { label: 'Library', icon: Library, to: '/app/my/library', feature: 'library', roles: ['student', 'parent'] },
  { label: 'Book Shop', icon: ShoppingCart, to: '/app/my/shop', feature: 'library', roles: ['student'] },
  { label: 'Transport Pass', icon: Bus, to: '/app/my/transport', feature: 'transport', roles: ['student', 'parent'] },
  { label: 'Certificates', icon: Award, to: '/app/my/certificates', feature: 'certificates', roles: ['student', 'parent'] },
  { label: 'Canteen Coupons', icon: Ticket, to: '/app/my/coupons', feature: 'canteen', roles: ['student', 'parent'] },
  { label: 'Leave Request', icon: CalendarX, to: '/app/my/leave', feature: 'attendance', roles: ['student', 'parent'] },
  { label: 'TC / Documents', icon: FileText, to: '/app/my/requests', feature: 'certificates', roles: ['student', 'parent'] },
  { section: 'My Work', roles: ['teacher', 'accountant', 'librarian'] },
  { label: 'My Time Table', icon: CalendarDays, to: '/app/my/timetable', feature: 'timetable', roles: ['teacher'] },
  { label: 'Leaves & Payslips', icon: Briefcase, to: '/app/my/staff', feature: 'hr', roles: ['teacher', 'accountant', 'librarian'] },

  { section: 'Academics', staff: true },
  { label: 'Students', icon: Users, module: 'students', staff: true, children: [
    { label: 'All Students', to: '/app/students', end: true }, { label: 'New Admission', to: '/app/students/new', edit: true }, { label: 'Import from Excel', to: '/app/students/import', edit: true }] },
  { label: 'Classes & Sections', icon: BookOpen, module: 'info', staff: true, children: [
    { label: 'Quick Setup', to: '/app/setup', edit: true }, { label: 'Courses / Classes', to: '/app/courses' }, { label: 'Sections', to: '/app/sections' }, { label: 'Subjects', to: '/app/subjects' }, { label: 'Syllabus', to: '/app/syllabus' }, { label: 'Fee Structure', to: '/app/fee-structure', feature: 'fees' }] },
  { label: 'Time Table', icon: CalendarDays, module: 'timetable', staff: true, children: [
    { label: 'Time Table', to: '/app/timetable', end: true }, { label: 'Substitute Teachers', to: '/app/timetable/substitutions' }] },
  { label: 'School Calendar', icon: CalendarRange, to: '/app/calendar', module: 'calendar', staff: true },
  { label: 'Homework', icon: NotebookPen, to: '/app/homework', module: 'homework', staff: true },
  { label: 'Attendance', icon: CalendarCheck, module: 'attendance', staff: true, children: [
    { label: 'Mark Attendance', to: '/app/attendance', end: true }, { label: 'Leave Requests', to: '/app/attendance/leaves' }, { label: 'Reports', to: '/app/attendance/reports' }, { label: 'Parent SMS Log', to: '/app/attendance/sms' }] },
  { label: 'Exams & Reports', icon: ClipboardList, module: 'exams', staff: true, children: [
    { label: 'Exams & Datesheet', to: '/app/exams', end: true }, { label: 'Marks Entry', to: '/app/exams/marks' }, { label: 'Report Cards', to: '/app/exams/report-cards' }, { label: 'Instructor Reports', to: '/app/exams/reports' }, { label: 'Grading', to: '/app/exams/grading' }] },
  { label: 'Transfer / Promotion', icon: ArrowRightLeft, to: '/app/promotion', module: 'promotion', staff: true },
  { label: 'Certificates', icon: Award, module: 'certificates', staff: true, children: [
    { label: 'Certificates', to: '/app/certificates', end: true }, { label: 'Document Requests', to: '/app/certificates/requests' }] },

  { section: 'Front Office', staff: true },
  { label: 'Institute Profile', icon: Building2, to: '/app/school-profile', module: 'info', staff: true, edit: true },
  { label: 'Inquiries & Counseling', icon: Mail, to: '/app/inquiries', module: 'info', staff: true },

  { section: 'Operations', staff: true },
  { label: 'Library', icon: Library, module: 'library', staff: true, children: [
    { label: 'Catalogue & Books', to: '/app/library/books' }, { label: 'Issue / Return', to: '/app/library/circulation' }, { label: 'Members & Dues', to: '/app/library/members' },
    { label: 'Purchases', to: '/app/library/purchases' }, { label: 'Shop Orders', to: '/app/library/orders' }, { label: 'Authors / Categories', to: '/app/library/masters' }, { label: 'Fine Settings', to: '/app/library/settings' }] },
  { label: 'Inventory', icon: Package, to: '/app/inventory', module: 'inventory', staff: true },
  { label: 'Transport', icon: Bus, to: '/app/transport', module: 'transport', staff: true },
  { label: 'Canteen', icon: UtensilsCrossed, to: '/app/canteen', module: 'canteen', staff: true },

  { section: 'Finance', staff: true },
  { label: 'Fees', icon: Wallet, module: 'fees', staff: true, children: [
    { label: 'Collect Fees', to: '/app/fees/collect', edit: true }, { label: 'Invoices / Dues', to: '/app/fees/invoices' }, { label: 'Payments', to: '/app/fees/payments' }, { label: 'Concessions', to: '/app/fees/concessions' }, { label: 'Late Fee Rule', to: '/app/fees/settings' }, { label: 'Fee Reports', to: '/app/fees/reports' }] },
  { label: 'Financial Accounting', icon: Landmark, to: '/app/finance', module: 'finance', staff: true },
  { label: 'Assets', icon: Building2, to: '/app/assets', module: 'assets', staff: true },

  { section: 'People', staff: true },
  { label: 'HR & Payroll', icon: Briefcase, module: 'hr', staff: true, children: [
    { label: 'Faculty / Staff', to: '/app/hr/staff' }, { label: 'Staff Attendance', to: '/app/hr/attendance' }, { label: 'Leave Tracking', to: '/app/hr/leaves' },
    { label: 'Faculty Development', to: '/app/hr/development' }, { label: 'Salary Advances', to: '/app/hr/advances' }, { label: 'Payroll', to: '/app/hr/payroll' }, { label: 'HR Reports', to: '/app/hr/reports' }] },

  { section: 'Communication' },
  { label: 'Communication', icon: MessagesSquare, module: 'communication', children: [
    { label: 'Messages', to: '/app/comm/messages' }, { label: 'Ask a Question', to: '/app/comm/qa' }, { label: 'Online Tests', to: '/app/comm/tests' }, { label: 'Virtual Classroom', to: '/app/comm/classroom' },
    { label: 'Discussion Forum', to: '/app/comm/forum' }, { label: 'Parent-Teacher', to: '/app/comm/remarks' }, { label: 'Notices', to: '/app/notices' }] },

  { section: 'System', staff: true },
  { label: 'System Management', icon: ShieldCheck, module: 'system', staff: true, children: [
    { label: 'Users & Roles', to: '/app/system/users' }, { label: 'Permissions', to: '/app/system/permissions' }, { label: 'Backups', to: '/app/system/backups' }, { label: 'Settings', to: '/app/system/settings' }, { label: 'Audit Log', to: '/app/system/audit', admin: true }] },
];

const STAFF = ['admin', 'teacher', 'accountant', 'librarian'];

export function mapLink(link) {
  if (!link) return '/app';
  let l = link.replace('/communication', '/comm');
  if (l === '/messages') l = '/comm/messages';
  if (l === '/my/leaves' || l === '/my/payslips') l = '/my/staff';
  if (l === '/') return '/app';
  if (l === '/app' || l.startsWith('/app/')) return l;
  return '/app' + l;
}

function NavGroup({ item, can, role }) {
  const loc = useLocation();
  const { moduleOn } = useAuth();
  const kids = item.children.filter((c) => (!c.edit || can(item.module, true)) && (!c.admin || role === 'admin') && (!c.feature || moduleOn(c.feature)));
  const activeKid = kids.some((c) => loc.pathname.startsWith(c.to));
  const [open, setOpen] = useState(activeKid);
  useEffect(() => { if (activeKid) setOpen(true); }, [activeKid]);
  const Icon = item.icon;
  return (
    <>
      <div className={`nav-item ${open ? 'open' : ''}`} onClick={() => setOpen((o) => !o)}>
        <Icon size={18} /> {item.label} <ChevronRight size={15} className="chev" />
      </div>
      {open && <div className="nav-sub">{kids.map((c) => <NavLink key={c.to} to={c.to} end={c.end} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>{c.label}</NavLink>)}</div>}
    </>
  );
}

export default function Layout() {
  const { user, me, logout, can, refresh, moduleOn } = useAuth();
  const { school } = useSchool();
  const nav = useNavigate();
  const loc = useLocation();
  const [side, setSide] = useState(false);
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'light');
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifs, setNotifs] = useState([]);
  const [userMenu, setUserMenu] = useState(false);
  const notifRef = useClickOutside(() => setNotifOpen(false));
  const userRef = useClickOutside(() => setUserMenu(false));
  const [jump, setJump] = useState('');

  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme); }, [theme]);
  useEffect(() => { setSide(false); }, [loc.pathname]);
  useEffect(() => { const t = setInterval(refresh, 60000); return () => clearInterval(t); }, [refresh]);

  const isStaff = STAFF.includes(user.role);
  const items = useMemo(() => {
    const visible = NAV.filter((n) => {
      if (n.roles && !n.roles.includes(user.role)) return false;
      if (n.staff && !isStaff) return false;
      if (n.module && !can(n.module)) return false;
      if (n.edit && !can(n.module, true)) return false;
      if (n.feature && !moduleOn(n.feature)) return false;
      return true;
    });
    // drop empty sections
    return visible.filter((n, i) => !n.section || (visible[i + 1] && !visible[i + 1].section));
  }, [user.role, me]); // eslint-disable-line

  const openNotifs = async () => {
    setNotifOpen((o) => !o);
    if (!notifOpen) {
      setNotifs(await api.get('/auth/notifications'));
      if (me.unread) { await api.post('/auth/notifications/read'); refresh(); }
    }
  };

  const allLinks = items.flatMap((n) => (n.children ? n.children.filter((c) => (!c.admin || user.role === 'admin') && (!c.edit || can(n.module, true)) && (!c.feature || moduleOn(c.feature))).map((c) => ({ ...c, label: `${n.label} › ${c.label}` })) : n.to ? [n] : []));
  const jumpResults = jump ? allLinks.filter((l) => l.label.toLowerCase().includes(jump.toLowerCase())).slice(0, 8) : [];

  const roleLabel = { admin: 'Administrator', teacher: 'Teacher', accountant: 'Accounts', librarian: 'Library Admin', student: 'Student', parent: 'Parent' }[user.role];

  return (
    <div className="app">
      <aside className={`sidebar no-print ${side ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-logo">{school?.logo_url ? <img src={school.logo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' }} /> : <GraduationCap size={22} />}</div>
          <div style={{ minWidth: 0 }}><div className="brand-name" title={school?.name}>{school?.name || 'School'}</div><div className="brand-sub">School Management System</div></div>
        </div>
        <nav className="nav">
          {items.map((n, i) => n.section ? <div key={i} className="nav-section">{n.section}</div>
            : n.children ? <NavGroup key={n.label} item={n} can={can} role={user.role} />
              : <NavLink key={n.to + n.label} to={n.to} end={n.end} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}><n.icon size={18} /> {n.label}</NavLink>)}
        </nav>
        <div className="sidebar-foot">
          <div className="user-chip">
            <Avatar name={user.name} size="sm" />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ color: '#fff', fontWeight: 600, fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user.name}</div>
              <div className="tiny" style={{ color: '#7f8aa6' }}>{roleLabel}</div>
            </div>
            <button className="btn btn-ghost btn-icon" style={{ color: '#a5b0c8' }} title="Logout" onClick={() => { logout(); nav('/login'); }}><LogOut size={16} /></button>
          </div>
        </div>
      </aside>
      <div className={`overlay ${side ? 'show' : ''}`} onClick={() => setSide(false)} />
      <div className="main">
        <header className="topbar no-print">
          <button className="btn btn-ghost btn-icon menu-btn" onClick={() => setSide(true)}><Menu size={20} /></button>
          <div className="search">
            <Search size={16} />
            <input className="input" placeholder="Jump to any module…" value={jump} onChange={(e) => setJump(e.target.value)} />
            {jumpResults.length > 0 && (
              <div className="dropdown" style={{ left: 0, right: 'auto', width: '100%' }}>
                {jumpResults.map((l) => <div key={l.to} className="chat-item" onClick={() => { nav(l.to); setJump(''); }}>{l.label}</div>)}
              </div>
            )}
          </div>
          <div className="grow" />
          {me.children?.length > 1 && (
            <select className="input input-sm" style={{ width: 'auto' }} value={localStorage.getItem('child') || me.children[0].id}
              onChange={(e) => { localStorage.setItem('child', e.target.value); location.reload(); }}>
              {me.children.map((c) => <option key={c.id} value={c.id}>{c.first_name} ({c.course_name})</option>)}
            </select>
          )}
          <button className="icon-btn" title="Toggle theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
          {can('communication') && (
            <button className="icon-btn" title="Messages" onClick={() => nav('/app/comm/messages')}>
              <MessagesSquare size={18} />{me.unread_messages > 0 && <span className="count">{me.unread_messages}</span>}
            </button>
          )}
          <div ref={notifRef} style={{ position: 'relative' }}>
            <button className="icon-btn" title="Notifications" onClick={openNotifs}><Bell size={18} />{me.unread > 0 && <span className="count">{me.unread}</span>}</button>
            {notifOpen && (
              <div className="dropdown">
                <div className="card-head"><h3>Notifications</h3></div>
                <div style={{ maxHeight: 380, overflowY: 'auto' }}>
                  {!notifs.length && <div className="empty small">You're all caught up 🎉</div>}
                  {notifs.map((n) => (
                    <div key={n.id} className="chat-item" style={{ alignItems: 'flex-start' }} onClick={() => { setNotifOpen(false); nav(mapLink(n.link)); }}>
                      <span className="dot" style={{ background: n.is_read ? 'var(--border-strong)' : 'var(--primary)', marginTop: 7 }} />
                      <div><div className="bold small">{n.title}</div><div className="small muted">{n.message}</div><div className="tiny faint">{timeAgo(n.created_at)}</div></div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div ref={userRef} style={{ position: 'relative' }}>
            <button className="row" style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0 }} onClick={() => setUserMenu((o) => !o)}>
              <Avatar name={user.name} />
              <div className="hide-sm" style={{ textAlign: 'left' }}><div className="bold small" style={{ color: 'var(--text)' }}>{user.name}</div><div className="tiny faint">{roleLabel}</div></div>
            </button>
            {userMenu && (
              <div className="dropdown" style={{ width: 220 }}>
                <div className="chat-item" onClick={() => { setUserMenu(false); nav('/app/account'); }}><User size={16} /> My Account</div>
                <div className="chat-item" onClick={() => { setUserMenu(false); nav('/app/account'); }}><KeyRound size={16} /> Change Password</div>
                <div className="chat-item" style={{ color: 'var(--danger)' }} onClick={() => { logout(); nav('/login'); }}><LogOut size={16} /> Logout</div>
              </div>
            )}
          </div>
        </header>
        <main className="content"><Outlet /></main>
      </div>
    </div>
  );
}

