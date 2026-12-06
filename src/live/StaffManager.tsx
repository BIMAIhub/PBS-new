import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Mail, MessageSquare, Plus, RefreshCw, Share2, ShieldCheck, UserCog, X } from 'lucide-react';
import { PortalDialog } from '../components/student-dashboard/PortalUI';
import { messageFrom, send } from './api';
import { Button, DialogForm, Empty, Field, FormError, Input, Panel, Status, useApiResource, value } from './ui';
import './roles-tickets.css';

type PortalRole = 'admin' | 'instructor' | 'coordinator' | 'student';

interface StaffAssignment {
  id?: string;
  courseId: string;
  courseTitle?: string;
  batchId: string;
  batchName?: string;
}

interface StaffMember {
  id: string;
  name: string;
  email: string;
  phone: string;
  staffRole: 'admin' | 'instructor' | 'coordinator';
  roles?: PortalRole[];
  accountStatus: string;
  isDefault?: boolean;
  isSelf?: boolean;
  createdAt: string;
  assignments: StaffAssignment[];
}

interface StaffData {
  admins: StaffMember[];
  staff: StaffMember[];
  courses: { id: string; title: string; category: string }[];
  batches: { id: string; courseId: string; name: string; status: string }[];
  mailReady?: boolean;
}

interface ShareTarget {
  member: StaffMember;
  initialPassword?: string;
  defaultReset?: boolean;
}

const ROLE_LABELS: Record<PortalRole, string> = {
  admin: 'Full Admin',
  instructor: 'Instructor',
  coordinator: 'Coordinator',
  student: 'Student',
};

function memberRoles(member: StaffMember): PortalRole[] {
  if (member.roles?.length) return member.roles;
  return [member.staffRole];
}

