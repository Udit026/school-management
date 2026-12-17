// Bulk student import from an Excel (.xlsx) or CSV file
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, Upload, FileSpreadsheet, CircleCheck, CircleAlert, KeyRound } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { exportCSV } from '../lib/DataTable';
import { Badge, Empty, Loading, PageHeader, toast, useFetch, confirmDialog } from '../lib/ui';

// column of the file -> field. Headings are matched without case, spaces, dots or dashes.
const COLUMNS = [
  ['admission_no', 'Admission No', ['admissionno', 'admno', 'admissionnumber', 'srno', 'scholarno']],
  ['first_name', 'First Name', ['firstname', 'fname', 'studentfirstname']],
  ['last_name', 'Last Name', ['lastname', 'surname', 'lname']],
  ['gender', 'Gender', ['gender', 'sex']],
  ['dob', 'Date of Birth', ['dob', 'dateofbirth', 'birthdate']],
  ['class', 'Class', ['class', 'course', 'classname', 'standard', 'grade']],
  ['section', 'Section', ['section', 'sec', 'division', 'div']],
  ['roll_no', 'Roll No', ['rollno', 'roll', 'rollnumber']],
  ['admission_date', 'Admission Date', ['admissiondate', 'dateofadmission', 'doa']],
  ['blood_group', 'Blood Group', ['bloodgroup']], ['religion', 'Religion', ['religion']], ['category', 'Category', ['category', 'caste']],
  ['email', 'Email', ['email', 'studentemail']], ['phone', 'Student Phone', ['studentphone', 'studentmobile']],
  ['father_name', 'Father Name', ['fathername', 'father', 'fathersname', 'parentname', 'guardian']],
  ['father_phone', 'Father Phone', ['fatherphone', 'fathermobile', 'parentphone', 'parentmobile', 'contact', 'contactno', 'mobile', 'mobileno', 'phone', 'phoneno']],
  ['father_email', 'Father Email', ['fatheremail', 'parentemail']], ['father_occupation', 'Father Occupation', ['fatheroccupation']],
  ['mother_name', 'Mother Name', ['mothername', 'mother', 'mothersname']], ['mother_phone', 'Mother Phone', ['motherphone', 'mothermobile']],
  ['mother_occupation', 'Mother Occupation', ['motheroccupation']],
  ['guardian_name', 'Guardian Name', ['guardianname']], ['guardian_relation', 'Guardian Relation', ['guardianrelation', 'relation']], ['guardian_phone', 'Guardian Phone', ['guardianphone']],
  ['address_line', 'Address', ['address', 'addressline', 'address1']], ['city', 'City', ['city', 'town']], ['state', 'State', ['state']], ['pincode', 'Pincode', ['pincode', 'pin', 'zip', 'postalcode']],
  ['prev_school', 'Previous School', ['previousschool', 'prevschool', 'lastschool']], ['prev_class', 'Previous Class', ['previousclass', 'prevclass']],
  ['prev_percentage', 'Previous %', ['previouspercentage', 'prevpercentage', 'previous', 'percentage']], ['prev_board', 'Previous Board', ['previousboard', 'board']],
];
const norm = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// headings like the template's labels or the usual names schools use; a plain "Phone" / "Mobile" is the parent's number
const fieldFor = (h) => {
  const n = norm(h);
  const c = COLUMNS.find(([, label, alias]) => norm(label) === n || alias.includes(n)) || COLUMNS.find(([k]) => norm(k) === n);
  return c ? c[0] : n === 'name' || n === 'studentname' || n === 'fullname' ? '__name' : null;
};

