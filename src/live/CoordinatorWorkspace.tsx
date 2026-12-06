import { useState } from 'react';
import {
  CheckCircle2, CircleHelp, ClipboardCheck, KeyRound, LifeBuoy, LogOut, Mail, Plus, RefreshCw, Send, UserPlus, X
} from 'lucide-react';
import { PortalDialog } from '../components/student-dashboard/PortalUI';
import { WorkspaceChrome, type WorkspaceNavGroup } from '../components/student-dashboard/WorkspaceChrome';
import { HelpDialog, PasswordForm } from './AccountForms';
import { MailCenter } from './MailCenter';
import { messageFrom, send } from './api';
import type { Account, AssessmentQuestion, Course, StudentRecord } from './types';
import { Button, dateLabel, dateTimeLabel, DialogForm, Empty, ExternalLink, Field, FormError, Input, Panel, Status, useApiResource, value } from './ui';
import './roles-tickets.css';

type Page = 'tickets' | 'enroll' | 'fee-reminders' | 'campaigns' | 'assessments';
const groups: WorkspaceNavGroup<Page>[] = [
  {
    label: 'Coordinator Desk',
    pages: [
      { id: 'tickets', label: 'Support tickets', icon: LifeBuoy },
      { id: 'enroll', label: 'Enroll student', icon: UserPlus },
      { id: 'fee-reminders', label: 'Fee reminders (mail)', icon: Mail },
      { id: 'campaigns', label: 'Email & job campaigns', icon: Send },
      { id: 'assessments', label: 'MCQs & assessments', icon: ClipboardCheck },
    ],
  },
];

interface CoordinatorTicket {
  id: string; studentId: string; studentName: string; studentEmail: string;
  courseId: string; courseTitle: string; category: string; subject: string; description: string;
  status: 'open' | 'in_progress' | 'resolved'; createdAt: string; updatedAt: string;
  messages: { id: string; senderName: string; senderRole: string; body: string; createdAt: string }[];
}

interface CoordinatorQuiz {
  id: string; courseId: string; courseTitle: string; scope: string;
  title: string; instructions: string; mode: 'practice' | 'assignment';
  questions: { id: string; text: string; options: string[]; answer: number; explanation?: string }[];
  passingScore: number; maxAttempts: number; timeLimit: number; reviewReleased: boolean;
  published: boolean; submissionsCount: number;
}

interface CoordinatorData {
  assignments: { courseId: string; courseTitle: string; batchId: string; batchName: string }[];
  courses: Course[];
  batches: { id: string; courseId: string; name: string; status: string }[];
  students: { id: string; name: string; email: string; phone: string; rollNumber: string; courseId: string; courseTitle: string; batchName: string; status: string }[];
  outstandingFeeStudents: {
    enrollmentId: string; studentId: string; studentName: string; email: string;
    courseId: string; courseTitle: string; batchName: string; lastReminderAt: string;
  }[];
  tickets: CoordinatorTicket[];
  quizzes: CoordinatorQuiz[];
  submissions: { id: string; studentId: string; studentName: string; courseId: string; courseTitle: string; url: string; note: string; feedback: string; submittedAt: string; reviewedAt: string }[];
  mailReady: boolean;
}

const CAT_LABELS: Record<string, string> = {
  revit_install: 'Revit Installation',
  software: 'Software / Plugin',
  website: 'Website / Portal',
  other: 'Other Issue',
};

