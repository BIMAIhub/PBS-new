import { useState } from 'react';
import { Award, LifeBuoy, Mail, MessageSquare, Plus, Send, Sparkles, Trophy } from 'lucide-react';
import { messageFrom, send } from './api';
import { AlwaysOnNotificationsPanel, PbsAiHelpdeskChat } from './Helpdesk';
import type { Course } from './types';
import { Button, dateTimeLabel, DialogForm, Empty, Field, FormError, Input, Panel, Status, useApiResource, value } from './ui';
import './roles-tickets.css';
import './helpdesk.css';

export function trackClientActivity(eventType: 'video_watch' | 'file_download' | 'fee_download' | 'doc_download' | 'certificate_download', detail: string, courseId = '', targetId = '') {
  void send('/activity/track', { eventType, detail, courseId, targetId }).catch(() => {});
}

interface LeaderboardEntry {
  rank: number;
  studentId: string;
  studentName: string;
  lessonsCompleted: number;
  videosWatched: number;
  watchMinutes: number;
  livePoints: number;
  liveAttended: number;
  assignmentsDone: number;
  score: number;
  isMe: boolean;
}

export function StudentLeaderboard() {
  const { data, error } = useApiResource<{ topFive: LeaderboardEntry[]; me: LeaderboardEntry | null; totalRanked: number }>('/student/leaderboard');
  if (error || !data || !data.topFive.length) return null;

  return (
    <section className="pbs-leaderboard-card" aria-label="Top 5 student leaderboard">
      <div className="pbs-leaderboard-head">
        <h3><Trophy size={20} /> Top 5 Students — PBS Performance Rank</h3>
        {data.me && (
          <span className="pbs-leaderboard-me">
            <Award size={14} /> Your Rank: #{data.me.rank} of {data.totalRanked} · {data.me.score} pts
          </span>
        )}
      </div>
      <p style={{ margin: 0, fontSize: 12.5, color: '#c4d6e6' }}>
        Ranked by recorded lessons completed, watch progress, live session attendance, and assignments / MCQ tests.
      </p>
      <div className="pbs-leaderboard-rows">
        {data.topFive.map((row) => (
          <div className={`pbs-rank-row ${row.isMe ? 'is-me' : ''}`} key={row.studentId}>
            <span className="pbs-rank-badge">#{row.rank}</span>
            <div className="pbs-rank-meta">
              <strong>{row.studentName}{row.isMe ? ' (You)' : ''}</strong>
              <small>
                {row.lessonsCompleted} lessons completed · {row.watchMinutes} min watched · {row.liveAttended} live classes ({row.livePoints} pts) · {row.assignmentsDone} assignments/tests
              </small>
            </div>
            <span className="pbs-rank-score">{row.score} pts</span>
          </div>
        ))}
      </div>
    </section>
  );
}

interface SupportTicket {
  id: string;
  courseTitle: string;
  category: string;
  subject: string;
  description: string;
  status: 'open' | 'in_progress' | 'resolved';
  createdAt: string;
  updatedAt: string;
  messages: { id: string; senderName: string; senderRole: string; body: string; createdAt: string }[];
}

const TICKET_CATEGORIES: Record<string, string> = {
  revit_install: 'Revit Software Installation',
  software: 'Software / Plugin / License Issue',
  website: 'Website / Portal / Video Issue',
  other: 'Other Technical Support',
};

