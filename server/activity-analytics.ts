import type { Express, Request } from 'express';
import { type Database, type WritableDatabase, makeId, now } from './database.js';
import { requireAccount } from './auth.js';
import { badRequest, field, route } from './http.js';

function decodeHeader(value: string | undefined): string {
  if (!value) return '';
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

export function extractClientLocation(req: Request): { location: string; ip: string } {
  const city = decodeHeader(req.get('x-vercel-ip-city'));
  const region = decodeHeader(req.get('x-vercel-ip-country-region'));
  const country = decodeHeader(req.get('x-vercel-ip-country') || req.get('cf-ipcountry'));
  const location = [city, region, country].filter(Boolean).join(', ').slice(0, 120);
  const forwarded = req.get('x-forwarded-for')?.split(',')[0]?.trim() || req.ip || '';
  const ip = forwarded.replace(/^::ffff:/, '').slice(0, 64);
  return { location: location || (ip ? 'Web session' : ''), ip };
}

export async function logUserActivity(
  db: Database,
  req: Request | undefined,
  actor: { id: string; role: string; staffRole?: string },
  category: string,
  action: string,
  courseId = '',
  targetId = '',
  detail = ''
) {
  try {
    const actorRole = actor.role === 'admin' ? (actor.staffRole || 'admin') : 'student';
    const { location, ip } = req ? extractClientLocation(req) : { location: '', ip: '' };
    await db.prepare(`INSERT INTO user_activity_logs
      (id, account_id, actor_role, category, action, course_id, target_id, detail, location, ip_address, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        makeId(),
        actor.id,
        actorRole,
        category.slice(0, 40),
        action.slice(0, 120),
        courseId.slice(0, 80),
        targetId.slice(0, 80),
        detail.slice(0, 300),
        location,
        ip,
        now()
      );
  } catch {
    // Non-blocking audit telemetry
  }
}

export interface LeaderboardEntry {
  rank: number;
  studentId: string;
  name: string;
  score: number;
  completedLessons: number;
  watchedMinutes: number;
  liveAttended: number;
  livePoints: number;
  assignmentsDone: number;
  assessmentsPassed: number;
  isCurrentUser?: boolean;
}

export async function computeLeaderboard(db: Database, currentAccountId = ''): Promise<{
  top5: LeaderboardEntry[];
  myRank: LeaderboardEntry | null;
  totalStudents: number;
}> {
  const rows = await db.prepare(`
    SELECT a.id, a.name,
      (SELECT COUNT(*) FROM completions c WHERE c.account_id = a.id) AS completedLessons,
      COALESCE((SELECT SUM(t.seconds) FROM lesson_watch_totals t WHERE t.account_id = a.id), 0) AS watchSeconds,
      COALESCE((SELECT SUM(p.position) FROM lesson_progress p WHERE p.account_id = a.id), 0) AS progressSeconds,
      COALESCE((SELECT SUM(la.awarded_points) FROM live_attendance la WHERE la.account_id = a.id), 0) AS livePoints,
      COALESCE((SELECT SUM(CASE WHEN la.status = 'present' THEN 1 ELSE 0 END) FROM live_attendance la WHERE la.account_id = a.id), 0) AS liveAttended,
      (SELECT COUNT(*) FROM assignments x WHERE x.account_id = a.id)
        + (SELECT COUNT(*) FROM task_submissions ts WHERE ts.account_id = a.id) AS assignmentsDone,
      (SELECT COUNT(*) FROM assessment_results ar WHERE ar.account_id = a.id AND ar.passed = 1)
        + (SELECT COUNT(DISTINCT qa.quiz_id) FROM quiz_attempts qa WHERE qa.account_id = a.id AND qa.passed = 1) AS assessmentsPassed
    FROM accounts a
    WHERE a.role = 'student'
      AND EXISTS (SELECT 1 FROM enrollments e WHERE e.account_id = a.id AND e.status = 'approved')
      AND NOT EXISTS (SELECT 1 FROM account_controls ac WHERE ac.account_id = a.id AND ac.status <> 'active')
  `).all();

  const scored = rows.map((row) => {
    const completedLessons = Number(row.completedLessons || 0);
    const watchSec = Math.max(Number(row.watchSeconds || 0), Number(row.progressSeconds || 0));
    const watchedMinutes = Math.round(watchSec / 60);
    const livePoints = Number(row.livePoints || 0);
    const liveAttended = Number(row.liveAttended || 0);
    const assignmentsDone = Number(row.assignmentsDone || 0);
    const assessmentsPassed = Number(row.assessmentsPassed || 0);
    const score = completedLessons * 15 + Math.floor(watchedMinutes / 10) + livePoints + assignmentsDone * 20 + assessmentsPassed * 25;
    return {
      studentId: String(row.id),
      name: String(row.name),
      score,
      completedLessons,
      watchedMinutes,
      liveAttended,
      livePoints,
      assignmentsDone,
      assessmentsPassed,
    };
  });

  scored.sort((a, b) =>
    b.score - a.score ||
    b.completedLessons - a.completedLessons ||
    b.livePoints - a.livePoints ||
    b.watchedMinutes - a.watchedMinutes ||
    a.name.localeCompare(b.name)
  );

  const ranked: LeaderboardEntry[] = scored.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
    isCurrentUser: Boolean(currentAccountId && entry.studentId === currentAccountId),
  }));

  const top5 = ranked.slice(0, 5).map(({ studentId: _sid, ...rest }) => ({
    ...rest,
    studentId: rest.isCurrentUser ? currentAccountId : `RANK-${rest.rank}`,
  }));
  const myRank = currentAccountId ? ranked.find((r) => r.studentId === currentAccountId) || null : null;
  return { top5, myRank, totalStudents: ranked.length };
}

export function mountActivityAnalytics(app: Express, db: WritableDatabase) {
  app.post('/api/activity/log', route(async (req, res) => {
    const account = await requireAccount(db, req);
    const category = field(req.body?.category, 'activity category', 40);
    if (!['video', 'download', 'fee_doc', 'certificate', 'document', 'navigation'].includes(category)) {
      throw badRequest('Invalid activity category.');
    }
    const action = field(req.body?.action, 'activity action', 120);
    const courseId = field(req.body?.courseId, 'course', 80, false);
    const targetId = field(req.body?.targetId, 'target', 80, false);
    const detail = field(req.body?.detail, 'detail', 300, false);
    await logUserActivity(db, req, account, category, action, courseId, targetId, detail);
    res.status(204).end();
  }));

  app.get('/api/student/leaderboard', route(async (req, res) => {
    const account = await requireAccount(db, req);
    res.json(await computeLeaderboard(db, account.id));
  }));

  app.get('/api/admin/activity-dashboard', route(async (req, res) => {
    await requireAccount(db, req, 'admin');

    const studentRows = await db.prepare(`
      SELECT a.id, a.name, a.email, a.roll_number AS rollNumber,
        (SELECT COUNT(*) FROM enrollments e WHERE e.account_id = a.id AND e.status = 'approved') AS enrolledCourses,
        (SELECT COUNT(DISTINCT p.lesson_id) FROM lesson_progress p WHERE p.account_id = a.id AND p.position > 5) AS videosWatched,
        COALESCE((SELECT SUM(t.seconds) FROM lesson_watch_totals t WHERE t.account_id = a.id), 0) AS watchSeconds,
        COALESCE((SELECT SUM(p.position) FROM lesson_progress p WHERE p.account_id = a.id), 0) AS progressSeconds,
        (SELECT COUNT(*) FROM completions c WHERE c.account_id = a.id) AS completedLessons,
        (SELECT COUNT(*) FROM user_activity_logs u WHERE u.account_id = a.id AND u.category = 'download') AS filesDownloaded,
        (SELECT COUNT(*) FROM user_activity_logs u WHERE u.account_id = a.id AND u.category IN ('fee_doc','certificate','document')) AS feeDocsDownloaded,
        COALESCE((SELECT SUM(CASE WHEN la.status = 'present' THEN 1 ELSE 0 END) FROM live_attendance la WHERE la.account_id = a.id), 0) AS liveAttended,
        COALESCE((SELECT SUM(la.awarded_points) FROM live_attendance la WHERE la.account_id = a.id), 0) AS livePoints,
        (SELECT COUNT(*) FROM support_tickets st WHERE st.student_id = a.id) AS ticketsRaised,
        COALESCE((SELECT u.created_at FROM user_activity_logs u WHERE u.account_id = a.id ORDER BY u.created_at DESC LIMIT 1), '') AS lastActiveAt,
        COALESCE((SELECT u.location FROM user_activity_logs u WHERE u.account_id = a.id AND u.location <> '' ORDER BY u.created_at DESC LIMIT 1), '') AS lastLocation
      FROM accounts a
      WHERE a.role = 'student'
        AND NOT EXISTS (SELECT 1 FROM account_controls ac WHERE ac.account_id = a.id AND ac.status = 'deleted')
      ORDER BY lastActiveAt DESC, a.created_at DESC
      LIMIT 300
    `).all();

    const staffRows = await db.prepare(`
      SELECT a.id, a.name, a.email, sr.staff_role AS staffRole, sr.title,
        COALESCE((SELECT ac.status FROM account_controls ac WHERE ac.account_id = a.id), 'active') AS accountStatus,
        (SELECT COUNT(DISTINCT sa.course_id) FROM staff_assignments sa WHERE sa.account_id = a.id) AS assignedCourses,
        (SELECT COUNT(*) FROM instructor_attendance ia WHERE ia.instructor_id = a.id AND ia.status IN ('conducted','attended')) AS liveSessionsConducted,
        (SELECT COUNT(*) FROM live_session_topics lt WHERE lt.updated_by = a.id) AS topicsUpdated,
        (SELECT COUNT(*) FROM instructor_messages im WHERE im.sender_id = a.id) AS qnaReplies,
        (SELECT COUNT(*) FROM user_activity_logs u WHERE u.account_id = a.id AND u.category = 'content') AS contentActions,
        (SELECT COUNT(*) FROM support_tickets st WHERE st.resolved_by = a.id) AS ticketsResolved,
        (SELECT COUNT(*) FROM support_ticket_replies tr WHERE tr.author_id = a.id) AS ticketReplies,
        (SELECT COUNT(*) FROM mail_campaigns mc WHERE mc.admin_id = a.id) AS campaignsCreated,
        (SELECT COUNT(*) FROM user_activity_logs u WHERE u.account_id = a.id AND u.category = 'fee_reminder') AS feeRemindersSent,
        (SELECT COUNT(*) FROM user_activity_logs u WHERE u.account_id = a.id AND u.category = 'quiz') AS quizActions,
        (SELECT COUNT(*) FROM user_activity_logs u WHERE u.account_id = a.id AND u.category = 'enrollment') AS enrollmentsSubmitted,
        COALESCE((SELECT u.created_at FROM user_activity_logs u WHERE u.account_id = a.id ORDER BY u.created_at DESC LIMIT 1), '') AS lastActiveAt,
        COALESCE((SELECT u.location FROM user_activity_logs u WHERE u.account_id = a.id AND u.location <> '' ORDER BY u.created_at DESC LIMIT 1), '') AS lastLocation
      FROM accounts a
      JOIN staff_roles sr ON sr.account_id = a.id
      ORDER BY sr.staff_role, a.name
    `).all();

    const recentActivity = await db.prepare(`
      SELECT u.id, u.account_id AS accountId, a.name AS actorName, a.email AS actorEmail,
        u.actor_role AS actorRole, u.category, u.action, u.course_id AS courseId,
        COALESCE(c.title, '') AS courseTitle, u.detail, u.location, u.ip_address AS ipAddress, u.created_at AS createdAt
      FROM user_activity_logs u
      JOIN accounts a ON a.id = u.account_id
      LEFT JOIN courses c ON c.id = u.course_id
      ORDER BY u.created_at DESC
      LIMIT 250
    `).all();

    const ticketCounts = await db.prepare(`
      SELECT
        SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS openCount,
        SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS inProgressCount,
        SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) AS resolvedCount
      FROM support_tickets
    `).get();

    const leaderboard = await computeLeaderboard(db);

    res.json({
      studentSummaries: studentRows.map((row) => ({
        id: String(row.id),
        name: String(row.name),
        email: String(row.email),
        rollNumber: String(row.rollNumber),
        enrolledCourses: Number(row.enrolledCourses || 0),
        videosWatched: Number(row.videosWatched || 0),
        watchedMinutes: Math.round(Math.max(Number(row.watchSeconds || 0), Number(row.progressSeconds || 0)) / 60),
        completedLessons: Number(row.completedLessons || 0),
        filesDownloaded: Number(row.filesDownloaded || 0),
        feeDocsDownloaded: Number(row.feeDocsDownloaded || 0),
        liveAttended: Number(row.liveAttended || 0),
        livePoints: Number(row.livePoints || 0),
        ticketsRaised: Number(row.ticketsRaised || 0),
        lastActiveAt: String(row.lastActiveAt || ''),
        lastLocation: String(row.lastLocation || ''),
      })),
      instructorSummaries: staffRows
        .filter((r) => r.staffRole === 'instructor')
        .map((r) => ({
          id: String(r.id),
          name: String(r.name),
          email: String(r.email),
          title: String(r.title || ''),
          accountStatus: String(r.accountStatus || 'active'),
          assignedCourses: Number(r.assignedCourses || 0),
          liveSessionsConducted: Number(r.liveSessionsConducted || 0),
          topicsUpdated: Number(r.topicsUpdated || 0),
          qnaReplies: Number(r.qnaReplies || 0),
          contentActions: Number(r.contentActions || 0),
          lastActiveAt: String(r.lastActiveAt || ''),
          lastLocation: String(r.lastLocation || ''),
        })),
      coordinatorSummaries: staffRows
        .filter((r) => r.staffRole === 'coordinator')
        .map((r) => ({
          id: String(r.id),
          name: String(r.name),
          email: String(r.email),
          title: String(r.title || ''),
          accountStatus: String(r.accountStatus || 'active'),
          assignedCourses: Number(r.assignedCourses || 0),
          ticketsResolved: Number(r.ticketsResolved || 0),
          ticketReplies: Number(r.ticketReplies || 0),
          campaignsCreated: Number(r.campaignsCreated || 0),
          feeRemindersSent: Number(r.feeRemindersSent || 0),
          quizActions: Number(r.quizActions || 0),
          enrollmentsSubmitted: Number(r.enrollmentsSubmitted || 0),
          lastActiveAt: String(r.lastActiveAt || ''),
          lastLocation: String(r.lastLocation || ''),
        })),
      recentActivity,
      ticketStats: {
        open: Number(ticketCounts?.openCount || 0),
        inProgress: Number(ticketCounts?.inProgressCount || 0),
        resolved: Number(ticketCounts?.resolvedCount || 0),
      },
      top5: leaderboard.top5,
    });
  }));
}
