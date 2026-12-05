import { useState } from 'react';
import { Activity, Award, CheckCircle2, LifeBuoy, MapPin, RefreshCw, Send, Users } from 'lucide-react';
import { messageFrom, send } from './api';
import { Button, dateTimeLabel, Empty, FormError, Panel, Status, useApiResource } from './ui';
import './roles-tickets.css';

interface AnalyticsData {
  students: {
    studentId: string; name: string; email: string; coursesCount: number;
    lessonsCompleted: number; videosWatched: number; watchMinutes: number;
    liveAttended: number; livePoints: number; filesDownloaded: number; docsDownloaded: number;
    lastLocation: string; lastActiveAt: string;
  }[];
  instructors: {
    id: string; name: string; email: string; assignedCourses: number;
    sessionsAttended: number; topicsUpdated: number; repliesSent: number; contentEdits: number;
    lastLocation: string; lastActiveAt: string;
  }[];
  coordinators: {
    id: string; name: string; email: string; assignedCourses: number;
    ticketsResolved: number; ticketReplies: number; feeRemindersSent: number;
    campaignsSent: number; studentsEnrolled: number; assessmentsManaged: number;
    lastLocation: string; lastActiveAt: string;
  }[];
  instructorAttendance: {
    classId: string; instructorId: string; instructorName: string; sessionTitle: string;
    courseTitle: string; startsAt: string; topic: string; checkedInAt: string; note: string;
  }[];
  leaderboard: {
    topFive: { rank: number; studentId: string; studentName: string; lessonsCompleted: number; watchMinutes: number; livePoints: number; assignmentsDone: number; score: number }[];
  };
  logs: {
    id: string; actorId: string; actorName: string; actorRole: string; eventType: string;
    courseTitle: string; detail: string; location: string; createdAt: string;
  }[];
}

interface TicketItem {
  id: string; studentId: string; studentName: string; studentEmail: string;
  courseTitle: string; category: string; subject: string; description: string;
  status: 'open' | 'in_progress' | 'resolved'; resolvedByName: string;
  createdAt: string; updatedAt: string;
  messages: { id: string; senderName: string; senderRole: string; body: string; createdAt: string }[];
}

const CATEGORY_LABELS: Record<string, string> = {
  revit_install: 'Revit Installation',
  software: 'Software / Plugin Issue',
  website: 'Website / Portal Issue',
  other: 'Other Issue',
};

const EVENT_LABELS: Record<string, string> = {
  login: 'Sign-in',
  video_watch: 'Video Watched',
  lesson_complete: 'Lesson Completed',
  file_download: 'Practice File Downloaded',
  fee_download: 'Fee Statement / Receipt Downloaded',
  doc_download: 'Document Downloaded',
  certificate_download: 'Certificate Downloaded',
  ticket_created: 'Ticket Raised',
  ticket_reply: 'Ticket Reply',
  ticket_resolved: 'Ticket Resolved',
  live_checkin: 'Instructor Live Check-in',
  topic_updated: 'Live Topic Updated',
  module_edit: 'Course / Module Updated',
  video_edit: 'Video Lesson Updated',
  fee_reminder: 'Fee Reminder Sent',
  campaign_sent: 'Email Campaign',
  student_enrolled: 'Enrollment Submitted',
  mcq_saved: 'MCQ / Assessment Updated',
  instructor_reply: 'Instructor Q&A Reply',
};

