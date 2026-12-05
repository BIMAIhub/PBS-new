import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, BookOpen, GraduationCap, Layers, ShieldCheck } from 'lucide-react';
import { PortalBrand } from '../components/student-dashboard/PortalUI';
import { DialogForm, FormError, Input, PasswordInput, value } from './ui';
import { api, messageFrom, send } from './api';
import type { Account, EnrollmentStatus, Role } from './types';
import { useBranding } from './Branding';
import './roles-tickets.css';

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87z"/>
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3c-1.08.72-2.45 1.15-4.05 1.15-3.12 0-5.77-2.11-6.72-4.96H1.29v3.09A12 12 0 0 0 12 24z"/>
      <path fill="#FBBC05" d="M5.28 14.28A7.21 7.21 0 0 1 4.9 12c0-.79.14-1.56.38-2.28V6.63H1.29a12 12 0 0 0 0 10.74l3.99-3.09z"/>
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.63l3.99 3.09c.95-2.85 3.6-4.97 6.72-4.97z"/>
    </svg>
  );
}

export function SignIn({ onSignedIn }: { onSignedIn: (account: Account) => void }) {
  const { brand } = useBranding();
  const [role, setRole] = useState<Role>('student');
  const [error, setError] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('auth_error') || '';
  });
  const [googleConfigured, setGoogleConfigured] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'lookup' | null>(null);
  const [status, setStatus] = useState<EnrollmentStatus>();
  const student = role === 'student';

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('auth_error')) {
      params.delete('auth_error');
      const clean = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${clean ? `?${clean}` : ''}`);
    }
    api<{ configured: boolean }>('/auth/google/status')
      .then((res) => setGoogleConfigured(res.configured))
      .catch(() => setGoogleConfigured(false));
  }, []);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      const result = await send<{ account: Account }>('/auth/login', {
        identifier: value(form, 'identifier'), password: String(form.get('password') || ''), role, remember: form.has('remember'),
      });
      onSignedIn(result.account);
    } catch (problem) {
      setError(messageFrom(problem));
    } finally {
      setBusy(false);
    }
  }

  return <div className="pbs-login">
    <aside className="pbs-login-art" aria-label={brand.academyName}>
      <div className="pbs-login-art-top">
        <PortalBrand />
        <div className="pbs-login-intro"><p className="pbs-hero-eyebrow"><span />{brand.heroEyebrow}</p>
          <h2 className="pbs-pre-wrap">{brand.heroTitle}</h2><p className="pbs-login-description">{brand.heroDescription}</p>
          <a className="pbs-hero-link" href="/explore"><BookOpen size={18} />Explore BIM courses</a>
          <div className="pbs-login-features"><div><Layers /><span>Learn by doing<small>Lessons & project practice</small></span></div><div><GraduationCap /><span>Show your progress<small>Portfolio & course credentials</small></span></div></div>
        </div>
      </div>
      <div className="pbs-login-art-caption"><span>Structure / Services / Coordination</span><span>{brand.shortName} learning portal</span></div>
    </aside>
    <main className="pbs-login-pane">
      <div className="pbs-login-pane-top">
        <button className="pbs-text-button" type="button" onClick={() => { setStatus(undefined); setDialog('lookup'); }}>
          Check enrollment <ArrowUpRight />
        </button>
      </div>
      <div className="pbs-login-content">
        <div className="pbs-login-heading">
          <h1>{student ? 'Student sign-in' : 'Admin sign-in'}</h1>
          <p>{student ? 'Access your courses, live sessions, support tickets and BIM projects.' : 'Sign in with your assigned Admin, Instructor, or Coordinator email — your workspace opens automatically.'}</p>
        </div>
        <div className="pbs-role-control" role="group" aria-label="Account type">
          <button type="button" disabled={busy} aria-pressed={student} onClick={() => { setRole('student'); setError(''); }}><GraduationCap /> Student</button>
          <button type="button" disabled={busy} aria-pressed={!student} onClick={() => { setRole('admin'); setError(''); }}><ShieldCheck /> Admin</button>
        </div>
        <form key={role} className="pbs-login-form" onSubmit={signIn}>
          <FormError error={error} />
          <Input label={student ? 'Email, roll number or student ID' : 'Admin / Staff email'} name="identifier"
            type={student ? 'text' : 'email'} autoComplete="username" autoCapitalize="none" required />
          <PasswordInput label="Password" name="password" autoComplete="current-password" required />
          <label className="pbs-check"><input type="checkbox" name="remember" /> Keep me signed in</label>
          <button className="pbs-button pbs-button-primary pbs-login-submit" type="submit" disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in'} <ArrowRight />
          </button>
        </form>
        <div className="pbs-google-divider">or</div>
        <a
          className="pbs-google-btn"
          href={`/api/auth/google/start?role=${role}`}
          onClick={(e) => {
            if (googleConfigured === false) {
              e.preventDefault();
              setError('Google sign-in needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET added in Vercel Environment Variables (redirect URI: /api/auth/google/callback).');
            }
          }}
        >
          <GoogleMark />
          <span>Continue with Google ({student ? 'Student' : 'Admin / Staff'})</span>
        </a>
        <div className="pbs-login-admissions"><span>New to {brand.shortName}?</span>
          <a className="pbs-text-button" href="/explore">Explore courses</a>
        </div>
      </div>
      <footer className="pbs-login-footer"><span>{brand.academyName}</span>
        <a href="/app">Get the PBS app</a>
        <a href={`mailto:${brand.supportEmail}`}>Contact support <ArrowUpRight /></a>
      </footer>
    </main>
    {dialog === 'lookup' && <DialogForm title="Check enrollment" submit="Check status" onClose={() => setDialog(null)}
      detail="Use the application code from your student workspace."
      onSubmit={async form => {
        setStatus(undefined);
        const result = await send<{ status: EnrollmentStatus }>('/enrollments/lookup', { email: value(form, 'email'), code: value(form, 'code') });
        setStatus(result.status);
      }}>
      <Input label="Application email" type="email" name="email" required />
      <Input label="Application code" name="code" maxLength={64} required />
      {status && <p className="pbs-form-status" role="status">{status === 'approved' ? 'Enrollment approved. Sign in to open your course.' :
        status === 'pending' ? 'Your application is awaiting review.' : 'This application was declined. Contact PBS for details.'}</p>}
    </DialogForm>}
  </div>;
}
