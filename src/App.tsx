import { lazy, Suspense, useEffect, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import { PortalBrand } from './components/student-dashboard/PortalUI';
import { PasswordForm } from './live/AccountForms';
import { api, messageFrom, send } from './live/api';
import { SignIn } from './live/SignIn';
import type { Account, Role } from './live/types';
import { Button, FormError } from './live/ui';
import { PublicCertificate } from './live/Certificates';
import { clearPhoneNotifications, PublicMobileApp } from './live/MobileApp';
import { AlwaysOnNotificationKeeper } from './live/Helpdesk';

const PublicExplore = lazy(() => import('./live/Explore').then(module => ({ default: module.PublicExplore })));
const PublicPortfolio = lazy(() => import('./live/PublicPortfolio').then(module => ({ default: module.PublicPortfolioPage })));
const PublicStudentFeedbackPage = lazy(() => import('./live/PastFeedback').then(module => ({ default: module.PublicStudentFeedbackPage })));
const AdminWorkspace = lazy(() => import('./live/AdminWorkspace').then(module => ({ default: module.AdminWorkspace })));
const InstructorWorkspace = lazy(() => import('./live/InstructorWorkspace').then(module => ({ default: module.InstructorWorkspace })));
const CoordinatorWorkspace = lazy(() => import('./live/CoordinatorWorkspace').then(module => ({ default: module.CoordinatorWorkspace })));
const StudentWorkspace = lazy(() => import('./live/StudentWorkspace').then(module => ({ default: module.StudentWorkspace })));

type PortalRole = 'admin' | 'instructor' | 'coordinator' | 'student';
type SessionAccount = Account & { roles?: PortalRole[] };

const WORKSPACE_LABELS: Record<PortalRole, string> = {
  admin: 'Admin Workspace',
  instructor: 'Instructor Workspace',
  coordinator: 'Coordinator Workspace',
  student: 'Student Workspace',
};

function resolveRoles(account: SessionAccount): PortalRole[] {
  if (account.roles?.length) return account.roles;
  if (account.role === 'student') return ['student'];
  return [account.staffRole || 'admin'];
}

function initialRoleFor(account: SessionAccount, preferredTab?: Role): PortalRole {
  const roles = resolveRoles(account);
  if (preferredTab === 'student' && roles.includes('student')) return 'student';
  if (preferredTab === 'admin') {
    const staff = roles.find((r) => r !== 'student');
    if (staff) return staff;
  }
  try {
    const saved = sessionStorage.getItem('pbs_active_workspace') as PortalRole | null;
    if (saved && roles.includes(saved)) return saved;
  } catch { /* ignore */ }
  return roles[0] || 'student';
}

function portfolioId() {
  const { pathname, search, hash } = window.location;
  const id = pathname.startsWith('/portfolio/') ? pathname.slice('/portfolio/'.length) :
    new URLSearchParams(search).get('portfolio') || (hash.startsWith('#/portfolio/') ? hash.slice('#/portfolio/'.length) : '');
  try { return id ? decodeURIComponent(id) : ''; } catch { return ''; }
}

function Portal() {
  const [account, setAccount] = useState<SessionAccount | null>();
  const [activeRole, setActiveRole] = useState<PortalRole>('student');
  const [error, setError] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    api<{ account: SessionAccount | null }>('/session', { signal: controller.signal })
      .then(result => {
        setAccount(result.account);
        if (result.account) setActiveRole(initialRoleFor(result.account));
      })
      .catch(problem => { if (!controller.signal.aborted) { setError(messageFrom(problem)); setAccount(null); } });
    return () => controller.abort();
  }, []);

  function selectWorkspace(next: PortalRole) {
    setActiveRole(next);
    try { sessionStorage.setItem('pbs_active_workspace', next); } catch { /* ignore */ }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  async function signOut() {
    try {
      await send('/auth/logout');
      await clearPhoneNotifications();
      try { sessionStorage.removeItem('pbs_active_workspace'); } catch { /* ignore */ }
      setError('');
      setAccount(null);
      setPasswordOpen(true);
    } catch (problem) {
      setError(messageFrom(problem));
    }
  }

  if (account === undefined) return <p className="pbs-route-loading" role="status">Opening PBS…</p>;
  if (!account) {
    return (
      <>
        {error && <div className="pbs-site-error"><FormError error={error} /></div>}
        <SignIn onSignedIn={(updated, tab) => {
          setError('');
          const nextAccount = updated as SessionAccount;
          setAccount(nextAccount);
          const nextRole = initialRoleFor(nextAccount, tab);
          setActiveRole(nextRole);
          try { sessionStorage.setItem('pbs_active_workspace', nextRole); } catch { /* ignore */ }
        }} />
      </>
    );
  }
  if (account.mustChangePassword) return <main className="pbs-public-paper">
    <PortalBrand />
    <h1>Set your password</h1>
    <p className="pbs-muted">Your account is ready. Choose a new password to open your workspace.</p>
    <div className="pbs-actions"><Button onClick={() => setPasswordOpen(true)}>Set password</Button><Button quiet onClick={() => void signOut()}>Sign out</Button></div>
    <FormError error={error} />
    {passwordOpen && <PasswordForm account={account} onClose={() => setPasswordOpen(false)} onSaved={setAccount} />}
  </main>;

  const roles = resolveRoles(account);
  const currentRole: PortalRole = roles.includes(activeRole) ? activeRole : roles[0];

  function renderWorkspace() {
    if (!account) return null;
    if (currentRole === 'student') {
      return <StudentWorkspace account={account} onAccount={setAccount} onSignOut={() => void signOut()} />;
    }
    if (currentRole === 'instructor') {
      return <InstructorWorkspace account={account} onAccount={setAccount} onSignOut={() => void signOut()} />;
    }
    if (currentRole === 'coordinator') {
      return <CoordinatorWorkspace account={account} onAccount={setAccount} onSignOut={() => void signOut()} />;
    }
    return <AdminWorkspace account={account} onAccount={setAccount} onSignOut={() => void signOut()} />;
  }

  return <>
    <AlwaysOnNotificationKeeper />
    {roles.length > 1 && (
      <div className="pbs-role-switcher-bar" role="region" aria-label="Switch workspace">
        <span className="pbs-role-switcher-label">Switch workspace:</span>
        <div className="pbs-role-switcher-buttons">
          {roles.map((r) => (
            <button
              key={r}
              type="button"
              className="pbs-role-switcher-btn"
              aria-pressed={currentRole === r}
              onClick={() => selectWorkspace(r)}
            >
              {WORKSPACE_LABELS[r]}
            </button>
          ))}
        </div>
      </div>
    )}
    {error && <div className="pbs-site-error"><FormError error={error} /></div>}
    <Suspense fallback={<p className="pbs-route-loading" role="status">Loading workspace…</p>}>
      {renderWorkspace()}
    </Suspense>
  </>;
}

export default function App() {
  const cleanPath = window.location.pathname.replace(/\/$/, '');
  if (cleanPath === '/app') return <><PublicMobileApp /><Analytics /></>;
  if (cleanPath === '/feedback' || cleanPath === '/share-feedback') {
    return <><Suspense fallback={<p className="pbs-route-loading" role="status">Opening feedback form…</p>}><PublicStudentFeedbackPage /></Suspense><Analytics /></>;
  }
  const courseId = window.location.pathname.match(/^\/courses\/([\w-]+)\/?$/)?.[1];
  if (courseId || cleanPath === '/explore') return <><Suspense fallback={<p className="pbs-route-loading" role="status">Opening courses…</p>}><PublicExplore courseId={courseId} /></Suspense><Analytics /></>;
  const certificateToken = window.location.pathname.match(/^\/verify\/certificate\/([\w-]+)$/)?.[1];
  if (certificateToken) return <><PublicCertificate token={certificateToken} /><Analytics /></>;
  const id = portfolioId();
  return id ? <><Suspense fallback={<p className="pbs-route-loading" role="status">Opening portfolio…</p>}><PublicPortfolio id={id} /></Suspense><Analytics /></> : <><Portal /><Analytics /></>;
}
