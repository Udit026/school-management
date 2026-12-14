import { useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';
import { api, clearSchool, hostSchool } from '../lib/api';
import { toast } from '../lib/ui';
import { useAuth } from '../lib/auth';
import { useSchool } from '../lib/school';

export function Login() {
  const { login } = useAuth();
  const { school } = useSchool();
  const nav = useNavigate();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [busy, setBusy] = useState(false);
  const expired = new URLSearchParams(location.search).get('expired');
  // link to the online admission form, when the school takes forms online
  const [applyOpen, setApplyOpen] = useState(false);
  useEffect(() => { api.get('/public/admission-form').then((f) => setApplyOpen(!!f.open)).catch(() => {}); }, []);
  const submit = async (e) => {
    e?.preventDefault();
    setBusy(true);
    try { localStorage.removeItem('child'); await login(u, p); nav('/app'); } catch (er) { toast.error(er); } finally { setBusy(false); }
  };
  const demos = [['admin', 'admin123'], ['teacher', 'teacher123'], ['accountant', 'account123'], ['librarian', 'library123'], ['student', 'student123'], ['parent', 'parent123']];
  return (
    <div className="auth-wrap">
      <div className="auth-side">
        <div className="row" style={{ color: '#fff', position: 'relative', zIndex: 1 }}><div className="brand-logo">{school?.logo_url ? <img src={school.logo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' }} /> : <GraduationCap size={22} />}</div><b>{school?.name}</b></div>
        <div style={{ position: 'relative', zIndex: 1 }}>
          <h1>{school?.tagline || 'One platform for your entire school.'}</h1>
          <p style={{ opacity: .8, fontSize: 16, maxWidth: 460 }}>Admissions, attendance, fees, library, transport, HR, payroll, communication and more — beautifully connected.</p>
          <div className="row wrap" style={{ marginTop: 20 }}>{['Students & Parents', 'Teachers & Staff', 'Real-time Reports', 'Automated Backups'].map((t) => <span key={t} className="badge plain" style={{ background: 'rgba(255,255,255,.12)', color: '#fff', padding: '6px 12px' }}>{t}</span>)}</div>
        </div>
        <div className="small" style={{ opacity: .6, position: 'relative', zIndex: 1 }}>© {new Date().getFullYear()} {school?.name}</div>
      </div>
      <div className="auth-form">
        <div style={{ width: '100%', maxWidth: 400 }}>
          <h2 style={{ fontSize: 28 }}>Welcome back 👋</h2>
          <p className="muted">Sign in to your portal to continue.</p>
          {expired && <div className="notice warn mb">Your session expired. Please login again.</div>}
          <form onSubmit={submit} className="grid" style={{ gap: 14, marginTop: 20 }}>
            <div className="field"><label>Username or email</label><input className="input" style={{ height: 46 }} autoFocus value={u} onChange={(e) => setU(e.target.value)} placeholder="e.g. admin" /></div>
            <div className="field"><label>Password</label><input className="input" style={{ height: 46 }} type="password" value={p} onChange={(e) => setP(e.target.value)} placeholder="••••••••" /></div>
            <button className="btn btn-primary btn-lg" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </form>
          <div className="divider" style={{ margin: '26px 0 14px' }} />
          {school?.code === 'demo' && (
            <>
              <div className="small muted bold" style={{ marginBottom: 8 }}>Demo accounts — click to fill</div>
              <div className="demo-grid">
                {demos.map(([a, b]) => <button key={a} className="demo-btn" onClick={() => { setU(a); setP(b); }}><b>{a}</b><span className="faint">{a} / {b}</span></button>)}
              </div>
            </>
          )}
          <div className="center mt row" style={{ justifyContent: 'center', gap: 18 }}>
            {applyOpen && <a href="/apply" className="small bold" onClick={(e) => { e.preventDefault(); nav('/apply'); }}>New admission? Apply online</a>}
            {!hostSchool() && <a href="/" className="small" onClick={() => clearSchool()}>Change school</a>}
          </div>
        </div>
      </div>
    </div>
  );
}