export function StaffManager() {
  const { data, error, refresh } = useApiResource<StaffData>('/admin/staff');
  const [editing, setEditing] = useState<{ member?: StaffMember; defaultRole: 'admin' | 'instructor' | 'coordinator' }>();
  const [sharing, setSharing] = useState<ShareTarget>();
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');

  async function resetAndShare(member: StaffMember) {
    setOpError('');
    try {
      const res = await send<{ temporaryPassword: string; email: string }>(`/admin/staff/${member.id}/reset-password`, {});
      setSharing({ member, initialPassword: res.temporaryPassword, defaultReset: false });
      setNotice(`Generated a new temporary password for ${member.name}. Share it below via Email, WhatsApp, or Copy.`);
    } catch (e) {
      setOpError(messageFrom(e));
    }
  }

  return (
    <div className="pbs-live-stack">
      <Panel
        title="Full Administrators (Admin Access Emails)"
        action={
          <Button onClick={() => setEditing({ defaultRole: 'admin' })}>
            <Plus size={16} /> Add Admin Email
          </Button>
        }
      >
        <p className="pbs-muted">
          Full Administrators have complete access to fees, receipts, courses, staff management, and 2FA security. One email can hold <strong>multiple roles at the same time</strong> (Student, Instructor, Coordinator &amp; Full Admin) and switch workspaces in one click.
        </p>
        <FormError error={error || opError} />
        {notice && <p className="pbs-form-status" role="status">{notice}</p>}
        {!data && !error && <p className="pbs-muted">Loading administrators…</p>}
        {data?.admins.map((member) => (
          <article className="pbs-record-row" key={member.id}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0 }}>{member.name}</h3>
                {memberRoles(member).map((r) => (
                  <span className="pbs-category-pill" key={r}>{ROLE_LABELS[r]}</span>
                ))}
                {member.isDefault && <span className="pbs-assignment-chip">Default Admin</span>}
                {member.isSelf && <span className="pbs-assignment-chip">You</span>}
                <Status value={member.accountStatus || 'active'} />
              </div>
              <p className="pbs-muted" style={{ margin: '4px 0 0' }}>{member.email}{member.phone ? ` · ${member.phone}` : ''}</p>
            </div>
            <div className="pbs-actions">
              <Button quiet onClick={() => setSharing({ member, defaultReset: false })}><Share2 size={15} /> Share access / update</Button>
              <Button quiet onClick={() => setEditing({ member, defaultRole: 'admin' })}><UserCog size={15} /> Edit roles</Button>
              {!member.isSelf && (
                <Button quiet onClick={() => void resetAndShare(member)}><KeyRound size={15} /> Reset &amp; share password</Button>
              )}
            </div>
          </article>
        ))}
      </Panel>

      <Panel
        title="Instructors & Coordinators"
        action={
          <Button onClick={() => setEditing({ defaultRole: 'instructor' })}>
            <Plus size={16} /> Add Instructor / Coordinator
          </Button>
        }
      >
        <p className="pbs-muted">
          Assign Instructor or Coordinator roles to any email — including existing Student or Admin emails (no duplicate-email conflict). Share temporary passwords or custom updates via Email, WhatsApp, or Copy anytime.
        </p>
        {data && !data.staff.length && (
          <Empty title="No instructors or coordinators added yet">
            Add an Instructor to manage course modules, videos, student doubts &amp; live session topics, or a Coordinator to handle enrollments, job campaigns, fee reminders, MCQs &amp; support tickets.
          </Empty>
        )}
        {data?.staff.map((member) => (
          <article className="pbs-record-row" key={member.id}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0 }}>{member.name}</h3>
                {memberRoles(member).map((r) => (
                  <span className="pbs-category-pill" key={r}>{ROLE_LABELS[r]}</span>
                ))}
                <Status value={member.accountStatus || 'active'} />
              </div>
              <p className="pbs-muted" style={{ margin: '4px 0 0' }}>{member.email}{member.phone ? ` · ${member.phone}` : ''}</p>
              <div className="pbs-assignment-chips">
                {member.assignments.length ? (
                  member.assignments.map((a, i) => (
                    <span className="pbs-assignment-chip" key={`${a.courseId}:${a.batchId}:${i}`}>
                      {a.courseTitle || a.courseId}{a.batchName ? ` · ${a.batchName}` : ' · All batches'}
                    </span>
                  ))
                ) : (
                  <span className="pbs-muted pbs-small">No courses assigned yet</span>
                )}
              </div>
            </div>
            <div className="pbs-actions">
              <Button quiet onClick={() => setSharing({ member, defaultReset: false })}><Share2 size={15} /> Share access / update</Button>
              <Button quiet onClick={() => setEditing({ member, defaultRole: member.staffRole })}><UserCog size={15} /> Edit &amp; assign</Button>
              {!member.isSelf && (
                <Button quiet onClick={() => void resetAndShare(member)}><KeyRound size={15} /> Reset &amp; share password</Button>
              )}
            </div>
          </article>
        ))}
      </Panel>

      {editing && data && (
        <StaffForm
          member={editing.member}
          defaultRole={editing.defaultRole}
          courses={data.courses}
          batches={data.batches}
          onClose={() => setEditing(undefined)}
          onSaved={async (result) => {
            setEditing(undefined);
            await refresh();
            if (result?.member) {
              setSharing({ member: result.member, initialPassword: result.password, defaultReset: false });
              setNotice(result.addedToExisting
                ? `Added role(s) (${result.roles}) to existing account ${result.email}. You can share an update message below.`
                : `Created ${result.name} (${result.roles}). Share temporary password below via Email, WhatsApp, or Copy.`);
            } else {
              setNotice('Account roles and course/batch assignments updated.');
            }
          }}
        />
      )}

      {sharing && (
        <StaffShareDialog
          target={sharing}
          mailReady={Boolean(data?.mailReady)}
          onClose={() => setSharing(undefined)}
          onSent={(msg) => setNotice(msg)}
        />
      )}
    </div>
  );
}

