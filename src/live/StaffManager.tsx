import { useState } from 'react';
import { KeyRound, Plus, ShieldCheck, UserCog, X } from 'lucide-react';
import { PortalDialog } from '../components/student-dashboard/PortalUI';
import { messageFrom, send } from './api';
import { Button, DialogForm, Empty, Field, FormError, Input, Panel, Status, useApiResource, value } from './ui';
import './roles-tickets.css';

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

export function StaffManager() {
  const { data, error, refresh } = useApiResource<StaffData>('/admin/staff');
  const [editing, setEditing] = useState<{ member?: StaffMember; defaultRole: 'admin' | 'instructor' | 'coordinator' }>();
  const [credentials, setCredentials] = useState<{ name: string; email: string; password: string; role: string }>();
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');

  async function resetPassword(member: StaffMember) {
    setOpError('');
    try {
      const res = await send<{ temporaryPassword: string; email: string }>(`/admin/staff/${member.id}/reset-password`, {});
      setCredentials({ name: member.name, email: res.email, password: res.temporaryPassword, role: member.staffRole });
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
          Full Administrators have complete access to fees, receipts, courses, staff management, and 2FA security. Two default admin emails (<strong>pravinsyadavpsy99@gmail.com</strong> and <strong>info@pragmaticbim.com</strong>) are enabled automatically, and you can grant full Admin access to additional email IDs below.
        </p>
        <FormError error={error || opError} />
        {notice && <p className="pbs-form-status" role="status">{notice}</p>}
        {!data && !error && <p className="pbs-muted">Loading administrators…</p>}
        {data?.admins.map((member) => (
          <article className="pbs-record-row" key={member.id}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0 }}>{member.name}</h3>
                <span className="pbs-category-pill">Full Admin</span>
                {member.isDefault && <span className="pbs-assignment-chip">Default Admin</span>}
                {member.isSelf && <span className="pbs-assignment-chip">You</span>}
                <Status value={member.accountStatus || 'active'} />
              </div>
              <p className="pbs-muted" style={{ margin: '4px 0 0' }}>{member.email}{member.phone ? ` · ${member.phone}` : ''}</p>
            </div>
            <div className="pbs-actions">
              <Button quiet onClick={() => setEditing({ member, defaultRole: 'admin' })}><UserCog size={15} /> Edit</Button>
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
          Assign courses and batches to Instructors and Coordinators using their email ID. They sign in through the <strong>Admin</strong> tab (using Password + Email OTP 2FA or Email OTP login) and automatically open their role-specific workspace.
        </p>
        {data && !data.staff.length && (
          <Empty title="No instructors or coordinators added yet">
            Add an Instructor to manage course modules, videos, student doubts &amp; live session topics, or a Coordinator to handle enrollments, job campaigns, fee reminders, MCQs &amp; support tickets.
          </Empty>
        )}
        {data?.staff.map((member) => (
          <article className="pbs-record-row" key={member.id}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h3 style={{ margin: 0 }}>{member.name}</h3>
                <span className="pbs-category-pill">
                  {member.staffRole === 'instructor' ? 'Instructor' : 'Coordinator'}
                </span>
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
              <Button quiet onClick={() => void resetPassword(member)}><KeyRound size={15} /> Reset password</Button>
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
          onSaved={async (created) => {
            setEditing(undefined);
            await refresh();
            if (created) {
              setCredentials(created);
              setNotice(`Added ${created.name} as ${created.role}.`);
            } else {
              setNotice('Account role and course/batch assignments updated.');
            }
          }}
        />
      )}

      {credentials && (
        <PortalDialog title="Sign-in credentials" onClose={() => setCredentials(undefined)}>
          <div className="pbs-live-stack">
            <p>
              Share these sign-in details with <strong>{credentials.name}</strong> ({credentials.role}). They sign in on the website using the <strong>Admin</strong> tab (either with Password + Email OTP 2FA, or directly via <strong>Sign in with Email OTP</strong> using this email).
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
  onSaved: (created?: { name: string; email: string; password: string; role: string }) => Promise<void>;
}) {
  const [staffRole, setStaffRole] = useState<'admin' | 'instructor' | 'coordinator'>(member?.staffRole || defaultRole);
  const [active, setActive] = useState(member ? member.accountStatus !== 'inactive' : true);
  const [assignments, setAssignments] = useState<{ courseId: string; batchId: string }[]>(() =>
    member?.assignments.map((a) => ({ courseId: a.courseId, batchId: a.batchId || '' })) ||
    (courses[0] ? [{ courseId: courses[0].id, batchId: '' }] : [])
  );
  const [pickCourse, setPickCourse] = useState(courses[0]?.id || '');
  const [pickBatch, setPickBatch] = useState('');

  const courseBatches = batches.filter((b) => b.courseId === pickCourse);

  function addAssignment() {
    if (!pickCourse) return;
    if (assignments.some((a) => a.courseId === pickCourse && a.batchId === pickBatch)) return;
    setAssignments((prev) => [...prev, { courseId: pickCourse, batchId: pickBatch }]);
  }

  return (
    <DialogForm
      title={member ? `Edit ${member.name}` : staffRole === 'admin' ? 'Grant Full Admin Access' : 'Add Instructor or Coordinator'}
      submit={member ? 'Save changes' : staffRole === 'admin' ? 'Create Admin account' : 'Create staff account'}
      wide
      onClose={onClose}
      onSubmit={async (form) => {
        const name = value(form, 'name');
        const email = member ? member.email : value(form, 'email');
        const phone = value(form, 'phone');
        const payloadAssignments = staffRole === 'admin' ? [] : assignments;
        if (member) {
          await send(`/admin/staff/${member.id}`, { name, phone, staffRole, active, assignments: payloadAssignments }, 'PATCH');
          await onSaved();
        } else {
          const res = await send<{ temporaryPassword: string; staff: { name: string; email: string; staffRole: string } }>(
            '/admin/staff',
            { name, email, phone, staffRole, assignments: payloadAssignments }
          );
          await onSaved({ name: res.staff.name, email: res.staff.email, password: res.temporaryPassword, role: res.staff.staffRole });
        }
      }}
    >
      <div className="pbs-form-grid">
        <Input label="Full name" name="name" defaultValue={member?.name} maxLength={120} required />
        <Input label="Email ID (used for Admin login & Email OTP)" name="email" type="email" defaultValue={member?.email} readOnly={Boolean(member)} required />
        <Input label="Phone / WhatsApp (optional)" name="phone" type="tel" defaultValue={member?.phone} />
        <Field label="Account role">
          <select value={staffRole} disabled={Boolean(member?.isSelf)} onChange={(e) => setStaffRole(e.target.value as 'admin' | 'instructor' | 'coordinator')}>
            <option value="admin">Full Administrator (Complete Portal, Fees &amp; Settings Access)</option>
            <option value="instructor">Instructor (Courses, Videos, Live Topics &amp; Student Q&amp;A)</option>
            <option value="coordinator">Coordinator (Tickets, Job Campaigns, MCQs, Fee Reminders &amp; Enrollments)</option>
          </select>
        </Field>
      </div>

      {staffRole !== 'admin' && (
        <div className="pbs-inset pbs-live-stack">
          <strong><ShieldCheck size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} />Assigned Courses &amp; Batches</strong>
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
            {!assignments.length && <span className="pbs-muted pbs-small">No assignments added yet.</span>}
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