export function CoordinatorWorkspace({ account, onAccount, onSignOut }: {
  account: Account; onAccount: (account: Account) => void; onSignOut: () => void;
}) {
  const [page, setPage] = useState<Page>('tickets');
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'in_progress' | 'resolved'>('all');
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [reminderDialog, setReminderDialog] = useState<CoordinatorData['outstandingFeeStudents'][number]>();
  const [assessmentCourse, setAssessmentCourse] = useState<Course>();
  const [quizDialog, setQuizDialog] = useState<CoordinatorQuiz | 'new'>();
  const [resultsQuiz, setResultsQuiz] = useState<CoordinatorQuiz>();
  const [reviewSubmission, setReviewSubmission] = useState<CoordinatorData['submissions'][number]>();
  const [enrollCourseId, setEnrollCourseId] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');

  const { data, error, refresh } = useApiResource<CoordinatorData>('/coordinator/workspace');

  const selectedCourseId = enrollCourseId || data?.courses[0]?.id || '';
  const enrollBatches = (data?.batches || []).filter((b) => b.courseId === selectedCourseId);

  const visibleTickets = (data?.tickets || []).filter((t) => ticketFilter === 'all' || t.status === ticketFilter);

  // Convert coordinator students into minimal StudentRecord[] for MailCenter audience picker (zero fee data!)
  const mailStudents: StudentRecord[] = (data?.students || [])
    .filter((s) => s.status === 'approved')
    .reduce<StudentRecord[]>((acc, s) => {
      if (acc.some((item) => item.id === s.id)) return acc;
      acc.push({
        id: s.id, role: 'student', name: s.name, email: s.email, phone: s.phone,
        rollNumber: s.rollNumber, createdAt: '', mustChangePassword: false, accountStatus: 'active',
        livePoints: 0, attendedSessions: 0, completedLessons: 0, receipts: [],
        enrollments: [{
          id: '', studentId: s.id, studentName: s.name, email: s.email, courseId: s.courseId,
          courseTitle: s.courseTitle, status: 'approved', total: 0, paid: 0, requestedPayment: 0,
          reference: '', submittedAt: '', approvedAt: '', notes: '',
        }],
      });
      return acc;
    }, []);

  async function replyTicket(id: string) {
    const body = (replyText[id] || '').trim();
    if (!body) return;
    setBusy(true); setOpError(''); setNotice('');
    try {
      await send(`/tickets/${id}/reply`, { body });
      setReplyText((prev) => ({ ...prev, [id]: '' }));
      setNotice('Reply sent to student.');
      await refresh();
    } catch (e) { setOpError(messageFrom(e)); } finally { setBusy(false); }
  }

  async function changeTicketStatus(id: string, status: 'open' | 'in_progress' | 'resolved') {
    setBusy(true); setOpError(''); setNotice('');
    try {
      await send(`/tickets/${id}/status`, { status }, 'PATCH');
      setNotice(`Ticket updated to ${status.replace('_', ' ')}.`);
      await refresh();
    } catch (e) { setOpError(messageFrom(e)); } finally { setBusy(false); }
  }

  return (
    <>
      <WorkspaceChrome
        groups={groups}
        activePage={page}
        onNavigate={(next) => { setPage(next); setNotice(''); setOpError(''); void refresh(); }}
        userName={account.name}
        workspaceLabel="Coordinator"
        onHelp={() => setHelpOpen(true)}
        searchActions={[
          { label: 'Support tickets', icon: LifeBuoy, run: () => setPage('tickets') },
          { label: 'Enroll student', icon: UserPlus, run: () => setPage('enroll') },
          { label: 'Fee reminders (mail)', icon: Mail, run: () => setPage('fee-reminders') },
          { label: 'Email & job campaigns', icon: Send, run: () => setPage('campaigns') },
          { label: 'MCQs & assessments', icon: ClipboardCheck, run: () => setPage('assessments') },
        ]}
        accountActions={[
          { label: 'Change password', icon: KeyRound, run: () => setPasswordOpen(true) },
          { label: 'PBS support', icon: CircleHelp, run: () => setHelpOpen(true) },
          { label: 'Sign out', icon: LogOut, run: onSignOut },
        ]}
      >
        <FormError error={error || opError} />
        {notice && <p className="pbs-form-status pbs-notice" role="status">{notice}</p>}
        {!data && !error && <p className="pbs-muted" role="status">Loading coordinator workspace…</p>}

        {data && page === 'tickets' && (
          <div className="pbs-live-stack">
            <div className="pbs-kpi-strip">
              <div className="pbs-kpi-tile"><strong>{data.tickets.filter((t) => t.status === 'open').length}</strong><span>Open Tickets</span></div>
              <div className="pbs-kpi-tile"><strong>{data.tickets.filter((t) => t.status === 'in_progress').length}</strong><span>In Progress</span></div>
              <div className="pbs-kpi-tile"><strong>{data.tickets.filter((t) => t.status === 'resolved').length}</strong><span>Resolved</span></div>
            </div>
            <Panel
              title="Student Support Tickets (Revit Installation, Software & Website)"
              action={
                <div className="pbs-actions">
                  <select value={ticketFilter} onChange={(e) => setTicketFilter(e.target.value as typeof ticketFilter)} aria-label="Filter tickets">
                    <option value="all">All tickets</option>
                    <option value="open">Open</option>
                    <option value="in_progress">In progress</option>
                    <option value="resolved">Resolved</option>
                  </select>
                  <Button quiet onClick={() => void refresh()}><RefreshCw size={15} /> Refresh</Button>
                </div>
              }
            >
              {!visibleTickets.length ? (
                <Empty title="No matching tickets">Student technical support tickets for Revit installation, software, and portal issues appear here.</Empty>
              ) : (
                <div className="pbs-live-stack">
                  {visibleTickets.map((t) => (
                    <article className="pbs-ticket-card" key={t.id}>
                      <div className="pbs-section-top">
                        <div>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span className="pbs-category-pill">{CAT_LABELS[t.category] || t.category}</span>
                            <Status value={t.status === 'in_progress' ? 'In progress' : t.status === 'resolved' ? 'Resolved' : 'Open'} />
                            {t.courseTitle && <span className="pbs-muted pbs-small">{t.courseTitle}</span>}
                          </div>
                          <h3 style={{ margin: '6px 0 2px' }}>{t.subject}</h3>
                          <p className="pbs-muted pbs-small">{t.studentName} ({t.studentEmail}) · Opened {dateTimeLabel(t.createdAt)}</p>
                        </div>
                        <div className="pbs-actions">
                          {t.status !== 'in_progress' && t.status !== 'resolved' && (
                            <Button quiet disabled={busy} onClick={() => void changeTicketStatus(t.id, 'in_progress')}>Mark in progress</Button>
                          )}
                          {t.status !== 'resolved' ? (
                            <Button disabled={busy} onClick={() => void changeTicketStatus(t.id, 'resolved')}><CheckCircle2 size={15} /> Resolve ticket</Button>
                          ) : (
                            <Button quiet disabled={busy} onClick={() => void changeTicketStatus(t.id, 'open')}>Reopen</Button>
                          )}
                        </div>
                      </div>
                      <div className="pbs-ticket-thread">
                        {t.messages.map((m) => (
                          <div className={`pbs-ticket-msg ${m.senderRole !== 'student' ? 'is-staff' : ''}`} key={m.id}>
                            <div className="pbs-ticket-msg-head">
                              <strong>{m.senderName} ({m.senderRole})</strong>
                              <span className="pbs-muted">{dateTimeLabel(m.createdAt)}</span>
                            </div>
                            <p className="pbs-ticket-msg-body">{m.body}</p>
                          </div>
                        ))}
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <input
                          type="text"
                          style={{ flex: '1 1 260px', padding: '8px 12px', borderRadius: 8, border: '1px solid #c5d4e2' }}
                          placeholder="Write troubleshooting steps or reply to student…"
                          value={replyText[t.id] || ''}
                          onChange={(e) => setReplyText((prev) => ({ ...prev, [t.id]: e.target.value }))}
                        />
                        <Button disabled={busy || !(replyText[t.id] || '').trim()} onClick={() => void replyTicket(t.id)}><Send size={14} /> Send reply</Button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        )}

        {data && page === 'enroll' && (
          <div className="pbs-live-stack">
            <Panel title="Enroll Student (Default Course Fee — Sent for Admin Approval)">
              <p className="pbs-muted">
                Submit a new student enrollment into your assigned courses and batches using the course’s default fee structure. The PBS Administrator reviews and approves the student’s fees and portal access.
              </p>
              {!data.courses.length ? (
                <Empty title="No courses assigned yet">Ask the Administrator to assign courses &amp; batches to your coordinator email ({account.email}).</Empty>
              ) : (
                <form
                  className="pbs-live-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const form = new FormData(e.currentTarget);
                    setBusy(true); setOpError(''); setNotice('');
                    try {
                      const res = await send<{ message: string }>('/coordinator/enroll', {
                        name: value(form, 'name'),
                        email: value(form, 'email'),
                        phone: value(form, 'phone'),
                        courseId: selectedCourseId,
                        batchId: value(form, 'batchId'),
                      });
                      e.currentTarget.reset();
                      setNotice(res.message);
                      await refresh();
                    } catch (problem) {
                      setOpError(messageFrom(problem));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <div className="pbs-form-grid">
                    <Input label="Student full name" name="name" maxLength={120} required />
                    <Input label="Student email" name="email" type="email" required />
                    <Input label="WhatsApp / Phone" name="phone" type="tel" />
                    <Field label="Assigned course (default fee applied automatically)">
                      <select value={selectedCourseId} onChange={(e) => setEnrollCourseId(e.target.value)} required>
                        {data.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                      </select>
                    </Field>
                    <Field label="Batch (optional)">
                      <select name="batchId" defaultValue="">
                        <option value="">Assign batch later</option>
                        {enrollBatches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </Field>
                  </div>
                  <div className="pbs-actions">
                    <button type="submit" className="pbs-button pbs-button-primary" disabled={busy}>
                      <UserPlus size={16} /> {busy ? 'Submitting…' : 'Submit enrollment for Admin approval'}
                    </button>
                  </div>
                </form>
              )}
            </Panel>

            <Panel title="Students in Assigned Courses">
              {!data.students.length ? <Empty title="No students yet" /> : (
                <div className="pbs-table-scroll">
                  <table className="pbs-table">
                    <thead><tr><th>Student</th><th>Course</th><th>Batch</th><th>Enrollment Status</th></tr></thead>
                    <tbody>
                      {data.students.map((s) => (
                        <tr key={`${s.id}:${s.courseId}`}>
                          <td><strong>{s.name}</strong><small>{s.email}</small></td>
                          <td>{s.courseTitle}</td>
                          <td>{s.batchName}</td>
                          <td><Status value={s.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          </div>
        )}

        {data && page === 'fee-reminders' && (
          <Panel title="Outstanding Fee Student List (Mail-Only Reminder)" action={<Button quiet onClick={() => void refresh()}><RefreshCw size={15} /> Refresh</Button>}>
            <p className="pbs-muted">
              Below are students in your assigned courses/batches who have an outstanding fee installment. Fee amounts and payment receipts remain private to the Administrator — you can send a polite fee reminder email directly from here.
            </p>
            {!data.mailReady && (
              <p className="pbs-form-status">Ask the Administrator to connect a company mailbox (Gmail, Titan, or Microsoft 365) before sending reminder emails.</p>
            )}
            {!data.outstandingFeeStudents.length ? (
              <Empty title="No outstanding fee students">All students in your assigned courses are up to date.</Empty>
            ) : (
              <div className="pbs-table-scroll">
                <table className="pbs-table">
                  <thead><tr><th>Student</th><th>Course &amp; Batch</th><th>Fee Status</th><th>Last Reminder</th><th>Action</th></tr></thead>
                  <tbody>
                    {data.outstandingFeeStudents.map((item) => (
                      <tr key={item.enrollmentId}>
                        <td><strong>{item.studentName}</strong><small>{item.email}</small></td>
                        <td>{item.courseTitle}<small>{item.batchName}</small></td>
                        <td><Status value="Fee pending" /></td>
                        <td><small>{item.lastReminderAt ? dateTimeLabel(item.lastReminderAt) : 'Not sent yet'}</small></td>
                        <td>
                          <Button disabled={!data.mailReady || busy} onClick={() => setReminderDialog(item)}>
                            <Mail size={14} /> Send fee reminder mail
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        )}

        {data && page === 'campaigns' && (
          <MailCenter students={mailStudents} adminId={account.id} coordinatorMode />
        )}

        {data && page === 'assessments' && (
          <div className="pbs-live-stack">
            <Panel title="Final Course Assessments (Per Assigned Course)">
              {!data.courses.length ? <Empty title="No assigned courses" /> : (
                data.courses.map((c) => (
                  <article className="pbs-record-row" key={c.id}>
                    <div>
                      <h3>{c.title}</h3>
                      <p className="pbs-muted">{c.assessmentAvailable ? 'Assessment published' : 'No final assessment created yet'}</p>
                    </div>
                    <Button quiet onClick={() => setAssessmentCourse(c)}>
                      {c.assessmentAvailable ? 'Edit final assessment' : 'Create final assessment'}
                    </Button>
                  </article>
                ))
              )}
            </Panel>

            <Panel title="MCQ Tests & Graded Quizzes" action={<Button disabled={!data.courses.length} onClick={() => setQuizDialog('new')}><Plus size={15} /> Create MCQ test</Button>}>
              {!data.quizzes.length ? (
                <Empty title="No MCQ tests yet">Create MCQ practice tests or graded quizzes for your assigned courses.</Empty>
              ) : (
                data.quizzes.map((q) => (
                  <article className="pbs-record-row" key={q.id}>
                    <div>
                      <h3>{q.title}</h3>
                      <p className="pbs-muted">{q.courseTitle} · {q.mode} · {q.questions.length} MCQs · Pass {q.passingScore}% · {q.submissionsCount} submissions</p>
                    </div>
                    <div className="pbs-actions">
                      <Status value={q.published ? 'Published' : 'Draft'} />
                      <Button quiet onClick={() => setResultsQuiz(q)}>Check results</Button>
                      <Button quiet onClick={() => setQuizDialog(q)}>Edit MCQs</Button>
                    </div>
                  </article>
                ))
              )}
            </Panel>

            <Panel title="Student Project Submissions (Check & Review)">
              {!data.submissions.length ? (
                <Empty title="No project submissions yet" />
              ) : (
                data.submissions.map((sub) => (
                  <article className="pbs-record-row" key={sub.id}>
                    <div>
                      <h3>{sub.studentName} · {sub.courseTitle}</h3>
                      <p className="pbs-muted">Submitted {dateLabel(sub.submittedAt)} · {sub.reviewedAt ? 'Reviewed' : 'Awaiting check'}</p>
                      <ExternalLink href={sub.url}>Open submission</ExternalLink>
                    </div>
                    <Button quiet onClick={() => setReviewSubmission(sub)}>
                      {sub.reviewedAt ? 'Edit feedback' : 'Check & add feedback'}
                    </Button>
                  </article>
                ))
              )}
            </Panel>
          </div>
        )}
      </WorkspaceChrome>

      {passwordOpen && <PasswordForm account={account} onClose={() => setPasswordOpen(false)} onSaved={(updated) => { onAccount(updated); setPasswordOpen(false); setNotice('Password changed.'); }} />}
      {helpOpen && <HelpDialog onClose={() => setHelpOpen(false)} />}

      {reminderDialog && (
        <DialogForm
          title="Send fee reminder by mail"
          detail={`${reminderDialog.studentName} (${reminderDialog.email}) · ${reminderDialog.courseTitle}`}
          submit="Send reminder email"
          onClose={() => setReminderDialog(undefined)}
          onSubmit={async (form) => {
            await send('/coordinator/fee-reminder', { enrollmentId: reminderDialog.enrollmentId, note: value(form, 'note') });
            setReminderDialog(undefined);
            setNotice(`Fee reminder email sent to ${reminderDialog.studentName}.`);
            await refresh();
          }}
        >
          <p className="pbs-muted">PBS will email a polite fee reminder asking the student to open their portal’s Fees &amp; payments page to check their statement and submit their reference.</p>
          <Field label="Optional polite note from coordinator">
            <textarea name="note" rows={3} maxLength={500} placeholder="e.g. Please complete your pending installment before the upcoming batch session." />
          </Field>
        </DialogForm>
      )}

      {assessmentCourse && (
        <CoordinatorAssessmentDialog
          course={assessmentCourse}
          onClose={() => setAssessmentCourse(undefined)}
          onSaved={async () => { setAssessmentCourse(undefined); setNotice('Final course assessment saved.'); await refresh(); }}
        />
      )}

      {quizDialog && data && (
        <CoordinatorQuizDialog
          courses={data.courses}
          quiz={quizDialog === 'new' ? undefined : quizDialog}
          onClose={() => setQuizDialog(undefined)}
          onSaved={async () => { setQuizDialog(undefined); setNotice('MCQ test saved.'); await refresh(); }}
        />
      )}

      {resultsQuiz && (
        <CoordinatorQuizResultsDialog
          quiz={resultsQuiz}
          onClose={() => setResultsQuiz(undefined)}
        />
      )}

      {reviewSubmission && (
        <DialogForm
          title="Check project submission"
          detail={`${reviewSubmission.studentName} · ${reviewSubmission.courseTitle}`}
          submit="Save feedback"
          onClose={() => setReviewSubmission(undefined)}
          onSubmit={async (form) => {
            await send(`/coordinator/assignments/${reviewSubmission.id}`, { feedback: value(form, 'feedback') }, 'PATCH');
            setReviewSubmission(undefined);
            setNotice('Project feedback published.');
            await refresh();
          }}
        >
          <ExternalLink href={reviewSubmission.url}>Open student submission</ExternalLink>
          {reviewSubmission.note && <p className="pbs-muted pbs-pre-wrap">{reviewSubmission.note}</p>}
          <Field label="Review feedback">
            <textarea name="feedback" rows={4} maxLength={4000} defaultValue={reviewSubmission.feedback} required />
          </Field>
        </DialogForm>
      )}
    </>
  );
}

function CoordinatorAssessmentDialog({ course, onClose, onSaved }: { course: Course; onClose: () => void; onSaved: () => Promise<void> }) {
  const saved = useApiResource<{ questions: AssessmentQuestion[]; passingScore: number }>(`/coordinator/courses/${course.id}/assessment`);
  if (!saved.data) {
    return <PortalDialog title="Course assessment" onClose={onClose}><p className="pbs-muted">{saved.error || 'Loading assessment…'}</p></PortalDialog>;
  }
  return <CoordinatorAssessmentEditor course={course} initial={saved.data} onClose={onClose} onSaved={onSaved} />;
}

function CoordinatorAssessmentEditor({ course, initial, onClose, onSaved }: { course: Course; initial: { questions: AssessmentQuestion[]; passingScore: number }; onClose: () => void; onSaved: () => Promise<void> }) {
  const blank = () => ({ prompt: '', options: ['', '', '', ''], answer: 0, key: crypto.randomUUID() });
  const [questions, setQuestions] = useState(() =>
    initial.questions.length ? initial.questions.map((q) => ({ ...q, key: crypto.randomUUID() })) : [blank()]
  );
  const setQ = (idx: number, patch: Partial<AssessmentQuestion>) =>
    setQuestions((curr) => curr.map((q, i) => (i === idx ? { ...q, ...patch } : q)));

  return (
    <DialogForm
      title="Final course assessment"
      detail={course.title}
      submit="Publish assessment"
      wide
      onClose={onClose}
      onSubmit={async (form) => {
        await send(`/coordinator/courses/${course.id}/assessment`, {
          passingScore: Number(value(form, 'passingScore')),
          questions: questions.map(({ key: _k, ...q }) => q),
        }, 'PUT');
        await onSaved();
      }}
    >
      <Input label="Passing score (%)" name="passingScore" type="number" min="1" max="100" defaultValue={initial.passingScore || 70} required />
      {questions.map((q, idx) => (
        <fieldset className="pbs-inset pbs-live-form" key={q.key}>
          <legend>Question {idx + 1}</legend>
          <Input label="Question prompt" value={q.prompt} onChange={(e) => setQ(idx, { prompt: e.target.value })} maxLength={600} required />
          <div className="pbs-form-grid">
            {q.options.map((opt, pos) => (
              <Input
                key={pos}
                label={`Option ${pos + 1}`}
                value={opt}
                onChange={(e) => setQ(idx, { options: q.options.map((t, i) => (i === pos ? e.target.value : t)) })}
                maxLength={300}
                required
              />
            ))}
          </div>
          <Field label="Correct option">
            <select value={q.answer} onChange={(e) => setQ(idx, { answer: Number(e.target.value) })}>
              {q.options.map((_, i) => <option key={i} value={i}>Option {i + 1}</option>)}
            </select>
          </Field>
          {questions.length > 1 && <Button quiet onClick={() => setQuestions((c) => c.filter((item) => item.key !== q.key))}><X size={15} /> Remove</Button>}
        </fieldset>
      ))}
      <Button quiet disabled={questions.length >= 50} onClick={() => setQuestions((c) => [...c, blank()])}><Plus size={15} /> Add question</Button>
    </DialogForm>
  );
}

function CoordinatorQuizDialog({ courses, quiz, onClose, onSaved }: { courses: Course[]; quiz?: CoordinatorQuiz; onClose: () => void; onSaved: () => Promise<void> }) {
  const blank = () => ({ text: '', options: ['', '', '', ''], answer: 0, explanation: '', key: crypto.randomUUID() });
  const [courseId, setCourseId] = useState(quiz?.courseId || courses[0]?.id || '');
  const [questions, setQuestions] = useState(() =>
    quiz?.questions.length ? quiz.questions.map((q) => ({ ...q, explanation: q.explanation || '', key: crypto.randomUUID() })) : [blank()]
  );
  const setQ = (idx: number, patch: Partial<{ text: string; options: string[]; answer: number; explanation: string }>) =>
    setQuestions((curr) => curr.map((q, i) => (i === idx ? { ...q, ...patch } : q)));

  return (
    <DialogForm
      title={quiz ? 'Edit MCQ test' : 'Create MCQ test'}
      submit="Save MCQ test"
      wide
      onClose={onClose}
      onSubmit={async (form) => {
        await send('/coordinator/quizzes', {
          id: quiz?.id,
          courseId,
          scope: 'course',
          title: value(form, 'title'),
          instructions: value(form, 'instructions'),
          mode: value(form, 'mode'),
          passingScore: Number(value(form, 'passingScore')),
          timeLimit: Number(value(form, 'timeLimit') || 0),
          maxAttempts: Number(value(form, 'maxAttempts') || 0),
          published: form.has('published'),
          reviewReleased: form.has('reviewReleased'),
          questions: questions.map(({ key: _k, ...q }) => q),
        });
        await onSaved();
      }}
    >
      <div className="pbs-form-grid">
        <Field label="Course">
          <select value={courseId} disabled={Boolean(quiz)} onChange={(e) => setCourseId(e.target.value)}>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </Field>
        <Field label="Test type">
          <select name="mode" defaultValue={quiz?.mode || 'practice'}>
            <option value="practice">Practice MCQ test</option>
            <option value="assignment">Graded MCQ assignment</option>
          </select>
        </Field>
      </div>
      <Input label="Test title" name="title" defaultValue={quiz?.title} maxLength={180} required />
      <div className="pbs-form-grid">
        <Input label="Passing score (%)" name="passingScore" type="number" min="1" max="100" defaultValue={quiz?.passingScore ?? 70} required />
        <Input label="Time limit (minutes, 0 = none)" name="timeLimit" type="number" min="0" max="180" defaultValue={quiz?.timeLimit ?? 0} />
        <Input label="Max attempts (0 = unlimited)" name="maxAttempts" type="number" min="0" max="100" defaultValue={quiz?.maxAttempts ?? 0} />
      </div>
      <Field label="Instructions (optional)"><textarea name="instructions" rows={2} defaultValue={quiz?.instructions} maxLength={4000} /></Field>
      {questions.map((q, idx) => (
        <fieldset className="pbs-inset pbs-live-form" key={q.key}>
          <legend>MCQ {idx + 1}</legend>
          <Input label="Question" value={q.text} onChange={(e) => setQ(idx, { text: e.target.value })} maxLength={2000} required />
          <div className="pbs-form-grid">
            {q.options.map((opt, pos) => (
              <Input key={pos} label={`Option ${pos + 1}`} value={opt} onChange={(e) => setQ(idx, { options: q.options.map((t, i) => (i === pos ? e.target.value : t)) })} maxLength={400} required />
            ))}
          </div>
          <div className="pbs-form-grid">
            <Field label="Correct option">
              <select value={q.answer} onChange={(e) => setQ(idx, { answer: Number(e.target.value) })}>
                {q.options.map((_, i) => <option key={i} value={i}>Option {i + 1}</option>)}
              </select>
            </Field>
            <Input label="Answer explanation (optional)" value={q.explanation} onChange={(e) => setQ(idx, { explanation: e.target.value })} maxLength={2500} />
          </div>
          {questions.length > 1 && <Button quiet onClick={() => setQuestions((c) => c.filter((item) => item.key !== q.key))}><X size={15} /> Remove</Button>}
        </fieldset>
      ))}
      <Button quiet disabled={questions.length >= 30} onClick={() => setQuestions((c) => [...c, blank()])}><Plus size={15} /> Add MCQ</Button>
      <label className="pbs-check"><input type="checkbox" name="published" defaultChecked={quiz ? quiz.published : true} /> Publish for students</label>
      <label className="pbs-check"><input type="checkbox" name="reviewReleased" defaultChecked={quiz ? quiz.reviewReleased : true} /> Show correct answers after submission</label>
    </DialogForm>
  );
}

function CoordinatorQuizResultsDialog({ quiz, onClose }: { quiz: CoordinatorQuiz; onClose: () => void }) {
  const { data, error, refresh } = useApiResource<{
    attempts: { id: string; name: string; email: string; status: string; score: number | null; passed: boolean | null; submittedAt: string; feedback: string }[];
  }>(`/coordinator/quizzes/${quiz.id}/results`);
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  return (
    <PortalDialog title={`Results — ${quiz.title}`} className="pbs-dialog-wide" onClose={onClose}>
      <FormError error={error} />
      {data && !data.attempts.length && <Empty title="No student attempts yet" />}
      <div className="pbs-live-stack">
        {data?.attempts.map((a) => (
          <article className="pbs-inset pbs-live-stack" key={a.id}>
            <div className="pbs-section-top">
              <div>
                <strong>{a.name}</strong> <span className="pbs-muted">({a.email})</span>
                <p className="pbs-muted pbs-small">{a.status === 'submitted' ? `Submitted ${dateTimeLabel(a.submittedAt)} · Score ${a.score}%` : 'In progress'}</p>
              </div>
              <Status value={a.passed === true ? 'Passed' : a.passed === false ? 'Needs retry' : a.status} />
            </div>
            {a.status === 'submitted' && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  style={{ flex: '1 1 240px', padding: '8px 12px', borderRadius: 8, border: '1px solid #c5d4e2' }}
                  placeholder="Add coordinator feedback…"
                  defaultValue={a.feedback}
                  onChange={(e) => setFeedback((prev) => ({ ...prev, [a.id]: e.target.value }))}
                />
                <Button
                  quiet
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await send(`/coordinator/quiz-attempts/${a.id}/feedback`, { feedback: feedback[a.id] ?? a.feedback }, 'PATCH');
                      await refresh();
                    } finally { setBusy(false); }
                  }}
                >
                  Save feedback
                </Button>
              </div>
            )}
          </article>
        ))}
      </div>
    </PortalDialog>
  );
}
