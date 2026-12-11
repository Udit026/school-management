import { useState } from 'react';
import { GraduationCap, ArrowRight, ShieldAlert, ServerCrash } from 'lucide-react';
import { clearSchool } from '../lib/api';

// Shown when the address does not tell which school to open (or the school is blocked / the server is down)
export default function SchoolPicker({ error }) {
  const [code, setCode] = useState('');
  const blocked = error && ['SCHOOL_SUSPENDED', 'SCHOOL_EXPIRED'].includes(error.code);
  const offline = error && !error.code && !error.status;
  const go = (e) => {
    e.preventDefault();
    const c = code.trim().toLowerCase();
    if (!c) return;
    localStorage.setItem('sms_school', c);
    location.href = '/?school=' + encodeURIComponent(c);
  };
  const retry = () => { clearSchool(); location.href = '/'; };
  return (
    <div className="auth-wrap" style={{ gridTemplateColumns: '1fr' }}>
      <div className="auth-form">
        <div style={{ width: '100%', maxWidth: 420, textAlign: 'center' }}>
          <div className="brand-logo" style={{ margin: '0 auto 18px', width: 54, height: 54 }}><GraduationCap size={28} /></div>
          {blocked ? (
            <>
              <ShieldAlert size={40} color="var(--danger)" />
              <h2>{error.code === 'SCHOOL_SUSPENDED' ? 'School account suspended' : 'Subscription expired'}</h2>
              <p className="muted">{error.message}</p>
              <button className="btn" onClick={retry}>Choose another school</button>
            </>
          ) : offline ? (
            <>
              <ServerCrash size={40} color="var(--danger)" />
              <h2>Cannot reach the server</h2>
              <p className="muted">Make sure the backend is running (start.bat) and refresh this page.</p>
              <button className="btn btn-primary" onClick={() => location.reload()}>Retry</button>
            </>
          ) : (
            <>
              <h2 style={{ fontSize: 28 }}>Welcome 👋</h2>
              <p className="muted">Enter your school code to continue.{error?.code === 'SCHOOL_NOT_FOUND' && <><br /><span style={{ color: 'var(--danger)' }}>{error.message}</span></>}</p>
              <form onSubmit={go} className="grid" style={{ gap: 14, marginTop: 20, textAlign: 'left' }}>
                <div className="field">
                  <label>School code</label>
                  <input className="input" style={{ height: 46 }} autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. dps" />
                  <div className="field-hint">Your school gives you this code (it is also the first part of your school web address).</div>
                </div>
                <button className="btn btn-primary btn-lg">Continue <ArrowRight size={16} /></button>
              </form>
            </>
          )}
          <div className="divider" style={{ margin: '28px 0 12px' }} />
          <a className="small muted" href="/super/login">Platform owner? Super Admin login</a>
        </div>
      </div>
    </div>
  );
}
