import { useState } from 'react';
import {
  BellRing, BriefcaseBusiness, CheckCircle2, CircleHelp, ClipboardList, FileCheck2,
  KeyRound, LifeBuoy, LogOut, Mail, Plus, RefreshCw, Send, UserPlus, UserRound, Users
} from 'lucide-react';
import { WorkspaceChrome, type WorkspaceNavGroup } from '../components/student-dashboard/WorkspaceChrome';
import { AdminProfileForm, HelpDialog, PasswordForm } from './AccountForms';
import { JobMailBuilder } from './JobMailBuilder';
import { messageFrom, send } from './api';
import type { QuizQuestion } from './education-types';
import type { Account } from './types';
import { Button, dateTimeLabel, DialogForm, Empty, Field, FormError, Input, Panel, Status, useApiResource, value } from './ui';
import './roles-tickets.css';

type Page = 'overview' | 'enrollments' | 'jobs' | 'fees' | 'tickets' | 'assessments' | 'students';

interface CoordinatorQuiz {
  id: string; courseId: string; courseTitle: string; scope: string;
  moduleId: string | null; lessonId: string | null; title: string; instructions: string;
  mode: 'practice' | 'assignment'; questions: QuizQuestion[]; passingScore: number;
  maxAttempts: number; timeLimit: number; reviewReleased: boolean; published: boolean;
  submissionsCount: number;
}

interface CoordinatorWorkspaceData {
  assignments: { id: string; courseId: string; courseTitle: string; batchId: string; batchName: string; assignedAt: string }[];
  courses: { id: string; title: string; category: string; modules: { id: string; title: string }[] }[];
  batches: { id: string; courseId: string; name: string; status: string }[];
  students: {
    id: string; name: string; email: string; phone: string; rollNumber: string;
    courseId: string; courseTitle: string; batchName: string; status: string;
  }[];
  outstandingFeeStudents: {
    enrollmentId: string; studentId: string; studentName: string; email: string;
    courseId: string; courseTitle: string; batchName: string; lastReminderAt: string;
  }[];
  tickets: {
    id: string; studentId: string; studentName: string; studentEmail: string;
    courseId: string; courseTitle: string; category: string; subject: string; description: string;
    status: 'open' | 'in_progress' | 'resolved'; resolvedByName: string;
    createdAt: string; updatedAt: string;
    messages: { id: string; senderName: string; senderRole: string; body: string; createdAt: string }[];
  }[];
  quizzes: CoordinatorQuiz[];
  submissions: {
    id: string; studentId: string; studentName: string; courseId: string; courseTitle: string;
    url: string; note: string; feedback: string; submittedAt: string; reviewedAt: string;
  }[];
  mailReady: boolean;
}

const CATEGORY_LABELS: Record<string, string> = {
  revit_install: 'Revit Installation',
  software: 'Software / Plugin Issue',
  website: 'Website / Portal Issue',
  other: 'Other Issue',
};

const groups: WorkspaceNavGroup<Page>[] = [
  {
    label: 'Coordinator Desk',
    pages: [
      { id: 'overview', label: 'Desk overview', icon: ClipboardList },
      { id: 'enrollments', label: 'Enroll students', icon: UserPlus },
      { id: 'jobs', label: 'Job campaigns & mail', icon: BriefcaseBusiness },
      { id: 'fees', label: 'Fee reminders', icon: BellRing },
      { id: 'tickets', label: 'Support tickets', icon: LifeBuoy },
      { id: 'assessments', label: 'MCQs & project checks', icon: FileCheck2 },
      { id: 'students', label: 'Assigned students', icon: Users },
    ],
  },
];

type Dialog =
  | { kind: 'enroll' }
  | { kind: 'reminder'; item: CoordinatorWorkspaceData['outstandingFeeStudents'][number] }
  | { kind: 'quiz'; quiz?: CoordinatorQuiz }
  | { kind: 'quiz-results'; quiz: CoordinatorQuiz }
  | { kind: 'review-project'; sub: CoordinatorWorkspaceData['submissions'][number] }
  | { kind: 'profile' | 'password' | 'help' };

