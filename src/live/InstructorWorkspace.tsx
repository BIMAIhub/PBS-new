import { useState } from 'react';
import {
  ArrowDownToLine, BookOpen, Calendar, CheckCircle2, CircleHelp, ClipboardCheck,
  Clock, ExternalLink as ExtIcon, FolderOpen, KeyRound, LogOut, MessageSquare, Plus, RefreshCw, Send, Trash2, UserRound, Users, Video
} from 'lucide-react';
import { WorkspaceChrome, type WorkspaceNavGroup } from '../components/student-dashboard/WorkspaceChrome';
import { AdminProfileForm, HelpDialog, PasswordForm } from './AccountForms';
import { messageFrom, send } from './api';
import type { Account, Course, Lesson, Module } from './types';
import { Button, dateTimeLabel, DialogForm, Empty, ExternalLink, Field, FormError, Input, Panel, Status, useApiResource, value } from './ui';
import './roles-tickets.css';

type Page = 'overview' | 'courses' | 'students' | 'resources' | 'sessions' | 'messages';

interface InstructorWorkspaceData {
  assignments: { id: string; courseId: string; courseTitle: string; batchId: string; batchName: string; assignedAt: string }[];
  courses: Course[];
  batches: { id: string; courseId: string; name: string; status: string; startsAt: string }[];
  students: {
    studentId: string; studentName: string; email: string; phone: string;
    courseId: string; courseTitle: string; batchId: string; batchName: string;
    completedLessons: number; watchMinutes: number; liveAttended: number;
  }[];
  practiceResources: {
    id: string; courseId: string; courseTitle: string; scope: string;
    moduleId: string | null; lessonId: string | null; moduleTitle?: string; lessonTitle?: string;
    title: string; description: string; kind: string; url: string; published: boolean;
  }[];
  liveSessions: {
    id: string; courseId: string; courseTitle: string; title: string; description: string;
    meetUrl: string; startsAt: string; endsAt: string; status: string; published: boolean;
    topic: string; topicNotes: string; checkedInAt: string; checkInNote: string;
    batches: { id: string; name: string }[];
  }[];
  messages: {
    id: string; courseId: string; courseTitle: string; studentId: string;
    studentName: string; studentEmail: string; senderId: string; senderName: string;
    senderRole: string; subject: string; body: string; createdAt: string;
  }[];
}

const groups: WorkspaceNavGroup<Page>[] = [
  {
    label: 'Teaching Workspace',
    pages: [
      { id: 'overview', label: 'Teaching overview', icon: BookOpen },
      { id: 'courses', label: 'Courses, modules & videos', icon: Video },
      { id: 'students', label: 'Assigned students', icon: Users },
      { id: 'resources', label: 'Practice files', icon: FolderOpen },
      { id: 'sessions', label: 'Live sessions & topics', icon: Calendar },
      { id: 'messages', label: 'Student doubts & Q&A', icon: MessageSquare },
    ],
  },
];

type Dialog =
  | { kind: 'add-module'; courseId: string }
  | { kind: 'edit-module'; courseId: string; mod: Module }
  | { kind: 'add-video'; courseId: string; moduleId: string; lesson?: Lesson }
  | { kind: 'add-resource'; courseId: string; moduleId?: string }
  | { kind: 'edit-topic'; session: InstructorWorkspaceData['liveSessions'][number] }
  | { kind: 'checkin'; session: InstructorWorkspaceData['liveSessions'][number] }
  | { kind: 'reply-msg'; msg: InstructorWorkspaceData['messages'][number] }
  | { kind: 'profile' | 'password' | 'help' };

