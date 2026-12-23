import type { Express } from 'express';
import { requireAccount } from './auth.js';
import { audit, saveSetting, setting } from './academy-data.js';
import { publicBranding } from './branding.js';
import { type Database, type WritableDatabase, makeId, now, transaction } from './database.js';
import { conflict, route } from './http.js';
import { manualMailSender } from './mail-senders.js';
import { sendPortalMail } from './mail-transport.js';
import { mountMaintenance } from './maintenance.js';

const KEY_PUSH_ALWAYS_ON_GLOBAL = 'push_always_on_global';

async function coordinatorEmailsForCourse(db: Database, courseId: string): Promise<{ id: string; name: string; email: string }[]> {
  let rows: Record<string, unknown>[] = [];
  if (courseId) {
    rows = await db
      .prepare(`SELECT DISTINCT a.id, a.name, a.email
        FROM staff_assignments sa
        JOIN accounts a ON a.id = sa.account_id
        WHERE sa.course_id = ?
          AND (
            EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.account_id = a.id AND sr.staff_role = 'coordinator')
            OR EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = a.id AND ar.role = 'coordinator')
          )
          AND COALESCE((SELECT status FROM account_controls ac WHERE ac.account_id = a.id), 'active') = 'active'`)
      .all(courseId);
  }
  if (!rows.length) {
    rows = await db
      .prepare(`SELECT DISTINCT a.id, a.name, a.email
        FROM accounts a
        WHERE (
          EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.account_id = a.id AND sr.staff_role = 'coordinator')
          OR EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = a.id AND ar.role = 'coordinator')
        )
        AND COALESCE((SELECT status FROM account_controls ac WHERE ac.account_id = a.id), 'active') = 'active'
        LIMIT 8`)
      .all();
  }
  if (!rows.length) {
    rows = await db
      .prepare(`SELECT DISTINCT a.id, a.name, a.email
        FROM accounts a
        WHERE a.role = 'admin'
          AND NOT EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.account_id = a.id)
          AND COALESCE((SELECT status FROM account_controls ac WHERE ac.account_id = a.id), 'active') = 'active'
        LIMIT 5`)
      .all();
  }
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), email: String(r.email) }));
}

export type TicketEmailEvent = 'created' | 'student_reply' | 'staff_reply' | 'status_changed';