function StaffShareDialog({
  target,
  mailReady,
  onClose,
  onSent,
}: {
  target: ShareTarget;
  mailReady: boolean;
  onClose: () => void;
  onSent: (msg: string) => void;
}) {
  const { member, initialPassword = '', defaultReset = false } = target;
  const [tempPassword, setTempPassword] = useState(initialPassword);
  const [customNote, setCustomNote] = useState('');
  const [message, setMessage] = useState('');
  const [whatsappUrl, setWhatsappUrl] = useState('');
  const [loadingDraft, setLoadingDraft] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [err, setErr] = useState('');

  async function buildDraft(options?: { resetPassword?: boolean; note?: string }) {
    setLoadingDraft(true); setErr(''); setStatusMsg('');
    try {
      const res = await send<{
        temporaryPassword: string;
        message: string;
        whatsappUrl: string;
      }>(`/admin/staff/${member.id}/share-credentials`, {
        resetPassword: options?.resetPassword === true,
        temporaryPassword: options?.resetPassword ? '' : tempPassword,
        customNote: options?.note !== undefined ? options.note : customNote,
        sendEmail: false,
      });
      if (res.temporaryPassword) setTempPassword(res.temporaryPassword);
      setMessage(res.message);
      setWhatsappUrl(res.whatsappUrl);
      if (options?.resetPassword) {
        setStatusMsg('Generated a brand-new temporary password and updated the share message.');
      }
    } catch (e) {
      setErr(messageFrom(e));
    } finally {
      setLoadingDraft(false);
    }
  }

  useEffect(() => {
    void buildDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [member.id]);

  async function sendViaEmail() {
    if (!message.trim()) return;
    setSendingEmail(true); setErr(''); setStatusMsg('');
    try {
      const res = await send<{ emailSent: boolean; emailError: string; message: string; whatsappUrl: string }>(
        `/admin/staff/${member.id}/share-credentials`,
        {
          resetPassword: false,
          temporaryPassword: tempPassword,
          customNote,
          customMessage: message,
          sendEmail: true,
        }
      );
      setWhatsappUrl(res.whatsappUrl);
      if (res.emailSent) {
        setStatusMsg(`Credentials / update email sent to ${member.email}!`);
        onSent(`Sent sign-in credentials & update email to ${member.name} (${member.email}).`);
      } else {
        setErr(res.emailError || 'Could not send email. Connect a company mailbox in OneDrive & email.');
      }
    } catch (e) {
      setErr(messageFrom(e));
    } finally {
      setSendingEmail(false);
    }
  }

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setErr('Select and copy the message text manually.');
    }
  }

  const liveWhatsAppHref = (() => {
    const digits = (member.phone || '').replace(/\D/g, '');
    const normalized = digits.length === 10 ? `91${digits}` : digits;
    return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
  })();

  return (
    <PortalDialog title={`Share Access & Temporary Password — ${member.name}`} className="pbs-dialog-wide" onClose={onClose}>
      <div className="pbs-live-stack">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <strong>{member.email}</strong>
          {memberRoles(member).map((r) => (
            <span className="pbs-category-pill" key={r}>{ROLE_LABELS[r]}</span>
          ))}
        </div>

        <FormError error={err} />
        {statusMsg && <p className="pbs-form-status" role="status">{statusMsg}</p>}

        {tempPassword && (
          <Input label="Temporary password (included in message below)" value={tempPassword} readOnly />
        )}

        <div className="pbs-form-grid">
          <Field label="Optional update note from Admin (course/batch update, instructions, etc.)">
            <textarea
              rows={2}
              maxLength={1200}
              value={customNote}
              placeholder="e.g. Updated your assigned courses and enabled coordinator access for upcoming batches."
              onChange={(e) => setCustomNote(e.target.value)}
            />
          </Field>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, justifyContent: 'flex-end' }}>
            <Button quiet disabled={loadingDraft} onClick={() => void buildDraft({ resetPassword: false, note: customNote })}>
              <RefreshCw size={14} /> Apply note to message
            </Button>
            {!member.isSelf && (
              <Button quiet disabled={loadingDraft} onClick={() => void buildDraft({ resetPassword: true, note: customNote })}>
                <KeyRound size={14} /> {tempPassword || defaultReset ? 'Regenerate new temporary password' : 'Generate temporary password & include'}
              </Button>
            )}
          </div>
        </div>

        <Field
          label="Editable message to share (Email / WhatsApp / Copy)"
          note="Feel free to edit any line before sending or copying."
        >
          <textarea
            rows={10}
            maxLength={3500}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </Field>

        <div className="pbs-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div className="pbs-actions">
            <Button disabled={sendingEmail || loadingDraft || !message.trim() || !mailReady} onClick={() => void sendViaEmail()}>
              <Mail size={15} /> {sendingEmail ? 'Sending email…' : 'Send via Email'}
            </Button>
            <a
              className="pbs-button pbs-button-outline"
              href={message ? liveWhatsAppHref : whatsappUrl || '#'}
              target="_blank"
              rel="noopener noreferrer"
            >
              <MessageSquare size={15} /> Share on WhatsApp
            </a>
            <Button quiet disabled={!message.trim()} onClick={() => void copyMessage()}>
              {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied!' : 'Copy message'}
            </Button>
          </div>
          <Button quiet onClick={onClose}>Done</Button>
        </div>

        {!mailReady && (
          <p className="pbs-muted pbs-small" style={{ margin: 0 }}>
            Tip: Connect a company mailbox in <strong>OneDrive &amp; email</strong> to enable direct <strong>Send via Email</strong>. WhatsApp and Copy work immediately.
          </p>
        )}
      </div>
    </PortalDialog>
  );
}

