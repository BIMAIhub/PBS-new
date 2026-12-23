import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { PortalBrand } from './components/student-dashboard/PortalUI';
import { PasswordForm } from './live/AccountForms';
import { api, messageFrom, send } from './live/api';
import { SignIn } from './live/SignIn';
import type { Account, Role } from './live/types';
import { Button, FormError } from './live/ui';
import { PublicCertificate } from './live/Certificates';
import { clearPhoneNotifications, PublicMobileApp } from './live/MobileApp';
import { AlwaysOnNotificationKeeper } from './live/Helpdesk';
import { MaintenanceScreen, type MaintenanceStatus } from './live/MaintenanceScreen';
import { MaintenanceProvider } from './live/MaintenanceAdmin';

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

function Portal({
  maintenance,
  onMaintenanceUpdated,
}: {
  maintenance: MaintenanceStatus | null;
  onMaintenanceUpdated: (next: MaintenanceStatus) => void;
}) {
  const [account, setAccount] = useState<SessionAccount | null>();
  const [activeRole, setActiveRole] = useState<PortalRole>('student');
  const [error, setError] = useState('');
  const [passwordOpen, setPasswordOpen] = useState(true);
  const [adminLoginOpen, setAdminLoginOpen] = useState(false);
  const [previewMaintenance, setPreviewMaintenance] = useState(false);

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
      setPreviewMaintenance(false);
    } catch (problem) {
      setError(messageFrom(problem));
    }
  }

  if (account === undefined) return <p className="pbs-route-loading" role="status">Opening PBS…</p>;

  const isMaintenanceActive = Boolean(maintenance?.enabled);

  if (!account) {
    if (isMaintenanceActive && maintenance && !adminLoginOpen) {
      return (
        <MaintenanceScreen
          status={maintenance}
          onAdminLogin={() => setAdminLoginOpen(true)}
          onLiveAgain={onMaintenanceUpdated}
        />
      );
    }
    return (
      <>
        {isMaintenanceActive && (
          <div className="pbs-maint-admin-signin-bar" role="region" aria-label="Maintenance mode administrator sign-in">
            <span>Maintenance Mode is currently active — sign in with your Administrator account to manage or complete maintenance.</span>
            <button type="button" className="pbs-maint-bar-btn" onClick={() => setAdminLoginOpen(false)}>
              Back to Maintenance Screen
            </button>
          </div>
        )}
        {error && <div className="pbs-site-error"><FormError error={error} /></div>}
        <SignIn onSignedIn={(updated, tab) => {
          setError('');
          const nextAccount = updated as SessionAccount;
          setAccount(nextAccount);
          setAdminLoginOpen(false);
          const nextRole = initialRoleFor(nextAccount, tab);
          setActiveRole(nextRole);
          try { sessionStorage.setItem('pbs_active_workspace', nextRole); } catch { /* ignore */ }
        }} />
      </>
    );
  }

  const roles = resolveRoles(account);
  const isFullAdmin = roles.includes('admin');

  if (isMaintenanceActive && maintenance && !isFullAdmin) {
    return (
      <MaintenanceScreen
        status={maintenance}
        signedInNonAdmin
        onSignOut={() => void signOut()}
        onLiveAgain={onMaintenanceUpdated}
      />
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

  const showingPreview = Boolean(isFullAdmin && previewMaintenance && maintenance);

  return (
    <MaintenanceProvider
      value={{
        maintenance,
        onUpdated: onMaintenanceUpdated,
        onPreview: () => setPreviewMaintenance(true),
        isFullAdmin,
      }}
    >
      <div style={showingPreview ? { display: 'none' } : undefined}>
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
      </div>

      {showingPreview && maintenance && (
        <div className="pbs-maint-preview-overlay">
          <MaintenanceScreen
            status={maintenance}
            preview
            onExitPreview={() => setPreviewMaintenance(false)}
          />
        </div>
      )}
    </MaintenanceProvider>
  );
}

export default function App() {
  const [maintenance, setMaintenance] = useState<MaintenanceStatus | null>(null);

  const fetchMaintenance = useCallback(async (signal?: AbortSignal) => {
    try {
      const status = await api<MaintenanceStatus>('/maintenance/status', signal ? { signal } : undefined);
      setMaintenance(status);
    } catch {
      /* keep portal accessible if status check fails */
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchMaintenance(controller.signal);
    const poll = () => {
      if (document.visibilityState === 'visible') void fetchMaintenance();
    };
    const timer = window.setInterval(poll, 45_000);
    window.addEventListener('focus', poll);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
    };
  }, [fetchMaintenance]);

  const cleanPath = window.location.pathname.replace(/\/$/, '');
  const certificateToken = window.location.pathname.match(/^\/verify\/certificate\/([\w-]+)$/)?.[1];
  if (certificateToken) return <PublicCertificate token={certificateToken} />;

  // Show animated maintenance page on public routes too (unless visitor is a signed-in Admin)
  if (maintenance?.enabled && !maintenance.isAdmin && (cleanPath === '/app' || cleanPath === '/feedback' || cleanPath === '/share-feedback' || cleanPath === '/explore' || /^\/courses\/[\w-]+\/?$/.test(window.location.pathname) || Boolean(portfolioId()))) {
    return (
      <MaintenanceScreen
        status={maintenance}
        onAdminLogin={() => window.location.assign('/')}
        onLiveAgain={setMaintenance}
      />
    );
  }

  if (cleanPath === '/app') return <PublicMobileApp />;
  if (cleanPath === '/feedback' || cleanPath === '/share-feedback') {
    return <Suspense fallback={<p className="pbs-route-loading" role="status">Opening feedback form…</p>}><PublicStudentFeedbackPage /></Suspense>;
  }
  const courseId = window.location.pathname.match(/^\/courses\/([\w-]+)\/?$/)?.[1];
  if (courseId || cleanPath === '/explore') return <Suspense fallback={<p className="pbs-route-loading" role="status">Opening courses…</p>}><PublicExplore courseId={courseId} /></Suspense>;
  const id = portfolioId();
  return id ? <Suspense fallback={<p className="pbs-route-loading" role="status">Opening portfolio…</p>}><PublicPortfolio id={id} /></Suspense> : <Portal maintenance={maintenance} onMaintenanceUpdated={setMaintenance} />;
}
