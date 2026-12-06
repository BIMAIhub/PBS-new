import type { Express, Request } from 'express';
import { type Database, type WritableDatabase, makeId, now } from './database.js';
import { findAccount, requireAccount } from './auth.js';
import { badRequest, field, notFound, route } from './http.js';

function decodeGeo(value: string | undefined): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value).replace(/[\r\n<>]+/g, ' ').trim().slice(0, 60);
  } catch {
    return value.replace(/[\r\n<>]+/g, ' ').trim().slice(0, 60);
  }
}

export function requestLocation(req: Request): string {
  const city = decodeGeo(req.get('x-vercel-ip-city') || req.get('cf-ipcity'));
  const region = decodeGeo(req.get('x-vercel-ip-country-region') || req.get('cf-region'));
  const country = decodeGeo(req.get('x-vercel-ip-country') || req.get('cf-ipcountry'));
  const parts = [city, region, country].filter(Boolean);
  if (parts.length) return parts.join(', ').slice(0, 120);
  const forwarded = (req.get('x-forwarded-for') || req.ip || '').split(',')[0].trim();
  return forwarded ? `IP ${forwarded.slice(0, 45)}` : 'Unknown location';
}

export async function recordActivity(
  db: Database,
  entry: {
    actorId: string;
    actorName?: string;
    actorRole: 'student' | 'instructor' | 'coordinator' | 'admin';
    eventType: string;
    courseId?: string;
    targetId?: string;
    detail?: string;
    location?: string;
  }
) {
  try {
    await db
      .prepare(`INSERT INTO activity_logs (id, actor_id, actor_name, actor_role, event_type, course_id, target_id, detail, location, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        makeId(),
        entry.actorId,
        (entry.actorName || '').slice(0, 120),
        entry.actorRole,
        entry.eventType.slice(0, 50),
        (entry.courseId || '').slice(0, 80),
        (entry.targetId || '').slice(0, 80),
        (entry.detail || '').slice(0, 500),
        (entry.location || '').slice(0, 120),
        now()
      );
  } catch {
    // Activity logging is best-effort and must never break primary student/staff flows.
  }
}

const ALLOWED_CLIENT_EVENTS = new Set([
  'video_watch',
  'file_download',
  'fee_download',
  'doc_download',
  'certificate_download',
]);

function formatDurationGap(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'Same moment';
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `+${sec}s later`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `+${min}m later`;
  const hrs = Math.floor(min / 60);
  const remMin = min % 60;
  if (hrs < 24) return remMin ? `+${hrs}h ${remMin}m later` : `+${hrs}h later`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  if (days < 30) return remHrs ? `+${days}d ${remHrs}h later` : `+${days}d later`;
  const months = Math.floor(days / 30);
  const remDays = days % 30;
  return remDays ? `+${months}mo ${remDays}d later` : `+${months}mo later`;
}

function moneyInr(paise: number): string {
  return `INR ${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

type HistoryCategory = 'auth' | 'learning' | 'live' | 'downloads' | 'fees' | 'tickets' | 'messages' | 'staff';

interface HistoryEvent {
  id: string;
  at: string;
  category: HistoryCategory;
  title: string;
  detail: string;
  courseTitle: string;
  location: string;
  meta: string;
}

function categoryForLogEvent(eventType: string): { category: HistoryCategory; title: string } {
  switch (eventType) {
    case 'login': return { category: 'auth', title: 'Portal Sign-In' };
    case 'video_watch': return { category: 'learning', title: 'Video / Classroom Activity' };
    case 'lesson_complete': return { category: 'learning', title: 'Recorded Lesson Completed' };
    case 'file_download': return { category: 'downloads', title: 'Practice File Downloaded' };
    case 'fee_download': return { category: 'fees', title: 'Fee Statement / Receipt Opened' };
    case 'doc_download': return { category: 'downloads', title: 'Student Document Opened' };
    case 'certificate_download': return { category: 'downloads', title: 'Certificate Downloaded' };
    case 'ticket_created': return { category: 'tickets', title: 'Support Ticket Raised' };
    case 'ticket_reply': return { category: 'tickets', title: 'Support Ticket Reply' };
    case 'ticket_resolved': return { category: 'tickets', title: 'Support Ticket Resolved' };
    case 'live_checkin': return { category: 'live', title: 'Instructor Live Session Check-In' };
    case 'topic_updated': return { category: 'live', title: 'Live Session Topic Updated' };
    case 'module_edit': return { category: 'staff', title: 'Course Module / Resource Updated' };
    case 'video_edit': return { category: 'staff', title: 'Video Lesson Updated' };
    case 'fee_reminder': return { category: 'fees', title: 'Fee Reminder Email Sent' };
    case 'campaign_sent': return { category: 'staff', title: 'Email Campaign Action' };
    case 'student_enrolled': return { category: 'staff', title: 'Enrollment Submitted' };
    case 'mcq_saved': return { category: 'staff', title: 'MCQ / Assessment Action' };
    case 'instructor_reply': return { category: 'messages', title: 'Instructor Q&A Reply' };
    default: return { category: 'staff', title: eventType.replace(/_/g, ' ') };
  }
}

export async function computeStudentLeaderboard(db: Database, currentStudentId?: string) {
  const rows = await db
    .prepare(`SELECT
      a.id AS studentId,
      a.name AS studentName,
      COALESCE((SELECT COUNT(*) FROM completions c WHERE c.account_id = a.id), 0) AS lessonsCompleted,
      COALESCE((SELECT COUNT(*) FROM lesson_watch_totals w WHERE w.account_id = a.id AND w.watched >= 30), 0) AS videosWatched,
      COALESCE((SELECT SUM(w.watched) FROM lesson_watch_totals w WHERE w.account_id = a.id), 0) AS watchSeconds,
      COALESCE((SELECT SUM(la.awarded_points) FROM live_attendance la WHERE la.account_id = a.id), 0) AS livePoints,
      COALESCE((SELECT COUNT(*) FROM live_attendance la WHERE la.account_id = a.id AND la.status = 'present'), 0) AS liveAttended,
      COALESCE((SELECT COUNT(*) FROM task_submissions ts WHERE ts.account_id = a.id), 0) AS tasksSubmitted,
      COALESCE((SELECT COUNT(*) FROM assignments asg WHERE asg.account_id = a.id), 0) AS projectsSubmitted,
      COALESCE((SELECT COUNT(DISTINCT qa.quiz_id) FROM quiz_attempts qa WHERE qa.account_id = a.id AND qa.passed = 1), 0) AS quizzesPassed,
      COALESCE((SELECT COUNT(*) FROM assessment_results ar WHERE ar.account_id = a.id AND ar.passed = 1), 0) AS assessmentsPassed
      FROM accounts a
      WHERE a.role = 'student'
        AND EXISTS (SELECT 1 FROM enrollments e WHERE e.account_id = a.id AND e.status = 'approved')
        AND NOT EXISTS (SELECT 1 FROM account_controls ac WHERE ac.account_id = a.id AND ac.status <> 'active')`)
    .all();

  const scored = rows
    .map((r) => {
      const lessonsCompleted = Number(r.lessonsCompleted || 0);
      const videosWatched = Number(r.videosWatched || 0);
      const watchMinutes = Math.round(Number(r.watchSeconds || 0) / 60);
      const livePoints = Number(r.livePoints || 0);
      const liveAttended = Number(r.liveAttended || 0);
      const assignmentsDone =
        Number(r.tasksSubmitted || 0) +
        Number(r.projectsSubmitted || 0) +
        Number(r.quizzesPassed || 0) +
        Number(r.assessmentsPassed || 0);
      const score =
        lessonsCompleted * 20 +
        Math.min(200, Math.round(watchMinutes / 10) * 2) +
        livePoints +
        liveAttended * 10 +
        assignmentsDone * 25;
      return {
        studentId: String(r.studentId),
        studentName: String(r.studentName),
        lessonsCompleted,
        videosWatched,
        watchMinutes,
        livePoints,
        liveAttended,
        assignmentsDone,
        score,
      };
    })
    .sort((a, b) => b.score - a.score || b.lessonsCompleted - a.lessonsCompleted || b.livePoints - a.livePoints || a.studentName.localeCompare(b.studentName));

  const ranked = scored.map((item, idx) => ({
    rank: idx + 1,
    ...item,
    isMe: currentStudentId ? item.studentId === currentStudentId : false,
  }));

  return {
    topFive: ranked.slice(0, 5),
    me: currentStudentId ? ranked.find((r) => r.studentId === currentStudentId) || null : null,
    totalRanked: ranked.length,
  };
}

async function buildUserDetailedHistory(db: Database, userId: string) {
  const account = await findAccount(db, userId);
  if (!account) throw notFound('This user account is unavailable.');

  const effectiveRole: 'student' | 'instructor' | 'coordinator' | 'admin' =
    account.role === 'student' ? 'student' : (account.staffRole || 'admin');

  const events: HistoryEvent[] = [];
  const push = (event: HistoryEvent) => {
    if (event.at && Number.isFinite(Date.parse(event.at))) events.push(event);
  };

  push({
    id: `created:${account.id}`,
    at: account.createdAt,
    category: 'auth',
    title: 'Account Created',
    detail: `${account.name} (${account.email}) registered as ${effectiveRole}`,
    courseTitle: '',
    location: '',
    meta: account.rollNumber || account.id,
  });

  // 1. All tracked activity_logs (logins with location, downloads, video/fee opens, staff actions)
  const logRows = await db
    .prepare(`SELECT al.id, al.event_type AS eventType, COALESCE(c.title, '') AS courseTitle,
      al.detail, al.location, al.created_at AS createdAt
      FROM activity_logs al
      LEFT JOIN courses c ON c.id = al.course_id
      WHERE al.actor_id = ?
      ORDER BY al.created_at ASC LIMIT 400`)
    .all(account.id);

  for (const row of logRows) {
    const mapped = categoryForLogEvent(String(row.eventType));
    push({
      id: `log:${row.id}`,
      at: String(row.createdAt),
      category: mapped.category,
      title: mapped.title,
      detail: String(row.detail || mapped.title),
      courseTitle: String(row.courseTitle || ''),
      location: String(row.location || ''),
      meta: String(row.eventType),
    });
  }

  // 2. Historical academy_events (covers older actions before activity_logs existed)
  const auditRows = await db
    .prepare('SELECT id, action, detail, created_at AS createdAt FROM academy_events WHERE actor_id = ? ORDER BY created_at ASC LIMIT 250')
    .all(account.id);
  for (const row of auditRows) {
    push({
      id: `audit:${row.id}`,
      at: String(row.createdAt),
      category: /fee|payment|receipt/i.test(String(row.action)) ? 'fees' : 'staff',
      title: String(row.action),
      detail: String(row.detail || row.action),
      courseTitle: '',
      location: '',
      meta: 'audit',
    });
  }

  let watchMinutesTotal = 0;
  let lessonsCompletedCount = 0;
  let videosWatchedCount = 0;
  let liveAttendedCount = 0;
  let livePointsTotal = 0;
  let filesDownloadedCount = 0;
  let docsDownloadedCount = 0;
  let ticketsCount = 0;
  let coursesList: string[] = [];

  for (const row of logRows) {
    const et = String(row.eventType);
    if (et === 'file_download') filesDownloadedCount++;
    if (et === 'fee_download' || et === 'doc_download' || et === 'certificate_download') docsDownloadedCount++;
  }

  if (effectiveRole === 'student') {
    const enrollments = await db
      .prepare(`SELECT e.id, c.title AS courseTitle, e.status, e.total, e.submitted_at AS submittedAt, e.approved_at AS approvedAt,
        COALESCE((SELECT b.name FROM course_batches b JOIN enrollment_batches eb ON eb.batch_id = b.id WHERE eb.enrollment_id = e.id), '') AS batchName
        FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.account_id = ? ORDER BY e.submitted_at ASC`)
      .all(account.id);
    coursesList = enrollments.map((e) => `${String(e.courseTitle)}${e.batchName ? ` (${e.batchName})` : ''}`);
    for (const e of enrollments) {
      push({
        id: `enroll-sub:${e.id}`,
        at: String(e.submittedAt),
        category: 'fees',
        title: 'Course Enrollment Applied',
        detail: `Applied for ${e.courseTitle}${e.batchName ? ` · Batch: ${e.batchName}` : ''} (Agreed fee: ${moneyInr(Number(e.total))})`,
        courseTitle: String(e.courseTitle),
        location: '',
        meta: String(e.status),
      });
      if (e.approvedAt) {
        push({
          id: `enroll-app:${e.id}`,
          at: String(e.approvedAt),
          category: 'fees',
          title: 'Enrollment Approved',
          detail: `Approved access for ${e.courseTitle}${e.batchName ? ` · Batch: ${e.batchName}` : ''}`,
          courseTitle: String(e.courseTitle),
          location: '',
          meta: 'approved',
        });
      }
    }

    const receipts = await db
      .prepare(`SELECT r.id, r.sequence, r.amount, r.method, r.reference, r.issued_at AS issuedAt,
        COALESCE(NULLIF(r.course_title,''), c.title) AS courseTitle
        FROM receipts r JOIN enrollments e ON e.id = r.enrollment_id JOIN courses c ON c.id = e.course_id
        WHERE e.account_id = ? ORDER BY r.issued_at ASC`)
      .all(account.id);
    for (const r of receipts) {
      push({
        id: `rcpt:${r.id}`,
        at: String(r.issuedAt),
        category: 'fees',
        title: `Fee Payment Verified (${moneyInr(Number(r.amount))})`,
        detail: `Receipt #PBS-${String(r.sequence).padStart(4, '0')} · ${r.method}${r.reference ? ` · Ref: ${r.reference}` : ''}`,
        courseTitle: String(r.courseTitle),
        location: '',
        meta: moneyInr(Number(r.amount)),
      });
    }

    const watches = await db
      .prepare(`SELECT w.lesson_id AS lessonId, w.watched, w.duration, w.updated_at AS updatedAt,
        l.title AS lessonTitle, m.title AS moduleTitle, c.title AS courseTitle
        FROM lesson_watch_totals w
        JOIN lessons l ON l.id = w.lesson_id
        JOIN modules m ON m.id = l.module_id
        JOIN courses c ON c.id = m.course_id
        WHERE w.account_id = ? ORDER BY w.updated_at ASC`)
      .all(account.id);
    videosWatchedCount = watches.filter((w) => Number(w.watched || 0) >= 15).length;
    watchMinutesTotal = Math.round(watches.reduce((sum, w) => sum + Number(w.watched || 0), 0) / 60);
    for (const w of watches) {
      const watchedSec = Number(w.watched || 0);
      const durSec = Number(w.duration || 0);
      const pct = durSec > 0 ? Math.min(100, Math.round((watchedSec / durSec) * 100)) : 0;
      const mins = Math.max(1, Math.round(watchedSec / 60));
      push({
        id: `watch:${w.lessonId}`,
        at: String(w.updatedAt),
        category: 'learning',
        title: `Watched Recorded Video (${pct}%)`,
        detail: `${w.moduleTitle} → ${w.lessonTitle} · Watched ~${mins} min${durSec ? ` of ${Math.max(1, Math.round(durSec / 60))} min` : ''}`,
        courseTitle: String(w.courseTitle),
        location: '',
        meta: `${pct}%`,
      });
    }

    const completions = await db
      .prepare(`SELECT cp.lesson_id AS lessonId, cp.completed_at AS completedAt,
        l.title AS lessonTitle, m.title AS moduleTitle, c.title AS courseTitle
        FROM completions cp
        JOIN lessons l ON l.id = cp.lesson_id
        JOIN modules m ON m.id = l.module_id
        JOIN courses c ON c.id = m.course_id
        WHERE cp.account_id = ? ORDER BY cp.completed_at ASC`)
      .all(account.id);
    lessonsCompletedCount = completions.length;
    for (const cp of completions) {
      push({
        id: `comp:${cp.lessonId}`,
        at: String(cp.completedAt),
        category: 'learning',
        title: 'Lesson Marked Complete',
        detail: `${cp.moduleTitle} → ${cp.lessonTitle}`,
        courseTitle: String(cp.courseTitle),
        location: '',
        meta: '100% done',
      });
    }

    const liveRows = await db
      .prepare(`SELECT la.class_id AS classId, la.first_joined_at AS firstJoinedAt, la.verified_at AS verifiedAt,
        la.status, la.minutes, la.awarded_points AS points, lc.title AS sessionTitle, lc.starts_at AS startsAt, c.title AS courseTitle
        FROM live_attendance la
        JOIN live_classes lc ON lc.id = la.class_id
        JOIN courses c ON c.id = lc.course_id
        WHERE la.account_id = ? ORDER BY COALESCE(NULLIF(la.first_joined_at,''), NULLIF(la.verified_at,''), lc.starts_at) ASC`)
      .all(account.id);
    liveAttendedCount = liveRows.filter((l) => l.status === 'present').length;
    livePointsTotal = liveRows.reduce((sum, l) => sum + Number(l.points || 0), 0);
    for (const l of liveRows) {
      const stamp = String(l.firstJoinedAt || l.verifiedAt || l.startsAt);
      push({
        id: `live:${l.classId}`,
        at: stamp,
        category: 'live',
        title: `Live Session — ${String(l.status).toUpperCase()}`,
        detail: `${l.sessionTitle}${Number(l.minutes) ? ` · ${l.minutes} min` : ''}${Number(l.points) ? ` · +${l.points} pts` : ''}`,
        courseTitle: String(l.courseTitle),
        location: '',
        meta: String(l.status),
      });
    }

    const tasks = await db
      .prepare(`SELECT ts.id, ts.submitted_at AS submittedAt, ts.reviewed_at AS reviewedAt, lt.title AS taskTitle, c.title AS courseTitle
        FROM task_submissions ts JOIN learning_tasks lt ON lt.id = ts.task_id JOIN courses c ON c.id = lt.course_id
        WHERE ts.account_id = ? ORDER BY ts.submitted_at ASC`)
      .all(account.id);
    for (const t of tasks) {
      push({
        id: `task:${t.id}`,
        at: String(t.submittedAt),
        category: 'learning',
        title: 'Practice Assignment Submitted',
        detail: `${t.taskTitle}${t.reviewedAt ? ' (Reviewed)' : ''}`,
        courseTitle: String(t.courseTitle),
        location: '',
        meta: t.reviewedAt ? 'reviewed' : 'submitted',
      });
    }

    const projects = await db
      .prepare(`SELECT a.id, a.submitted_at AS submittedAt, a.reviewed_at AS reviewedAt, c.title AS courseTitle
        FROM assignments a JOIN courses c ON c.id = a.course_id WHERE a.account_id = ?`)
      .all(account.id);
    for (const p of projects) {
      push({
        id: `proj:${p.id}`,
        at: String(p.submittedAt),
        category: 'learning',
        title: 'Capstone Project Submitted',
        detail: `Submitted project for ${p.courseTitle}${p.reviewedAt ? ' (Reviewed)' : ''}`,
        courseTitle: String(p.courseTitle),
        location: '',
        meta: p.reviewedAt ? 'reviewed' : 'submitted',
      });
    }

    const quizzes = await db
      .prepare(`SELECT qa.id, qa.status, qa.score, qa.passed, qa.started_at AS startedAt, qa.submitted_at AS submittedAt,
        q.title AS quizTitle, c.title AS courseTitle
        FROM quiz_attempts qa JOIN learning_quizzes q ON q.id = qa.quiz_id JOIN courses c ON c.id = q.course_id
        WHERE qa.account_id = ? ORDER BY qa.started_at ASC`)
      .all(account.id);
    for (const q of quizzes) {
      push({
        id: `quiz:${q.id}`,
        at: String(q.submittedAt || q.startedAt),
        category: 'learning',
        title: q.status === 'submitted' ? `MCQ Test Submitted (${q.score}%)` : 'MCQ Test Started',
        detail: `${q.quizTitle}${q.status === 'submitted' ? ` · ${q.passed ? 'Passed' : 'Not passed'}` : ''}`,
        courseTitle: String(q.courseTitle),
        location: '',
        meta: q.score != null ? `${q.score}%` : String(q.status),
      });
    }

    const certs = await db
      .prepare('SELECT id, course_title AS courseTitle, score, issued_at AS issuedAt FROM certificates WHERE account_id = ?')
      .all(account.id);
    for (const ct of certs) {
      push({
        id: `cert:${ct.id}`,
        at: String(ct.issuedAt),
        category: 'downloads',
        title: 'Certificate Earned',
        detail: `${ct.courseTitle} · Score ${ct.score}%`,
        courseTitle: String(ct.courseTitle),
        location: '',
        meta: `${ct.score}%`,
      });
    }

    const tickets = await db
      .prepare(`SELECT t.id, t.category, t.subject, t.status, t.created_at AS createdAt, t.resolved_at AS resolvedAt, COALESCE(c.title,'') AS courseTitle
        FROM support_tickets t LEFT JOIN courses c ON c.id = t.course_id WHERE t.student_id = ? ORDER BY t.created_at ASC`)
      .all(account.id);
    ticketsCount = tickets.length;
    for (const t of tickets) {
      push({
        id: `ticket:${t.id}`,
        at: String(t.createdAt),
        category: 'tickets',
        title: `Support Ticket (${t.category})`,
        detail: `${t.subject} · Current status: ${t.status}`,
        courseTitle: String(t.courseTitle),
        location: '',
        meta: String(t.status),
      });
      if (t.resolvedAt) {
        push({
          id: `ticket-res:${t.id}`,
          at: String(t.resolvedAt),
          category: 'tickets',
          title: 'Support Ticket Resolved',
          detail: String(t.subject),
          courseTitle: String(t.courseTitle),
          location: '',
          meta: 'resolved',
        });
      }
    }

    const qaRows = await db
      .prepare(`SELECT m.id, m.sender_role AS senderRole, m.subject, m.body, m.created_at AS createdAt, c.title AS courseTitle
        FROM instructor_messages m JOIN courses c ON c.id = m.course_id WHERE m.student_id = ? ORDER BY m.created_at ASC LIMIT 100`)
      .all(account.id);
    for (const m of qaRows) {
      push({
        id: `qa:${m.id}`,
        at: String(m.createdAt),
        category: 'messages',
        title: m.senderRole === 'student' ? 'Asked Course Instructor' : 'Received Instructor Reply',
        detail: `${m.subject ? `${m.subject}: ` : ''}${String(m.body).slice(0, 180)}`,
        courseTitle: String(m.courseTitle),
        location: '',
        meta: String(m.senderRole),
      });
    }
  } else if (effectiveRole === 'instructor') {
    const assignments = await db
      .prepare(`SELECT sa.id, c.title AS courseTitle, COALESCE(b.name, 'All batches') AS batchName, sa.assigned_at AS assignedAt
        FROM staff_assignments sa JOIN courses c ON c.id = sa.course_id LEFT JOIN course_batches b ON b.id = sa.batch_id
        WHERE sa.account_id = ? ORDER BY sa.assigned_at ASC`)
      .all(account.id);
    coursesList = assignments.map((a) => `${a.courseTitle} (${a.batchName})`);
    for (const a of assignments) {
      push({
        id: `assign:${a.id}`,
        at: String(a.assignedAt),
        category: 'staff',
        title: 'Assigned to Course / Batch',
        detail: `${a.courseTitle} · ${a.batchName}`,
        courseTitle: String(a.courseTitle),
        location: '',
        meta: String(a.batchName),
      });
    }

    const checkins = await db
      .prepare(`SELECT isa.class_id AS classId, isa.checked_in_at AS checkedInAt, isa.note, lc.title AS sessionTitle, c.title AS courseTitle
        FROM instructor_session_attendance isa JOIN live_classes lc ON lc.id = isa.class_id JOIN courses c ON c.id = lc.course_id
        WHERE isa.instructor_id = ? ORDER BY isa.checked_in_at ASC`)
      .all(account.id);
    liveAttendedCount = checkins.length;
    for (const ci of checkins) {
      push({
        id: `checkin:${ci.classId}`,
        at: String(ci.checkedInAt),
        category: 'live',
        title: 'Instructor Live Attendance Check-In',
        detail: `${ci.sessionTitle}${ci.note ? ` · ${ci.note}` : ''}`,
        courseTitle: String(ci.courseTitle),
        location: '',
        meta: 'attended',
      });
    }

    const topics = await db
      .prepare(`SELECT t.class_id AS classId, t.topic, t.updated_at AS updatedAt, lc.title AS sessionTitle, c.title AS courseTitle
        FROM live_session_topics t JOIN live_classes lc ON lc.id = t.class_id JOIN courses c ON c.id = lc.course_id
        WHERE t.updated_by = ? ORDER BY t.updated_at ASC`)
      .all(account.id);
    for (const tp of topics) {
      push({
        id: `topic:${tp.classId}`,
        at: String(tp.updatedAt),
        category: 'live',
        title: 'Updated Live Session Topic',
        detail: `${tp.sessionTitle} → Topic: ${tp.topic}`,
        courseTitle: String(tp.courseTitle),
        location: '',
        meta: 'topic',
      });
    }

    const replies = await db
      .prepare(`SELECT m.id, m.subject, m.body, m.created_at AS createdAt, s.name AS studentName, c.title AS courseTitle
        FROM instructor_messages m JOIN accounts s ON s.id = m.student_id JOIN courses c ON c.id = m.course_id
        WHERE m.sender_id = ? ORDER BY m.created_at ASC LIMIT 120`)
      .all(account.id);
    for (const r of replies) {
      push({
        id: `ireply:${r.id}`,
        at: String(r.createdAt),
        category: 'messages',
        title: `Replied to ${r.studentName}`,
        detail: `${r.subject ? `${r.subject}: ` : ''}${String(r.body).slice(0, 180)}`,
        courseTitle: String(r.courseTitle),
        location: '',
        meta: 'Q&A',
      });
    }
  } else if (effectiveRole === 'coordinator') {
    const assignments = await db
      .prepare(`SELECT sa.id, c.title AS courseTitle, COALESCE(b.name, 'All batches') AS batchName, sa.assigned_at AS assignedAt
        FROM staff_assignments sa JOIN courses c ON c.id = sa.course_id LEFT JOIN course_batches b ON b.id = sa.batch_id
        WHERE sa.account_id = ? ORDER BY sa.assigned_at ASC`)
      .all(account.id);
    coursesList = assignments.map((a) => `${a.courseTitle} (${a.batchName})`);
    for (const a of assignments) {
      push({
        id: `assign:${a.id}`,
        at: String(a.assignedAt),
        category: 'staff',
        title: 'Assigned to Course / Batch',
        detail: `${a.courseTitle} · ${a.batchName}`,
        courseTitle: String(a.courseTitle),
        location: '',
        meta: String(a.batchName),
      });
    }

    const resolved = await db
      .prepare(`SELECT t.id, t.subject, t.category, t.resolved_at AS resolvedAt, s.name AS studentName
        FROM support_tickets t JOIN accounts s ON s.id = t.student_id
        WHERE t.resolved_by = ? AND t.resolved_at <> '' ORDER BY t.resolved_at ASC`)
      .all(account.id);
    ticketsCount = resolved.length;
    for (const r of resolved) {
      push({
        id: `cres:${r.id}`,
        at: String(r.resolvedAt),
        category: 'tickets',
        title: `Resolved Ticket (${r.category})`,
        detail: `${r.studentName} · ${r.subject}`,
        courseTitle: '',
        location: '',
        meta: 'resolved',
      });
    }

    const treplies = await db
      .prepare(`SELECT m.id, m.body, m.created_at AS createdAt, t.subject, s.name AS studentName
        FROM support_ticket_messages m JOIN support_tickets t ON t.id = m.ticket_id JOIN accounts s ON s.id = t.student_id
        WHERE m.sender_id = ? ORDER BY m.created_at ASC LIMIT 120`)
      .all(account.id);
    for (const m of treplies) {
      push({
        id: `ctmsg:${m.id}`,
        at: String(m.createdAt),
        category: 'tickets',
        title: `Replied on Ticket — ${m.studentName}`,
        detail: `${m.subject}: ${String(m.body).slice(0, 180)}`,
        courseTitle: '',
        location: '',
        meta: 'reply',
      });
    }

    const campaigns = await db
      .prepare('SELECT id, title, subject, status, created_at AS createdAt FROM mail_campaigns WHERE admin_id = ? ORDER BY created_at ASC LIMIT 100')
      .all(account.id);
    for (const c of campaigns) {
      push({
        id: `camp:${c.id}`,
        at: String(c.createdAt),
        category: 'staff',
        title: `Email Campaign (${c.status})`,
        detail: `${c.title} — ${c.subject}`,
        courseTitle: '',
        location: '',
        meta: String(c.status),
      });
    }
  }

  // Sort chronologically (Oldest -> Newest) and compute exact time-lapse gaps between consecutive events
  events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const timeline = events.map((ev, index) => {
    const prevMs = index > 0 ? Date.parse(events[index - 1].at) : NaN;
    const currMs = Date.parse(ev.at);
    const gapMs = index > 0 && Number.isFinite(prevMs) && Number.isFinite(currMs) ? Math.max(0, currMs - prevMs) : 0;
    return {
      step: index + 1,
      ...ev,
      gapMs,
      gapLabel: index === 0 ? 'Journey started' : formatDurationGap(gapMs),
    };
  });

  const lastLoc = [...logRows].reverse().find((l) => String(l.location || '').trim())?.location || '';
  const totalSpanMs = timeline.length >= 2 ? Math.max(0, Date.parse(timeline[timeline.length - 1].at) - Date.parse(timeline[0].at)) : 0;

  return {
    user: {
      id: account.id,
      name: account.name,
      email: account.email,
      phone: account.phone || '',
      rollNumber: account.rollNumber || '',
      role: effectiveRole,
      status: account.accountStatus || 'active',
      createdAt: account.createdAt,
      lastLocation: String(lastLoc || ''),
      courses: coursesList,
    },
    summary: {
      totalEvents: timeline.length,
      totalSpanLabel: timeline.length >= 2 ? formatDurationGap(totalSpanMs).replace(/^\+/, '').replace(/ later$/, '') : 'Single event',
      watchMinutes: watchMinutesTotal,
      videosWatched: videosWatchedCount,
      lessonsCompleted: lessonsCompletedCount,
      liveAttended: liveAttendedCount,
      livePoints: livePointsTotal,
      filesDownloaded: filesDownloadedCount,
      docsDownloaded: docsDownloadedCount,
      ticketsCount,
    },
    timeline,
  };
}

export function mountActivity(app: Express, db: WritableDatabase) {
  app.post('/api/activity/track', route(async (req, res) => {
    const account = await requireAccount(db, req);
    const eventType = field(req.body?.eventType, 'event type', 50);
    if (!ALLOWED_CLIENT_EVENTS.has(eventType)) throw badRequest('Unsupported activity event.');
    const actorRole = account.role === 'student' ? 'student' : (account.staffRole || 'admin');
    await recordActivity(db, {
      actorId: account.id,
      actorName: account.name,
      actorRole,
      eventType,
      courseId: field(req.body?.courseId, 'course', 80, false),
      targetId: field(req.body?.targetId, 'target', 80, false),
      detail: field(req.body?.detail, 'detail', 400, false),
      location: requestLocation(req),
    });
    res.status(204).end();
  }));

  app.get('/api/student/leaderboard', route(async (req, res) => {
    const account = await requireAccount(db, req, 'student');
    res.json(await computeStudentLeaderboard(db, account.id));
  }));

  app.get('/api/admin/user-history/:id', route(async (req, res) => {
    await requireAccount(db, req, 'admin');
    res.json(await buildUserDetailedHistory(db, req.params.id));
  }));

  app.get('/api/admin/activity-analytics', route(async (req, res) => {
    await requireAccount(db, req, 'admin');
    const roleFilter = String(req.query.role || 'all');
    const studentIdFilter = String(req.query.studentId || '').trim();

    const students = await db
      .prepare(`SELECT
        a.id AS studentId, a.name, a.email,
        (SELECT COUNT(*) FROM enrollments e WHERE e.account_id = a.id AND e.status = 'approved') AS coursesCount,
        (SELECT COUNT(*) FROM completions c WHERE c.account_id = a.id) AS lessonsCompleted,
        (SELECT COUNT(*) FROM lesson_watch_totals w WHERE w.account_id = a.id AND w.watched >= 15) AS videosWatched,
        COALESCE((SELECT SUM(w.watched) FROM lesson_watch_totals w WHERE w.account_id = a.id), 0) AS watchSeconds,
        COALESCE((SELECT COUNT(*) FROM live_attendance la WHERE la.account_id = a.id AND la.status = 'present'), 0) AS liveAttended,
        COALESCE((SELECT SUM(la.awarded_points) FROM live_attendance la WHERE la.account_id = a.id), 0) AS livePoints,
        (SELECT COUNT(*) FROM activity_logs al WHERE al.actor_id = a.id AND al.event_type = 'file_download') AS filesDownloaded,
        (SELECT COUNT(*) FROM activity_logs al WHERE al.actor_id = a.id AND al.event_type IN ('fee_download','doc_download','certificate_download')) AS docsDownloaded,
        COALESCE((SELECT al.location FROM activity_logs al WHERE al.actor_id = a.id AND al.location <> '' ORDER BY al.created_at DESC LIMIT 1), '') AS lastLocation,
        COALESCE((SELECT al.created_at FROM activity_logs al WHERE al.actor_id = a.id ORDER BY al.created_at DESC LIMIT 1), '') AS lastActiveAt
        FROM accounts a
        WHERE a.role = 'student'
        ORDER BY lastActiveAt DESC, a.created_at DESC LIMIT 300`)
      .all();

    const instructors = await db
      .prepare(`SELECT
        a.id, a.name, a.email,
        (SELECT COUNT(DISTINCT sa.course_id) FROM staff_assignments sa WHERE sa.account_id = a.id) AS assignedCourses,
        (SELECT COUNT(*) FROM instructor_session_attendance isa WHERE isa.instructor_id = a.id) AS sessionsAttended,
        (SELECT COUNT(*) FROM live_session_topics lst WHERE lst.updated_by = a.id) AS topicsUpdated,
        (SELECT COUNT(*) FROM instructor_messages im WHERE im.sender_id = a.id AND im.sender_role = 'instructor') AS repliesSent,
        (SELECT COUNT(*) FROM activity_logs al WHERE al.actor_id = a.id AND al.event_type IN ('module_edit','video_edit')) AS contentEdits,
        COALESCE((SELECT al.location FROM activity_logs al WHERE al.actor_id = a.id AND al.location <> '' ORDER BY al.created_at DESC LIMIT 1), '') AS lastLocation,
        COALESCE((SELECT al.created_at FROM activity_logs al WHERE al.actor_id = a.id ORDER BY al.created_at DESC LIMIT 1), '') AS lastActiveAt
        FROM accounts a
        JOIN staff_roles sr ON sr.account_id = a.id AND sr.staff_role = 'instructor'
        ORDER BY a.name`)
      .all();

    const coordinators = await db
      .prepare(`SELECT
        a.id, a.name, a.email,
        (SELECT COUNT(DISTINCT sa.course_id) FROM staff_assignments sa WHERE sa.account_id = a.id) AS assignedCourses,
        (SELECT COUNT(*) FROM support_tickets st WHERE st.resolved_by = a.id AND st.status = 'resolved') AS ticketsResolved,
        (SELECT COUNT(*) FROM support_ticket_messages stm WHERE stm.sender_id = a.id AND stm.sender_role = 'coordinator') AS ticketReplies,
        (SELECT COUNT(*) FROM activity_logs al WHERE al.actor_id = a.id AND al.event_type = 'fee_reminder') AS feeRemindersSent,
        (SELECT COUNT(*) FROM activity_logs al WHERE al.actor_id = a.id AND al.event_type = 'campaign_sent') AS campaignsSent,
        (SELECT COUNT(*) FROM activity_logs al WHERE al.actor_id = a.id AND al.event_type = 'student_enrolled') AS studentsEnrolled,
        (SELECT COUNT(*) FROM activity_logs al WHERE al.actor_id = a.id AND al.event_type = 'mcq_saved') AS assessmentsManaged,
        COALESCE((SELECT al.location FROM activity_logs al WHERE al.actor_id = a.id AND al.location <> '' ORDER BY al.created_at DESC LIMIT 1), '') AS lastLocation,
        COALESCE((SELECT al.created_at FROM activity_logs al WHERE al.actor_id = a.id ORDER BY al.created_at DESC LIMIT 1), '') AS lastActiveAt
        FROM accounts a
        JOIN staff_roles sr ON sr.account_id = a.id AND sr.staff_role = 'coordinator'
        ORDER BY a.name`)
      .all();

    const admins = await db
      .prepare(`SELECT a.id, a.name, a.email,
        COALESCE((SELECT al.location FROM activity_logs al WHERE al.actor_id = a.id AND al.location <> '' ORDER BY al.created_at DESC LIMIT 1), '') AS lastLocation,
        COALESCE((SELECT al.created_at FROM activity_logs al WHERE al.actor_id = a.id ORDER BY al.created_at DESC LIMIT 1), '') AS lastActiveAt
        FROM accounts a
        WHERE a.role = 'admin' AND NOT EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.account_id = a.id)
        ORDER BY a.created_at ASC`)
      .all();

    const where: string[] = [];
    const params: string[] = [];
    if (['student', 'instructor', 'coordinator', 'admin'].includes(roleFilter)) {
      where.push('al.actor_role = ?');
      params.push(roleFilter);
    }
    if (studentIdFilter) {
      where.push('al.actor_id = ?');
      params.push(studentIdFilter);
    }
    const logs = await db
      .prepare(`SELECT al.id, al.actor_id AS actorId, COALESCE(NULLIF(al.actor_name,''), a.name, al.actor_id) AS actorName,
        al.actor_role AS actorRole, al.event_type AS eventType, al.course_id AS courseId,
        COALESCE(c.title, '') AS courseTitle, al.target_id AS targetId, al.detail, al.location, al.created_at AS createdAt
        FROM activity_logs al
        LEFT JOIN accounts a ON a.id = al.actor_id
        LEFT JOIN courses c ON c.id = al.course_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY al.created_at DESC LIMIT 250`)
      .all(...params);

    const instructorAttendance = await db
      .prepare(`SELECT isa.class_id AS classId, isa.instructor_id AS instructorId, a.name AS instructorName,
        lc.title AS sessionTitle, c.title AS courseTitle, lc.starts_at AS startsAt,
        COALESCE(lst.topic, '') AS topic, isa.checked_in_at AS checkedInAt, isa.note
        FROM instructor_session_attendance isa
        JOIN accounts a ON a.id = isa.instructor_id
        JOIN live_classes lc ON lc.id = isa.class_id
        JOIN courses c ON c.id = lc.course_id
        LEFT JOIN live_session_topics lst ON lst.class_id = lc.id
        ORDER BY isa.checked_in_at DESC LIMIT 120`)
      .all();

    const leaderboard = await computeStudentLeaderboard(db);

    res.json({
      students: students.map((s) => ({
        ...s,
        coursesCount: Number(s.coursesCount || 0),
        lessonsCompleted: Number(s.lessonsCompleted || 0),
        videosWatched: Number(s.videosWatched || 0),
        watchMinutes: Math.round(Number(s.watchSeconds || 0) / 60),
        liveAttended: Number(s.liveAttended || 0),
        livePoints: Number(s.livePoints || 0),
        filesDownloaded: Number(s.filesDownloaded || 0),
        docsDownloaded: Number(s.docsDownloaded || 0),
      })),
      instructors: instructors.map((i) => ({
        ...i,
        assignedCourses: Number(i.assignedCourses || 0),
        sessionsAttended: Number(i.sessionsAttended || 0),
        topicsUpdated: Number(i.topicsUpdated || 0),
        repliesSent: Number(i.repliesSent || 0),
        contentEdits: Number(i.contentEdits || 0),
      })),
      coordinators: coordinators.map((c) => ({
        ...c,
        assignedCourses: Number(c.assignedCourses || 0),
        ticketsResolved: Number(c.ticketsResolved || 0),
        ticketReplies: Number(c.ticketReplies || 0),
        feeRemindersSent: Number(c.feeRemindersSent || 0),
        campaignsSent: Number(c.campaignsSent || 0),
        studentsEnrolled: Number(c.studentsEnrolled || 0),
        assessmentsManaged: Number(c.assessmentsManaged || 0),
      })),
      admins,
      instructorAttendance,
      leaderboard,
      logs,
    });
  }));
}