export function AdminActivityMonitor() {
  const [tab, setTab] = useState<'students' | 'instructors' | 'tickets' | 'coordinators'>('students');
  const [roleFilter, setRoleFilter] = useState('all');
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [opError, setOpError] = useState('');
  const [notice, setNotice] = useState('');

  const analytics = useApiResource<AnalyticsData>(`/admin/activity-analytics?role=${encodeURIComponent(roleFilter)}`);
  const tickets = useApiResource<{ tickets: TicketItem[]; summary: { open: number; inProgress: number; resolved: number; total: number } }>('/tickets');

  async function refreshAll() {
    await Promise.all([analytics.refresh(), tickets.refresh()]);
  }

  async function replyTicket(id: string) {
    const body = (replyText[id] || '').trim();
    if (!body) return;
    setBusy(true); setOpError(''); setNotice('');
    try {
      await send(`/tickets/${id}/reply`, { body });
      setReplyText((prev) => ({ ...prev, [id]: '' }));
      setNotice('Reply sent to student.');
      await refreshAll();
    } catch (e) { setOpError(messageFrom(e)); } finally { setBusy(false); }
  }

  async function updateTicketStatus(id: string, status: 'open' | 'in_progress' | 'resolved') {
    setBusy(true); setOpError(''); setNotice('');
    try {
      await send(`/tickets/${id}/status`, { status }, 'PATCH');
      setNotice(`Ticket marked ${status.replace('_', ' ')}.`);
      await refreshAll();
    } catch (e) { setOpError(messageFrom(e)); } finally { setBusy(false); }
  }

  const data = analytics.data;
  const ticketSummary = tickets.data?.summary;

  return (
    <div className="pbs-live-stack">
      <div className="pbs-kpi-strip">
        <div className="pbs-kpi-tile"><strong>{data?.students.length ?? 0}</strong><span>Tracked Students</span></div>
        <div className="pbs-kpi-tile"><strong>{data?.instructors.length ?? 0}</strong><span>Instructors</span></div>
        <div className="pbs-kpi-tile"><strong>{data?.coordinators.length ?? 0}</strong><span>Coordinators</span></div>
        <div className="pbs-kpi-tile"><strong>{(ticketSummary?.open || 0) + (ticketSummary?.inProgress || 0)}</strong><span>Pending Support Tickets</span></div>
        <div className="pbs-kpi-tile"><strong>{ticketSummary?.resolved ?? 0}</strong><span>Resolved Tickets</span></div>
      </div>

      <div className="pbs-live-tabs" role="group" aria-label="Activity monitor tabs">
        <button type="button" aria-pressed={tab === 'students'} onClick={() => setTab('students')}><Users size={15} /> Student Activity &amp; Watch Logs</button>
        <button type="button" aria-pressed={tab === 'instructors'} onClick={() => setTab('instructors')}><Award size={15} /> Instructor Activity &amp; Attendance</button>
        <button type="button" aria-pressed={tab === 'tickets'} onClick={() => setTab('tickets')}><LifeBuoy size={15} /> Support Tickets ({(ticketSummary?.open || 0) + (ticketSummary?.inProgress || 0)} pending)</button>
        <button type="button" aria-pressed={tab === 'coordinators'} onClick={() => setTab('coordinators')}><Activity size={15} /> Coordinator &amp; Full Audit Feed</button>
      </div>

      <FormError error={analytics.error || tickets.error || opError} />
      {notice && <p className="pbs-form-status" role="status">{notice}</p>}

      {tab === 'students' && data && (
        <div className="pbs-live-stack">
          {data.leaderboard.topFive.length > 0 && (
            <section className="pbs-leaderboard-card">
              <div className="pbs-leaderboard-head">
                <h3><Award size={19} /> Top 5 Ranked Students (Live Leaderboard)</h3>
              </div>
              <div className="pbs-leaderboard-rows">
                {data.leaderboard.topFive.map((row) => (
                  <div className="pbs-rank-row" key={row.studentId}>
                    <span className="pbs-rank-badge">#{row.rank}</span>
                    <div className="pbs-rank-meta">
                      <strong>{row.studentName}</strong>
                      <small>{row.lessonsCompleted} lessons completed · {row.watchMinutes} min watched · {row.livePoints} live pts · {row.assignmentsDone} tasks/tests</small>
                    </div>
                    <span className="pbs-rank-score">{row.score} pts</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <Panel title="Student watch, download & location analytics" action={<Button quiet onClick={() => void refreshAll()}><RefreshCw size={15} /> Refresh</Button>}>
            {!data.students.length ? <Empty title="No student records yet" /> : (
              <div className="pbs-table-scroll">
                <table className="pbs-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Videos Watched</th>
                      <th>Completed</th>
                      <th>Watch Time</th>
                      <th>Live Sessions</th>
                      <th>Files / Fees Downloaded</th>
                      <th>Last Location &amp; Seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.students.map((s) => (
                      <tr key={s.studentId}>
                        <td><strong>{s.name}</strong><small>{s.email}</small></td>
                        <td>{s.videosWatched}</td>
                        <td>{s.lessonsCompleted}</td>
                        <td>{s.watchMinutes} min</td>
                        <td>{s.liveAttended} ({s.livePoints} pts)</td>
                        <td>{s.filesDownloaded} files · {s.docsDownloaded} docs/fees</td>
                        <td>
                          {s.lastLocation ? <span><MapPin size={12} style={{ verticalAlign: '-2px' }} /> {s.lastLocation}</span> : '—'}
                          <small>{s.lastActiveAt ? dateTimeLabel(s.lastActiveAt) : 'Not logged yet'}</small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {tab === 'instructors' && data && (
        <div className="pbs-live-stack">
          <Panel title="Instructor activity summary">
            {!data.instructors.length ? <Empty title="No instructors added yet">Add instructors from Staff &amp; Roles.</Empty> : (
              <div className="pbs-table-scroll">
                <table className="pbs-table">
                  <thead>
                    <tr><th>Instructor</th><th>Assigned Courses</th><th>Live Check-ins</th><th>Topics Updated</th><th>Course/Video Edits</th><th>Student Replies</th><th>Last Location</th></tr>
                  </thead>
                  <tbody>
                    {data.instructors.map((i) => (
                      <tr key={i.id}>
                        <td><strong>{i.name}</strong><small>{i.email}</small></td>
                        <td>{i.assignedCourses}</td>
                        <td>{i.sessionsAttended}</td>
                        <td>{i.topicsUpdated}</td>
                        <td>{i.contentEdits}</td>
                        <td>{i.repliesSent}</td>
                        <td>{i.lastLocation || '—'}<small>{i.lastActiveAt ? dateTimeLabel(i.lastActiveAt) : ''}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel title="Instructor live session attendance log">
            {!data.instructorAttendance.length ? <Empty title="No instructor check-ins recorded yet">Check-ins appear when instructors mark attendance on scheduled live sessions.</Empty> : (
              data.instructorAttendance.map((row) => (
                <article className="pbs-record-row" key={`${row.classId}:${row.instructorId}`}>
                  <div>
                    <h3>{row.instructorName} · {row.sessionTitle}</h3>
                    <p className="pbs-muted">{row.courseTitle} · Scheduled {dateTimeLabel(row.startsAt)}</p>
                    {row.topic && <p className="pbs-small"><strong>Discussion topic:</strong> {row.topic}</p>}
                    {row.note && <p className="pbs-muted pbs-small">Note: {row.note}</p>}
                  </div>
                  <div>
                    <Status value="Attended" />
                    <p className="pbs-muted pbs-small">{dateTimeLabel(row.checkedInAt)}</p>
                  </div>
                </article>
              ))
            )}
          </Panel>
        </div>
      )}

      {tab === 'tickets' && (
        <Panel title="All student support tickets (Revit, software & website)" action={<Button quiet onClick={() => void refreshAll()}><RefreshCw size={15} /> Refresh</Button>}>
          {!tickets.data?.tickets.length ? (
            <Empty title="No support tickets raised yet">When students report Revit installation, software, or website issues, they appear here and in the Coordinator desk.</Empty>
          ) : (
            <div className="pbs-live-stack">
              {tickets.data.tickets.map((t) => (
                <article className="pbs-ticket-card" key={t.id}>
                  <div className="pbs-section-top">
                    <div>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className="pbs-category-pill">{CATEGORY_LABELS[t.category] || t.category}</span>
                        <Status value={t.status === 'in_progress' ? 'In progress' : t.status === 'resolved' ? 'Resolved' : 'Open'} />
                        {t.courseTitle && <span className="pbs-muted pbs-small">{t.courseTitle}</span>}
                      </div>
                      <h3 style={{ margin: '6px 0 2px' }}>{t.subject}</h3>
                      <p className="pbs-muted pbs-small">Raised by {t.studentName} ({t.studentEmail}) · {dateTimeLabel(t.createdAt)}{t.resolvedByName ? ` · Resolved by ${t.resolvedByName}` : ''}</p>
                    </div>
                    <div className="pbs-actions">
                      {t.status !== 'resolved' ? (
                        <Button quiet disabled={busy} onClick={() => void updateTicketStatus(t.id, 'resolved')}><CheckCircle2 size={15} /> Mark resolved</Button>
                      ) : (
                        <Button quiet disabled={busy} onClick={() => void updateTicketStatus(t.id, 'open')}>Reopen</Button>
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
                      placeholder="Write a reply as Admin…"
                      value={replyText[t.id] || ''}
                      onChange={(e) => setReplyText((prev) => ({ ...prev, [t.id]: e.target.value }))}
                    />
                    <Button disabled={busy || !(replyText[t.id] || '').trim()} onClick={() => void replyTicket(t.id)}><Send size={14} /> Reply</Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </Panel>
      )}

      {tab === 'coordinators' && data && (
        <div className="pbs-live-stack">
          <Panel title="Coordinator activity summary">
            {!data.coordinators.length ? <Empty title="No coordinators added yet">Add coordinators from Staff &amp; Roles.</Empty> : (
              <div className="pbs-table-scroll">
                <table className="pbs-table">
                  <thead>
                    <tr><th>Coordinator</th><th>Courses</th><th>Tickets Resolved</th><th>Fee Reminders</th><th>Campaigns</th><th>Enrollments</th><th>MCQs / Checks</th><th>Last Location</th></tr>
                  </thead>
                  <tbody>
                    {data.coordinators.map((c) => (
                      <tr key={c.id}>
                        <td><strong>{c.name}</strong><small>{c.email}</small></td>
                        <td>{c.assignedCourses}</td>
                        <td>{c.ticketsResolved} ({c.ticketReplies} replies)</td>
                        <td>{c.feeRemindersSent}</td>
                        <td>{c.campaignsSent}</td>
                        <td>{c.studentsEnrolled}</td>
                        <td>{c.assessmentsManaged}</td>
                        <td>{c.lastLocation || '—'}<small>{c.lastActiveAt ? dateTimeLabel(c.lastActiveAt) : ''}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Live chronological activity & location log"
            action={
              <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} aria-label="Filter activity by role">
                <option value="all">All roles</option>
                <option value="student">Students only</option>
                <option value="instructor">Instructors only</option>
                <option value="coordinator">Coordinators only</option>
                <option value="admin">Admin only</option>
              </select>
            }
          >
            {!data.logs.length ? <Empty title="No tracked activity yet">Logins, video completions, file/fee downloads, tickets, and staff actions appear here with location.</Empty> : (
              <div className="pbs-table-scroll">
                <table className="pbs-table">
                  <thead><tr><th>Time</th><th>User</th><th>Role</th><th>Action</th><th>Details</th><th>Location</th></tr></thead>
                  <tbody>
                    {data.logs.map((log) => (
                      <tr key={log.id}>
                        <td><small>{dateTimeLabel(log.createdAt)}</small></td>
                        <td><strong>{log.actorName}</strong></td>
                        <td><span className="pbs-category-pill">{log.actorRole}</span></td>
                        <td>{EVENT_LABELS[log.eventType] || log.eventType}</td>
                        <td>{log.detail}{log.courseTitle ? <small> · {log.courseTitle}</small> : null}</td>
                        <td><small>{log.location || '—'}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}
    </div>
  );
}
