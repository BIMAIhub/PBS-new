import { useEffect, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Clock,
  Mail,
  Play,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { PortalDialog } from '../components/student-dashboard/PortalUI';
import { api, messageFrom, send } from './api';
import type { MaintenanceStatus } from './MaintenanceScreen';
import { Button, dateTimeLabel, Field, FormError, Input, Status } from './ui';
import './maintenance.css';

interface AdminMaintenanceData {
  maintenance: MaintenanceStatus & {
    liveSubject: string;
    liveMessage: string;
    updatedBy?: string;
    lastNotification?: {
      sentAt: string;
      sent: number;
      failed: number;
      total: number;
      audience: 'all_students' | 'enrolled';
      provider: string;
      senderEmail: string;
    } | null;
  };
  counts: {
    allStudents: number;
    enrolledStudents: number;
  };
  mailReady: boolean;
  sender: { email: string; name: string; provider: string } | null;
}

interface DeliveryResult {
  total: number;
  attempted: number;
  sent: number;
  failed: number;
  remaining: number;
  nextOffset: number;
  provider: string;
  senderEmail: string;
  error: string;
}

const DURATION_PRESETS = [
  { label: '15 min', minutes: 15 },
  { label: '30 min', minutes: 30 },
  { label: '45 min', minutes: 45 },
  { label: '1 hour', minutes: 60 },
  { label: '2 hours', minutes: 120 },
  { label: '4 hours', minutes: 240 },
];

const MESSAGE_TEMPLATES = [
  {
    label: 'Speed & Video Upgrade',
    title: 'Upgrading PBS Video Streaming & Speed',
    message:
      'We are upgrading our servers and video streaming engine to deliver smoother Revit & Navisworks lessons. Your watch progress, assignments, and certificates remain 100% safe.',
  },
  {
    label: 'New Courses & Features',
    title: 'Deploying New PBS Courses & Portal Features',
    message:
      'We are rolling out exciting new course resources, portal enhancements, and student tools. We will be back shortly — enjoy the BIM Tower mini-game while we finish up!',
  },
  {
    label: 'Security & Database Check',
    title: 'Scheduled Security & Performance Maintenance',
    message:
      'We are running routine security updates and database optimizations to keep the Pragmatic BIM Solution portal fast and reliable. Thank you for your patience!',
  },
];

function toLocalDateTimeInput(iso: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const date = new Date(ts);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function providerDisplay(provider: string): string {
  if (provider === 'gmail') return 'Google Gmail SMTP';
  if (provider === 'titan') return 'Titan SMTP';
  if (provider === 'microsoft') return 'Microsoft 365';
  return provider || 'Connected mailbox';
}

export function MaintenanceAdminBar({
  maintenance,
  onUpdated,
  onPreview,
}: {
  maintenance: MaintenanceStatus;
  onUpdated: (next: MaintenanceStatus) => void;
  onPreview: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!maintenance.enabled) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [maintenance.enabled]);

  const remainingMin = maintenance.enabled && maintenance.expectedEndAt
    ? Math.max(0, Math.ceil((Date.parse(maintenance.expectedEndAt) - nowMs) / 60_000))
    : 0;

  return (
    <>
      <div
        className={`pbs-maint-admin-bar ${maintenance.enabled ? 'is-active' : ''}`}
        role="region"
        aria-label="Portal maintenance mode controls"
      >
        <div className="pbs-maint-admin-bar-left">
          <span className="pbs-maint-live-dot" aria-hidden="true" />
          {maintenance.enabled ? (
            <span>
              <strong>MAINTENANCE MODE IS ON</strong> · Students see the animated upgrade screen &amp; game
              {remainingMin > 0 ? ` (~${remainingMin} min remaining)` : ' (ready to complete)'}
            </span>
          ) : (
            <span>
              <strong>Portal Status:</strong> Website Live · Maintenance Mode OFF
            </span>
          )}
        </div>

        <div className="pbs-maint-admin-bar-actions">
          <button type="button" className="pbs-maint-bar-btn" onClick={onPreview}>
            <Play size={13} /> Preview Student Page &amp; Game
          </button>
          <button
            type="button"
            className={`pbs-maint-bar-btn ${maintenance.enabled ? 'is-primary' : ''}`}
            onClick={() => setOpen(true)}
          >
            {maintenance.enabled ? (
              <>
                <CheckCircle2 size={14} /> Complete Maintenance &amp; Email Students
              </>
            ) : (
              <>
                <Settings size={13} /> Maintenance Mode
              </>
            )}
          </button>
        </div>
      </div>

      {open && (
        <MaintenanceControlDialog
          initialStatus={maintenance}
          onClose={() => setOpen(false)}
          onUpdated={onUpdated}
          onPreview={() => {
            setOpen(false);
            onPreview();
          }}
        />
      )}
    </>
  );
}

function MaintenanceControlDialog({
  initialStatus,
  onClose,
  onUpdated,
  onPreview,
}: {
  initialStatus: MaintenanceStatus;
  onClose: () => void;
  onUpdated: (next: MaintenanceStatus) => void;
  onPreview: () => void;
}) {
  const [adminData, setAdminData] = useState<AdminMaintenanceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState(initialStatus.title);
  const [message, setMessage] = useState(initialStatus.message);
  const [durationMinutes, setDurationMinutes] = useState(initialStatus.durationMinutes || 30);
  const [customEta, setCustomEta] = useState(toLocalDateTimeInput(initialStatus.expectedEndAt));
  const [useCustomEta, setUseCustomEta] = useState(false);

  const [audience, setAudience] = useState<'all_students' | 'enrolled'>('all_students');
  const [liveSubject, setLiveSubject] = useState("We're Live! Pragmatic BIM Solution Portal is Back Online");
  const [liveMessage, setLiveMessage] = useState(
    'Great news! Our scheduled maintenance and upgrades are now complete, and the Pragmatic BIM Solution portal is live again. You can sign in right away to continue your BIM courses, watch recorded lessons, and access live sessions.'
  );
  const [sendEmail, setSendEmail] = useState(true);
  const [sendNotification, setSendNotification] = useState(true);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [delivery, setDelivery] = useState<DeliveryResult | null>(null);

  const isEnabled = adminData ? adminData.maintenance.enabled : initialStatus.enabled;

  async function loadAdminState() {
    setLoading(true);
    setError('');
    try {
      const res = await api<AdminMaintenanceData>('/admin/maintenance');
      setAdminData(res);
      setTitle(res.maintenance.title);
      setMessage(res.maintenance.message);
      setDurationMinutes(res.maintenance.durationMinutes || 30);
      setCustomEta(toLocalDateTimeInput(res.maintenance.expectedEndAt));
      setLiveSubject(res.maintenance.liveSubject);
      setLiveMessage(res.maintenance.liveMessage);
      if (!res.mailReady) setSendEmail(false);
    } catch (err) {
      setError(messageFrom(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAdminState();
  }, []);

  async function saveMaintenance(nextEnabled: boolean, resetTimer = false) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const expectedEndAt =
        nextEnabled && useCustomEta && customEta ? new Date(customEta).toISOString() : '';
      const res = await send<{ maintenance: AdminMaintenanceData['maintenance'] }>(
        '/admin/maintenance',
        {
          enabled: nextEnabled,
          title: title.trim(),
          message: message.trim(),
          durationMinutes: Number(durationMinutes) || 30,
          expectedEndAt,
          resetTimer,
          liveSubject: liveSubject.trim(),
          liveMessage: liveMessage.trim(),
        },
        'PUT'
      );
      onUpdated({ ...initialStatus, ...res.maintenance });
      setAdminData((prev) => (prev ? { ...prev, maintenance: res.maintenance } : prev));
      setCustomEta(toLocalDateTimeInput(res.maintenance.expectedEndAt));
      setNotice(
        nextEnabled
          ? 'Maintenance Mode is now ON. Students see the animated maintenance page, countdown timer, custom message, and mini-game while your Admin workspace stays open.'
          : 'Maintenance Mode turned OFF. The website is live for all students.'
      );
    } catch (err) {
      setError(messageFrom(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    await saveMaintenance(true, !isEnabled);
  }

  async function completeAndNotify(offset = 0) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await send<{
        maintenance: AdminMaintenanceData['maintenance'];
        delivery: DeliveryResult;
      }>('/admin/maintenance/complete', {
        sendEmail,
        sendNotification,
        audience,
        subject: liveSubject.trim(),
        liveMessage: liveMessage.trim(),
        offset,
      });
      onUpdated({ ...initialStatus, ...res.maintenance });
      setAdminData((prev) => (prev ? { ...prev, maintenance: res.maintenance } : prev));
      setDelivery(res.delivery);
      if (sendEmail) {
        setNotice(
          res.delivery.remaining > 0
            ? `Website is LIVE! Sent ${res.delivery.sent} emails so far (${res.delivery.remaining} remaining — click "Send Remaining Emails" below).`
            : `Maintenance completed! Website is LIVE and "Website is Live" emails were accepted for ${res.delivery.sent} of ${res.delivery.total} students.`
        );
      } else {
        setNotice('Maintenance completed! Website is now LIVE for all students.');
      }
    } catch (err) {
      setError(messageFrom(err));
      // Refresh status because maintenance mode turns OFF before emailing
      void loadAdminState();
    } finally {
      setBusy(false);
    }
  }

  const targetCount =
    audience === 'enrolled'
      ? adminData?.counts.enrolledStudents ?? 0
      : adminData?.counts.allStudents ?? 0;

  return (
    <PortalDialog
      title="Portal Maintenance Mode & Student Live Alerts"
      className="pbs-dialog-wide"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="pbs-live-stack">
        <div className="pbs-inset" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <strong>Current Portal Status:</strong>{' '}
            <span className="pbs-muted">
              {isEnabled
                ? 'Maintenance Mode is ACTIVE for students & public visitors (Admins stay logged in).'
                : 'Website is Live & open to all students.'}
            </span>
          </div>
          <div className="pbs-actions">
            <Status value={isEnabled ? 'Maintenance ON' : 'Website Live'} />
            <Button quiet disabled={busy} onClick={onPreview}>
              <Play size={14} /> Preview Student Page &amp; Game
            </Button>
          </div>
        </div>

        <FormError error={error} />
        {notice && (
          <p className="pbs-form-status" role="status">
            {notice}
          </p>
        )}

        {loading && !adminData ? (
          <p className="pbs-muted" role="status">
            Loading maintenance settings…
          </p>
        ) : (
          <>
            {/* SECTION 1: ENABLE / CUSTOMIZE MAINTENANCE MODE */}
            <form className="pbs-live-form pbs-inset" onSubmit={(e) => void handleFormSubmit(e)}>
              <div className="pbs-section-top">
                <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Clock size={17} color="#176BB7" />
                  1. Maintenance Mode Settings (Student Screen)
                </h3>
              </div>

              <div>
                <span className="pbs-muted pbs-small" style={{ display: 'block', marginBottom: 6 }}>
                  Quick-fill custom message templates:
                </span>
                <div className="pbs-maint-presets">
                  {MESSAGE_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.label}
                      type="button"
                      className="pbs-maint-preset-btn"
                      onClick={() => {
                        setTitle(tpl.title);
                        setMessage(tpl.message);
                      }}
                    >
                      <Sparkles size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              <Input
                label="Maintenance headline shown to students"
                value={title}
                maxLength={140}
                required
                onChange={(e) => setTitle(e.target.value)}
              />

              <Field
                label="Custom message to students about this maintenance"
                note="Explain what you are improving (e.g., video speed, new Revit modules, portal updates)."
              >
                <textarea
                  rows={3}
                  maxLength={2000}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </Field>

              <div className="pbs-live-stack" style={{ gap: 10 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>
                  How much time will maintenance take?
                </span>
                <div className="pbs-maint-presets">
                  {DURATION_PRESETS.map((preset) => (
                    <button
                      key={preset.minutes}
                      type="button"
                      className={`pbs-maint-preset-btn ${
                        !useCustomEta && durationMinutes === preset.minutes ? 'is-selected' : ''
                      }`}
                      onClick={() => {
                        setUseCustomEta(false);
                        setDurationMinutes(preset.minutes);
                      }}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="pbs-form-grid">
                  <Input
                    label="Duration (minutes)"
                    type="number"
                    min={1}
                    max={10080}
                    value={String(durationMinutes)}
                    onChange={(e) => {
                      setUseCustomEta(false);
                      setDurationMinutes(Math.max(1, Number(e.target.value) || 30));
                    }}
                  />
                  <Input
                    label="Or set exact completion date & time (optional)"
                    type="datetime-local"
                    value={customEta}
                    onChange={(e) => {
                      setCustomEta(e.target.value);
                      setUseCustomEta(Boolean(e.target.value));
                    }}
                  />
                </div>
              </div>

              <div className="pbs-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <div className="pbs-actions">
                  <button
                    type="submit"
                    className="pbs-button pbs-button-primary"
                    disabled={busy}
                  >
                    <ShieldCheck size={16} />
                    {busy
                      ? 'Saving…'
                      : isEnabled
                      ? 'Save Updated Notice & Timer'
                      : 'Turn Maintenance Mode ON'}
                  </button>
                  {isEnabled && (
                    <Button quiet disabled={busy} onClick={() => void saveMaintenance(true, true)}>
                      <Clock size={15} /> Restart Countdown Timer
                    </Button>
                  )}
                </div>
                {isEnabled && (
                  <Button quiet disabled={busy} onClick={() => void saveMaintenance(false)}>
                    Turn OFF (No Email)
                  </Button>
                )}
              </div>
            </form>

            {/* SECTION 2: MAINTENANCE COMPLETED & EMAIL STUDENTS ("OUR WEBSITE IS LIVE NOW") */}
            <section className="pbs-maint-complete-card" aria-label="Maintenance completed notification">
              <div className="pbs-section-top">
                <h3>
                  <CheckCircle2 size={18} color="#4ade80" />
                  2. Maintenance Completed — Notify Students Website is Live
                </h3>
                <Status
                  value={
                    adminData?.mailReady
                      ? `Mail Ready · ${providerDisplay(adminData.sender?.provider || '')}`
                      : 'Connect Mail First'
                  }
                />
              </div>

              <p className="pbs-muted" style={{ margin: 0 }}>
                Turns Maintenance Mode <strong>OFF</strong> immediately and emails your students announcing that the Pragmatic BIM Solution portal is live again.
                {adminData?.sender && (
                  <>
                    {' '}
                    Sending from <strong>{adminData.sender.email}</strong> ({providerDisplay(adminData.sender.provider)}).
                  </>
                )}
              </p>

              <div className="pbs-form-grid">
                <Field label="Student audience">
                  <select
                    value={audience}
                    onChange={(e) => setAudience(e.target.value as 'all_students' | 'enrolled')}
                  >
                    <option value="all_students">
                      All active students ({adminData?.counts.allStudents ?? 0})
                    </option>
                    <option value="enrolled">
                      Approved enrolled students only ({adminData?.counts.enrolledStudents ?? 0})
                    </option>
                  </select>
                </Field>
                <Input
                  label="Email subject"
                  value={liveSubject}
                  maxLength={160}
                  onChange={(e) => setLiveSubject(e.target.value)}
                />
              </div>

              <Field label='Custom "Website is Live Now" message to students'>
                <textarea
                  rows={3}
                  maxLength={2500}
                  value={liveMessage}
                  onChange={(e) => setLiveMessage(e.target.value)}
                />
              </Field>

              <div className="pbs-live-stack" style={{ gap: 8 }}>
                <label className="pbs-check">
                  <input
                    type="checkbox"
                    checked={sendEmail}
                    disabled={!adminData?.mailReady}
                    onChange={(e) => setSendEmail(e.target.checked)}
                  />
                  <span>
                    <Mail size={14} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                    Send &ldquo;Our Website is Live Now&rdquo; email to {targetCount}{' '}
                    {targetCount === 1 ? 'student' : 'students'}
                  </span>
                </label>

                <label className="pbs-check">
                  <input
                    type="checkbox"
                    checked={sendNotification}
                    onChange={(e) => setSendNotification(e.target.checked)}
                  />
                  <span>Also post in-app &ldquo;PBS Portal is Live Now!&rdquo; notification</span>
                </label>
              </div>

              {!adminData?.mailReady && (
                <p className="pbs-muted pbs-small" style={{ margin: 0, color: '#fde68a' }}>
                  Connect a company mailbox in <strong>OneDrive &amp; email</strong> (Gmail, Titan SMTP, or Microsoft 365) to send live emails to students.
                </p>
              )}

              {delivery && (
                <div className="pbs-maint-delivery-box" role="status">
                  <strong>Delivery Summary:</strong> {delivery.sent} accepted · {delivery.failed} failed ·{' '}
                  {delivery.remaining} remaining (out of {delivery.total} students)
                  {delivery.senderEmail ? ` via ${delivery.senderEmail}` : ''}.
                  {delivery.error && <div style={{ marginTop: 4, color: '#fecaca' }}>Last error: {delivery.error}</div>}
                </div>
              )}

              {adminData?.maintenance.lastNotification && !delivery && (
                <p className="pbs-muted pbs-small" style={{ margin: 0 }}>
                  Last &ldquo;Website Live&rdquo; broadcast: {dateTimeLabel(adminData.maintenance.lastNotification.sentAt)} ·{' '}
                  {adminData.maintenance.lastNotification.sent}/{adminData.maintenance.lastNotification.total} accepted via{' '}
                  {adminData.maintenance.lastNotification.senderEmail}
                </p>
              )}

              <div className="pbs-actions" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="pbs-maint-bar-btn is-primary"
                  style={{ padding: '10px 18px', fontSize: 13.5 }}
                  disabled={busy}
                  onClick={() => void completeAndNotify(0)}
                >
                  <Send size={15} />
                  {busy
                    ? 'Completing & Sending…'
                    : isEnabled
                    ? sendEmail
                      ? `Maintenance Completed & Email ${targetCount} Students`
                      : 'Mark Maintenance Completed (Go Live)'
                    : `Send "Website is Live Now" Email to ${targetCount} Students`}
                </button>

                {delivery && delivery.remaining > 0 && (
                  <button
                    type="button"
                    className="pbs-maint-bar-btn"
                    style={{ padding: '10px 16px', fontSize: 13 }}
                    disabled={busy}
                    onClick={() => void completeAndNotify(delivery.nextOffset)}
                  >
                    <Send size={14} /> Send Remaining {delivery.remaining} Emails
                  </button>
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </PortalDialog>
  );
}