export function CoordinatorWorkspace({ account, onAccount, onSignOut }: {
  account: Account; onAccount: (account: Account) => void; onSignOut: () => void;
}) {
  const [page, setPage] = useState<Page>('overview');
  const [dialog, setDialog] = useState<Dialog>();
  const [ticketFilter, setTicketFilter] = useState<'all' | 'open' | 'in_progress' | 'resolved'>('all');
  const [replyDraft, setReplyDraft] = useState<Record<string, string>>({});
  const [quizAttempts, setQuizAttempts] = useState<{ id: string; name: string; email: string; score: number | null; passed: boolean | null; feedback: string; submittedAt: string }[]>([]);
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');
  const [busy, setBusy] = useState(false);

  const { data, error, refresh } = useApiResource<CoordinatorWorkspaceData>('/coordinator/workspace');

  const close = () => setDialog(undefined);
  async function saved(msg = 'Saved.') {
    await refresh();
    close();
    setOpError('');
    setNotice(msg);
  }

  async function replyTicket(ticketId: string) {
    const body = (replyDraft[ticketId] || '').trim();
    if (!body) return;
    setBusy(true); setOpError('');
    try {
      await send(`/tickets/${ticketId}/reply`, { body });
      setReplyDraft((prev) => ({ ...prev, [ticketId]: '' }));
      await refresh();
      setNotice('Reply sent on support ticket.');
    } catch (e) { setOpError(messageFrom(e)); } finally { setBusy(false); }
  }

  async function setTicketStatus(ticketId: string, status: 'open' | 'in_progress' | 'resolved') {
    setBusy(true); setOpError('');
    try {
      await send(`/tickets/${ticketId}/status`, { status }, 'PATCH');
      await refresh();
      setNotice(`Ticket marked ${status.replace('_', ' ')}.`);
    } catch (e) { setOpError(messageFrom(e)); } finally { setBusy(false); }
  }

  async function openQuizResults(quiz: CoordinatorQuiz) {
    setOpError('');
    try {
      const res = await send<{ attempts: typeof quizAttempts }>(`/coordinator/quizzes/${quiz.id}/results`, undefined, 'GET');
      setQuizAttempts(res.attempts || []);
      setDialog({ kind: 'quiz-results', quiz });
    } catch (e) { setOpError(messageFrom(e)); }
  }

  const openTickets = (data?.tickets || []).filter((t) => t.status !== 'resolved');
  const visibleTickets = (data?.tickets || []).filter((t) => ticketFilter === 'all' || t.status === ticketFilter);

  return (
    <WorkspaceChrome
      groups={groups}
      activePage={page}
      onNavigate={(p) => { setPage(p); setNotice(''); setOpError(''); window.scrollTo({ top: 0, behavior: 'instant' }); }}
      userName={account.name}
      workspaceLabel="Coordinator Workspace"
      onHelp={() => setDialog({ kind: 'help' })}
      searchActions={[
        { label: 'Enroll student (pending Admin approval)', icon: UserPlus, run: () => setPage('enrollments') },
        { label: 'Job campaigns & mail', icon: BriefcaseBusiness, run: () => setPage('jobs') },
        { label: 'Fee reminders', icon: BellRing, run: () => setPage('fees') },
        { label: 'Support tickets', icon: LifeBuoy, run: () => setPage('tickets') },
        { label: 'MCQs & project checks', icon: FileCheck2, run: () => setPage('assessments') },
      ]}
      accountActions={[
        { label: 'Edit profile', icon: UserRound, run: () => setDialog({ kind: 'profile' }) },
        { label: 'Change password', icon: KeyRound, run: () => setDialog({ kind: 'password' }) },
        { label: 'PBS support', icon: CircleHelp, run: () => setDialog({ kind: 'help' }) },
        { label: 'Sign out', icon: LogOut, run: onSignOut },
      ]}
    >
      <FormError error={error || opError} />
      {notice && <p className="pbs-form-status pbs-notice" role="status">{notice}</p>}
      {!data && !error && <p className="pbs-muted" role="status">Loading coordinator workspace…</p>}

      {data && (
        <div className="pbs-live-stack">
          <div className="pbs-kpi-strip">
            <div className="pbs-kpi-tile"><strong>{data.students.length}</strong><span>Assigned Students</span></div>
            <div className="pbs-kpi-tile"><strong>{openTickets.length}</strong><span>Active Support Tickets</span></div>
            <div className="pbs-kpi-tile"><strong>{data.outstandingFeeStudents.length}</strong><span>Fee Reminder Queue</span></div>
            <div className="pbs-kpi-tile"><strong>{data.quizzes.length}</strong><span>MCQ Tests</span></div>
          </div>

          {page === 'overview' && (
            <div className="pbs-live-stack">
              <Panel title="Coordinator quick actions">
                <p className="pbs-muted">
                  Enroll students at the default course fee for Admin fee/access approval, send job opportunity emails, email gentle fee reminders, resolve student support tickets, and manage MCQ tests &amp; project checks.
                </p>
                <div className="pbs-actions">
                  <Button onClick={() => setDialog({ kind: 'enroll' })}><UserPlus size={16} /> Enroll student</Button>
                  <Button quiet onClick={() => setPage('jobs')}><Mail size={16} /> Job campaigns</Button>
                  <Button quiet onClick={() => setPage('fees')}><BellRing size={16} /> Fee reminders ({data.outstandingFeeStudents.length})</Button>
                  <Button quiet onClick={() => setPage('tickets')}><LifeBuoy size={16} /> Support tickets ({openTickets.length})</Button>
                  <Button quiet onClick={() => setPage('assessments')}><FileCheck2 size={16} /> MCQs &amp; checks</Button>
                </div>
              </Panel>

              <Panel title="Pending support tickets">
                {!openTickets.length ? (
                  <Empty title="All support tickets resolved" />
                ) : (
                  openTickets.slice(0, 5).map((t) => (
                    <article className="pbs-record-row" key={t.id}>
                      <div>
                        <span className="pbs-category-pill">{CATEGORY_LABELS[t.category] || t.category}</span>
                        <h3 style={{ margin: '4px 0 2px' }}>{t.subject}</h3>
                        <p className="pbs-muted pbs-small">{t.studentName} · {dateTimeLabel(t.createdAt)}</p>
                      </div>
                      <Button onClick={() => setPage('tickets')}>Open thread</Button>
                    </article>
                  ))
                )}
              </Panel>
            </div>
          )}

          {page === 'enrollments' && (
            <Panel
              title="Submit student enrollment (pending Admin approval)"
              action={<Button onClick={() => setDialog({ kind: 'enroll' })}><Plus size={16} /> Enroll student</Button>}
            >
              <p className="pbs-muted">
                Enrollments submitted by a Coordinator are recorded at the default course fee and placed in <strong>Pending Admin approval</strong> so the Administrator can verify fees and grant course access.
              </p>
              <div className="pbs-actions">
                <Button onClick={() => setDialog({ kind: 'enroll' })}><UserPlus size={16} /> New student enrollment</Button>
                <Button quiet onClick={() => void refresh()}><RefreshCw size={15} /> Refresh</Button>
              </div>
            </Panel>
          )}

          {page === 'jobs' && (
            <JobMailBuilder
              courses={data.courses}
              students={data.students.map((s) => ({ id: s.id, name: s.name, email: s.email }))}
              mailReady={data.mailReady}
            />
          )}

          {page === 'fees' && (
            <Panel title="Fee reminders (email notifications)">
              <p className="pbs-muted">
                Send a polite email reminder to enrolled students with pending balances to check their portal and submit their payment reference. Fee amounts are managed by the Administrator.
              </p>
              {!data.outstandingFeeStudents.length ? (
                <Empty title="No pending fee reminders in your assigned courses" />
              ) : (
                data.outstandingFeeStudents.map((item) => (
                  <article className="pbs-record-row" key={item.enrollmentId}>
                    <div>
                      <h3>{item.studentName}</h3>
                      <p className="pbs-muted pbs-small">{item.email} · {item.courseTitle}{item.batchName ? ` · ${item.batchName}` : ''}</p>
                      <p className="pbs-muted pbs-small">
                        {item.lastReminderAt ? `Last email reminder sent ${dateTimeLabel(item.lastReminderAt)}` : 'No reminder email sent yet'}
                      </p>
                    </div>
                    <Button disabled={!data.mailReady} onClick={() => setDialog({ kind: 'reminder', item })}>
                      <Mail size={15} /> Send fee reminder email
                    </Button>
                  </article>
                ))
              )}
            </Panel>
          )}

          {page === 'tickets' && (
            <Panel
              title="Student support tickets (Revit installation, software & website)"
              action={
                <select value={ticketFilter} onChange={(e) => setTicketFilter(e.target.value as typeof ticketFilter)} aria-label="Filter tickets">
                  <option value="all">All tickets ({data.tickets.length})</option>
                  <option value="open">Open</option>
                  <option value="in_progress">In progress</option>
                  <option value="resolved">Resolved</option>
                </select>
              }
            >
              {!visibleTickets.length ? (
                <Empty title="No support tickets matching this filter" />
              ) : (
                <div className="pbs-live-stack">
                  {visibleTickets.map((t) => (
                    <article className="pbs-ticket-card" key={t.id}>
                      <div className="pbs-section-top">
                        <div>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span className="pbs-category-pill">{CATEGORY_LABELS[t.category] || t.category}</span>
                            <Status value={t.status === 'in_progress' ? 'In progress' : t.status === 'resolved' ? 'Resolved' : 'Open'} />
                            {t.courseTitle && <span className="pbs-muted pbs-small">{t.courseTitle}</span>}
                          </div>
                          <h3 style={{ margin: '6px 0 2px' }}>{t.subject}</h3>
                          <p className="pbs-muted pbs-small">
                            {t.studentName} ({t.studentEmail}) · Opened {dateTimeLabel(t.createdAt)}
                            {t.resolvedByName ? ` · Resolved by ${t.resolvedByName}` : ''}
                          </p>
                        </div>
                        <div className="pbs-actions">
                          {t.status !== 'resolved' ? (
                            <Button quiet disabled={busy} onClick={() => void setTicketStatus(t.id, 'resolved')}>
                              <CheckCircle2 size={15} /> Resolve ticket
                            </Button>
                          ) : (
                            <Button quiet disabled={busy} onClick={() => void setTicketStatus(t.id, 'open')}>
                              Reopen
                            </Button>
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
                          placeholder="Write your response to help the student…"
                          value={replyDraft[t.id] || ''}
                          onChange={(e) => setReplyDraft((prev) => ({ ...prev, [t.id]: e.target.value }))}
                        />
                        <Button disabled={busy || !(replyDraft[t.id] || '').trim()} onClick={() => void replyTicket(t.id)}>
                          <Send size={14} /> Send reply
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </Panel>
          )}

          {page === 'assessments' && (
            <div className="pbs-live-stack">
              <Panel
                title="MCQ tests & assessments"
                action={<Button onClick={() => setDialog({ kind: 'quiz' })}><Plus size={16} /> Create MCQ test</Button>}
              >
                {!data.quizzes.length ? (
                  <Empty title="No MCQ tests created yet">Create an MCQ test for your assigned courses.</Empty>
                ) : (
                  data.quizzes.map((q) => (
                    <article className="pbs-record-row" key={q.id}>
                      <div>
                        <h3>{q.title}</h3>
                        <p className="pbs-muted pbs-small">
                          {q.courseTitle} · {q.questions.length} questions · Pass {q.passingScore}% · {q.submissionsCount} submitted
                        </p>
                      </div>
                      <div className="pbs-actions">
                        <Button quiet onClick={() => void openQuizResults(q)}>Results ({q.submissionsCount})</Button>
                        <Button quiet onClick={() => setDialog({ kind: 'quiz', quiz: q })}>Edit</Button>
                      </div>
                    </article>
                  ))
                )}
              </Panel>

              <Panel title="Student project submissions & checks">
                {!data.submissions.length ? (
                  <Empty title="No project submissions yet" />
                ) : (
                  data.submissions.map((sub) => (
                    <article className="pbs-record-row" key={sub.id}>
                      <div>
                        <h3>{sub.studentName}</h3>
                        <p className="pbs-muted pbs-small">{sub.courseTitle} · {dateTimeLabel(sub.submittedAt)}</p>
                        <a className="pbs-text-button" href={sub.url} target="_blank" rel="noopener noreferrer">Open submission ↗</a>
                        {sub.feedback && <p className="pbs-muted pbs-small">Feedback: {sub.feedback}</p>}
                      </div>
                      <Button quiet onClick={() => setDialog({ kind: 'review-project', sub })}>
                        {sub.reviewedAt ? 'Edit check / feedback' : 'Add check / feedback'}
                      </Button>
                    </article>
                  ))
                )}
              </Panel>
            </div>
          )}

          {page === 'students' && (
            <Panel title="Assigned students">
              {!data.students.length ? (
                <Empty title="No students in assigned courses/batches yet" />
              ) : (
                <div className="pbs-table-scroll">
                  <table className="pbs-table">
                    <thead>
                      <tr><th>Student</th><th>Student ID</th><th>Course</th><th>Batch</th><th>Status</th></tr>
                    </thead>
                    <tbody>
                      {data.students.map((s) => (
                        <tr key={`${s.courseId}:${s.id}`}>
                          <td><strong>{s.name}</strong><small>{s.email}{s.phone ? ` · ${s.phone}` : ''}</small></td>
                          <td>{s.rollNumber || s.id}</td>
                          <td>{s.courseTitle}</td>
                          <td><span className="pbs-assignment-chip">{s.batchName}</span></td>
                          <td><Status value={s.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}
        </div>
      )}

      {dialog?.kind === 'enroll' && (
        <DialogForm
          title="Enroll student (pending Admin approval)"
          submit="Submit for Admin approval"
          onClose={close}
          onSubmit={async (form) => {
            const res = await send<{ message: string }>('/coordinator/enroll', {
              courseId: value(form, 'courseId'),
              batchId: value(form, 'batchId'),
              name: value(form, 'name'),
              email: value(form, 'email'),
              phone: value(form, 'phone'),
            });
            await saved(res.message);
          }}
        >
          <Field label="Course">
            <select name="courseId" defaultValue={data?.courses[0]?.id || ''}>
              {data?.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </Field>
          <Field label="Batch (optional)">
            <select name="batchId" defaultValue="">
              <option value="">Assign later / general</option>
              {data?.batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          <Input label="Student full name" name="name" maxLength={120} required />
          <Input label="Student email" name="email" type="email" required />
          <Input label="Phone / WhatsApp (optional)" name="phone" type="tel" />
        </DialogForm>
      )}

      {dialog?.kind === 'reminder' && (
        <DialogForm
          title={`Send fee reminder to ${dialog.item.studentName}`}
          submit="Send reminder email"
          onClose={close}
          onSubmit={async (form) => {
            await send('/coordinator/fee-reminder', {
              enrollmentId: dialog.item.enrollmentId,
              note: value(form, 'note'),
            });
            await saved(`Fee reminder email sent to ${dialog.item.studentName}.`);
          }}
        >
          <p className="pbs-muted">
            Course: <strong>{dialog.item.courseTitle}</strong> · Email: <strong>{dialog.item.email}</strong>
          </p>
          <Field label="Optional coordinator note">
            <textarea name="note" rows={3} maxLength={500} placeholder="e.g. Kindly share your payment reference in the portal at your convenience." />
          </Field>
        </DialogForm>
      )}

      {dialog?.kind === 'quiz' && data && (
        <CoordinatorQuizDialog
          quiz={dialog.quiz}
          courses={data.courses}
          onClose={close}
          onSaved={() => saved(dialog.quiz ? 'MCQ test updated.' : 'MCQ test created.')}
        />
      )}

      {dialog?.kind === 'quiz-results' && (
        <PortalDialog title={`Results — ${dialog.quiz.title}`} className="pbs-dialog-wide" onClose={close}>
          <div className="pbs-live-stack">
            {!quizAttempts.length ? (
              <Empty title="No student attempts yet" />
            ) : (
              quizAttempts.map((a) => (
                <div className="pbs-record-row" key={a.id}>
                  <div>
                    <strong>{a.name}</strong>
                    <p className="pbs-muted pbs-small">{a.email} · Score: {a.score ?? 0}% · {a.passed ? 'Passed' : 'Needs review'}</p>
                  </div>
                  <span className="pbs-muted pbs-small">{a.submittedAt ? dateTimeLabel(a.submittedAt) : ''}</span>
                </div>
              ))
            )}
            <div className="pbs-dialog-actions">
              <Button onClick={close}>Close</Button>
            </div>
          </div>
        </PortalDialog>
      )}

      {dialog?.kind === 'review-project' && (
        <DialogForm
          title={`Project check — ${dialog.sub.studentName}`}
          submit="Save check & feedback"
          onClose={close}
          onSubmit={async (form) => {
            await send(`/coordinator/assignments/${dialog.sub.id}`, { feedback: value(form, 'feedback') }, 'PATCH');
            await saved('Project feedback saved.');
          }}
        >
          <p className="pbs-muted">Course: <strong>{dialog.sub.courseTitle}</strong></p>
          <Field label="Coordinator check / feedback">
            <textarea name="feedback" rows={4} maxLength={4000} defaultValue={dialog.sub.feedback} required />
          </Field>
        </DialogForm>
      )}

      {dialog?.kind === 'profile' && <AdminProfileForm account={account} onClose={close} onSaved={async (u) => { onAccount(u); await saved('Profile updated.'); }} />}
      {dialog?.kind === 'password' && <PasswordForm account={account} onClose={close} onSaved={async (u) => { onAccount(u); await saved('Password updated.'); }} />}
      {dialog?.kind === 'help' && <HelpDialog onClose={close} />}
    </WorkspaceChrome>
  );
}

function CoordinatorQuizDialog({
  quiz,
  courses,
  onClose,
  onSaved,
}: {
  quiz?: CoordinatorQuiz;
  courses: CoordinatorWorkspaceData['courses'];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [courseId, setCourseId] = useState(quiz?.courseId || courses[0]?.id || '');
  const [title, setTitle] = useState(quiz?.title || '');
  const [passingScore, setPassingScore] = useState(quiz?.passingScore ?? 70);
  const [questions, setQuestions] = useState<QuizQuestion[]>(() =>
    quiz?.questions?.length
      ? quiz.questions
      : [{ id: 'q1', text: '', options: ['', '', '', ''], answer: 0, explanation: '' }]
  );

  function addQuestion() {
    setQuestions((prev) => [
      ...prev,
      { id: `q${prev.length + 1}`, text: '', options: ['', '', '', ''], answer: 0, explanation: '' },
    ]);
  }

  return (
    <DialogForm
      title={quiz ? `Edit MCQ test — ${quiz.title}` : 'Create MCQ test'}
      submit="Save MCQ test"
      wide
      onClose={onClose}
      onSubmit={async () => {
        await send('/coordinator/quizzes', {
          id: quiz?.id,
          courseId,
          scope: 'course',
          title,
          mode: 'practice',
          passingScore,
          published: true,
          questions,
        });
        await onSaved();
      }}
    >
      <div className="pbs-form-grid">
        <Field label="Course">
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </Field>
        <Input label="Test title" value={title} maxLength={180} required onChange={(e) => setTitle(e.target.value)} />
        <Input label="Passing score (%)" type="number" min="1" max="100" value={String(passingScore)} required onChange={(e) => setPassingScore(Number(e.target.value || 70))} />
      </div>

      {questions.map((q, qi) => (
        <div className="pbs-inset pbs-live-stack" key={q.id}>
          <strong>Question {qi + 1}</strong>
          <Input
            label="Question prompt"
            value={q.text}
            maxLength={2000}
            required
            onChange={(e) => {
              const next = [...questions];
              next[qi] = { ...next[qi], text: e.target.value };
              setQuestions(next);
            }}
          />
          <div className="pbs-form-grid">
            {q.options.map((opt, oi) => (
              <Input
                key={oi}
                label={`Option ${oi + 1}${q.answer === oi ? ' (Correct)' : ''}`}
                value={opt}
                maxLength={400}
                required
                onChange={(e) => {
                  const next = [...questions];
                  const opts = [...next[qi].options];
                  opts[oi] = e.target.value;
                  next[qi] = { ...next[qi], options: opts };
                  setQuestions(next);
                }}
              />
            ))}
          </div>
          <Field label="Correct option">
            <select
              value={String(q.answer)}
              onChange={(e) => {
                const next = [...questions];
                next[qi] = { ...next[qi], answer: Number(e.target.value) };
                setQuestions(next);
              }}
            >
              {q.options.map((_, oi) => <option key={oi} value={String(oi)}>Option {oi + 1}</option>)}
            </select>
          </Field>
        </div>
      ))}

      <div>
        <Button quiet onClick={addQuestion}><Plus size={15} /> Add another question</Button>
      </div>
    </DialogForm>
  );
}
