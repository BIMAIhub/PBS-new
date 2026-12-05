import type { Express, Request } from 'express';
import { type Database, type WritableDatabase, makeId, now } from './database.js';
import { requireAccount } from './auth.js';
import { badRequest, field, route } from './http.js';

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

export async function computeStudentLeaderboard(db: Database, currentStudentId?: string) {
  const rows = await db
    .prepare(`SELECT
      a.id AS studentId,
      a.name AS studentName,
      COALESCE((SELECT COUNT(*) FROM completions c WHERE c.account_id = a.id), 0) AS lessonsCompleted,
      COALESCE((SELECT COUNT(*) FROM lesson_watch_totals w WHERE w.account_id = a.id AND w.watched_seconds >= 30), 0) AS videosWatched,
      COALESCE((SELECT SUM(w.watched_seconds) FROM lesson_watch_totals w WHERE w.account_id = a.id), 0) AS watchSeconds,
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

  app.get('/api/admin/activity-analytics', route(async (req, res) => {
    await requireAccount(db, req, 'admin');
    const roleFilter = String(req.query.role || 'all');
    const studentIdFilter = String(req.query.studentId || '').trim();

    const students = await db
      .prepare(`SELECT
        a.id AS studentId, a.name, a.email,
        (SELECT COUNT(*) FROM enrollments e WHERE e.account_id = a.id AND e.status = 'approved') AS coursesCount,
        (SELECT COUNT(*) FROM completions c WHERE c.account_id = a.id) AS lessonsCompleted,
        (SELECT COUNT(*) FROM lesson_watch_totals w WHERE w.account_id = a.id AND w.watched_seconds >= 15) AS videosWatched,
        COALESCE((SELECT SUM(w.watched_seconds) FROM lesson_watch_totals w WHERE w.account_id = a.id), 0) AS watchSeconds,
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
      instructorAttendance,
      leaderboard,
      logs,
    });
  }));
}
