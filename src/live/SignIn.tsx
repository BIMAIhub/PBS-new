import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, GraduationCap, KeyRound, Layers, Mail, RefreshCw, ShieldCheck } from 'lucide-react';
import { PortalBrand } from '../components/student-dashboard/PortalUI';
import { Button, DialogForm, FormError, Input, PasswordInput, value } from './ui';
import { api, messageFrom, send } from './api';
import type { Account, EnrollmentStatus, Role } from './types';
import { useBranding } from './Branding';
import './roles-tickets.css';

interface OtpChallenge {
  challengeId: string;
  maskedEmail: string;
  expiresInMinutes: number;
  purpose: '2fa' | 'otp_login';
}

export function SignIn({ onSignedIn }: { onSignedIn: (account: Account, signedInTab?: Role) => void }) {
  const { brand } = useBranding();
  const [role, setRole] = useState<Role>('student');
  const [authMode, setAuthMode] = useState<'password' | 'otp'>('password');
  const [useTwoFactor, setUseTwoFactor] = useState(false);
  const [challenge, setChallenge] = useState<OtpChallenge | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [twoFaStatus, setTwoFaStatus] = useState<{ otpAvailable: boolean; requireAdmin2fa: boolean; requireStudent2fa: boolean } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'lookup' | null>(null);
  const [status, setStatus] = useState<EnrollmentStatus>();
  const student = role === 'student';
  const mandatory2fa = Boolean(student ? twoFaStatus?.requireStudent2fa : twoFaStatus?.requireAdmin2fa);
  const willUseOtp = mandatory2fa || useTwoFactor;

  useEffect(() => {
    api<{ otpAvailable: boolean; requireAdmin2fa: boolean; requireStudent2fa: boolean }>('/auth/2fa-status')
      .then(setTwoFaStatus)
      .catch(() => setTwoFaStatus({ otpAvailable: false, requireAdmin2fa: false, requireStudent2fa: false }));
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  function switchRole(next: Role) {
    setRole(next);
    setUseTwoFactor(next === 'admin');
    setChallenge(null);
    setOtpCode('');
    setError('');
    setNotice('');
  }

  function switchMode(next: 'password' | 'otp') {
    setAuthMode(next);
    setChallenge(null);
    setOtpCode('');
    setError('');
    setNotice('');
  }

  async function signInPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    const form = new FormData(event.currentTarget);
    try {
      const result = await send<{ account?: Account; twoFactorRequired?: boolean; challengeId?: string; maskedEmail?: string; expiresInMinutes?: number }>('/auth/login', {
        identifier: value(form, 'identifier'),
        password: String(form.get('password') || ''),
        role,
        remember: form.has('remember'),
        useTwoFactor: willUseOtp,
      });
      if (result.twoFactorRequired && result.challengeId && result.maskedEmail) {
        setChallenge({
          challengeId: result.challengeId,
          maskedEmail: result.maskedEmail,
          expiresInMinutes: result.expiresInMinutes || 10,
          purpose: '2fa',
        });
        setOtpCode('');
        setCooldown(30);
        setNotice(`2-Factor OTP sent to ${result.maskedEmail}. Enter the 6-digit code below.`);
      } else if (result.account) {
        onSignedIn(result.account, role);
      }
    } catch (problem) {
      setError(messageFrom(problem));
    } finally {
      setBusy(false);
    }
  }

  async function requestEmailOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    const form = new FormData(event.currentTarget);
    try {
      const result = await send<{ challengeId: string; maskedEmail: string; expiresInMinutes: number }>('/auth/otp/request', {
        identifier: value(form, 'identifier'),
        role,
        remember: form.has('remember'),
      });
      setChallenge({
        challengeId: result.challengeId,
        maskedEmail: result.maskedEmail,
        expiresInMinutes: result.expiresInMinutes || 10,
        purpose: 'otp_login',
      });
      setOtpCode('');
      setCooldown(30);
      setNotice(`6-digit OTP sent to ${result.maskedEmail}. Check your inbox (or spam folder).`);
    } catch (problem) {
      setError(messageFrom(problem));
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !challenge) return;
    setBusy(true);
    setError('');
    try {
      const result = await send<{ account: Account }>('/auth/otp/verify', {
        challengeId: challenge.challengeId,
        code: otpCode.trim(),
      });
      onSignedIn(result.account, role);
    } catch (problem) {
      setError(messageFrom(problem));
    } finally {
      setBusy(false);
    }
  }

  async function resendOtp() {
    if (busy || !challenge || cooldown > 0) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await send<{ challengeId: string; maskedEmail: string; expiresInMinutes: number }>('/auth/otp/resend', {
        challengeId: challenge.challengeId,
      });
      setChallenge((prev) => prev ? { ...prev, challengeId: result.challengeId, maskedEmail: result.maskedEmail } : null);
      setOtpCode('');
      setCooldown(30);
      setNotice(`A fresh 6-digit OTP has been sent to ${result.maskedEmail}.`);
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
          <button type="button" disabled={busy} aria-pressed={student} onClick={() => switchRole('student')}><GraduationCap /> Student</button>
          <button type="button" disabled={busy} aria-pressed={!student} onClick={() => switchRole('admin')}><ShieldCheck /> Admin</button>
        </div>

        {challenge ? (
          <form className="pbs-login-form" onSubmit={verifyOtp}>
            <FormError error={error} />
            {notice && <p className="pbs-form-status" role="status">{notice}</p>}
            <p className="pbs-muted" style={{ margin: 0 }}>
              {challenge.purpose === '2fa' ? '2-Factor Verification' : 'Email OTP Sign-In'} · Code sent to <strong>{challenge.maskedEmail}</strong> (valid for {challenge.expiresInMinutes} minutes).
            </p>
            <Input
              label="Enter 6-digit Email OTP"
              name="otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              pattern="[0-9]{6}"
              placeholder="123456"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              required
            />
            <button className="pbs-button pbs-button-primary pbs-login-submit" type="submit" disabled={busy || otpCode.length !== 6}>
              {busy ? 'Verifying OTP…' : 'Verify OTP & Sign in'} <ArrowRight />
            </button>
            <div className="pbs-actions" style={{ justifyContent: 'space-between' }}>
              <Button quiet disabled={busy} onClick={() => { setChallenge(null); setOtpCode(''); setError(''); setNotice(''); }}>
                <ArrowLeft size={15} /> Back
              </Button>
              <Button quiet disabled={busy || cooldown > 0} onClick={() => void resendOtp()}>
                <RefreshCw size={15} /> {cooldown > 0 ? `Resend OTP (${cooldown}s)` : 'Resend OTP'}
              </Button>
            </div>
          </form>
        ) : authMode === 'password' ? (
          <>
            <form key={`pw-${role}`} className="pbs-login-form" onSubmit={signInPassword}>
              <FormError error={error} />
              {notice && <p className="pbs-form-status" role="status">{notice}</p>}
              <Input label={student ? 'Email, roll number or student ID' : 'Admin / Staff email'} name="identifier"
                type={student ? 'text' : 'email'} autoComplete="username" autoCapitalize="none" required />
              <PasswordInput label="Password" name="password" autoComplete="current-password" required />
              <label className="pbs-check"><input type="checkbox" name="remember" /> Keep me signed in</label>
              {mandatory2fa ? (
                <p className="pbs-muted pbs-small" style={{ margin: 0 }}>
                  <ShieldCheck size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                  2-Factor Auth is enabled — a 6-digit OTP will be emailed after password check.
                </p>
              ) : (
                <label className="pbs-check">
                  <input
                    type="checkbox"
                    name="useTwoFactor"
                    checked={useTwoFactor}
                    onChange={(e) => setUseTwoFactor(e.target.checked)}
                  /> Verify with Email OTP (2-Factor Auth)
                </label>
              )}
              <button className="pbs-button pbs-button-primary pbs-login-submit" type="submit" disabled={busy}>
                {busy ? 'Signing in…' : willUseOtp ? 'Continue to Email OTP' : 'Sign in'} <ArrowRight />
              </button>
            </form>
            <div className="pbs-google-divider">or</div>
            <button type="button" className="pbs-google-btn" disabled={busy} onClick={() => switchMode('otp')}>
              <Mail size={18} color="#176BB7" />
              <span>{student ? 'Sign in with Email OTP (Student)' : 'Sign in with Email OTP (Admin / Staff)'}</span>
            </button>
          </>
        ) : (
          <>
            <form key={`otp-${role}`} className="pbs-login-form" onSubmit={requestEmailOtp}>
              <FormError error={error} />
              {notice && <p className="pbs-form-status" role="status">{notice}</p>}
              <p className="pbs-muted pbs-small" style={{ margin: 0 }}>
                {student
                  ? 'Enter your registered student email or ID to receive a 6-digit login OTP.'
                  : 'Enter your registered Admin, Instructor, or Coordinator email to receive a 6-digit login OTP.'}
              </p>
              <Input label={student ? 'Registered email, roll number or student ID' : 'Registered Admin / Staff email'} name="identifier"
                type={student ? 'text' : 'email'} autoComplete="username" autoCapitalize="none" required />
              <label className="pbs-check"><input type="checkbox" name="remember" /> Keep me signed in</label>
              <button className="pbs-button pbs-button-primary pbs-login-submit" type="submit" disabled={busy}>
                {busy ? 'Sending OTP…' : 'Send 6-digit OTP to Email'} <Mail size={16} />
              </button>
            </form>
            <div className="pbs-google-divider">or</div>
            <button type="button" className="pbs-google-btn" disabled={busy} onClick={() => switchMode('password')}>
              <KeyRound size={17} color="#176BB7" />
              <span>Sign in with Password</span>
            </button>
          </>
        )}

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
