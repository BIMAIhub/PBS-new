import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  BellRing, Bot, CheckCircle2, LifeBuoy, Mail, MessageSquare, Send,
  ShieldCheck, Sparkles, Trash2
} from 'lucide-react';
import { PortalDialog } from '../components/student-dashboard/PortalUI';
import { api, messageFrom, send } from './api';
import { StudentInstructorQA, StudentTickets } from './StudentExtras';
import { Button, Field, FormError, Panel, PasswordInput, Status, useApiResource } from './ui';
import './helpdesk.css';

/* ============================================================================
   1. ALWAYS-ON PBS APPLICATION NOTIFICATIONS (BACKGROUND KEEPER + UI PANEL)
   ============================================================================ */
function base64UrlToBuffer(value: string): ArrayBuffer {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const raw = atob((value + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return buffer;
}

function currentDeviceLabel(): string {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone / iPad PBS App';
  if (/Android/i.test(ua)) return 'Android PBS App';
  if (/Mac/i.test(ua)) return 'Mac Desktop Browser';
  if (/Windows/i.test(ua)) return 'Windows Desktop Browser';
  return 'PBS Web App';
}

async function ensureBrowserPushSubscribed(requestPermission: boolean): Promise<{ ok: boolean; message: string }> {
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return { ok: false, message: 'This browser does not support Web Push notifications. Install PBS on Chrome, Edge, or Safari (Home Screen).' };
  }
  let permission = Notification.permission;
  if (permission === 'default' && requestPermission) {
    permission = await Notification.requestPermission();
  }
  if (permission !== 'granted') {
    return { ok: false, message: 'Allow notifications in your browser / phone settings to keep PBS alerts Always On.' };
  }

  const status = await api<{ ready: boolean; publicKey: string }>('/push/status');
  if (!status.ready || !status.publicKey) {
    return { ok: false, message: 'Push alerts need PBS server encryption key configured by Admin.' };
  }

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: base64UrlToBuffer(status.publicKey),
    });
  }

  await send('/push/subscribe', {
    subscription: sub.toJSON(),
    label: currentDeviceLabel(),
    previews: true,
  });
  return { ok: true, message: 'PBS Application Notifications are now locked Always On for this device.' };
}