function CoordinatorTicketsBoard({ courses }: { courses: { id: string; title: string }[] }) {
  const { data, error, refresh } = useApiResource<{ tickets: SupportTicket[] }>('/student/tickets');
  const [creating, setCreating] = useState(false);
  const [replyText, setReplyText] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');

  async function sendReply(ticketId: string) {
    const body = (replyText[ticketId] || '').trim();
    if (!body) return;
    setBusy(true); setOpError(''); setNotice('');
    try {
      await send(`/student/tickets/${ticketId}/reply`, { body });
      setReplyText((prev) => ({ ...prev, [ticketId]: '' }));
      setNotice('Message sent & emailed to your PBS Coordinator.');
      await refresh();
    } catch (e) { setOpError(messageFrom(e)); } finally { setBusy(false); }
  }

  return (
    <div className="pbs-live-stack">
      <Panel
        title="Coordinator Chat & Support Tickets"
        action={<Button onClick={() => setCreating(true)}><Plus size={16} /> Raise a ticket</Button>}
      >
        <p className="pbs-muted">
          Chat directly with your PBS Coordinator for Revit/Navisworks installation, software plugins, portal issues, or any account request. Automatic email updates are sent to both you and the Coordinator whenever a ticket is <strong>opened</strong>, <strong>replied to</strong>, or <strong>closed/resolved</strong>.
        </p>
        <FormError error={error || opError} />
        {notice && <p className="pbs-form-status" role="status">{notice}</p>}
        {data && !data.tickets.length && (
          <Empty title="No support tickets yet">
            Ask the <strong>PBS AI Helpdesk</strong> first for instant Revit/BIM help, or click <strong>Raise a ticket</strong> to chat with a PBS Coordinator.
          </Empty>
        )}
        <div className="pbs-live-stack">
          {data?.tickets.map((t) => (
            <article className="pbs-ticket-card" key={t.id}>
              <div className="pbs-section-top">
                <div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="pbs-category-pill"><LifeBuoy size={12} style={{ marginRight: 4 }} />{TICKET_CATEGORIES[t.category] || t.category}</span>
                    <Status value={t.status === 'in_progress' ? 'In progress' : t.status === 'resolved' ? 'Closed / Resolved' : 'Open'} />
                    <span className="pbs-muted pbs-small">TKT-{t.id.replaceAll('-', '').slice(0, 6).toUpperCase()}</span>
                    {t.courseTitle && <span className="pbs-muted pbs-small">· {t.courseTitle}</span>}
                  </div>
                  <h3 style={{ margin: '6px 0 2px' }}>{t.subject}</h3>
                  <p className="pbs-muted pbs-small">
                    <Mail size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                    Email alerts active · Opened {dateTimeLabel(t.createdAt)} · Last updated {dateTimeLabel(t.updatedAt)}
                  </p>
                </div>
              </div>
              <div className="pbs-ticket-thread">
                {t.messages.map((m) => (
                  <div className={`pbs-ticket-msg ${m.senderRole !== 'student' ? 'is-staff' : ''}`} key={m.id}>
                    <div className="pbs-ticket-msg-head">
                      <strong>{m.senderRole === 'student' ? 'You' : `${m.senderName} (${m.senderRole === 'coordinator' ? 'Coordinator' : 'PBS Admin'})`}</strong>
                      <span className="pbs-muted">{dateTimeLabel(m.createdAt)}</span>
                    </div>
                    <p className="pbs-ticket-msg-body">{m.body}</p>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  style={{ flex: '1 1 240px', padding: '8px 12px', borderRadius: 8, border: '1px solid #c5d4e2' }}
                  placeholder={t.status === 'resolved' ? 'Reply to reopen this ticket…' : 'Send a follow-up message to your Coordinator…'}
                  value={replyText[t.id] || ''}
                  onChange={(e) => setReplyText((prev) => ({ ...prev, [t.id]: e.target.value }))}
                />
                <Button disabled={busy || !(replyText[t.id] || '').trim()} onClick={() => void sendReply(t.id)}>
                  <Send size={14} /> Send
                </Button>
              </div>
            </article>
          ))}
        </div>
      </Panel>

      {creating && (
        <DialogForm
          title="Raise a support ticket"
          detail="Our Coordinator will receive an instant email alert and respond here until resolved."
          submit="Submit ticket"
          onClose={() => setCreating(false)}
          onSubmit={async (form) => {
            await send('/student/tickets', {
              category: value(form, 'category'),
              courseId: value(form, 'courseId'),
              subject: value(form, 'subject'),
              description: value(form, 'description'),
            });
            setCreating(false);
            setNotice('Support ticket raised! Confirmation & Coordinator alert emails sent.');
            await refresh();
          }}
        >
          <Field label="Issue type">
            <select name="category" defaultValue="revit_install" required>
              <option value="revit_install">Revit Software Installation</option>
              <option value="software">Other BIM Software / Plugin / License Issue</option>
              <option value="website">Website / Portal / Video Issue</option>
              <option value="other">Other Technical Support / General Query</option>
            </select>
          </Field>
          {courses.length > 0 && (
            <Field label="Related course (optional)">
              <select name="courseId" defaultValue={courses[0]?.id || ''}>
                <option value="">General / Portal wide</option>
                {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
            </Field>
          )}
          <Input label="Short summary" name="subject" maxLength={160} required placeholder="e.g. Revit 2026 installation stuck at 60% / Student license error" />
          <Field label="Describe the issue (include software version, Windows version, or error message)">
            <textarea name="description" rows={4} maxLength={3000} required />
          </Field>
        </DialogForm>
      )}
    </div>
  );
}

/* Unified Student PBS Helpdesk Hub (AI Helpdesk + Coordinator Tickets + Instructor Q&A + Always-On Alerts) */
export function StudentTickets({ courses, embedded = false }: { courses: Course[]; embedded?: boolean }) {
  const [tab, setTab] = useState<'ai' | 'coordinator' | 'instructor'>('ai');
  const [ticketRefresh, setTicketRefresh] = useState(0);
  const simpleCourses = (courses || []).map((c) => ({ id: c.id, title: c.title }));

  if (embedded) {
    return <CoordinatorTicketsBoard courses={simpleCourses} />;
  }

  return (
    <div className="pbs-helpdesk-shell">
      <div className="pbs-helpdesk-tabs" role="group" aria-label="PBS Helpdesk sections">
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
          courses={simpleCourses}
          onTicketCreated={() => setTicketRefresh((n) => n + 1)}
          onJumpTickets={() => setTab('coordinator')}
        />
      )}
      {tab === 'coordinator' && <CoordinatorTicketsBoard key={ticketRefresh} courses={simpleCourses} />}
      {tab === 'instructor' && <StudentInstructorQA />}

      <AlwaysOnNotificationsPanel />
    </div>
  );
}

interface InstructorMessageItem {
  id: string;
  courseId: string;
  courseTitle: string;
  senderName: string;
  senderRole: 'student' | 'instructor' | 'admin';
  subject: string;
  body: string;
  createdAt: string;
}

export function StudentInstructorQA() {
  const { data, error, refresh } = useApiResource<{
    courses: { id: string; title: string }[];
    instructorsByCourse: Record<string, { id: string; name: string; email: string }[]>;
    messages: InstructorMessageItem[];
  }>('/student/instructor-messages');
  const [askOpen, setAskOpen] = useState(false);
  const [notice, setNotice] = useState('');

  return (
    <Panel
      title="Ask Your Course Instructor"
      action={data?.courses.length ? <Button onClick={() => setAskOpen(true)}><MessageSquare size={16} /> Ask instructor</Button> : undefined}
    >
      <p className="pbs-muted">Connect directly with your assigned course instructor to ask Revit/BIM doubts, clarify lesson topics, or request workflow guidance.</p>
      <FormError error={error} />
      {notice && <p className="pbs-form-status" role="status">{notice}</p>}
      {data && !data.messages.length && (
        <Empty title="No instructor questions yet">
          Click <strong>Ask instructor</strong> to message the instructor assigned to your course.
        </Empty>
      )}
      <div className="pbs-live-stack">
        {data?.messages.map((m) => (
          <article className={`pbs-ticket-msg ${m.senderRole !== 'student' ? 'is-staff' : ''}`} key={m.id}>
            <div className="pbs-ticket-msg-head">
              <strong>{m.senderRole === 'student' ? 'You' : `${m.senderName} · Instructor`} — {m.courseTitle}</strong>
              <span className="pbs-muted">{dateTimeLabel(m.createdAt)}</span>
            </div>
            {m.subject && <p style={{ margin: '2px 0 4px', fontWeight: 700, fontSize: 13.5 }}>{m.subject}</p>}
            <p className="pbs-ticket-msg-body">{m.body}</p>
          </article>
        ))}
      </div>

      {askOpen && data && (
        <DialogForm
          title="Ask your course instructor"
          submit="Send question"
          onClose={() => setAskOpen(false)}
          onSubmit={async (form) => {
            await send('/student/instructor-messages', {
              courseId: value(form, 'courseId'),
              subject: value(form, 'subject'),
              body: value(form, 'body'),
            });
            setAskOpen(false);
            setNotice('Question sent to your course instructor.');
            await refresh();
          }}
        >
          <Field label="Course">
            <select name="courseId" required defaultValue={data.courses[0]?.id || ''}>
              {data.courses.map((c) => {
                const list = data.instructorsByCourse[c.id] || [];
                return (
                  <option key={c.id} value={c.id}>
                    {c.title}{list.length ? ` (${list.map((i) => i.name).join(', ')})` : ''}
                  </option>
                );
              })}
            </select>
          </Field>
          <Input label="Topic / lesson doubt" name="subject" maxLength={140} required placeholder="e.g. Question about HVAC duct sizing in Module 3" />
          <Field label="Your question">
            <textarea name="body" rows={4} maxLength={3000} required />
          </Field>
        </DialogForm>
      )}
    </Panel>
  );
}