export function InstructorWorkspace({ account, onAccount, onSignOut }: {
  account: Account; onAccount: (account: Account) => void; onSignOut: () => void;
}) {
  const [page, setPage] = useState<Page>('overview');
  const [dialog, setDialog] = useState<Dialog>();
  const [courseFilter, setCourseFilter] = useState('all');
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');
  const [busy, setBusy] = useState(false);

  const { data, error, refresh } = useApiResource<InstructorWorkspaceData>('/instructor/workspace');

  const close = () => setDialog(undefined);
  async function saved(msg = 'Saved.') {
    await refresh();
    close();
    setOpError('');
    setNotice(msg);
  }

  async function deleteModule(courseId: string, moduleId: string, title: string) {
    if (!window.confirm(`Delete module "${title}" and its lessons?`)) return;
    setBusy(true); setOpError('');
    try {
      await send(`/instructor/courses/${courseId}/modules/${moduleId}`, undefined, 'DELETE');
      await saved('Module deleted.');
    } catch (e) { setOpError(messageFrom(e)); } finally { setBusy(false); }
  }

  async function deleteLesson(courseId: string, lessonId: string, title: string) {
    if (!window.confirm(`Remove video lesson "${title}"?`)) return;
    setBusy(true); setOpError('');
    try {
      await send(`/instructor/courses/${courseId}/lessons/${lessonId}`, undefined, 'DELETE');
      await saved('Video lesson removed.');
    } catch (e) { setOpError(messageFrom(e)); } finally { setBusy(false); }
  }

  async function deleteResource(courseId: string, resourceId: string, title: string) {
    if (!window.confirm(`Delete practice file "${title}"?`)) return;
    setBusy(true); setOpError('');
    try {
      await send(`/instructor/courses/${courseId}/resources/${resourceId}`, undefined, 'DELETE');
      await saved('Practice file removed.');
    } catch (e) { setOpError(messageFrom(e)); } finally { setBusy(false); }
  }

  const filteredCourses = (data?.courses || []).filter((c) => courseFilter === 'all' || c.id === courseFilter);
  const filteredStudents = (data?.students || []).filter((s) => courseFilter === 'all' || s.courseId === courseFilter);
  const filteredResources = (data?.practiceResources || []).filter((r) => courseFilter === 'all' || r.courseId === courseFilter);
  const filteredSessions = (data?.liveSessions || []).filter((s) => courseFilter === 'all' || s.courseId === courseFilter);
  const filteredMessages = (data?.messages || []).filter((m) => courseFilter === 'all' || m.courseId === courseFilter);

  return (
    <WorkspaceChrome
      groups={groups}
      activePage={page}
      onNavigate={(p) => { setPage(p); setNotice(''); setOpError(''); window.scrollTo({ top: 0, behavior: 'instant' }); }}
      userName={account.name}
      workspaceLabel="Instructor Workspace"
      onHelp={() => setDialog({ kind: 'help' })}
      searchActions={[
        { label: 'Courses, modules & videos', icon: Video, run: () => setPage('courses') },
        { label: 'Assigned students', icon: Users, run: () => setPage('students') },
        { label: 'Practice files', icon: FolderOpen, run: () => setPage('resources') },
        { label: 'Live sessions & topics', icon: Calendar, run: () => setPage('sessions') },
        { label: 'Student doubts & Q&A', icon: MessageSquare, run: () => setPage('messages') },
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
      {!data && !error && <p className="pbs-muted" role="status">Loading instructor workspace…</p>}

      {data && (
        <div className="pbs-live-stack">
          <div className="pbs-kpi-strip">
            <div className="pbs-kpi-tile"><strong>{data.courses.length}</strong><span>Assigned Courses</span></div>
            <div className="pbs-kpi-tile"><strong>{data.students.length}</strong><span>Scoped Students</span></div>
            <div className="pbs-kpi-tile"><strong>{data.liveSessions.length}</strong><span>Live Sessions</span></div>
            <div className="pbs-kpi-tile"><strong>{data.messages.filter((m) => m.senderRole === 'student').length}</strong><span>Student Questions</span></div>
          </div>

          <div className="pbs-section-top">
            <div className="pbs-assignment-chips">
              {data.assignments.map((a) => (
                <span className="pbs-assignment-chip" key={a.id}>
                  {a.courseTitle}{a.batchName ? ` · ${a.batchName}` : ' · All batches'}
                </span>
              ))}
            </div>
            <div className="pbs-actions">
              <select
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                aria-label="Filter by assigned course"
              >
                <option value="all">All assigned courses</option>
                {data.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
              <Button quiet onClick={() => void refresh()}><RefreshCw size={15} /> Refresh</Button>
            </div>
          </div>

          {page === 'overview' && (
            <div className="pbs-live-stack">
              <Panel title="Assigned courses at a glance">
                {!filteredCourses.length ? (
                  <Empty title="No courses assigned yet">Ask your PBS Administrator to assign courses or batches to your account under Staff &amp; roles.</Empty>
                ) : (
                  filteredCourses.map((c) => (
                    <article className="pbs-record-row" key={c.id}>
                      <div>
                        <p className="pbs-muted pbs-small">{c.category}</p>
                        <h3>{c.title}</h3>
                        <p className="pbs-muted">
                          {c.modules.length} modules · {c.modules.reduce((sum, m) => sum + m.lessons.length, 0)} video lessons
                        </p>
                      </div>
                      <div className="pbs-actions">
                        <Button onClick={() => { setCourseFilter(c.id); setPage('courses'); }}>Manage modules &amp; videos</Button>
                        <Button quiet onClick={() => { setCourseFilter(c.id); setPage('students'); }}>View students</Button>
                      </div>
                    </article>
                  ))
                )}
              </Panel>

              <Panel title="Upcoming & recent live sessions">
                {!filteredSessions.length ? (
                  <Empty title="No live sessions for assigned courses yet" />
                ) : (
                  filteredSessions.slice(0, 6).map((s) => (
                    <article className="pbs-calendar-card" key={s.id}>
                      <div className="pbs-section-top">
                        <div>
                          <p className="pbs-muted pbs-small">{s.courseTitle} · {dateTimeLabel(s.startsAt)}</p>
                          <h3 style={{ margin: '2px 0' }}>{s.title}</h3>
                        </div>
                        <div className="pbs-actions">
                          {s.checkedInAt ? <Status value="Checked in" /> : <Status value={s.status} />}
                          <Button quiet onClick={() => setDialog({ kind: 'edit-topic', session: s })}>Set topic</Button>
                          <Button onClick={() => setDialog({ kind: 'checkin', session: s })}>
                            <ClipboardCheck size={15} /> {s.checkedInAt ? 'Update check-in' : 'Mark attendance'}
                          </Button>
                        </div>
                      </div>
                      <div className="pbs-topic-box">
                        <strong>Session topic:</strong> {s.topic || 'Not set yet — click Set topic to announce what you will cover.'}
                      </div>
                    </article>
                  ))
                )}
              </Panel>
            </div>
          )}

          {page === 'courses' && (
            <Panel
              title="Courses, modules & video lessons"
              action={
                filteredCourses.length === 1 && (
                  <Button onClick={() => setDialog({ kind: 'add-module', courseId: filteredCourses[0].id })}>
                    <Plus size={16} /> Add module
                  </Button>
                )
              }
            >
              {!filteredCourses.length ? (
                <Empty title="No assigned courses yet">Ask the PBS Administrator to assign courses to your instructor account.</Empty>
              ) : (
                filteredCourses.map((course) => (
                  <article className="pbs-course-admin" key={course.id}>
                    <div className="pbs-section-top">
                      <div>
                        <p className="pbs-muted pbs-small">{course.category}</p>
                        <h3>{course.title}</h3>
                      </div>
                      <Button onClick={() => setDialog({ kind: 'add-module', courseId: course.id })}>
                        <Plus size={16} /> Add module
                      </Button>
                    </div>

                    {!course.modules.length && <p className="pbs-muted">No modules yet. Add your first module above.</p>}

                    {course.modules.map((mod) => (
                      <div className="pbs-inset pbs-live-stack" key={mod.id}>
                        <div className="pbs-section-top">
                          <strong>{mod.title}</strong>
                          <div className="pbs-actions">
                            <Button quiet onClick={() => setDialog({ kind: 'add-video', courseId: course.id, moduleId: mod.id })}>
                              <Plus size={14} /> Add video
                            </Button>
                            <Button quiet onClick={() => setDialog({ kind: 'add-resource', courseId: course.id, moduleId: mod.id })}>
                              <ArrowDownToLine size={14} /> Add practice file
                            </Button>
                            <Button quiet onClick={() => setDialog({ kind: 'edit-module', courseId: course.id, mod })}>Rename</Button>
                            <Button quiet disabled={busy} onClick={() => void deleteModule(course.id, mod.id, mod.title)}>
                              <Trash2 size={14} /> Delete
                            </Button>
                          </div>
                        </div>

                        {mod.lessons.map((lesson, idx) => (
                          <div className="pbs-record-row" key={lesson.id}>
                            <div>
                              <strong>{String(idx + 1).padStart(2, '0')}. {lesson.title}</strong>
                              <p className="pbs-muted pbs-small">
                                {lesson.duration ? `Duration: ${lesson.duration} · ` : ''}
                                {lesson.url ? <ExternalLink href={lesson.url}>Watch video link</ExternalLink> : 'Uploaded course video'}
                              </p>
                            </div>
                            <div className="pbs-actions">
                              <Button quiet onClick={() => setDialog({ kind: 'add-video', courseId: course.id, moduleId: mod.id, lesson })}>
                                Edit / Replace
                              </Button>
                              <Button quiet disabled={busy} onClick={() => void deleteLesson(course.id, lesson.id, lesson.title)}>
                                <Trash2 size={14} /> Remove
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </article>
                ))
              )}
            </Panel>
          )}

          {page === 'students' && (
            <Panel title="Assigned students (learning progress & attendance)">
              <p className="pbs-muted">
                Showing enrolled students within your assigned courses and batches. Fee amounts and payment receipts are restricted to the Administration desk.
              </p>
              {!filteredStudents.length ? (
                <Empty title="No students in your assigned courses/batches yet" />
              ) : (
                <div className="pbs-table-scroll">
                  <table className="pbs-table">
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th>Course</th>
                        <th>Batch</th>
                        <th>Completed Lessons</th>
                        <th>Watch Time</th>
                        <th>Live Sessions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredStudents.map((s) => (
                        <tr key={`${s.courseId}:${s.studentId}`}>
                          <td><strong>{s.studentName}</strong><small>{s.email}{s.phone ? ` · ${s.phone}` : ''}</small></td>
                          <td>{s.courseTitle}</td>
                          <td><span className="pbs-assignment-chip">{s.batchName}</span></td>
                          <td>{s.completedLessons}</td>
                          <td>{s.watchMinutes} min</td>
                          <td>{s.liveAttended} attended</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>
          )}

          {page === 'resources' && (
            <Panel
              title="Course & module practice files"
              action={
                filteredCourses.length > 0 && (
                  <Button onClick={() => setDialog({ kind: 'add-resource', courseId: filteredCourses[0].id })}>
                    <Plus size={16} /> Add practice file
                  </Button>
                )
              }
            >
              {!filteredResources.length ? (
                <Empty title="No practice files shared yet">Share Revit starter models, CAD references, or guides for your assigned courses.</Empty>
              ) : (
                filteredResources.map((r) => (
                  <article className="pbs-record-row" key={r.id}>
                    <div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className="pbs-category-pill">{r.kind}</span>
                        <Status value={r.published ? 'Published' : 'Draft'} />
                      </div>
                      <h3 style={{ margin: '4px 0 2px' }}>{r.title}</h3>
                      <p className="pbs-muted pbs-small">
                        {r.courseTitle}{r.moduleTitle ? ` · ${r.moduleTitle}` : ''}
                      </p>
                      {r.description && <p className="pbs-muted pbs-small">{r.description}</p>}
                      <ExternalLink href={r.url}>Open resource link</ExternalLink>
                    </div>
                    <Button quiet disabled={busy} onClick={() => void deleteResource(r.courseId, r.id, r.title)}>
                      <Trash2 size={14} /> Delete
                    </Button>
                  </article>
                ))
              )}
            </Panel>
          )}

          {page === 'sessions' && (
            <Panel title="Live session schedule, topics & instructor attendance">
              <p className="pbs-muted">
                Update the session discussion topic for students and record your live instructor attendance check-in.
              </p>
              {!filteredSessions.length ? (
                <Empty title="No live sessions scheduled for your assigned courses yet" />
              ) : (
                <div className="pbs-live-stack">
                  {filteredSessions.map((s) => (
                    <article className="pbs-calendar-card" key={s.id}>
                      <div className="pbs-section-top">
                        <div>
                          <p className="pbs-muted pbs-small">{s.courseTitle} · {dateTimeLabel(s.startsAt)}</p>
                          <h3 style={{ margin: '2px 0' }}>{s.title}</h3>
                          <div className="pbs-assignment-chips">
                            {s.batches.map((b) => <span className="pbs-assignment-chip" key={b.id}>{b.name}</span>)}
                          </div>
                        </div>
                        <div className="pbs-actions">
                          {s.checkedInAt ? <Status value="Attended" /> : <Status value={s.status} />}
                          {s.meetUrl && (
                            <a className="pbs-button pbs-button-outline" href={s.meetUrl} target="_blank" rel="noopener noreferrer">
                              <ExtIcon size={14} /> Join link
                            </a>
                          )}
                          <Button quiet onClick={() => setDialog({ kind: 'edit-topic', session: s })}>Edit topic</Button>
                          <Button onClick={() => setDialog({ kind: 'checkin', session: s })}>
                            <ClipboardCheck size={15} /> {s.checkedInAt ? 'Checked in' : 'Mark attendance'}
                          </Button>
                        </div>
                      </div>
                      <div className="pbs-topic-box">
                        <strong>Discussion topic:</strong> {s.topic || 'Not set yet'}
                        {s.topicNotes && <p className="pbs-muted pbs-small" style={{ margin: '4px 0 0' }}>{s.topicNotes}</p>}
                      </div>
                      {s.checkedInAt && (
                        <p className="pbs-muted pbs-small" style={{ margin: 0 }}>
                          <Clock size={12} style={{ verticalAlign: '-1px', marginRight: 4 }} />
                          Attendance recorded at {dateTimeLabel(s.checkedInAt)}{s.checkInNote ? ` · ${s.checkInNote}` : ''}
                        </p>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </Panel>
          )}

          {page === 'messages' && (
            <Panel title="Student doubts & Q&A">
              {!filteredMessages.length ? (
                <Empty title="No student questions yet">Questions asked by students in your assigned courses will appear here.</Empty>
              ) : (
                <div className="pbs-live-stack">
                  {filteredMessages.map((m) => (
                    <article className="pbs-ticket-card" key={m.id}>
                      <div className="pbs-section-top">
                        <div>
                          <span className="pbs-category-pill">{m.courseTitle}</span>
                          <h3 style={{ margin: '6px 0 2px' }}>{m.subject || 'Course question'}</h3>
                          <p className="pbs-muted pbs-small">
                            {m.senderRole === 'student' ? `Asked by ${m.studentName} (${m.studentEmail})` : `Reply by ${m.senderName} to ${m.studentName}`} · {dateTimeLabel(m.createdAt)}
                          </p>
                        </div>
                        {m.senderRole === 'student' && (
                          <Button onClick={() => setDialog({ kind: 'reply-msg', msg: m })}>
                            <Send size={14} /> Reply to student
                          </Button>
                        )}
                      </div>
                      <p className="pbs-ticket-msg-body">{m.body}</p>
                    </article>
                  ))}
                </div>
              )}
            </Panel>
          )}
        </div>
      )}

      {dialog?.kind === 'add-module' && (
        <DialogForm
          title="Add course module"
          submit="Create module"
          onClose={close}
          onSubmit={async (form) => {
            await send(`/instructor/courses/${dialog.courseId}/modules`, { title: value(form, 'title') });
            await saved('Module added.');
          }}
        >
          <Input label="Module title" name="title" maxLength={160} required placeholder="e.g. Module 03 — HVAC Ductwork & Coordination" />
        </DialogForm>
      )}

      {dialog?.kind === 'edit-module' && (
        <DialogForm
          title="Rename module"
          submit="Save title"
          onClose={close}
          onSubmit={async (form) => {
            await send(`/instructor/courses/${dialog.courseId}/modules/${dialog.mod.id}`, { title: value(form, 'title') }, 'PATCH');
            await saved('Module renamed.');
          }}
        >
          <Input label="Module title" name="title" defaultValue={dialog.mod.title} maxLength={160} required />
        </DialogForm>
      )}

      {dialog?.kind === 'add-video' && (
        <DialogForm
          title={dialog.lesson ? `Edit video — ${dialog.lesson.title}` : 'Add video lesson'}
          submit={dialog.lesson ? 'Save video' : 'Add video'}
          onClose={close}
          onSubmit={async (form) => {
            await send(`/instructor/courses/${dialog.courseId}/modules/${dialog.moduleId}/lessons`, {
              replaceId: dialog.lesson?.id || '',
              title: value(form, 'title'),
              url: value(form, 'url'),
              duration: value(form, 'duration'),
              description: value(form, 'description'),
            });
            await saved(dialog.lesson ? 'Video lesson updated.' : 'Video lesson added.');
          }}
        >
          <Input label="Lesson title" name="title" defaultValue={dialog.lesson?.title} maxLength={160} required />
          <Input label="Video link (YouTube, Vimeo, Google Drive, OneDrive, or MP4)" name="url" type="url" defaultValue={dialog.lesson?.url} maxLength={1000} required={!dialog.lesson} />
          <Input label="Duration (optional)" name="duration" defaultValue={dialog.lesson?.duration} maxLength={40} placeholder="e.g. 28 min" />
          <Field label="Lesson notes (optional)">
            <textarea name="description" rows={3} maxLength={3000} defaultValue={dialog.lesson?.description} />
          </Field>
        </DialogForm>
      )}

      {dialog?.kind === 'add-resource' && data && (
        <DialogForm
          title="Share practice resource"
          submit="Save resource"
          onClose={close}
          onSubmit={async (form) => {
            const cid = value(form, 'courseId') || dialog.courseId;
            await send(`/instructor/courses/${cid}/resources`, {
              scope: dialog.moduleId ? 'module' : 'course',
              moduleId: dialog.moduleId || null,
              title: value(form, 'title'),
              kind: value(form, 'kind') || 'model',
              url: value(form, 'url'),
              description: value(form, 'description'),
              published: true,
            });
            await saved('Practice file saved.');
          }}
        >
          <Field label="Course">
            <select name="courseId" defaultValue={dialog.courseId}>
              {data.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </Field>
          <Input label="Resource title" name="title" maxLength={180} required placeholder="e.g. Revit MEP Starter Template R25" />
          <Field label="Type">
            <select name="kind" defaultValue="model">
              <option value="model">BIM / CAD Model</option>
              <option value="document">Guide / Standard PDF</option>
              <option value="reference">Reference Link</option>
            </select>
          </Field>
          <Input label="Resource link (HTTPS)" name="url" type="url" maxLength={1000} required />
          <Field label="Notes (optional)">
            <textarea name="description" rows={3} maxLength={2500} />
          </Field>
        </DialogForm>
      )}

      {dialog?.kind === 'edit-topic' && (
        <DialogForm
          title={`Live session topic — ${dialog.session.title}`}
          submit="Save topic"
          onClose={close}
          onSubmit={async (form) => {
            await send(`/instructor/live-classes/${dialog.session.id}/topic`, {
              topic: value(form, 'topic'),
              notes: value(form, 'notes'),
            }, 'PUT');
            await saved('Live session topic updated.');
          }}
        >
          <Input label="Discussion topic" name="topic" defaultValue={dialog.session.topic} maxLength={300} required placeholder="e.g. Navisworks Clash Detection & MEP Hanger Coordination" />
          <Field label="Session notes / agenda (optional)">
            <textarea name="notes" rows={3} maxLength={2000} defaultValue={dialog.session.topicNotes} />
          </Field>
        </DialogForm>
      )}

      {dialog?.kind === 'checkin' && (
        <DialogForm
          title={`Instructor attendance — ${dialog.session.title}`}
          submit="Confirm attendance"
          onClose={close}
          onSubmit={async (form) => {
            await send(`/instructor/live-classes/${dialog.session.id}/checkin`, {
              note: value(form, 'note'),
            });
            await saved('Live session attendance marked.');
          }}
        >
          <p className="pbs-muted">Course: <strong>{dialog.session.courseTitle}</strong> · {dateTimeLabel(dialog.session.startsAt)}</p>
          <Input label="Attendance note (optional)" name="note" defaultValue={dialog.session.checkInNote} maxLength={400} placeholder="e.g. Conducted 90-min live walkthrough" />
        </DialogForm>
      )}

      {dialog?.kind === 'reply-msg' && (
        <DialogForm
          title={`Reply to ${dialog.msg.studentName}`}
          submit="Send reply"
          onClose={close}
          onSubmit={async (form) => {
            await send('/instructor/messages', {
              courseId: dialog.msg.courseId,
              studentId: dialog.msg.studentId,
              subject: `Re: ${dialog.msg.subject || 'Your question'}`.slice(0, 140),
              body: value(form, 'body'),
            });
            await saved('Reply sent to student.');
          }}
        >
          <p className="pbs-muted"><strong>Student question:</strong> {dialog.msg.body}</p>
          <Field label="Your reply">
            <textarea name="body" rows={4} maxLength={3000} required placeholder="Write a helpful answer for the student…" />
          </Field>
        </DialogForm>
      )}

      {dialog?.kind === 'profile' && <AdminProfileForm account={account} onClose={close} onSaved={async (u) => { onAccount(u); await saved('Profile updated.'); }} />}
      {dialog?.kind === 'password' && <PasswordForm account={account} onClose={close} onSaved={async (u) => { onAccount(u); await saved('Password updated.'); }} />}
      {dialog?.kind === 'help' && <HelpDialog onClose={close} />}
    </WorkspaceChrome>
  );
}