export async function notifyTicketLifecycle(
  db: WritableDatabase,
  origin: string,
  event: TicketEmailEvent,
  ticketId: string,
  actorName: string,
  actorRole: string,
  note = ''
) {
  try {
    const ticket = await db
      .prepare(`SELECT t.id, t.student_id AS studentId, s.name AS studentName, s.email AS studentEmail,
        t.course_id AS courseId, COALESCE(c.title, 'General / Portal') AS courseTitle,
        t.category, t.subject, t.description, t.status
        FROM support_tickets t
        JOIN accounts s ON s.id = t.student_id
        LEFT JOIN courses c ON c.id = t.course_id
        WHERE t.id = ?`)
      .get(ticketId);
    if (!ticket) return;

    const shortRef = `TKT-${String(ticket.id).replaceAll('-', '').slice(0, 6).toUpperCase()}`;
    const statusLabel =
      ticket.status === 'resolved' ? 'CLOSED / RESOLVED'
      : ticket.status === 'in_progress' ? 'IN PROGRESS'
      : 'OPEN';
    const categoryMap: Record<string, string> = {
      revit_install: 'Revit Installation',
      software: 'Software / BIM Plugin',
      website: 'Website / Portal',
      other: 'General Support',
    };
    const categoryLabel = categoryMap[String(ticket.category)] || String(ticket.category);
    const coordinators = await coordinatorEmailsForCourse(db, String(ticket.courseId || ''));

    // 1. In-app bell notification for Coordinators on new ticket or student reply
    if (event === 'created' || event === 'student_reply') {
      for (const coord of coordinators) {
        const title = event === 'created' ? `New Support Ticket (${shortRef})` : `Student Reply on ${shortRef}`;
        await db
          .prepare('INSERT INTO notifications (id, account_id, title, body, kind, page, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(makeId(), coord.id, title.slice(0, 120), `${ticket.studentName}: ${ticket.subject}`.slice(0, 400), 'ticket', 'tickets', now())
          .catch(() => {});
      }
    }

    // 2. Email notifications via connected company mailbox (non-blocking)
    const senderId = await manualMailSender(db);
    if (!senderId) return;
    const brand = await publicBranding(db);
    const portalLink = origin || 'https://student.pragmaticbim.com';

    const sendSafe = async (to: string, subject: string, body: string) => {
      if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return;
      await sendPortalMail(db, senderId, to, subject, body).catch(() => {});
    };

    const notifyCoords = async (subject: string, intro: string) => {
      const body = [
        'Hello PBS Coordination Team,',
        '',
        intro,
        '',
        `Ticket ID: ${shortRef}`,
        `Status: ${statusLabel}`,
        `Category: ${categoryLabel}`,
        `Course: ${String(ticket.courseTitle)}`,
        `Student: ${String(ticket.studentName)} (${String(ticket.studentEmail)})`,
        `Subject: ${String(ticket.subject)}`,
        note ? `\nLatest Message / Update:\n${note}` : `\nIssue Details:\n${String(ticket.description)}`,
        '',
        `Open the PBS Coordinator Workspace to respond or update ticket status:\n${portalLink}`,
      ].join('\n');
      for (const coord of coordinators) {
        await sendSafe(coord.email, subject, body);
      }
    };

    const notifyStudent = async (subject: string, intro: string) => {
      const body = [
        `Hello ${String(ticket.studentName)},`,
        '',
        intro,
        '',
        `Ticket ID: ${shortRef}`,
        `Current Status: ${statusLabel}`,
        `Category: ${categoryLabel}`,
        `Subject: ${String(ticket.subject)}`,
        note ? `\nUpdate from ${actorName} (${actorRole}):\n${note}` : '',
        '',
        `View your live conversation and updates inside PBS Helpdesk:\n${portalLink}`,
        '',
        `— ${brand.academyName} Support Desk`,
      ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n');
      await sendSafe(String(ticket.studentEmail), subject, body);
    };

    if (event === 'created') {
      await notifyCoords(
        `[${shortRef}] New Support Ticket — ${String(ticket.subject)}`,
        `${String(ticket.studentName)} raised a new support ticket.`
      );
      await notifyStudent(
        `[${shortRef}] Ticket Opened — ${String(ticket.subject)}`,
        'Your support ticket has been created with Pragmatic BIM Solution. Our PBS Coordinator has been notified and will connect with you soon.'
      );
    } else if (event === 'student_reply') {
      await notifyCoords(
        `[${shortRef}] Student Replied — ${String(ticket.subject)}`,
        `${String(ticket.studentName)} posted a new reply on ticket ${shortRef}.`
      );
    } else if (event === 'staff_reply') {
      await notifyStudent(
        `[${shortRef}] New Reply from PBS Coordinator — ${String(ticket.subject)}`,
        `${actorName} from the PBS support team replied to your ticket.`
      );
    } else if (event === 'status_changed') {
      const studentIntro =
        ticket.status === 'resolved'
          ? `Your support ticket ${shortRef} has been marked CLOSED / RESOLVED by ${actorName}. If you still need help, simply reply in PBS Helpdesk to reopen it.`
          : ticket.status === 'in_progress'
          ? `Your support ticket ${shortRef} is now IN PROGRESS. Our PBS Coordinator (${actorName}) is actively working on it.`
          : `Your support ticket ${shortRef} has been REOPENED (${statusLabel}).`;
      await notifyStudent(`[${shortRef}] Ticket ${statusLabel} — ${String(ticket.subject)}`, studentIntro);
      await notifyCoords(
        `[${shortRef}] Status Updated to ${statusLabel} — ${String(ticket.subject)}`,
        `${actorName} (${actorRole}) updated ticket ${shortRef} status to ${statusLabel}.`
      );
    }
  } catch {
    // Non-blocking: never fail ticket operations if email provider is down
  }
}

export function mountHelpdesk(
  app: Express,
  db: WritableDatabase,
  hosted: boolean,
  defer?: (task: Promise<unknown>) => void
) {
  mountMaintenance(app, db, hosted, defer);

  /* =========================================================================
     PBS APPLICATION NOTIFICATIONS — "ALWAYS ON" OPTION
     ========================================================================= */
  app.get('/api/push/always-on', route(async (req, res) => {
    const account = await requireAccount(db, req);
    const [globalRaw, userRaw] = await Promise.all([
      setting(db, KEY_PUSH_ALWAYS_ON_GLOBAL),
      setting(db, `push_always_on_user:${account.id}`),
    ]);
    const globalAlwaysOn = globalRaw === '1';
    const userAlwaysOn = userRaw === '' ? globalAlwaysOn : userRaw === '1';
    res.json({
      globalAlwaysOn,
      userAlwaysOn,
      effectiveAlwaysOn: globalAlwaysOn || userAlwaysOn,
    });
  }));

  app.put('/api/push/always-on', route(async (req, res) => {
    const account = await requireAccount(db, req);
    const isAdmin = Boolean(account.roles?.includes('admin'));

    await transaction(db, async (tx) => {
      if (req.body?.globalAlwaysOn !== undefined) {
        if (!isAdmin) throw conflict('Only Administrators can change the academy-wide Always-On notification policy.');
        const nextGlobal = req.body.globalAlwaysOn === true;
        await saveSetting(tx, KEY_PUSH_ALWAYS_ON_GLOBAL, nextGlobal ? '1' : '0');
        await audit(tx, account.id, 'Updated Always-On App Notifications', '', nextGlobal ? 'Enabled academy-wide' : 'Per-user choice');
      }
      if (req.body?.userAlwaysOn !== undefined) {
        const nextUser = req.body.userAlwaysOn === true;
        await saveSetting(tx, `push_always_on_user:${account.id}`, nextUser ? '1' : '0');
        if (nextUser) {
          // Ensure push preferences are enabled across all categories when Always-On is turned on
          const allCats = JSON.stringify({ live: true, learning: true, messages: true, fees: true, certificates: true, admin: true });
          await tx
            .prepare(`INSERT INTO push_preferences (account_id, enabled, previews, categories, updated_at) VALUES (?, 1, 1, ?, ?)
              ON CONFLICT(account_id) DO UPDATE SET enabled = 1, categories = excluded.categories, updated_at = excluded.updated_at`)
            .run(account.id, allCats, now())
            .catch(() => {});
        }
      }
    });

    const [globalRaw, userRaw] = await Promise.all([
      setting(db, KEY_PUSH_ALWAYS_ON_GLOBAL),
      setting(db, `push_always_on_user:${account.id}`),
    ]);
    const globalAlwaysOn = globalRaw === '1';
    const userAlwaysOn = userRaw === '' ? globalAlwaysOn : userRaw === '1';
    res.json({
      globalAlwaysOn,
      userAlwaysOn,
      effectiveAlwaysOn: globalAlwaysOn || userAlwaysOn,
    });
  }));
}
