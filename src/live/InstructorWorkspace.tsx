import { useState } from 'react';
import {
  BookOpen, CalendarDays, CheckCircle2, CircleHelp, FileText, KeyRound, LogOut, MessageSquare, Pencil, Play, Plus, RefreshCw, Send, Trash2, Users, Video
} from 'lucide-react';
import { WorkspaceChrome, type WorkspaceNavGroup } from '../components/student-dashboard/WorkspaceChrome';
import { HelpDialog, PasswordForm } from './AccountForms';
import { Classroom } from './Classroom';
import { messageFrom, send } from './api';
import { resolveCourseCover } from './course-covers';
import type { Account, Course, Lesson, Module } from './types';
import { Button, dateTimeLabel, DialogForm, Empty, ExternalLink, Field, FormError, Input, Panel, Status, useApiResource, value } from './ui';
import './roles-tickets.css';

type Page = 'courses' | 'calendar' | 'students' | 'messages';
const groups: WorkspaceNavGroup<Page>[] = [
  {
    label: 'Instructor Workspace',
    pages: [
      { id: 'courses', label: 'My courses & content', icon: BookOpen },
      { id: 'calendar', label: 'Live sessions calendar', icon: CalendarDays },
      { id: 'students', label: 'My students', icon: Users },
      { id: 'messages', label: 'Student Q&A messages', icon: MessageSquare },
    ],
  },
];

interface InstructorSession {
  id: string; courseId: string; courseTitle: string; title: string; description: string;
  meetUrl: string; startsAt: string; endsAt: string; status: string; published: boolean;
  topic: string; topicNotes: string; topicUpdatedAt: string; checkedInAt: string; checkInNote: string;
  batches: { id: string; name: string }[];
}

interface InstructorData {
  assignments: { courseId: string; courseTitle: string; batchId: string; batchName: string }[];
  courses: Course[];
  batches: { id: string; courseId: string; name: string; status: string }[];
  students: {
    studentId: string; studentName: string; email: string; phone: string;
    courseId: string; courseTitle: string; batchId: string; batchName: string;
    completedLessons: number; watchMinutes: number; liveAttended: number;
  }[];
  practiceResources: {
    id: string; courseId: string; courseTitle: string; scope: 'course' | 'module' | 'lesson';
    moduleId: string | null; lessonId: string | null; moduleTitle?: string; lessonTitle?: string;
    title: string; description: string; kind: string; url: string; published: boolean;
  }[];
  liveSessions: InstructorSession[];
  messages: {
    id: string; courseId: string; courseTitle: string; studentId: string; studentName: string;
    studentEmail: string; senderName: string; senderRole: string; subject: string; body: string; createdAt: string;
  }[];
}

type Dialog =
  | { kind: 'password' | 'help' }
  | { kind: 'preview'; course: Course }
  | { kind: 'module'; course: Course; module?: Module }
  | { kind: 'video'; course: Course; moduleId?: string; lesson?: Lesson }
  | { kind: 'resource'; course: Course }
  | { kind: 'topic'; session: InstructorSession }
  | { kind: 'checkin'; session: InstructorSession }
  | { kind: 'reply'; courseId: string; courseTitle: string; studentId: string; studentName: string; subject?: string };