// a CSV line splitter that understands "quoted, values"
export function parseCSV(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
export const cell = (v) => {
  if (v == null) return '';
  if (v instanceof Date) return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, '0')}-${String(v.getUTCDate()).padStart(2, '0')}`;
  return String(v).trim();
};

export function StudentImport() {
  const nav = useNavigate();
  const { moduleOn } = useAuth();
  const classes = useFetch('/lookup/courses').data;
  const [file, setFile] = useState(null);
  const [rows, setRows] = useState(null);
  const [unknown, setUnknown] = useState([]);
  const [opts, setOpts] = useState({ create_logins: true, generate_fees: false, create_missing: false });
  const [check, setCheck] = useState(null);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);

  const template = () => exportCSV('student-import-template', COLUMNS.map(([key, label]) => ({ key, label })), [
    { first_name: 'Aarav', last_name: 'Sharma', gender: 'M', dob: '15-08-2015', class: classes?.[0]?.label || 'Class 1', section: 'A', father_name: 'Rajesh Sharma', father_phone: '9876543210', city: 'Dehradun' },
    { first_name: 'Diya', last_name: 'Sharma', gender: 'F', dob: '02-03-2017', class: classes?.[0]?.label || 'Class 1', section: 'B', father_name: 'Rajesh Sharma', father_phone: '9876543210', city: 'Dehradun' },
  ]);

  const read = async (f) => {
    setFile(f); setRows(null); setCheck(null); setDone(null);
    try {
      let table;
      if (/\.xlsx$/i.test(f.name)) {
        const { readSheet } = await import('read-excel-file/browser');
        table = await readSheet(f);
      } else if (/\.(csv|txt)$/i.test(f.name)) {
        table = parseCSV((await f.text()).replace(/^﻿/, ''));
      } else return toast.error('Choose an Excel (.xlsx) or CSV file. An old .xls file: open it in Excel and "Save As" .xlsx');
      table = table.filter((r) => r && r.some((v) => cell(v) !== ''));
      if (table.length < 2) return toast.error('The file needs a heading row and at least one student');
      const heads = table[0].map(cell);
      const map = heads.map(fieldFor);
      setUnknown(heads.filter((h, i) => h && !map[i]));
      if (!map.includes('class')) return toast.error('A "Class" column is needed');
      if (!map.includes('first_name') && !map.includes('__name')) return toast.error('A "First Name" (or "Name") column is needed');
      const out = table.slice(1).map((r) => {
        const o = {};
        map.forEach((k, i) => { if (k && cell(r[i]) !== '') o[k] = cell(r[i]); });
        if (o.__name && !o.first_name) { const parts = o.__name.split(/\s+/); o.first_name = parts.shift(); if (parts.length && !o.last_name) o.last_name = parts.join(' '); }
        delete o.__name;
        return o;
      });
      if (out.length > 1000) return toast.error(`The file has ${out.length} students; import at most 1000 at a time`);
      setRows(out);
    } catch (e) { toast.error('Could not read the file: ' + (e.message || e)); }
  };

  const run = async (dry, over) => {
    const o = { ...opts, ...over };
    if (over) setOpts(o);
    const made = o.create_missing && check?.missing ? check.missing.classes.length + check.missing.sections.length : 0;
    if (!dry && !(await confirmDialog(`Import ${rows.length} students now?${o.create_logins ? ' Logins for students and parents will be created.' : ''}${made ? ' The missing classes / sections will be made too.' : ''}`, { danger: false, okText: 'Import' }))) return;
    setBusy(true);
    try {
      const r = await api.post('/students/import', { rows, dry_run: dry, ...o });
      if (dry) setCheck(r); else { setDone(r); setCheck(null); toast.success(`${r.imported} students imported`); }
    } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const logins = () => exportCSV('new-student-logins', [
    { label: 'Admission No', key: 'admission_no' }, { label: 'Student', key: 'name' }, { label: 'Class', key: 'class' }, { label: 'Section', key: 'section' }, { label: 'Roll', key: 'roll_no' },
    { label: 'Student Username', key: 'student_username' }, { label: 'Student Password', key: 'student_password' }, { label: 'Parent Username', key: 'parent_username' }, { label: 'Parent Password', key: 'parent_password' },
  ], done.students);

  const shown = rows ? COLUMNS.filter(([k]) => rows.some((r) => r[k] != null)) : [];
  return (
    <>
      <PageHeader title="Import Students from Excel" subtitle="Add a whole school's students at once. Nothing is saved until every row is correct." />
      <div className="grid g2 mb">
        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>1. Get the file ready</h3>
          <p className="small muted">Download the template, fill one student per row (Excel or Google Sheets), and save as <b>.xlsx</b> or <b>.csv</b>. Only <b>First Name</b> and <b>Class</b> are required. Dates like 15-08-2015.</p>
          <button className="btn" onClick={template}><Download size={16} /> Download template</button>
          <div className="small mt"><b>Class</b> must be written exactly like this (or the class code):</div>
          {!classes ? <Loading /> : <div className="row mt" style={{ flexWrap: 'wrap', gap: 6 }}>{classes.map((c) => <Badge key={c.id} color="purple" plain>{c.label}{c.sections ? ` (${c.sections} sections)` : ''}</Badge>)}</div>}
          <div className="tiny faint mt">A class with sections needs the Section column (A, B, Rose … as you named them in Sections).</div>
        </div>
        <div className="card card-pad">
          <h3 style={{ marginTop: 0 }}>2. Choose the file</h3>
          <label className="btn btn-primary"><Upload size={16} /> {file ? 'Choose another file' : 'Choose Excel / CSV file'}
            <input type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => e.target.files[0] && read(e.target.files[0])} /></label>
          {file && <div className="small mt"><FileSpreadsheet size={14} /> {file.name} {rows && <b>· {rows.length} students found</b>}</div>}
          {!!unknown.length && <div className="tiny mt" style={{ color: 'var(--warning, #b45309)' }}>These columns are not used: {unknown.join(', ')}</div>}
          <div className="mt grid" style={{ gap: 6 }}>
            <label className="check"><input type="checkbox" checked={opts.create_logins} onChange={(e) => setOpts({ ...opts, create_logins: e.target.checked })} /> Create student & parent logins (brothers / sisters share one parent login by father's phone)</label>
            <label className="check"><input type="checkbox" checked={opts.create_missing} onChange={(e) => { setOpts({ ...opts, create_missing: e.target.checked }); setCheck(null); }} /> Create missing classes and sections (written in the file but not in the school yet)</label>
            {moduleOn('fees') && <label className="check"><input type="checkbox" checked={opts.generate_fees} onChange={(e) => setOpts({ ...opts, generate_fees: e.target.checked })} /> Make fee invoices from each class's fee structure</label>}
          </div>
        </div>
      </div>

      {rows && !done && (
        <div className="card mb">
          <div className="table-tools"><h3 style={{ margin: 0 }}>3. Check & import</h3><div className="grow" />
            <button className="btn" disabled={busy} onClick={() => run(true)}>{busy ? 'Checking…' : 'Check the file'}</button>
            <button className="btn btn-primary" disabled={busy || !check || check.errors.length > 0} onClick={() => run(false)}><Upload size={15} /> Import {rows.length} students</button></div>
          {check && !opts.create_missing && !!(check.missing?.classes.length || check.missing?.sections.length) && (
            <div className="card-pad" style={{ paddingBottom: 0 }}><div className="notice info" style={{ display: 'block' }}>
              <b>Not in the school yet:</b> {[...check.missing.classes.map((c) => `class ${c}`), ...check.missing.sections].join(', ')}.
              <div className="mt" style={{ marginTop: 8 }}><button className="btn btn-sm btn-primary" disabled={busy} onClick={() => run(true, { create_missing: true })}>Create them with the import and check again</button></div>
            </div></div>)}
          {check && opts.create_missing && check.created && !!(check.created.classes.length || check.created.sections.length) && (
            <div className="card-pad" style={{ paddingBottom: 0 }}><div className="notice info" style={{ display: 'block' }}>
              Will also make {check.created.classes.length} class(es) and {check.created.sections.length} section(s): {[...check.created.classes, ...check.created.sections].join(', ')}</div></div>)}
          {check && (check.errors.length
            ? <div className="card-pad"><div className="notice danger mb" style={{ display: 'block' }}><CircleAlert size={16} /> <b>{check.errors.length} problem(s)</b> - fix them in the file and choose it again. {check.valid} row(s) are fine.</div>
                <table className="table"><thead><tr><th>Row</th><th>Student</th><th>Problem</th></tr></thead>
                  <tbody>{check.errors.map((e, i) => <tr key={i}><td>{e.row ?? '—'}</td><td>{e.name || '—'}</td><td style={{ color: 'var(--danger)' }}>{e.message}</td></tr>)}</tbody></table></div>
            : <div className="card-pad"><div className="notice ok" style={{ display: 'block' }}><CircleCheck size={16} /> All {check.total} rows are correct. Press <b>Import</b>.</div></div>)}
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Row</th>{shown.map(([k, label]) => <th key={k}>{label}</th>)}</tr></thead>
            <tbody>{rows.slice(0, 100).map((r, i) => <tr key={i} style={check?.errors.some((e) => e.row === i + 2) ? { background: 'color-mix(in srgb, var(--danger) 8%, transparent)' } : undefined}><td>{i + 2}</td>{shown.map(([k]) => <td key={k} className="small">{r[k] ?? ''}</td>)}</tr>)}</tbody>
          </table></div>
          {rows.length > 100 && <div className="card-pad small muted">Showing the first 100 of {rows.length} rows.</div>}
        </div>
      )}

      {done && (
        <div className="card card-pad">
          <div className="notice ok mb" style={{ display: 'block' }}><CircleCheck size={16} /> <b>{done.imported} students imported.</b>
            {done.created && (done.created.classes.length + done.created.sections.length) > 0 && <> Also made {done.created.classes.length} class(es) and {done.created.sections.length} section(s); add their subjects and fees in <Link to="/app/setup">Quick Setup</Link>.</>}</div>
          {opts.create_logins && <><p className="small">Download the logins now and give them to the students / parents. <b>The passwords are shown only once</b>; keep the file safe and delete it after sharing.</p>
            <button className="btn btn-primary" onClick={logins}><KeyRound size={16} /> Download logins (CSV)</button></>}
          <button className="btn" style={{ marginLeft: 8 }} onClick={() => nav('/app/students')}>Go to students</button>
          <div className="table-wrap mt"><table className="table"><thead><tr><th>Admission No</th><th>Student</th><th>Class</th><th>Roll</th></tr></thead>
            <tbody>{done.students.slice(0, 200).map((s) => <tr key={s.id}><td>{s.admission_no}</td><td>{s.name}</td><td>{s.class}{s.section ? ` – ${s.section}` : ''}</td><td>{s.roll_no}</td></tr>)}</tbody></table></div>
        </div>
      )}
      {!rows && !done && <div className="card"><Empty text="Choose a file to see its students here" icon={FileSpreadsheet} /></div>}
    </>
  );
}
