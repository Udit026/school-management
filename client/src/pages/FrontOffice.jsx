import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Save, Phone, Mail, UserPlus } from 'lucide-react';
import { api, fmtDate, timeAgo } from '../lib/api';
import { useAuth } from '../lib/auth';
import { CrudTable } from '../lib/CrudPage';
import { FormFields } from '../lib/Form';
import { Badge, Loading, PageHeader, toast } from '../lib/ui';
import { useSchool } from '../lib/school';
import { clearSchoolCache } from '../components/Printables';

function SchoolProfile() {
  const [v, setV] = useState(null);
  const { can } = useAuth();
  const { school, setSchool } = useSchool();
  useEffect(() => { api.get('/info/school').then((d) => setV(d || {})).catch(toast.error); }, []);
  if (!v) return <Loading />;
  const fields = [
    { name: 'name', label: 'Institute name', required: true }, { name: 'tagline', label: 'Tagline (shown on the login page)' }, { name: 'principal', label: 'Principal' }, { name: 'established', label: 'Established (year)' },
    { name: 'phone', label: 'Phone' }, { name: 'email', label: 'Email', type: 'email' }, { name: 'website', label: 'Website' }, { name: 'address', label: 'Address', type: 'textarea', rows: 2 },
    { name: 'logo_url', label: 'Logo (JPG / PNG, shown on login page, ID cards, receipts, certificates)', type: 'image', full: true },
  ];
  const save = async () => {
    if (!String(v.name || '').trim()) return toast.error('Institute name is required');
    try {
      const body = { ...v }; delete body.id;
      const saved = await api.put('/info/school', body);
      clearSchoolCache(); setSchool?.({ ...school, ...saved });
      toast.success('Institute profile saved');
    } catch (e) { toast.error(e); }
  };
  return (
    <div className="card card-pad">
      <FormFields fields={fields} values={v} setValues={setV} />
      {can('info', true) && <div className="row mt"><button className="btn btn-primary" onClick={save}><Save size={16} /> Save Profile</button></div>}
    </div>
  );
}

export function SchoolProfilePage() {
  return (
    <>
      <PageHeader title="Institute Profile" subtitle="School name, logo, principal and contact details. These appear on the login page, ID cards, receipts, certificates and other printouts." />
      <SchoolProfile />
    </>
  );
}

export function Inquiries() {
  const nav = useNavigate();
  const { can } = useAuth();
  return (
    <>
      <PageHeader title="Inquiries & Counseling" subtitle="Admission inquiries and counseling requests. Add them, respond, schedule counseling and track status. Forms sent from the online admission form come here too." />
      <CrudTable resource="inquiries" module="info" title="Inquiry" formSize="lg"
        filters={[{ name: 'status', label: 'Status', options: ['New', 'In Progress', 'Closed'] }, { name: 'inquiry_type', label: 'Type', options: ['Inquiry', 'Counseling', 'Admission'] }, { name: 'source', label: 'Came from', options: ['Office', 'Online'] }]}
        columns={[{ label: 'Received', render: (r) => <span className="small">{timeAgo(r.created_at)}</span> }, { label: 'Name', key: 'name', render: (r) => <><b>{r.name}</b><div className="tiny faint row" style={{ gap: 8 }}><span><Phone size={11} /> {r.phone}</span>{r.email && <span><Mail size={11} /> {r.email}</span>}</div></> },
          { label: 'Type', key: 'inquiry_type', render: (r) => <><Badge color="purple" plain>{r.inquiry_type}</Badge>{r.source === 'Online' && <> <Badge color="blue" plain>Online</Badge></>}{r.parent_name && <div className="tiny faint">Parent: {r.parent_name}</div>}</> }, { label: 'Course', key: 'course_name' }, { label: 'Message', key: 'message', render: (r) => <span className="small">{r.message}</span> },
          { label: 'Counseling', render: (r) => r.counseling_date ? fmtDate(r.counseling_date) : '—' }, { label: 'Status', key: 'status', render: (r) => <Badge>{r.status}</Badge> }]}
        fields={[{ name: 'name', label: 'Name', required: true }, { name: 'phone', label: 'Phone' }, { name: 'email', label: 'Email' }, { name: 'course_id', label: 'Course', type: 'lookup', lookup: 'courses' },
          { name: 'inquiry_type', label: 'Type', type: 'select', options: ['Inquiry', 'Counseling', 'Admission'] }, { name: 'status', label: 'Status', type: 'select', options: ['New', 'In Progress', 'Closed'] },
          { name: 'counseling_date', label: 'Counseling date', type: 'date' }, { name: 'parent_name', label: "Parent's name" }, { name: 'dob', label: 'Date of birth (child)', type: 'date' },
          { name: 'gender', label: 'Gender (child)', type: 'select', options: [{ value: 'M', label: 'Male' }, { value: 'F', label: 'Female' }, { value: 'O', label: 'Other' }] }, { name: 'prev_school', label: 'Previous school' },
          { name: 'address', label: 'Address', type: 'textarea' }, { name: 'message', label: 'Message', type: 'textarea' }, { name: 'response', label: 'Response / Notes', type: 'textarea' }]}
        initial={{ inquiry_type: 'Inquiry', status: 'New' }}
        rowActions={(r) => can('students', true) && r.status !== 'Closed' && <button className="btn btn-xs btn-primary" title="Start admission with this inquiry's details" onClick={() => nav('/app/students/new?inquiry=' + r.id)}><UserPlus size={13} /> Admit</button>} />
    </>
  );
}

export function Notices() {
  return (
    <>
      <PageHeader title="Notices" subtitle="Publish announcements to students, parents and staff." />
      <CrudTable resource="notices" module="communication" title="Notice"
        filters={[{ name: 'audience', label: 'Audience', options: ['All', 'Students', 'Parents', 'Staff'] }]}
        columns={[{ label: 'Date', render: (r) => fmtDate(r.created_at) }, { label: 'Title', key: 'title', render: (r) => <b>{r.title}</b> }, { label: 'Message', key: 'body', render: (r) => <span className="small">{r.body}</span> }, { label: 'Audience', key: 'audience', render: (r) => <Badge color="blue" plain>{r.audience}</Badge> }, { label: 'By', key: 'author' }]}
        fields={[{ name: 'title', label: 'Title', required: true }, { name: 'audience', label: 'Audience', type: 'select', options: ['All', 'Students', 'Parents', 'Staff'], required: true }, { name: 'body', label: 'Message', type: 'textarea' }]}
        initial={{ audience: 'All' }} />
    </>
  );
}