export function InstructorWorkspace({ account, onAccount, onSignOut }: {
  account: Account; onAccount: (account: Account) => void; onSignOut: () => void;
}) {
  const [page, setPage] = useState<Page>('courses');
  const [dialog, setDialog] = useState<Dialog>();
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');
  const [courseFilter, setCourseFilter] = useState('all');
  const [batchFilter, setBatchFilter] = useState('all');

  const { data, error, refresh } = useApiResource<InstructorData>('/instructor/workspace');

  async function saved(msg: string) {
    setDialog(undefined);
    setOpError('');
    setNotice(msg);
    await refresh();
  }

  async function removeModule(courseId: string, mod: Module) {
    if (!window.confirm(`Delete module "${mod.title}" and its lessons?`)) return;
    try {
      await send(`/instructor/courses/${courseId}/modules/${mod.id}`, undefined, 'DELETE');
      await saved('Module removed.');
    } catch (e) { setOpError(messageFrom(e)); }
  }

  async function removeLesson(courseId: string, lesson: Lesson) {
    if (!window.confirm(`Remove video "${lesson.title}" from this course?`)) return;
    try {
      await send(`/instructor/courses/${courseId}/lessons/${lesson.id}`, undefined, 'DELETE');
      await saved('Video lesson removed.');
    } catch (e) { setOpError(messageFrom(e)); }
  }

  async function removeResource(courseId: string, resourceId: string, title: string) {
    if (!window.confirm(`Remove practice file "${title}"?`)) return;
    try {
      await send(`/instructor/courses/${courseId}/resources/${resourceId}`, undefined, 'DELETE');
      await saved('Practice resource removed.');
    } catch (e) { setOpError(messageFrom(e)); }
  }

  const filteredSessions = (data?.liveSessions || []).filter((s) => {
    if (courseFilter !== 'all' && s.courseId !== courseFilter) return false;
    if (batchFilter !== 'all') {
      if (!s.batches?.length) return true;
      return s.batches.some((b) => b.id === batchFilter);
    }
    return true;
  });

  const filteredStudents = (data?.students || []).filter((s) => {
    if (courseFilter !== 'all' && s.courseId !== courseFilter) return false;
    if (batchFilter !== 'all' && s.batchId !== batchFilter) return false;
    return true;
  });

  return (
    <>
      <WorkspaceChrome
        groups={groups}
        activePage={page}
        onNavigate={(next) => { setPage(next); setNotice(''); setOpError(''); void refresh(); }}
        userName={account.name}
        workspaceLabel="Instructor"
        onHelp={() => setDialog({ kind: 'help' })}
        searchActions={[
          { label: 'My courses & content', icon: BookOpen, run: () => setPage('courses') },
          { label: 'Live sessions calendar', icon: CalendarDays, run: () => setPage('calendar') },
          { label: 'My students', icon: Users, run: () => setPage('students') },
          { label: 'Student Q&A messages', icon: MessageSquare, run: () => setPage('messages') },
        ]}
        accountActions={[
          { label: 'Change password', icon: KeyRound, run: () => setDialog({ kind: 'password' }) },
          { label: 'PBS support', icon: CircleHelp, run: () => setDialog({ kind: 'help' }) },
          { label: 'Sign out', icon: LogOut, run: onSignOut },
        ]}
      >
        <FormError error={error || opError} />
        {notice && <p className="pbs-form-status pbs-notice" role="status">{notice}</p>}
        {!data && !error && <p className="pbs-muted" role="status">Loading your instructor workspace…</p>}

        {data && page === 'courses' && (
          <div className="pbs-live-stack">
            <Panel title="Assigned Courses & Content Authoring" action={<Button quiet onClick={() => void refresh()}><RefreshCw size={15} /> Refresh</Button>}>
              <p className="pbs-muted">Create and manage modules, video lessons, and practice files for courses assigned to you by the Administrator.</p>
              {!data.courses.length && (
                <Empty title="No courses assigned yet">Ask the PBS Administrator to assign courses and batches to your email ({account.email}).</Empty>
              )}
              {data.courses.map((course) => {
                const resources = data.practiceResources.filter((r) => r.courseId === course.id);
                return (
                  <article className="pbs-course-admin" key={course.id}>
                    <div className="pbs-section-top">
                      <div className="pbs-course-admin-lead">
                        <img className="pbs-course-admin-thumb" src={resolveCourseCover(course)} alt={course.title} />
                        <div>
                          <p className="pbs-muted">{course.category}</p>
                          <h3>{course.title}</h3>
                          <p className="pbs-muted">{course.modules.length} modules · {course.modules.reduce((s, m) => s + m.lessons.length, 0)} videos · {resources.length} practice files</p>
                        </div>
                      </div>
                      <Status value={course.published ? 'Published' : 'Draft'} />
                    </div>
                    <div className="pbs-actions">
                      <Button quiet onClick={() => setDialog({ kind: 'module', course })}><Plus size={15} /> Add module</Button>
                      <Button disabled={!course.modules.length} onClick={() => setDialog({ kind: 'video', course })}><Video size={15} /> Add video lesson</Button>
                      <Button quiet onClick={() => setDialog({ kind: 'resource', course })}><FileText size={15} /> Add practice file</Button>
                      <Button quiet disabled={!course.modules.some((m) => m.lessons.length)} onClick={() => setDialog({ kind: 'preview', course })}><Play size={15} /> Preview classroom</Button>
                    </div>

                    <details className="pbs-course-details" open>
                      <summary>Modules, Videos &amp; Practice Files</summary>
                      <div className="pbs-live-stack" style={{ marginTop: 10 }}>
                        {!course.modules.length && <p className="pbs-muted">Add your first module to begin adding videos.</p>}
                        {course.modules.map((mod, idx) => (
                          <div className="pbs-inset pbs-live-stack" key={mod.id}>
                            <div className="pbs-section-top">
                              <strong>{String(idx + 1).padStart(2, '0')}. {mod.title} ({mod.lessons.length} videos)</strong>
                              <div className="pbs-actions">
                                <Button quiet onClick={() => setDialog({ kind: 'video', course, moduleId: mod.id })}><Plus size={14} /> Add video</Button>
                                <Button quiet onClick={() => setDialog({ kind: 'module', course, module: mod })}><Pencil size={14} /> Rename</Button>
                                <Button quiet onClick={() => void removeModule(course.id, mod)}><Trash2 size={14} /> Delete</Button>
                              </div>
                            </div>
                            {mod.lessons.map((lesson, n) => (
                              <div className="pbs-record-row" key={lesson.id}>
                                <div>
                                  <strong>{n + 1}. {lesson.title}</strong>
                                  <p className="pbs-muted pbs-small">{lesson.duration || 'No duration'}{lesson.description ? ` · ${lesson.description.slice(0, 90)}` : ''}</p>
                                </div>
                                <div className="pbs-actions">
                                  <Button quiet onClick={() => setDialog({ kind: 'video', course, moduleId: mod.id, lesson })}>Edit</Button>
                                  <Button quiet onClick={() => void removeLesson(course.id, lesson)}>Remove</Button>
                                </div>
                              </div>
                            ))}
                          </div>
                        ))}

                        {resources.length > 0 && (
                          <div className="pbs-inset pbs-live-stack">
                            <strong>Practice files ({resources.length})</strong>
                            {resources.map((r) => (
                              <div className="pbs-record-row" key={r.id}>
                                <div>
                                  <strong>{r.title}</strong>
                                  <p className="pbs-muted pbs-small">{r.scope}{r.moduleTitle ? ` · ${r.moduleTitle}` : ''}{r.lessonTitle ? ` / ${r.lessonTitle}` : ''}</p>
                                </div>
                                <div className="pbs-actions">
                                  <ExternalLink href={r.url}>Open link</ExternalLink>
                                  <Button quiet onClick={() => void removeResource(course.id, r.id, r.title)}>Remove</Button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </details>
                  </article>
                );
              })}
            </Panel>
          </div>
        )}

        {data && page === 'calendar' && (
          <Panel title="Live Sessions Calendar (Course-wise & Batch-wise)">
            <p className="pbs-muted">Live sessions are scheduled by the PBS Administrator. Select any session below to add or update the <strong>Discussion Topic</strong> you plan to cover, open the Google Meet link, and mark your instructor attendance check-in.</p>
            <div className="pbs-form-grid" style={{ marginBottom: 14 }}>
              <Field label="Filter by course">
                <select value={courseFilter} onChange={(e) => { setCourseFilter(e.target.value); setBatchFilter('all'); }}>
                  <option value="all">All assigned courses</option>
                  {data.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </Field>
              <Field label="Filter by batch">
                <select value={batchFilter} onChange={(e) => setBatchFilter(e.target.value)}>
                  <option value="all">All batches</option>
                  {data.batches.filter((b) => courseFilter === 'all' || b.courseId === courseFilter).map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </Field>
            </div>
            {!filteredSessions.length ? (
              <Empty title="No live sessions scheduled yet">Scheduled sessions for your assigned courses and batches will appear here once Admin creates them.</Empty>
            ) : (
              <div className="pbs-live-stack">
                {filteredSessions.map((session) => (
                  <article className="pbs-calendar-card" key={session.id}>
                    <div className="pbs-section-top">
                      <div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                          <span className="pbs-category-pill">{session.courseTitle}</span>
                          {session.batches?.length ? session.batches.map((b) => <span className="pbs-assignment-chip" key={b.id}>{b.name}</span>) : <span className="pbs-assignment-chip">All batches</span>}
                          <Status value={session.status} />
                          {session.checkedInAt && <Status value="Checked in" />}
                        </div>
                        <h3 style={{ margin: '6px 0 2px' }}>{session.title}</h3>
                        <p className="pbs-muted pbs-small">{dateTimeLabel(session.startsAt)} — {dateTimeLabel(session.endsAt)}</p>
                      </div>
                      <div className="pbs-actions">
                        {session.meetUrl && <ExternalLink href={session.meetUrl}>Open Meet link</ExternalLink>}
                        <Button quiet onClick={() => setDialog({ kind: 'topic', session })}><Pencil size={14} /> {session.topic ? 'Edit topic' : 'Add discussion topic'}</Button>
                        <Button onClick={() => setDialog({ kind: 'checkin', session })}><CheckCircle2 size={14} /> {session.checkedInAt ? 'Update check-in' : 'Mark attendance'}</Button>
                      </div>
                    </div>
                    {session.topic && (
                      <div className="pbs-topic-box">
                        <strong>Discussion topic:</strong> {session.topic}
                        {session.topicNotes && <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{session.topicNotes}</p>}
                      </div>
                    )}
                    {session.checkedInAt && (
                      <p className="pbs-muted pbs-small">Instructor check-in recorded {dateTimeLabel(session.checkedInAt)}{session.checkInNote ? ` · ${session.checkInNote}` : ''}</p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </Panel>
        )}

        {data && page === 'students' && (
          <Panel title="Students in Your Assigned Courses">
            <div className="pbs-form-grid" style={{ marginBottom: 14 }}>
              <Field label="Course">
                <select value={courseFilter} onChange={(e) => { setCourseFilter(e.target.value); setBatchFilter('all'); }}>
                  <option value="all">All assigned courses</option>
                  {data.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </Field>
              <Field label="Batch">
                <select value={batchFilter} onChange={(e) => setBatchFilter(e.target.value)}>
                  <option value="all">All batches</option>
                  {data.batches.filter((b) => courseFilter === 'all' || b.courseId === courseFilter).map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </Field>
            </div>
            {!filteredStudents.length ? (
              <Empty title="No students enrolled in this filter yet" />
            ) : (
              <div className="pbs-table-scroll">
                <table className="pbs-table">
                  <thead>
                    <tr><th>Student</th><th>Course &amp; Batch</th><th>Lessons Completed</th><th>Watch Time</th><th>Live Attended</th><th>Message</th></tr>
                  </thead>
                  <tbody>
                    {filteredStudents.map((s) => (
                      <tr key={`${s.studentId}:${s.courseId}`}>
                        <td><strong>{s.studentName}</strong><small>{s.email}</small></td>
                        <td>{s.courseTitle}<small>{s.batchName}</small></td>
                        <td>{s.completedLessons}</td>
                        <td>{s.watchMinutes} min</td>
                        <td>{s.liveAttended}</td>
                        <td>
                          <Button quiet onClick={() => setDialog({ kind: 'reply', courseId: s.courseId, courseTitle: s.courseTitle, studentId: s.studentId, studentName: s.studentName })}>
                            <MessageSquare size={14} /> Message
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

        {data && page === 'messages' && (
          <Panel title="Student Questions & Direct Q&A" action={<Button quiet onClick={() => void refresh()}><RefreshCw size={15} /> Refresh</Button>}>
            {!data.messages.length ? (
              <Empty title="No student questions yet">When students ask questions from their portal, you can reply directly here.</Empty>
            ) : (
              <div className="pbs-live-stack">
                {data.messages.map((m) => (
                  <article className={`pbs-ticket-msg ${m.senderRole !== 'student' ? 'is-staff' : ''}`} key={m.id}>
                    <div className="pbs-ticket-msg-head">
                      <strong>{m.senderRole === 'student' ? `${m.studentName} (${m.studentEmail})` : `${m.senderName} · Instructor`} — {m.courseTitle}</strong>
                      <span className="pbs-muted">{dateTimeLabel(m.createdAt)}</span>
                    </div>
                    {m.subject && <p style={{ margin: '2px 0 4px', fontWeight: 700, fontSize: 13.5 }}>{m.subject}</p>}
                    <p className="pbs-ticket-msg-body">{m.body}</p>
                    {m.senderRole === 'student' && (
                      <div style={{ marginTop: 8 }}>
                        <Button quiet onClick={() => setDialog({ kind: 'reply', courseId: m.courseId, courseTitle: m.courseTitle, studentId: m.studentId, studentName: m.studentName, subject: `Re: ${m.subject}` })}>
                          <Send size={14} /> Reply to {m.studentName}
                        </Button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </Panel>
        )}
      </WorkspaceChrome>

      {dialog?.kind === 'password' && <PasswordForm account={account} onClose={() => setDialog(undefined)} onSaved={(updated) => { onAccount(updated); setDialog(undefined); setNotice('Password updated.'); }} />}
      {dialog?.kind === 'help' && <HelpDialog onClose={() => setDialog(undefined)} />}
      {dialog?.kind === 'preview' && <Classroom course={dialog.course} completed={new Set()} onClose={() => setDialog(undefined)} />}

      {dialog?.kind === 'module' && (
        <DialogForm
          title={dialog.module ? 'Rename module' : 'Add module'}
          detail={dialog.course.title}
          submit={dialog.module ? 'Save module' : 'Add module'}
          onClose={() => setDialog(undefined)}
          onSubmit={async (form) => {
            if (dialog.module) {
              await send(`/instructor/courses/${dialog.course.id}/modules/${dialog.module.id}`, { title: value(form, 'title') }, 'PATCH');
              await saved('Module renamed.');
            } else {
              await send(`/instructor/courses/${dialog.course.id}/modules`, { title: value(form, 'title') });
              await saved('Module added.');
            }
          }}
        >
          <Input label="Module title" name="title" defaultValue={dialog.module?.title} maxLength={160} required />
        </DialogForm>
      )}

      {dialog?.kind === 'video' && (
        <DialogForm
          title={dialog.lesson ? 'Edit video lesson' : 'Add video lesson'}
          detail={dialog.course.title}
          submit={dialog.lesson ? 'Save video' : 'Add video'}
          wide
          onClose={() => setDialog(undefined)}
          onSubmit={async (form) => {
            const modId = dialog.lesson ? dialog.moduleId : value(form, 'moduleId');
            await send(`/instructor/courses/${dialog.course.id}/modules/${modId}/lessons`, {
              title: value(form, 'title'),
              duration: value(form, 'duration'),
              description: value(form, 'description'),
              url: value(form, 'url'),
              ...(dialog.lesson ? { replaceId: dialog.lesson.id } : {}),
            });
            await saved(dialog.lesson ? 'Video lesson updated.' : 'Video lesson added.');
          }}
        >
          {!dialog.lesson && (
            <Field label="Module">
              <select name="moduleId" defaultValue={dialog.moduleId || dialog.course.modules[0]?.id} required>
                {dialog.course.modules.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
            </Field>
          )}
          <div className="pbs-form-grid">
            <Input label="Lesson title" name="title" defaultValue={dialog.lesson?.title} maxLength={160} required />
            <Input label="Duration (optional)" name="duration" defaultValue={dialog.lesson?.duration} placeholder="e.g. 45 min" maxLength={40} />
          </div>
          <Input
            label="Video link (OneDrive, YouTube, Vimeo, or direct MP4/WebM HTTPS URL)"
            name="url"
            type="url"
            defaultValue={dialog.lesson?.playback?.source || ''}
            required={!dialog.lesson}
            note={dialog.lesson ? 'Leave blank to keep the current video.' : 'Connected OneDrive video links stream securely inside the PBS player.'}
          />
          <Field label="Lesson notes (optional)">
            <textarea name="description" rows={3} maxLength={3000} defaultValue={dialog.lesson?.description} />
          </Field>
        </DialogForm>
      )}

      {dialog?.kind === 'resource' && (
        <DialogForm
          title="Add practice file / resource"
          detail={dialog.course.title}
          submit="Save resource"
          wide
          onClose={() => setDialog(undefined)}
          onSubmit={async (form) => {
            await send(`/instructor/courses/${dialog.course.id}/resources`, {
              scope: value(form, 'scope'),
              moduleId: value(form, 'moduleId'),
              title: value(form, 'title'),
              description: value(form, 'description'),
              kind: value(form, 'kind'),
              url: value(form, 'url'),
              published: true,
            });
            await saved('Practice file saved and published for students.');
          }}
        >
          <div className="pbs-form-grid">
            <Field label="Applies to">
              <select name="scope" defaultValue="course">
                <option value="course">Entire course</option>
                {dialog.course.modules.length > 0 && <option value="module">One module</option>}
              </select>
            </Field>
            <Field label="Module (if module-level)">
              <select name="moduleId" defaultValue={dialog.course.modules[0]?.id || ''}>
                <option value="">—</option>
                {dialog.course.modules.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
            </Field>
          </div>
          <Input label="Resource title" name="title" maxLength={180} required />
          <Field label="File type">
            <select name="kind" defaultValue="model">
              <option value="model">Practice model / ZIP / Revit file</option>
              <option value="document">PDF / Notes / Sheet</option>
              <option value="reference">Reference material</option>
            </select>
          </Field>
          <Input label="OneDrive / Google Drive / HTTPS link" name="url" type="url" required />
          <Field label="Description (optional)">
            <textarea name="description" rows={2} maxLength={2500} />
          </Field>
        </DialogForm>
      )}

      {dialog?.kind === 'topic' && (
        <DialogForm
          title="Live session discussion topic"
          detail={`${dialog.session.courseTitle} · ${dialog.session.title}`}
          submit="Save discussion topic"
          onClose={() => setDialog(undefined)}
          onSubmit={async (form) => {
            await send(`/instructor/live-classes/${dialog.session.id}/topic`, {
              topic: value(form, 'topic'),
              notes: value(form, 'notes'),
            }, 'PUT');
            await saved('Discussion topic updated and visible to students.');
          }}
        >
          <Input label="Topic to discuss in this session" name="topic" defaultValue={dialog.session.topic} maxLength={300} required placeholder="e.g. Chilled water piping routing & Navisworks clash resolution" />
          <Field label="Agenda / student preparation notes (optional)">
            <textarea name="notes" rows={3} maxLength={2000} defaultValue={dialog.session.topicNotes} placeholder="e.g. Keep Module 3 Revit model open during class." />
          </Field>
        </DialogForm>
      )}

      {dialog?.kind === 'checkin' && (
        <DialogForm
          title="Mark instructor attendance"
          detail={`${dialog.session.courseTitle} · ${dialog.session.title}`}
          submit="Confirm attendance"
          onClose={() => setDialog(undefined)}
          onSubmit={async (form) => {
            await send(`/instructor/live-classes/${dialog.session.id}/checkin`, { note: value(form, 'note') });
            await saved('Instructor attendance recorded for Admin tracking.');
          }}
        >
          <p className="pbs-muted">Recording your check-in logs your live session attendance and timestamp on the Admin oversight dashboard.</p>
          <Input label="Session remark (optional)" name="note" defaultValue={dialog.session.checkInNote} maxLength={400} placeholder="e.g. Completed Module 4 walkthrough & Q&A" />
        </DialogForm>
      )}

      {dialog?.kind === 'reply' && (
        <DialogForm
          title={`Message ${dialog.studentName}`}
          detail={dialog.courseTitle}
          submit="Send reply"
          onClose={() => setDialog(undefined)}
          onSubmit={async (form) => {
            await send('/instructor/messages', {
              courseId: dialog.courseId,
              studentId: dialog.studentId,
              subject: value(form, 'subject'),
              body: value(form, 'body'),
            });
            await saved(`Reply sent to ${dialog.studentName}.`);
          }}
        >
          <Input label="Subject" name="subject" defaultValue={dialog.subject || 'Instructor guidance'} maxLength={140} required />
          <Field label="Your reply">
            <textarea name="body" rows={4} maxLength={3000} required />
          </Field>
        </DialogForm>
      )}
    </>
  );
}