export function AlwaysOnNotificationKeeper() {
  useEffect(() => {
    let active = true;
    void api<{ effectiveAlwaysOn: boolean }>('/push/always-on')
      .then(async (res) => {
        if (!active || !res.effectiveAlwaysOn) return;
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          await ensureBrowserPushSubscribed(false).catch(() => {});
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  return null;
}

export function AlwaysOnNotificationsPanel({ admin = false, compact = false }: { admin?: boolean; compact?: boolean }) {
  const { data, error, refresh } = useApiResource<{ globalAlwaysOn: boolean; userAlwaysOn: boolean; effectiveAlwaysOn: boolean }>('/push/always-on');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');

  async function updateAlwaysOn(patch: { globalAlwaysOn?: boolean; userAlwaysOn?: boolean }, activateBrowser = false) {
    setBusy(true); setOpError(''); setNotice('');
    try {
      await send('/push/always-on', patch, 'PUT');
      await refresh();
      if (activateBrowser) {
        const result = await ensureBrowserPushSubscribed(true);
        if (result.ok) setNotice(result.message);
        else setOpError(result.message);
      } else {
        setNotice('PBS Always-On notification preference saved.');
      }
    } catch (e) {
      setOpError(messageFrom(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pbs-always-on-card" aria-label="Always-On PBS Application Notifications">
      <div className="pbs-section-top">
        <h3>
          <BellRing size={18} color="#D4A94D" />
          PBS Application Notifications — Always On
        </h3>
        <Status value={data?.effectiveAlwaysOn ? 'Always On Active' : 'Standard'} />
      </div>
      {!compact && (
        <p>
          Keep real-time push alerts continuously enabled for live classes, Coordinator support tickets, Instructor Q&amp;A replies, fee receipts, and job updates. PBS automatically re-verifies your device subscription every time you open the app.
        </p>
      )}
      <FormError error={error || opError} />
      {notice && <p className="pbs-form-status" role="status" style={{ margin: 0 }}>{notice}</p>}

      {data && (
        <div className="pbs-live-stack" style={{ gap: 10 }}>
          {admin && (
            <label className="pbs-check">
              <input
                type="checkbox"
                disabled={busy}
                checked={data.globalAlwaysOn}
                onChange={(e) => void updateAlwaysOn({ globalAlwaysOn: e.target.checked })}
              />
              <span>
                <strong>Academy-wide Always-On Policy:</strong> Keep PBS application notifications Always On for all Students, Coordinators, Instructors &amp; Admins by default
              </span>
            </label>
          )}
          <label className="pbs-check">
            <input
              type="checkbox"
              disabled={busy}
              checked={data.userAlwaysOn}
              onChange={(e) => void updateAlwaysOn({ userAlwaysOn: e.target.checked }, e.target.checked)}
            />
            <span>Keep PBS application notifications Always On for my account &amp; device</span>
          </label>
          <div className="pbs-actions">
            <Button disabled={busy} onClick={() => void updateAlwaysOn({ userAlwaysOn: true }, true)}>
              <BellRing size={15} /> {busy ? 'Activating…' : 'Activate Always-On Alerts on This Device'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

/* ============================================================================
   2. ADMIN GEMINI API KEY & PBS AI HELPDESK CONFIGURATION
   ============================================================================ */
interface AdminAiConfig {
  configured: boolean;
  source: 'admin' | 'env' | 'none';
  keyPreview: string;
  enabled: boolean;
  model: string;
  customKnowledge: string;
  encryptionReady: boolean;
  allowedModels: string[];
}

const MODEL_LABELS: Record<string, string> = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite (Recommended · Free Tier & Fast)',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen (Free Tier · High Intelligence)',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-3.6-flash': 'Gemini 3.6 Flash (Free Tier)',
  'gemini-4-neon': 'Gemini 4 Neon (Paid Tier · Frontier Fast)',
  'gemini-4-carbon': 'Gemini 4 Carbon (Paid Tier · Strongest Reasoning)',
};

export function AdminHelpdeskAiSettings() {
  const { data, error, refresh } = useApiResource<AdminAiConfig>('/admin/helpdesk/ai-config');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [customKnowledge, setCustomKnowledge] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opError, setOpError] = useState('');
  const [notice, setNotice] = useState('');

  const allowedList = data?.allowedModels?.length
    ? data.allowedModels
    : ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-4-neon', 'gemini-4-carbon'];
  const effectiveModel = model || data?.model || 'gemini-3.5-flash-lite';
  const effectiveEnabled = enabled !== null ? enabled : (data?.enabled ?? true);
  const effectiveKnowledge = customKnowledge !== null ? customKnowledge : (data?.customKnowledge ?? '');

  async function saveConfig(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setOpError(''); setNotice('');
    try {
      const saved = await send<{ model: string }>('/admin/helpdesk/ai-config', {
        apiKey: apiKey.trim(),
        model: effectiveModel,
        enabled: effectiveEnabled,
        customKnowledge: effectiveKnowledge,
      }, 'PUT');
      setApiKey('');
      setModel(saved.model || effectiveModel);
      setNotice(apiKey.trim()
        ? `Gemini API key verified on ${saved.model || effectiveModel}, encrypted & saved! Student PBS AI Helpdesk is now live.`
        : 'PBS AI Helpdesk settings updated.');
      await refresh();
    } catch (err) {
      setOpError(messageFrom(err));
    } finally {
      setBusy(false);
    }
  }

  async function removeKey() {
    if (!window.confirm('Remove the saved Admin Gemini API key? Students will still be able to escalate tickets to Coordinators.')) return;
    setBusy(true); setOpError(''); setNotice('');
    try {
      await send('/admin/helpdesk/ai-config', undefined, 'DELETE');
      setNotice('Saved Gemini API key removed.');
      await refresh();
    } catch (err) {
      setOpError(messageFrom(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="PBS AI Helpdesk (Google Gemini API Key)"
      action={
        <Status
          value={
            data?.configured && data.enabled
              ? 'Gemini AI Active'
              : data?.configured
              ? 'AI Paused'
              : 'Key Not Set'
          }
        />
      }
    >
      <p className="pbs-muted">
        Add your Google Gemini API key (from <strong>aistudio.google.com/apikey</strong>) to automatically power the animated <strong>Student PBS AI Helpdesk</strong>. The AI is strictly trained on <strong>basic Revit, BIM, Navisworks, and common issue resolution</strong> — for anything else or unresolved problems, it automatically reassures the student (<em>“Our PBS Coordinator will connect with you soon.”</em>), opens a support ticket, and emails your Coordinator &amp; the Student on every open/reply/close update.
      </p>

      <FormError error={error || opError} />
      {notice && <p className="pbs-form-status" role="status">{notice}</p>}

      {data && (
        <form className="pbs-live-form" onSubmit={(e) => void saveConfig(e)}>
          {data.configured && (
            <div className="pbs-inset" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <div>
                <strong><Sparkles size={14} style={{ verticalAlign: '-2px', marginRight: 5, color: '#D4A94D' }} />Active Gemini API Key:</strong>{' '}
                <code>{data.keyPreview}</code>{' '}
                <span className="pbs-muted pbs-small">({data.source === 'admin' ? 'Saved encrypted by Admin' : 'Environment variable'})</span>
              </div>
              {data.source === 'admin' && (
                <Button quiet disabled={busy} onClick={() => void removeKey()}>
                  <Trash2 size={14} /> Remove key
                </Button>
              )}
            </div>
          )}

          {!data.encryptionReady && (
            <p className="pbs-form-error">
              Configure <code>PBS_INTEGRATION_KEY</code> in your server environment variables before saving an encrypted Gemini API key.
            </p>
          )}

          <div className="pbs-form-grid">
            <PasswordInput
              label={data.configured ? 'Replace Gemini API Key (leave blank to keep saved key)' : 'Google Gemini API Key'}
              value={apiKey}
              placeholder="AIzaSy..."
              autoComplete="new-password"
              onChange={(e) => setApiKey(e.target.value)}
            />
            <Field label="Gemini Model">
              <select value={effectiveModel} onChange={(e) => setModel(e.target.value)}>
                {allowedList.map((m) => (
                  <option key={m} value={m}>
                    {MODEL_LABELS[m] || m}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <Field
            label="Optional extra PBS Helpdesk instructions / FAQs (appended to Revit, BIM & Navisworks training)"
            note="Add batch timings, Revit version recommended by PBS, or portal help links if desired."
          >
            <textarea
              rows={3}
              maxLength={4000}
              value={effectiveKnowledge}
              placeholder="e.g. PBS recommends Autodesk Revit 2024/2025 Student Version. Live doubt sessions run Sat–Sun 8 PM IST."
              onChange={(e) => setCustomKnowledge(e.target.value)}
            />
          </Field>

          <label className="pbs-check">
            <input
              type="checkbox"
              checked={effectiveEnabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span><ShieldCheck size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} />Enable PBS AI Helpdesk for Students</span>
          </label>

          <div className="pbs-actions">
            <button className="pbs-button pbs-button-primary" type="submit" disabled={busy || (!data.configured && !apiKey.trim())}>
              <Sparkles size={15} /> {busy ? 'Verifying & Saving…' : 'Verify & Save Gemini AI Settings'}
            </button>
          </div>
        </form>
      )}
    </Panel>
  );
}

/* ============================================================================
   3. STUDENT ANIMATED PBS AI HELPDESK CHAT (WITH AUTO TICKET ESCALATION)
   ============================================================================ */
interface AiTicketCreated {
  id: string;
  ref: string;
  category: string;
  subject: string;
  status: string;
  createdAt: string;
}

interface AiChatMessage {
  id: string;
  role: 'assistant' | 'user';
  text: string;
  ticket?: AiTicketCreated | null;
  followups?: string[];
}

const QUICK_TOPICS = [
  'Revit installation stuck or failing — basic steps?',
  'Missing Revit metric templates & family libraries',
  'How do I export NWC from Revit to Navisworks?',
  'Difference between BIM LOD 300 and LOD 400',
  'Video not playing or 6-digit OTP email not received',
  'Need personal help from PBS Coordinator',
];

export function PbsAiHelpdeskChat({
  courses,
  onTicketCreated,
  onJumpTickets,
}: {
  courses: { id: string; title: string }[];
  onTicketCreated?: () => void;
  onJumpTickets?: () => void;
}) {
  const status = useApiResource<{ aiEnabled: boolean; modelLabel: string; supportEmail: string }>('/student/helpdesk/status');
  const [courseId, setCourseId] = useState(courses[0]?.id || '');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [escalating, setEscalating] = useState(false);
  const [error, setError] = useState('');
  const [messages, setMessages] = useState<AiChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Welcome to the PBS AI Helpdesk! Ask me anything about basic Autodesk Revit, BIM workflows, Navisworks, or common installation & portal issues.\n\nIf an issue needs personal help beyond basic steps, I will automatically create a support ticket and email our PBS Coordinator for you.',
      followups: ['Revit installation checklist', 'Navisworks NWC export steps'],
    },
  ]);

  const feedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTo({ top: feedRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, busy]);

  async function sendQuestion(rawText: string) {
    const text = rawText.trim();
    if (!text || busy) return;
    setError('');
    setInput('');
    const userMsg: AiChatMessage = { id: `u-${Date.now()}`, role: 'user', text };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setBusy(true);

    try {
      const res = await send<{
        reply: string;
        escalated: boolean;
        ticket?: AiTicketCreated | null;
        suggestedFollowups?: string[];
      }>('/student/helpdesk/chat', {
        message: text,
        courseId,
        history: nextHistory.slice(-8).map((m) => ({ role: m.role, text: m.text })),
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          ticket: res.ticket || null,
          followups: res.suggestedFollowups || [],
        },
      ]);
      if (res.escalated && res.ticket) {
        onTicketCreated?.();
      }
    } catch (err) {
      setError(messageFrom(err));
    } finally {
      setBusy(false);
    }
  }

  async function escalateNow() {
    if (escalating || busy) return;
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.text || 'Student requested Coordinator assistance from PBS AI Helpdesk';
    setEscalating(true);
    setError('');
    try {
      const res = await send<{ ticket: AiTicketCreated; message: string }>('/student/helpdesk/escalate', {
        courseId,
        category: 'other',
        subject: lastUser.slice(0, 120),
        description: `Escalated by student from PBS AI Helpdesk:\n\n${messages.slice(-6).map((m) => `${m.role === 'user' ? 'Student' : 'PBS AI'}: ${m.text}`).join('\n\n')}`.slice(0, 2900),
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `esc-${Date.now()}`,
          role: 'assistant',
          text: res.message,
          ticket: res.ticket,
        },
      ]);
      onTicketCreated?.();
    } catch (err) {
      setError(messageFrom(err));
    } finally {
      setEscalating(false);
    }
  }

  const aiReady = Boolean(status.data?.aiEnabled);

  return (
    <section className="pbs-ai-stage" aria-label="PBS AI Helpdesk">
      <header className="pbs-ai-hero">
        <div className="pbs-ai-hero-left">
          <div className="pbs-ai-orb" aria-hidden="true">
            <Sparkles size={24} />
          </div>
          <div className="pbs-ai-hero-copy">
            <h3>
              PBS AI Helpdesk
              <span className="pbs-ai-status-pill">
                <span className={`pbs-ai-status-dot ${aiReady ? '' : 'is-fallback'}`} />
                {aiReady ? 'Gemini AI Live' : 'Coordinator Auto-Desk'}
              </span>
            </h3>
            <p>
              Instant help for basic Revit, BIM, Navisworks &amp; troubleshooting — unresolved queries automatically raise a Coordinator ticket &amp; send email updates.
            </p>
          </div>
        </div>

        <div className="pbs-ai-hero-controls">
          {courses.length > 0 && (
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)} aria-label="Related course context">
              <option value="">General / All Courses</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          )}
        </div>
      </header>

      <div className="pbs-ai-feed" ref={feedRef}>
        {messages.map((m) => (
          <div className={`pbs-ai-msg ${m.role === 'user' ? 'is-user' : ''}`} key={m.id}>
            <span className="pbs-ai-avatar" aria-hidden="true">
              {m.role === 'user' ? 'You' : <Bot size={17} />}
            </span>
            <div className="pbs-ai-bubble">
              <div>{m.text}</div>

              {m.ticket && (
                <div className="pbs-ai-ticket-card">
                  <div className="pbs-ai-ticket-head">
                    <span className="pbs-ai-ticket-ref">
                      <CheckCircle2 size={13} /> Ticket {m.ticket.ref} · OPEN
                    </span>
                    <span style={{ fontSize: 11.5, color: '#cfe0ef' }}>
                      <Mail size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      Coordinator &amp; Student emailed
                    </span>
                  </div>
                  <strong style={{ fontSize: 13.5, color: '#ffffff' }}>{m.ticket.subject}</strong>
                  <p style={{ margin: 0, fontSize: 12, color: '#d4e4f2' }}>
                    Our PBS Coordinator will connect with you soon. You will receive email notifications whenever the Coordinator replies or updates/closes this ticket.
                  </p>
                  {onJumpTickets && (
                    <div>
                      <Button onClick={onJumpTickets}>
                        <LifeBuoy size={14} /> Open Coordinator Chat &amp; Ticket Status
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {m.followups && m.followups.length > 0 && !busy && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                  {m.followups.map((q) => (
                    <button key={q} type="button" className="pbs-ai-chip" onClick={() => void sendQuestion(q)}>
                      {q}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {busy && (
          <div className="pbs-ai-msg">
            <span className="pbs-ai-avatar" aria-hidden="true"><Bot size={17} /></span>
            <div className="pbs-ai-thinking" role="status">
              <div className="pbs-ai-waves" aria-hidden="true">
                <span /><span /><span /><span />
              </div>
              <span>PBS AI is checking Revit / BIM help…</span>
            </div>
          </div>
        )}
      </div>

      {error && <div style={{ padding: '0 18px' }}><FormError error={error} /></div>}

      <div className="pbs-ai-chips" aria-label="Quick help topics">
        {QUICK_TOPICS.map((topic) => (
          <button key={topic} type="button" className="pbs-ai-chip" disabled={busy} onClick={() => void sendQuestion(topic)}>
            {topic}
          </button>
        ))}
      </div>

      <form
        className="pbs-ai-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void sendQuestion(input);
        }}
      >
        <input
          type="text"
          value={input}
          maxLength={2000}
          disabled={busy}
          placeholder="Ask about Revit, BIM, Navisworks, installation issues, or anything else…"
          onChange={(e) => setInput(e.target.value)}
        />
        <button className="pbs-button pbs-button-primary" type="submit" disabled={busy || !input.trim()}>
          <Send size={15} /> Ask PBS AI
        </button>
      </form>

      <div className="pbs-ai-footer-bar">
        <span>Issue still not solved? Escalate directly to a human PBS Coordinator with one click.</span>
        <div className="pbs-actions">
          <Button quiet disabled={busy || escalating} onClick={() => void escalateNow()}>
            <LifeBuoy size={14} /> {escalating ? 'Creating ticket…' : 'Connect with PBS Coordinator (Create Ticket)'}
          </Button>
        </div>
      </div>
    </section>
  );
}

/* ============================================================================
   4. FLOATING STUDENT PBS HELPDESK LAUNCHER (ACCESSIBLE FROM EVERY PAGE)
   ============================================================================ */
export function StudentHelpdeskFloating() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'ai' | 'coordinator' | 'instructor'>('ai');
  const [courses, setCourses] = useState<{ id: string; title: string }[]>([]);
  const [ticketTick, setTicketTick] = useState(0);

  useEffect(() => {
    if (!open || courses.length) return;
    api<{ courses: { id: string; title: string }[] }>('/student/instructor-messages')
      .then((res) => setCourses(res.courses || []))
      .catch(() => {});
  }, [open, courses.length]);

  return (
    <>
      <button
        type="button"
        className="pbs-helpdesk-fab"
        aria-label="Open PBS Helpdesk"
        onClick={() => setOpen(true)}
      >
        <span className="pbs-helpdesk-fab-icon" aria-hidden="true">
          <Sparkles size={16} />
        </span>
        <span>PBS Helpdesk</span>
      </button>

      {open && (
        <PortalDialog title="PBS Helpdesk — AI, Coordinator & Instructor Support" className="pbs-dialog-wide" onClose={() => setOpen(false)}>
          <div className="pbs-helpdesk-shell">
            <div className="pbs-helpdesk-tabs" role="group" aria-label="Helpdesk mode">
              <button type="button" className="pbs-helpdesk-tab" aria-pressed={tab === 'ai'} onClick={() => setTab('ai')}>
                <Sparkles size={15} /> PBS AI Helpdesk
              </button>
              <button type="button" className="pbs-helpdesk-tab" aria-pressed={tab === 'coordinator'} onClick={() => setTab('coordinator')}>
                <LifeBuoy size={15} /> Coordinator Chat &amp; Tickets
              </button>
              <button type="button" className="pbs-helpdesk-tab" aria-pressed={tab === 'instructor'} onClick={() => setTab('instructor')}>
                <MessageSquare size={15} /> Instructor Q&amp;A
              </button>
            </div>

            {tab === 'ai' && (
              <PbsAiHelpdeskChat
                courses={courses}
                onTicketCreated={() => setTicketTick((n) => n + 1)}
                onJumpTickets={() => setTab('coordinator')}
              />
            )}
            {tab === 'coordinator' && (
              <StudentTickets
                key={ticketTick}
                courses={courses.map((c) => ({ id: c.id, title: c.title })) as never}
                embedded
              />
            )}
            {tab === 'instructor' && <StudentInstructorQA />}

            <AlwaysOnNotificationsPanel compact />
          </div>
        </PortalDialog>
      )}
    </>
  );
}