function StaffForm({
  member,
  defaultRole,
  courses,
  batches,
  onClose,
  onSaved,
}: {
  member?: StaffMember;
  defaultRole: 'admin' | 'instructor' | 'coordinator';
  courses: StaffData['courses'];
  batches: StaffData['batches'];
  onClose: () => void;
  onSaved: (result?: { member: StaffMember; name: string; email: string; password?: string; roles: string; addedToExisting?: boolean }) => Promise<void>;
}) {
  const [roles, setRoles] = useState<PortalRole[]>(() =>
    member ? memberRoles(member) : [defaultRole]
  );
  const [active, setActive] = useState(member ? member.accountStatus !== 'inactive' : true);
  const [assignments, setAssignments] = useState<{ courseId: string; batchId: string }[]>(() =>
    member?.assignments.map((a) => ({ courseId: a.courseId, batchId: a.batchId || '' })) ||
    (courses[0] ? [{ courseId: courses[0].id, batchId: '' }] : [])
  );
  const [pickCourse, setPickCourse] = useState(courses[0]?.id || '');
  const [pickBatch, setPickBatch] = useState('');

  const courseBatches = batches.filter((b) => b.courseId === pickCourse);
  const needsAssignments = roles.includes('instructor') || roles.includes('coordinator');

  function toggleRole(r: PortalRole) {
    if (member?.isSelf && r === 'admin') return;
    setRoles((prev) => {
      if (prev.includes(r)) {
        return prev.length > 1 ? prev.filter((item) => item !== r) : prev;
      }
      return [...prev, r];
    });
  }

  function addAssignment() {
    if (!pickCourse) return;
    if (assignments.some((a) => a.courseId === pickCourse && a.batchId === pickBatch)) return;
    setAssignments((prev) => [...prev, { courseId: pickCourse, batchId: pickBatch }]);
  }

  return (
    <DialogForm
      title={member ? `Edit roles — ${member.name}` : defaultRole === 'admin' ? 'Grant Full Admin Access' : 'Add Instructor or Coordinator'}
      submit={member ? 'Save roles & assignments' : 'Save & grant role(s)'}
      wide
      onClose={onClose}
      onSubmit={async (form) => {
        const name = value(form, 'name');
        const email = member ? member.email : value(form, 'email');
        const phone = value(form, 'phone');
        const payloadAssignments = needsAssignments ? assignments : [];
        if (member) {
          await send(`/admin/staff/${member.id}`, { name, phone, roles, active, assignments: payloadAssignments }, 'PATCH');
          await onSaved();
        } else {
          const res = await send<{
            addedToExisting?: boolean;
            temporaryPassword?: string;
            staff: StaffMember;
          }>('/admin/staff', { name, email, phone, roles, assignments: payloadAssignments });
          const roleSummary = (res.staff.roles || roles).map((r) => ROLE_LABELS[r]).join(', ');
          await onSaved({
            member: res.staff,
            name: res.staff.name,
            email: res.staff.email,
            password: res.temporaryPassword,
            roles: roleSummary,
            addedToExisting: res.addedToExisting,
          });
        }
      }}
    >
      <div className="pbs-form-grid">
        <Input label="Full name" name="name" defaultValue={member?.name} maxLength={120} required />
        <Input
          label="Email ID (works for new OR existing Student / Admin emails)"
          name="email"
          type="email"
          defaultValue={member?.email}
          readOnly={Boolean(member)}
          required
        />
        <Input label="Phone / WhatsApp (optional)" name="phone" type="tel" defaultValue={member?.phone} />
      </div>

      <div className="pbs-inset pbs-live-stack">
        <strong><ShieldCheck size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />Assigned Portal Roles (select one or multiple)</strong>
        <p className="pbs-muted pbs-small" style={{ margin: 0 }}>
          One email can hold Student, Coordinator, Instructor, and Full Admin access simultaneously. If this email already exists, the checked roles are added to their existing account.
        </p>
        <div className="pbs-form-grid">
          <label className="pbs-check">
            <input type="checkbox" checked={roles.includes('admin')} disabled={Boolean(member?.isSelf)} onChange={() => toggleRole('admin')} />
            <span><strong>Full Administrator</strong> (Complete Portal, Fees &amp; Settings)</span>
          </label>
          <label className="pbs-check">
            <input type="checkbox" checked={roles.includes('instructor')} onChange={() => toggleRole('instructor')} />
            <span><strong>Instructor</strong> (Courses, Videos, Live Topics &amp; Q&amp;A)</span>
          </label>
          <label className="pbs-check">
            <input type="checkbox" checked={roles.includes('coordinator')} onChange={() => toggleRole('coordinator')} />
            <span><strong>Coordinator</strong> (Tickets, Campaigns, MCQs, Fee Reminders &amp; Enrollments)</span>
          </label>
          <label className="pbs-check">
            <input type="checkbox" checked={roles.includes('student')} onChange={() => toggleRole('student')} />
            <span><strong>Student</strong> (Student Learning Workspace &amp; Enrolled Courses)</span>
          </label>
        </div>
      </div>

      {needsAssignments && (
        <div className="pbs-inset pbs-live-stack">
          <strong>Assigned Courses &amp; Batches (for Instructor / Coordinator)</strong>
          <div className="pbs-form-grid">
            <Field label="Course">
              <select value={pickCourse} onChange={(e) => { setPickCourse(e.target.value); setPickBatch(''); }}>
                {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
            </Field>
            <Field label="Batch (optional)">
              <select value={pickBatch} onChange={(e) => setPickBatch(e.target.value)}>
                <option value="">All batches in this course</option>
                {courseBatches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>
          </div>
          <div>
            <Button quiet onClick={addAssignment}><Plus size={15} /> Assign course / batch</Button>
          </div>
          <div className="pbs-assignment-chips">
            {!assignments.length && <span className="pbs-muted pbs-small">No course assignments added yet.</span>}
            {assignments.map((a, idx) => {
              const cTitle = courses.find((c) => c.id === a.courseId)?.title || a.courseId;
              const bTitle = a.batchId ? batches.find((b) => b.id === a.batchId)?.name : '';
              return (
                <span className="pbs-assignment-chip" key={`${a.courseId}:${a.batchId}:${idx}`}>
                  {cTitle}{bTitle ? ` · ${bTitle}` : ' · All batches'}
                  <button
                    type="button"
                    aria-label="Remove assignment"
                    style={{ background: 'none', border: 0, cursor: 'pointer', padding: 0, display: 'inline-flex', color: 'inherit' }}
                    onClick={() => setAssignments((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <X size={13} />
                  </button>
                </span>
              );
            })}
          </div>
        </div>
      )}

      {member && !member.isSelf && (
        <label className="pbs-check">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Account active (uncheck to immediately pause login access)
        </label>
      )}
    </DialogForm>
  );
}
