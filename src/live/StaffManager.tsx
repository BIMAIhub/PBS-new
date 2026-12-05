import { useState } from 'react';
import { KeyRound, Plus, ShieldCheck, UserCog, X } from 'lucide-react';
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
  const [credentials, setCredentials] = useState<{ name: string; email: string; password: string; roles: string }>();
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');

  async function resetPassword(member: StaffMember) {
    setOpError('');
    try {
      const res = await send<{ temporaryPassword: string; email: string }>(`/admin/staff/${member.id}/reset-password`, {});
      setCredentials({
        name: member.name,
        email: res.email,
        password: res.temporaryPassword,
        roles: memberRoles(member).map((r) => ROLE_LABELS[r]).join(', '),
      });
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
              <Button quiet onClick={() => setEditing({ member, defaultRole: 'admin' })}><UserCog size={15} /> Edit roles</Button>
              {!member.isSelf && (
                <Button quiet onClick={() => void resetPassword(member)}><KeyRound size={15} /> Reset password</Button>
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
          Assign Instructor or Coordinator roles to any email — including existing Student or Admin emails (no duplicate-email conflict). Multi-role users can switch between Student, Coordinator, Instructor, and Admin workspaces directly from the top bar.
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
              <Button quiet onClick={() => setEditing({ member, defaultRole: member.staffRole })}><UserCog size={15} /> Edit &amp; assign</Button>
              {!member.isSelf && (
                <Button quiet onClick={() => void resetPassword(member)}><KeyRound size={15} /> Reset password</Button>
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
            if (result?.password) {
              setCredentials({ name: result.name, email: result.email, password: result.password, roles: result.roles });
              setNotice(`Created ${result.name} (${result.roles}).`);
            } else if (result?.addedToExisting) {
              setNotice(`Added role(s) (${result.roles}) to existing account ${result.email}. They can keep using their existing password / Email OTP and switch workspaces anytime.`);
            } else {
              setNotice('Account roles and course/batch assignments updated.');
            }
          }}
        />
      )}

      {credentials && (
        <PortalDialog title="Sign-in credentials" onClose={() => setCredentials(undefined)}>
          <div className="pbs-live-stack">
            <p>
              Share these sign-in details with <strong>{credentials.name}</strong> ({credentials.roles}). They can sign in on the website using Password or Email OTP.
            </p>
            <Input label="Sign-in email" value={credentials.email} readOnly />
            <Input label="Temporary password" value={credentials.password} readOnly />
            <Input label="Portal link" value={window.location.origin} readOnly />
            <div className="pbs-dialog-actions">
              <Button onClick={() => setCredentials(undefined)}>Done</Button>
            </div>
          </div>
        </PortalDialog>
      )}
    </div>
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
  onSaved: (result?: { name: string; email: string; password?: string; roles: string; addedToExisting?: boolean }) => Promise<void>;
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
            staff: { name: string; email: string; roles?: PortalRole[]; staffRole: string };
          }>('/admin/staff', { name, email, phone, roles, assignments: payloadAssignments });
          const roleSummary = (res.staff.roles || roles).map((r) => ROLE_LABELS[r]).join(', ');
          await onSaved({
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
