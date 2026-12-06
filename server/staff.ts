import type { Express } from 'express';
import { accountRoles, findAccount, type PortalRole, requireAccount, requireStaff } from './auth.js';
import { type Database, type WritableDatabase, makeId, makeStudentId, now, transaction } from './database.js';
import { audit } from './academy-data.js';
import { publicBranding } from './branding.js';
import { DEFAULT_ADMIN_ACCOUNTS } from './default-admins.js';
import { badRequest, conflict, emailAddress, field, integer, limitAttempts, notFound, RequestError, route } from './http.js';
import { httpsLink, phoneNumber } from './inputs.js';
import { hashPassword, temporaryPassword } from './passwords.js';
import { courseById, courseDetails, hasCourseAccess } from './records.js';
import { assignEnrollmentBatch } from './learning-access.js';
import { educationScope, validateResourceIds } from './learning-resources.js';
import { manualMailSender } from './mail-senders.js';
import { sendPortalMail } from './mail-transport.js';
import { portalOrigin } from './microsoft.js';
import { recordActivity, requestLocation } from './activity.js';
import { notifyTicketLifecycle } from './helpdesk.js';
import { videoPlayback } from './video.js';
import type { StaffRole } from '../src/live/types.js';
import type { QuizQuestion } from '../src/live/education-types.js';

interface AssignmentInput {
  courseId: string;
  batchId?: string;
}

const DEFAULT_ADMIN_SET = new Set(DEFAULT_ADMIN_ACCOUNTS.map((a) => a.email.toLowerCase()));
const VALID_PORTAL_ROLES: PortalRole[] = ['admin', 'instructor', 'coordinator', 'student'];
const ROLE_DISPLAY: Record<PortalRole, string> = {
  admin: 'Full Administrator',
  instructor: 'Instructor',
  coordinator: 'Coordinator',
  student: 'Student',
};

function parseRolesInput(input: unknown, fallbackRole?: unknown): PortalRole[] {
  const list: PortalRole[] = [];
  if (Array.isArray(input) && input.length) {
    for (const item of input) {
      const r = String(item || '').trim() as PortalRole;
      if (VALID_PORTAL_ROLES.includes(r) && !list.includes(r)) list.push(r);
    }
  } else if (fallbackRole) {
    const r = String(fallbackRole).trim() as PortalRole;
    if (VALID_PORTAL_ROLES.includes(r)) list.push(r);
  }
  return list;
}

function whatsappPhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

async function staffAssignmentsFor(db: Database, accountId: string) {
  return (await db
    .prepare(`SELECT sa.id, sa.course_id AS courseId, c.title AS courseTitle, sa.batch_id AS batchId,
      COALESCE(b.name, '') AS batchName, sa.assigned_at AS assignedAt
      FROM staff_assignments sa
      JOIN courses c ON c.id = sa.course_id
      LEFT JOIN course_batches b ON b.id = sa.batch_id
      WHERE sa.account_id = ?
      ORDER BY c.title, b.name`)
    .all(accountId)) as { id: string; courseId: string; courseTitle: string; batchId: string; batchName: string; assignedAt: string }[];
}

async function assignedCourseSet(db: Database, accountId: string, staffRole: StaffRole): Promise<Set<string> | null> {
  if (staffRole === 'admin') return null;
  const rows = await db.prepare('SELECT DISTINCT course_id FROM staff_assignments WHERE account_id = ?').all(accountId);
  return new Set(rows.map((r) => String(r.course_id)));
}

async function requireAssignedCourse(db: Database, accountId: string, staffRole: StaffRole, courseId: string) {
  if (staffRole === 'admin') return;
  const assigned = await db.prepare('SELECT 1 FROM staff_assignments WHERE account_id = ? AND course_id = ?').get(accountId, courseId);
  if (!assigned) throw new RequestError(403, 'You are not assigned to this course.');
}

async function assignedBatchFilterForCourse(db: Database, accountId: string, staffRole: StaffRole, courseId: string): Promise<Set<string> | null> {
  if (staffRole === 'admin') return null;
  const rows = await db.prepare('SELECT batch_id FROM staff_assignments WHERE account_id = ? AND course_id = ?').all(accountId, courseId);
  if (!rows.length) return new Set();
  if (rows.some((r) => !r.batch_id)) return null;
  return new Set(rows.map((r) => String(r.batch_id)));
}

async function validateAssignments(db: Database, input: unknown): Promise<{ courseId: string; batchId: string }[]> {
  if (!Array.isArray(input) || input.length > 100) throw badRequest('Provide a valid list of course and batch assignments.');
  const seen = new Set<string>();
  const clean: { courseId: string; batchId: string }[] = [];
  for (const item of input as AssignmentInput[]) {
    const courseId = field(item?.courseId, 'course', 80);
    const batchId = field(item?.batchId, 'batch', 80, false);
    if (!await db.prepare('SELECT 1 FROM courses WHERE id = ?').get(courseId)) throw badRequest('One of the selected courses is unavailable.');
    if (batchId && !await db.prepare('SELECT 1 FROM course_batches WHERE id = ? AND course_id = ?').get(batchId, courseId)) {
      throw badRequest('One of the selected batches does not belong to that course.');
    }
    const key = `${courseId}:${batchId}`;
    if (!seen.has(key)) {
      seen.add(key);
      clean.push({ courseId, batchId });
    }
  }
  return clean;
}

function parseQuizQuestions(input: unknown): QuizQuestion[] {
  if (!Array.isArray(input) || input.length < 1 || input.length > 30) throw badRequest('Add between 1 and 30 MCQ questions.');
  return input.map((q, index) => {
    if (!q || !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) {
      throw badRequest(`Question ${index + 1} needs 2 to 6 options.`);
    }
    const options = q.options.map((v: unknown) => field(v, 'answer option', 400));
    if (new Set(options.map((o: string) => o.toLowerCase())).size !== options.length) {
      throw badRequest('Answer options must be different.');
    }
    return {
      id: `q${index + 1}`,
      text: field(q.text, 'question text', 2000),
      options,
      answer: integer(q.answer, 'correct answer', 0, options.length - 1),
      explanation: field(q.explanation, 'answer explanation', 2500, false),
    };
  });
}

async function fetchTicketThreads(db: Database, ticketIds: string[]) {
  const map = new Map<string, { id: string; senderId: string; senderName: string; senderRole: string; body: string; createdAt: string }[]>();
  if (!ticketIds.length) return map;
  const placeholders = ticketIds.map(() => '?').join(',');
  const rows = await db
    .prepare(`SELECT m.id, m.ticket_id AS ticketId, m.sender_id AS senderId, a.name AS senderName,
      m.sender_role AS senderRole, m.body, m.created_at AS createdAt
      FROM support_ticket_messages m
      JOIN accounts a ON a.id = m.sender_id
      WHERE m.ticket_id IN (${placeholders})
      ORDER BY m.created_at ASC`)
    .all(...ticketIds);
  for (const row of rows) {
    const tid = String(row.ticketId);
    const list = map.get(tid) || [];
    list.push({
      id: String(row.id),
      senderId: String(row.senderId),
      senderName: String(row.senderName),
      senderRole: String(row.senderRole),
      body: String(row.body),
      createdAt: String(row.createdAt),
    });
    map.set(tid, list);
  }
  return map;
}

async function loadTickets(db: Database, filter: { studentId?: string; courseIds?: Set<string> | null }) {
  const where: string[] = [];
  const params: string[] = [];
  if (filter.studentId) {
    where.push('t.student_id = ?');
    params.push(filter.studentId);
  }
  const rows = await db
    .prepare(`SELECT t.id, t.student_id AS studentId, s.name AS studentName, s.email AS studentEmail,
      t.course_id AS courseId, COALESCE(c.title, '') AS courseTitle, t.category, t.subject, t.description,
      t.status, t.assigned_to AS assignedTo, t.resolved_by AS resolvedBy, COALESCE(rb.name, '') AS resolvedByName,
      t.resolved_at AS resolvedAt, t.created_at AS createdAt, t.updated_at AS updatedAt
      FROM support_tickets t
      JOIN accounts s ON s.id = t.student_id
      LEFT JOIN courses c ON c.id = t.course_id
      LEFT JOIN accounts rb ON rb.id = t.resolved_by
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY CASE t.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, t.updated_at DESC
      LIMIT 200`)
    .all(...params);

  const filtered = filter.courseIds
    ? rows.filter((r) => !r.courseId || filter.courseIds!.has(String(r.courseId)))
    : rows;

  const threads = await fetchTicketThreads(db, filtered.map((r) => String(r.id)));
  return filtered.map((r) => ({
    id: String(r.id),
    studentId: String(r.studentId),
    studentName: String(r.studentName),
    studentEmail: String(r.studentEmail),
    courseId: String(r.courseId || ''),
    courseTitle: String(r.courseTitle || ''),
    category: String(r.category),
    subject: String(r.subject),
    description: String(r.description),
    status: String(r.status),
    assignedTo: String(r.assignedTo || ''),
    resolvedBy: String(r.resolvedBy || ''),
    resolvedByName: String(r.resolvedByName || ''),
    resolvedAt: String(r.resolvedAt || ''),
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
    messages: threads.get(String(r.id)) || [],
  }));
}

async function notifyAccount(db: Database, accountId: string, title: string, body: string, kind: string, page: string) {
  await db
    .prepare('INSERT INTO notifications (id, account_id, title, body, kind, page, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(makeId(), accountId, title.slice(0, 120), body.slice(0, 400), kind, page, now());
}

export function mountStaff(
  app: Express,
  db: WritableDatabase,
  hosted: boolean,
  defer?: (task: Promise<unknown>) => void
) {
  const schedule = (task: Promise<unknown>) => {
    if (defer) defer(task);
    else void task;
  };

  /* =========================================================================
     1. ADMIN — MULTI-ROLE ADMINISTRATORS, INSTRUCTORS & COORDINATORS
        (One email can simultaneously hold Student, Instructor, Coordinator & Admin)
     ========================================================================= */
  app.get('/api/admin/staff', route(async (req, res) => {
    const currentAdmin = await requireAccount(db, req, 'admin');

    const candidateRows = await db
      .prepare(`SELECT a.id, a.role, a.name, a.email, a.phone, a.created_at AS createdAt,
        COALESCE((SELECT sr.staff_role FROM staff_roles sr WHERE sr.account_id = a.id), CASE WHEN a.role = 'admin' THEN 'admin' ELSE NULL END) AS staffRole,
        COALESCE((SELECT status FROM account_controls ac WHERE ac.account_id = a.id), 'active') AS accountStatus
        FROM accounts a
        WHERE a.role = 'admin'
           OR EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.account_id = a.id)
           OR EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = a.id AND ar.role IN ('admin', 'instructor', 'coordinator'))
        ORDER BY a.created_at ASC`)
      .all();

    const admins: Record<string, unknown>[] = [];
    const staff: Record<string, unknown>[] = [];

    for (const row of candidateRows) {
      const id = String(row.id);
      const roles = await accountRoles(db, {
        id,
        role: row.role === 'student' ? 'student' : 'admin',
        staffRole: (row.staffRole as StaffRole | null) || null,
      });
      const assignments = await staffAssignmentsFor(db, id);
      const base = {
        id,
        name: String(row.name),
        email: String(row.email),
        phone: String(row.phone || ''),
        createdAt: String(row.createdAt),
        accountStatus: String(row.accountStatus || 'active'),
        roles,
        assignments,
        isDefault: DEFAULT_ADMIN_SET.has(String(row.email).toLowerCase()),
        isSelf: id === currentAdmin.id,
      };
      if (roles.includes('admin')) {
        admins.push({ ...base, staffRole: 'admin' });
      }
      if (roles.includes('instructor') || roles.includes('coordinator')) {
        staff.push({
          ...base,
          staffRole: roles.includes('instructor') ? 'instructor' : 'coordinator',
        });
      }
    }

    const courses = await db.prepare('SELECT id, title, category FROM courses ORDER BY created_at DESC').all();
    const batches = await db
      .prepare('SELECT id, course_id AS courseId, name, status FROM course_batches ORDER BY starts_at DESC, name')
      .all();
    const mailReady = Boolean(await manualMailSender(db));

    res.json({ admins, staff, courses, batches, mailReady });
  }));

  app.post('/api/admin/staff', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const name = field(req.body?.name, 'full name', 120);
    const email = emailAddress(req.body?.email);
    const phone = phoneNumber(req.body?.phone);
    const requestedRoles = parseRolesInput(req.body?.roles, req.body?.staffRole);
    const staffRolesOnly = requestedRoles.filter((r): r is StaffRole => r === 'admin' || r === 'instructor' || r === 'coordinator');
    if (!staffRolesOnly.length) {
      throw badRequest('Select at least one role: Administrator, Instructor, or Coordinator.');
    }
    const primaryRole: StaffRole = staffRolesOnly.includes('admin')
      ? 'admin'
      : staffRolesOnly.includes('instructor')
      ? 'instructor'
      : 'coordinator';
    const needsAssignments = requestedRoles.includes('instructor') || requestedRoles.includes('coordinator');
    const assignments = needsAssignments ? await validateAssignments(db, req.body?.assignments || []) : [];
    const stamp = now();

    const existingRow = await db.prepare('SELECT id FROM accounts WHERE email = ? COLLATE NOCASE').get(email);
    if (existingRow) {
      const existingId = String(existingRow.id);
      const existingAccount = await findAccount(db, existingId);
      const priorRoles = existingAccount?.roles || [];
      const mergedRoles = Array.from(new Set<PortalRole>([...priorRoles, ...requestedRoles]));

      await transaction(db, async (tx) => {
        for (const r of mergedRoles) {
          await tx
            .prepare('INSERT OR IGNORE INTO account_roles (account_id, role, assigned_by, created_at) VALUES (?, ?, ?, ?)')
            .run(existingId, r, admin.id, stamp);
        }
        if (mergedRoles.includes('instructor') || mergedRoles.includes('coordinator')) {
          const sr = mergedRoles.includes('instructor') ? 'instructor' : 'coordinator';
          if (!mergedRoles.includes('admin')) {
            await tx
              .prepare(`INSERT INTO staff_roles (account_id, staff_role, assigned_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(account_id) DO UPDATE SET staff_role = excluded.staff_role, updated_at = excluded.updated_at`)
              .run(existingId, sr, admin.id, stamp, stamp);
          }
          for (const item of assignments) {
            await tx
              .prepare('INSERT OR IGNORE INTO staff_assignments (id, account_id, course_id, batch_id, assigned_at) VALUES (?, ?, ?, ?, ?)')
              .run(makeId(), existingId, item.courseId, item.batchId, stamp);
          }
        }
        if (phone && !existingAccount?.phone) {
          await tx.prepare('UPDATE accounts SET phone = ? WHERE id = ?').run(phone, existingId);
        }
        await audit(tx, admin.id, `Added role(s) to existing account`, existingId, `${existingAccount?.name || name} (${email}) · Roles: ${mergedRoles.join(', ')}`);
      });

      res.status(200).json({
        addedToExisting: true,
        staff: {
          id: existingId,
          name: existingAccount?.name || name,
          email,
          phone: existingAccount?.phone || phone,
          staffRole: primaryRole,
          roles: mergedRoles,
          accountStatus: existingAccount?.accountStatus || 'active',
          assignments: await staffAssignmentsFor(db, existingId),
        },
      });
      return;
    }

    const prefix = primaryRole === 'admin' ? 'ADM' : primaryRole === 'instructor' ? 'INS' : 'CRD';
    const id = `PBS-${prefix}-${makeId().replaceAll('-', '').slice(0, 8).toUpperCase()}`;
    const tempPass = temporaryPassword();
    const hash = await hashPassword(tempPass);

    await transaction(db, async (tx) => {
      await tx
        .prepare(`INSERT INTO accounts (id, role, name, email, phone, roll_number, password_hash, must_change, created_at)
          VALUES (?, 'admin', ?, ?, ?, ?, ?, 1, ?)`)
        .run(id, name, email, phone, id, hash, stamp);
      for (const r of requestedRoles) {
        await tx
          .prepare('INSERT OR IGNORE INTO account_roles (account_id, role, assigned_by, created_at) VALUES (?, ?, ?, ?)')
          .run(id, r, admin.id, stamp);
      }
      if (!requestedRoles.includes('admin')) {
        await tx
          .prepare('INSERT INTO staff_roles (account_id, staff_role, assigned_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(id, primaryRole, admin.id, stamp, stamp);
      }
      for (const item of assignments) {
        await tx
          .prepare('INSERT OR IGNORE INTO staff_assignments (id, account_id, course_id, batch_id, assigned_at) VALUES (?, ?, ?, ?, ?)')
          .run(makeId(), id, item.courseId, item.batchId, stamp);
      }
      await audit(tx, admin.id, `Added account (${requestedRoles.join(', ')})`, id, `${name} (${email})${assignments.length ? ` · ${assignments.length} assignments` : ''}`);
    });

    res.status(201).json({
      staff: {
        id,
        name,
        email,
        phone,
        staffRole: primaryRole,
        roles: requestedRoles,
        accountStatus: 'active',
        assignments: await staffAssignmentsFor(db, id),
      },
      temporaryPassword: tempPass,
    });
  }));

  app.patch('/api/admin/staff/:id', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const existing = await findAccount(db, req.params.id);
    if (!existing) throw notFound('This administrator or staff member is unavailable.');

    const staffId = existing.id;
    const name = field(req.body?.name, 'full name', 120);
    const phone = phoneNumber(req.body?.phone);
    const nextRoles = parseRolesInput(req.body?.roles, req.body?.staffRole);
    if (!nextRoles.length) {
      throw badRequest('Keep at least one role assigned to this account.');
    }
    const active = req.body?.active !== false;
    if (staffId === admin.id && (!active || !nextRoles.includes('admin'))) {
      throw conflict('You cannot deactivate or remove Full Administrator access from your own signed-in account.');
    }
    const needsAssignments = nextRoles.includes('instructor') || nextRoles.includes('coordinator');
    const assignments = needsAssignments ? await validateAssignments(db, req.body?.assignments || []) : [];
    const stamp = now();

    await transaction(db, async (tx) => {
      const wasAdmin = Boolean(existing.roles?.includes('admin'));
      if (wasAdmin && (!active || !nextRoles.includes('admin'))) {
        const otherActive = await tx
          .prepare(`SELECT COUNT(*) AS n FROM accounts a
            WHERE a.id <> ?
              AND (
                (a.role = 'admin' AND NOT EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.account_id = a.id) AND NOT EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = a.id))
                OR EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = a.id AND ar.role = 'admin')
              )
              AND COALESCE((SELECT status FROM account_controls ac WHERE ac.account_id = a.id), 'active') = 'active'`)
          .get(staffId);
        if (Number(otherActive?.n || 0) < 1) {
          throw conflict('Keep at least one active full Administrator account.');
        }
      }

      await tx.prepare('UPDATE accounts SET name = ?, phone = ? WHERE id = ?').run(name, phone, staffId);
      await tx.prepare('DELETE FROM account_roles WHERE account_id = ?').run(staffId);
      for (const r of nextRoles) {
        await tx
          .prepare('INSERT OR IGNORE INTO account_roles (account_id, role, assigned_by, created_at) VALUES (?, ?, ?, ?)')
          .run(staffId, r, admin.id, stamp);
      }

      if (nextRoles.includes('admin')) {
        await tx.prepare('DELETE FROM staff_roles WHERE account_id = ?').run(staffId);
      } else if (nextRoles.includes('instructor') || nextRoles.includes('coordinator')) {
        const sr = nextRoles.includes('instructor') ? 'instructor' : 'coordinator';
        await tx
          .prepare(`INSERT INTO staff_roles (account_id, staff_role, assigned_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(account_id) DO UPDATE SET staff_role = excluded.staff_role, updated_at = excluded.updated_at`)
          .run(staffId, sr, admin.id, stamp, stamp);
      } else {
        await tx.prepare('DELETE FROM staff_roles WHERE account_id = ?').run(staffId);
      }

      await tx.prepare('DELETE FROM staff_assignments WHERE account_id = ?').run(staffId);
      for (const item of assignments) {
        await tx
          .prepare('INSERT OR IGNORE INTO staff_assignments (id, account_id, course_id, batch_id, assigned_at) VALUES (?, ?, ?, ?, ?)')
          .run(makeId(), staffId, item.courseId, item.batchId, stamp);
      }

      await tx
        .prepare(`INSERT INTO account_controls (account_id, status, reason, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(account_id) DO UPDATE SET status = excluded.status, reason = excluded.reason, updated_at = excluded.updated_at`)
        .run(staffId, active ? 'active' : 'inactive', active ? '' : 'Deactivated by administrator', stamp);
      if (!active) await tx.prepare('DELETE FROM sessions WHERE account_id = ?').run(staffId);
      await audit(tx, admin.id, 'Updated account roles', staffId, `${name} · Roles: ${nextRoles.join(', ')} · ${active ? 'active' : 'inactive'}`);
    });

    res.json({ updated: true, roles: nextRoles, assignments: await staffAssignmentsFor(db, staffId) });
  }));

  app.post('/api/admin/staff/:id/reset-password', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const existing = await findAccount(db, req.params.id);
    if (!existing || !existing.roles?.some((r) => r === 'admin' || r === 'instructor' || r === 'coordinator')) {
      throw notFound('This administrator or staff member is unavailable.');
    }
    const staffId = existing.id;
    if (staffId === admin.id) throw conflict('Use Change password in your account menu to update your own password.');
    const tempPass = temporaryPassword();
    const hash = await hashPassword(tempPass);
    await transaction(db, async (tx) => {
      await tx.prepare('UPDATE accounts SET password_hash = ?, must_change = 1 WHERE id = ?').run(hash, staffId);
      await tx.prepare('DELETE FROM sessions WHERE account_id = ?').run(staffId);
      await audit(tx, admin.id, 'Admin/staff password reset', staffId, existing.email);
    });
    res.json({ temporaryPassword: tempPass, email: existing.email });
  }));

  // Share Temporary Password & Access Update for Admin, Coordinator & Instructor (Email / WhatsApp / Copy)
  app.post('/api/admin/staff/:id/share-credentials', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const existing = await findAccount(db, req.params.id);
    if (!existing || !existing.roles?.some((r) => r === 'admin' || r === 'instructor' || r === 'coordinator')) {
      throw notFound('This administrator or staff member is unavailable.');
    }

    const staffId = existing.id;
    const resetPassword = req.body?.resetPassword === true;
    const sendEmail = req.body?.sendEmail === true;
    const customNote = field(req.body?.customNote, 'update note', 1200, false);
    const customMessage = field(req.body?.customMessage, 'message', 3500, false);
    let tempPass = field(req.body?.temporaryPassword, 'temporary password', 120, false);

    if (resetPassword) {
      if (staffId === admin.id) {
        throw conflict('You cannot generate a temporary password for your own signed-in account. Uncheck Generate new temporary password to share an access update.');
      }
      tempPass = temporaryPassword();
      const hash = await hashPassword(tempPass);
      await transaction(db, async (tx) => {
        await tx.prepare('UPDATE accounts SET password_hash = ?, must_change = 1 WHERE id = ?').run(hash, staffId);
        await tx.prepare('DELETE FROM sessions WHERE account_id = ?').run(staffId);
        await audit(tx, admin.id, 'Generated & shared staff temporary password', staffId, existing.email);
      });
    }

    const brand = await publicBranding(db);
    const origin = portalOrigin(req);
    const assignments = await staffAssignmentsFor(db, staffId);
    const roleLabels = (existing.roles || ['admin']).map((r) => ROLE_DISPLAY[r] || r).join(', ');
    const assignmentLines = assignments.length
      ? assignments.map((a) => `• ${a.courseTitle}${a.batchName ? ` (${a.batchName})` : ' (All batches)'}`).join('\n')
      : '';

    const defaultMessage = [
      `Hello ${existing.name},`,
      '',
      `Your ${brand.academyName} portal access is ready (${roleLabels}).`,
      '',
      `Portal Link: ${origin}`,
      'Sign-in Tab: Admin (use Email & Password or Email OTP)',
      `Sign-in Email: ${existing.email}`,
      tempPass
        ? `Temporary Password: ${tempPass}\n(You will be prompted to set your own private password on first login.)`
        : 'Password: Use your existing PBS password or sign in directly via Email OTP.',
      assignmentLines ? `\nAssigned Courses & Batches:\n${assignmentLines}` : '',
      customNote ? `\nUpdate from Admin:\n${customNote}` : '',
      '',
      `Need help? Contact ${brand.supportEmail}`,
    ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n');

    const finalMessage = customMessage || defaultMessage;
    const digits = whatsappPhoneDigits(existing.phone || '');
    const whatsappUrl = `https://wa.me/${digits}?text=${encodeURIComponent(finalMessage)}`;

    let emailSent = false;
    let emailError = '';
    if (sendEmail) {
      const senderId = await manualMailSender(db, admin.id);
      if (!senderId) {
        emailError = 'No company mailbox is connected yet in OneDrive & email.';
      } else {
        try {
          const subject = tempPass
            ? `Your ${brand.academyName} Portal Sign-In Credentials (${roleLabels})`
            : `${brand.academyName} Portal Access Update (${roleLabels})`;
          await sendPortalMail(db, senderId, existing.email, subject, finalMessage);
          emailSent = true;
          await audit(db, admin.id, 'Emailed staff credentials/update', staffId, `${existing.email} · ${roleLabels}`);
        } catch (err) {
          emailError = err instanceof Error ? err.message : 'Could not deliver credentials email.';
        }
      }
    }

    res.json({
      name: existing.name,
      email: existing.email,
      phone: existing.phone || '',
      roles: existing.roles || [],
      roleLabels,
      temporaryPassword: tempPass,
      message: finalMessage,
      whatsappUrl,
      emailSent,
      emailError,
    });
  }));

  /* =========================================================================
     2. INSTRUCTOR WORKSPACE & SCOPED COURSE/VIDEO/CALENDAR/Q&A ENDPOINTS
     ========================================================================= */
  app.get('/api/instructor/workspace', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    const assignments = await staffAssignmentsFor(db, staff.id);
    const courseIds = [...new Set(assignments.map((a) => a.courseId))];

    const courses = await Promise.all(
      courseIds.map(async (cid) => courseDetails(db, await courseById(db, cid), true))
    );

    const batches = courseIds.length
      ? await db
          .prepare(`SELECT id, course_id AS courseId, name, status, starts_at AS startsAt FROM course_batches
            WHERE course_id IN (${courseIds.map(() => '?').join(',')}) ORDER BY starts_at DESC, name`)
          .all(...courseIds)
      : [];

    const students: {
      studentId: string; studentName: string; email: string; phone: string;
      courseId: string; courseTitle: string; batchId: string; batchName: string;
      completedLessons: number; watchMinutes: number; liveAttended: number;
    }[] = [];

    for (const cid of courseIds) {
      const batchFilter = await assignedBatchFilterForCourse(db, staff.id, staff.staffRole, cid);
      const rows = await db
        .prepare(`SELECT a.id AS studentId, a.name AS studentName, a.email, a.phone,
          e.course_id AS courseId, c.title AS courseTitle,
          COALESCE((SELECT eb.batch_id FROM enrollment_batches eb WHERE eb.enrollment_id = e.id), '') AS batchId,
          COALESCE((SELECT b.name FROM course_batches b JOIN enrollment_batches eb ON eb.batch_id = b.id WHERE eb.enrollment_id = e.id), 'All / Unassigned') AS batchName,
          (SELECT COUNT(*) FROM completions cp JOIN lessons l ON l.id = cp.lesson_id JOIN modules m ON m.id = l.module_id WHERE cp.account_id = a.id AND m.course_id = e.course_id) AS completedLessons,
          COALESCE((SELECT SUM(w.watched) FROM lesson_watch_totals w JOIN lessons l ON l.id = w.lesson_id JOIN modules m ON m.id = l.module_id WHERE w.account_id = a.id AND m.course_id = e.course_id), 0) AS watchSeconds,
          (SELECT COUNT(*) FROM live_attendance la JOIN live_classes lc ON lc.id = la.class_id WHERE la.account_id = a.id AND lc.course_id = e.course_id AND la.status = 'present') AS liveAttended
          FROM enrollments e
          JOIN accounts a ON a.id = e.account_id
          JOIN courses c ON c.id = e.course_id
          WHERE e.course_id = ? AND e.status = 'approved'
          ORDER BY a.name`)
        .all(cid);
      for (const r of rows) {
        if (batchFilter && !batchFilter.has(String(r.batchId))) continue;
        students.push({
          studentId: String(r.studentId),
          studentName: String(r.studentName),
          email: String(r.email),
          phone: String(r.phone || ''),
          courseId: String(r.courseId),
          courseTitle: String(r.courseTitle),
          batchId: String(r.batchId || ''),
          batchName: String(r.batchName || ''),
          completedLessons: Number(r.completedLessons || 0),
          watchMinutes: Math.round(Number(r.watchSeconds || 0) / 60),
          liveAttended: Number(r.liveAttended || 0),
        });
      }
    }

    const practiceResources = courseIds.length
      ? await db
          .prepare(`SELECT r.id, r.course_id AS courseId, c.title AS courseTitle, r.scope,
            r.module_id AS moduleId, r.lesson_id AS lessonId, m.title AS moduleTitle, l.title AS lessonTitle,
            r.title, r.description, r.kind, r.url, r.published, r.revision
            FROM learning_resources r
            JOIN courses c ON c.id = r.course_id
            LEFT JOIN modules m ON m.id = r.module_id
            LEFT JOIN lessons l ON l.id = r.lesson_id
            WHERE r.course_id IN (${courseIds.map(() => '?').join(',')})
            ORDER BY r.created_at DESC`)
          .all(...courseIds)
      : [];

    const rawSessions = courseIds.length
      ? await db
          .prepare(`SELECT l.id, l.course_id AS courseId, c.title AS courseTitle, l.title, l.description,
            l.meet_url AS meetUrl, l.starts_at AS startsAt, l.ends_at AS endsAt, l.status, l.published,
            COALESCE(t.topic, '') AS topic, COALESCE(t.notes, '') AS topicNotes, COALESCE(t.updated_at, '') AS topicUpdatedAt,
            COALESCE(isa.checked_in_at, '') AS checkedInAt, COALESCE(isa.note, '') AS checkInNote
            FROM live_classes l
            JOIN courses c ON c.id = l.course_id
            LEFT JOIN live_session_topics t ON t.class_id = l.id
            LEFT JOIN instructor_session_attendance isa ON isa.class_id = l.id AND isa.instructor_id = ?
            WHERE l.course_id IN (${courseIds.map(() => '?').join(',')})
            ORDER BY l.starts_at DESC LIMIT 200`)
          .all(staff.id, ...courseIds)
      : [];

    const liveSessions = await Promise.all(
      rawSessions.map(async (s) => {
        const sBatches = await db
          .prepare(`SELECT cb.batch_id AS id, b.name FROM live_class_batches cb JOIN course_batches b ON b.id = cb.batch_id WHERE cb.class_id = ?`)
          .all(String(s.id));
        return {
          ...s,
          published: Boolean(s.published),
          batches: sBatches.map((b) => ({ id: String(b.id), name: String(b.name) })),
        };
      })
    );

    const messages = courseIds.length
      ? await db
          .prepare(`SELECT m.id, m.course_id AS courseId, c.title AS courseTitle, m.student_id AS studentId,
            st.name AS studentName, st.email AS studentEmail, m.sender_id AS senderId, sn.name AS senderName,
            m.sender_role AS senderRole, m.subject, m.body, m.created_at AS createdAt
            FROM instructor_messages m
            JOIN courses c ON c.id = m.course_id
            JOIN accounts st ON st.id = m.student_id
            JOIN accounts sn ON sn.id = m.sender_id
            WHERE m.course_id IN (${courseIds.map(() => '?').join(',')})
            ORDER BY m.created_at DESC LIMIT 200`)
          .all(...courseIds)
      : [];

    res.json({
      assignments,
      courses,
      batches,
      students,
      practiceResources: practiceResources.map((r) => ({ ...r, published: Boolean(r.published) })),
      liveSessions,
      messages,
    });
  }));

  app.post('/api/instructor/courses/:courseId/modules', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    await requireAssignedCourse(db, staff.id, staff.staffRole, req.params.courseId);
    const title = field(req.body?.title, 'module title', 160);
    const id = makeId();
    await transaction(db, async (tx) => {
      await courseById(tx, req.params.courseId);
      await tx
        .prepare(`INSERT INTO modules (id, course_id, title, position)
          SELECT ?, ?, ?, COALESCE(MAX(position), 0) + 1 FROM modules WHERE course_id = ?`)
        .run(id, req.params.courseId, title, req.params.courseId);
      await audit(tx, staff.id, 'Instructor added module', id, title);
    });
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'module_edit', courseId: req.params.courseId, targetId: id,
      detail: `Added module: ${title}`, location: requestLocation(req),
    });
    res.status(201).json({ id, title });
  }));

  app.patch('/api/instructor/courses/:courseId/modules/:moduleId', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    await requireAssignedCourse(db, staff.id, staff.staffRole, req.params.courseId);
    const title = field(req.body?.title, 'module title', 160);
    const mod = await db.prepare('SELECT id FROM modules WHERE id = ? AND course_id = ?').get(req.params.moduleId, req.params.courseId);
    if (!mod) throw notFound('This module is unavailable.');
    const modId = String(mod.id);
    await db.prepare('UPDATE modules SET title = ? WHERE id = ?').run(title, modId);
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'module_edit', courseId: req.params.courseId, targetId: modId,
      detail: `Renamed module: ${title}`, location: requestLocation(req),
    });
    res.json({ id: modId, title });
  }));

  app.delete('/api/instructor/courses/:courseId/modules/:moduleId', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    await requireAssignedCourse(db, staff.id, staff.staffRole, req.params.courseId);
    const mod = await db.prepare('SELECT id, title FROM modules WHERE id = ? AND course_id = ?').get(req.params.moduleId, req.params.courseId);
    if (!mod) throw notFound('This module is unavailable.');
    const modId = String(mod.id);
    await transaction(db, async (tx) => {
      await tx.prepare("UPDATE learning_tasks SET module_id = '' WHERE module_id = ? AND course_id = ?").run(modId, req.params.courseId);
      await tx.prepare('DELETE FROM module_releases WHERE module_id = ?').run(modId);
      await tx.prepare('DELETE FROM modules WHERE id = ?').run(modId);
      await audit(tx, staff.id, 'Instructor deleted module', modId, String(mod.title));
    });
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'module_edit', courseId: req.params.courseId, targetId: modId,
      detail: `Deleted module: ${mod.title}`, location: requestLocation(req),
    });
    res.status(204).end();
  }));

  app.post('/api/instructor/courses/:courseId/modules/:moduleId/lessons', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    await requireAssignedCourse(db, staff.id, staff.staffRole, req.params.courseId);
    const mod = await db.prepare('SELECT id FROM modules WHERE id = ? AND course_id = ?').get(req.params.moduleId, req.params.courseId);
    if (!mod) throw notFound('This module is unavailable.');
    const modId = String(mod.id);

    const title = field(req.body?.title, 'lesson title', 160);
    const duration = field(req.body?.duration, 'duration', 40, false);
    const description = field(req.body?.description, 'lesson notes', 3000, false);
    const replaceId = field(req.body?.replaceId, 'lesson ID', 80, false);
    const rawUrl = field(req.body?.url, 'video link', 1000, !replaceId);
    if (rawUrl) {
      videoPlayback(rawUrl);
    }

    const id = replaceId || makeId();
    await transaction(db, async (tx) => {
      if (replaceId) {
        const existing = await tx.prepare('SELECT id, source_url FROM lessons WHERE id = ? AND module_id = ?').get(replaceId, modId);
        if (!existing) throw notFound('This video lesson is unavailable.');
        await tx
          .prepare('UPDATE lessons SET title = ?, duration = ?, description = ?, source_url = ? WHERE id = ?')
          .run(title, duration, description, rawUrl || String(existing.source_url), replaceId);
      } else {
        await tx
          .prepare(`INSERT INTO lessons (id, module_id, title, duration, description, source_url, file_name, content_type, position)
            SELECT ?, ?, ?, ?, ?, ?, '', '', COALESCE(MAX(position), 0) + 1 FROM lessons WHERE module_id = ?`)
          .run(id, modId, title, duration, description, rawUrl, modId);
      }
      await audit(tx, staff.id, replaceId ? 'Instructor updated video' : 'Instructor added video', id, title);
    });
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'video_edit', courseId: req.params.courseId, targetId: id,
      detail: `${replaceId ? 'Updated' : 'Added'} video lesson: ${title}`, location: requestLocation(req),
    });
    res.status(replaceId ? 200 : 201).json({ id, title });
  }));

  app.delete('/api/instructor/courses/:courseId/lessons/:lessonId', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    await requireAssignedCourse(db, staff.id, staff.staffRole, req.params.courseId);
    const lesson = await db
      .prepare('SELECT l.id, l.title FROM lessons l JOIN modules m ON m.id = l.module_id WHERE l.id = ? AND m.course_id = ?')
      .get(req.params.lessonId, req.params.courseId);
    if (!lesson) throw notFound('This lesson is unavailable.');
    const lessonId = String(lesson.id);
    await transaction(db, async (tx) => {
      await tx.prepare('DELETE FROM lesson_releases WHERE lesson_id = ?').run(lessonId);
      await tx.prepare('DELETE FROM lessons WHERE id = ?').run(lessonId);
      await audit(tx, staff.id, 'Instructor removed video', lessonId, String(lesson.title));
    });
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'video_edit', courseId: req.params.courseId, targetId: lessonId,
      detail: `Removed video: ${lesson.title}`, location: requestLocation(req),
    });
    res.status(204).end();
  }));

  app.post('/api/instructor/courses/:courseId/resources', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    await requireAssignedCourse(db, staff.id, staff.staffRole, req.params.courseId);
    const scope = await educationScope(db, { ...req.body, courseId: req.params.courseId });
    const id = field(req.body?.id, 'resource ID', 80, false) || makeId();
    const title = field(req.body?.title, 'resource title', 180);
    const description = field(req.body?.description, 'description', 2500, false);
    const kind = field(req.body?.kind || 'model', 'file type', 20);
    if (!['model', 'document', 'reference'].includes(kind)) throw badRequest('Choose a valid resource type.');
    const url = httpsLink(req.body?.url, 'resource link');
    const published = req.body?.published !== false;
    const stamp = now();
    await transaction(db, async (tx) => {
      await tx
        .prepare(`INSERT INTO learning_resources (id, course_id, scope, module_id, lesson_id, title, description, kind, file_id, url, published, revision, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET scope = excluded.scope, module_id = excluded.module_id, lesson_id = excluded.lesson_id,
          title = excluded.title, description = excluded.description, kind = excluded.kind, url = excluded.url,
          published = excluded.published, revision = excluded.revision, updated_at = excluded.updated_at`)
        .run(id, scope.courseId, scope.scope, scope.moduleId, scope.lessonId, title, description, kind, url, Number(published), makeId(), stamp, stamp);
      await audit(tx, staff.id, 'Instructor saved practice resource', id, title);
    });
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'module_edit', courseId: req.params.courseId, targetId: id,
      detail: `Saved practice file: ${title}`, location: requestLocation(req),
    });
    res.status(201).json({ id });
  }));

  app.delete('/api/instructor/courses/:courseId/resources/:resourceId', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    await requireAssignedCourse(db, staff.id, staff.staffRole, req.params.courseId);
    const existing = await db.prepare('SELECT id, title FROM learning_resources WHERE id = ? AND course_id = ?').get(req.params.resourceId, req.params.courseId);
    if (!existing) throw notFound('This practice resource is unavailable.');
    const resourceId = String(existing.id);
    await db.prepare('DELETE FROM learning_resources WHERE id = ?').run(resourceId);
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'module_edit', courseId: req.params.courseId, targetId: resourceId,
      detail: `Removed practice file: ${existing.title}`, location: requestLocation(req),
    });
    res.status(204).end();
  }));

  app.put('/api/instructor/live-classes/:classId/topic', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    const session = await db.prepare('SELECT id, course_id, title FROM live_classes WHERE id = ?').get(req.params.classId);
    if (!session) throw notFound('This live session is unavailable.');
    const sessionId = String(session.id);
    await requireAssignedCourse(db, staff.id, staff.staffRole, String(session.course_id));
    const topic = field(req.body?.topic, 'discussion topic', 300);
    const notes = field(req.body?.notes, 'session agenda notes', 2000, false);
    const stamp = now();
    await db
      .prepare(`INSERT INTO live_session_topics (class_id, topic, notes, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(class_id) DO UPDATE SET topic = excluded.topic, notes = excluded.notes, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .run(sessionId, topic, notes, staff.id, stamp);
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'topic_updated', courseId: String(session.course_id), targetId: sessionId,
      detail: `Updated live session topic for "${session.title}": ${topic}`, location: requestLocation(req),
    });
    res.json({ classId: sessionId, topic, notes, updatedAt: stamp });
  }));

  app.post('/api/instructor/live-classes/:classId/checkin', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    const session = await db.prepare('SELECT id, course_id, title FROM live_classes WHERE id = ?').get(req.params.classId);
    if (!session) throw notFound('This live session is unavailable.');
    const sessionId = String(session.id);
    await requireAssignedCourse(db, staff.id, staff.staffRole, String(session.course_id));
    const note = field(req.body?.note, 'attendance note', 400, false);
    const stamp = now();
    await db
      .prepare(`INSERT INTO instructor_session_attendance (class_id, instructor_id, checked_in_at, note) VALUES (?, ?, ?, ?)
        ON CONFLICT(class_id, instructor_id) DO UPDATE SET checked_in_at = excluded.checked_in_at, note = excluded.note`)
      .run(sessionId, staff.id, stamp, note);
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'live_checkin', courseId: String(session.course_id), targetId: sessionId,
      detail: `Instructor checked in for live session "${session.title}"${note ? ` · ${note}` : ''}`, location: requestLocation(req),
    });
    res.json({ checkedInAt: stamp });
  }));

  app.post('/api/instructor/messages', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['instructor', 'admin']);
    const courseId = field(req.body?.courseId, 'course', 80);
    const studentId = field(req.body?.studentId, 'student', 80);
    const subject = field(req.body?.subject, 'subject', 140, false) || 'Instructor reply';
    const body = field(req.body?.body, 'reply message', 3000);
    await requireAssignedCourse(db, staff.id, staff.staffRole, courseId);
    const enrolled = await db.prepare("SELECT 1 FROM enrollments WHERE account_id = ? AND course_id = ? AND status = 'approved'").get(studentId, courseId);
    if (!enrolled) throw notFound('This student is not enrolled in this course.');
    const id = makeId();
    const stamp = now();
    await transaction(db, async (tx) => {
      await tx
        .prepare(`INSERT INTO instructor_messages (id, course_id, student_id, instructor_id, sender_id, sender_role, subject, body, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, courseId, studentId, staff.id, staff.id, staff.staffRole === 'admin' ? 'admin' : 'instructor', subject, body, stamp);
      await notifyAccount(tx, studentId, `Reply from Instructor (${staff.name})`, `${subject}: ${body.slice(0, 180)}`, 'message', 'tickets');
    });
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'instructor_reply', courseId, targetId: studentId,
      detail: `Replied to student question: ${subject}`, location: requestLocation(req),
    });
    res.status(201).json({ id, createdAt: stamp });
  }));

  /* =========================================================================
     3. STUDENT <-> INSTRUCTOR DIRECT Q&A
     ========================================================================= */
  app.get('/api/student/instructor-messages', route(async (req, res) => {
    const student = await requireAccount(db, req, 'student');
    const courses = await db
      .prepare(`SELECT c.id, c.title FROM enrollments e JOIN courses c ON c.id = e.course_id
        WHERE e.account_id = ? AND e.status = 'approved' ORDER BY c.title`)
      .all(student.id);

    const instructorsByCourse: Record<string, { id: string; name: string; email: string }[]> = {};
    for (const c of courses) {
      const cid = String(c.id);
      const rows = await db
        .prepare(`SELECT DISTINCT a.id, a.name, a.email
          FROM staff_assignments sa
          JOIN accounts a ON a.id = sa.account_id
          WHERE sa.course_id = ?
            AND (
              EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.account_id = a.id AND sr.staff_role = 'instructor')
              OR EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = a.id AND ar.role = 'instructor')
            )
            AND NOT EXISTS (SELECT 1 FROM account_controls ac WHERE ac.account_id = a.id AND ac.status <> 'active')
          ORDER BY a.name`)
        .all(cid);
      instructorsByCourse[cid] = rows.map((r) => ({ id: String(r.id), name: String(r.name), email: String(r.email) }));
    }

    const messages = await db
      .prepare(`SELECT m.id, m.course_id AS courseId, c.title AS courseTitle, m.sender_id AS senderId,
        a.name AS senderName, m.sender_role AS senderRole, m.subject, m.body, m.created_at AS createdAt
        FROM instructor_messages m
        JOIN courses c ON c.id = m.course_id
        JOIN accounts a ON a.id = m.sender_id
        WHERE m.student_id = ?
        ORDER BY m.created_at DESC LIMIT 150`)
      .all(student.id);

    res.json({ courses, instructorsByCourse, messages });
  }));

  app.post('/api/student/instructor-messages', limitAttempts(20, hosted ? db : undefined), route(async (req, res) => {
    const student = await requireAccount(db, req, 'student');
    const courseId = field(req.body?.courseId, 'course', 80);
    const subject = field(req.body?.subject, 'question topic', 140);
    const body = field(req.body?.body, 'question', 3000);
    if (!await hasCourseAccess(db, student, courseId)) throw notFound('You are not enrolled in this course.');
    const id = makeId();
    const stamp = now();
    await transaction(db, async (tx) => {
      await tx
        .prepare(`INSERT INTO instructor_messages (id, course_id, student_id, instructor_id, sender_id, sender_role, subject, body, created_at)
          VALUES (?, ?, ?, '', ?, 'student', ?, ?, ?)`)
        .run(id, courseId, student.id, student.id, subject, body, stamp);
      const instructors = await tx
        .prepare(`SELECT DISTINCT sa.account_id FROM staff_assignments sa
          WHERE sa.course_id = ?
            AND (
              EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.account_id = sa.account_id AND sr.staff_role = 'instructor')
              OR EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = sa.account_id AND ar.role = 'instructor')
            )`)
        .all(courseId);
      for (const ins of instructors) {
        await notifyAccount(tx, String(ins.account_id), `Question from ${student.name}`, `${subject}: ${body.slice(0, 180)}`, 'message', 'messages');
      }
    });
    res.status(201).json({ id, createdAt: stamp });
  }));

  /* =========================================================================
     4. COORDINATOR WORKSPACE
     ========================================================================= */
  app.get('/api/coordinator/workspace', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    const assignments = await staffAssignmentsFor(db, staff.id);
    const courseIds = staff.staffRole === 'admin'
      ? (await db.prepare('SELECT id FROM courses ORDER BY created_at DESC').all()).map((c) => String(c.id))
      : [...new Set(assignments.map((a) => a.courseId))];

    const courses = await Promise.all(
      courseIds.map(async (cid) => {
        const c = await courseDetails(db, await courseById(db, cid), false);
        return { ...c, fee: 0 };
      })
    );

    const batches = courseIds.length
      ? await db
          .prepare(`SELECT id, course_id AS courseId, name, status, starts_at AS startsAt FROM course_batches
            WHERE course_id IN (${courseIds.map(() => '?').join(',')}) ORDER BY starts_at DESC, name`)
          .all(...courseIds)
      : [];

    const students: {
      id: string; name: string; email: string; phone: string; rollNumber: string;
      courseId: string; courseTitle: string; batchName: string; status: string;
    }[] = [];
    const outstandingFeeStudents: {
      enrollmentId: string; studentId: string; studentName: string; email: string;
      courseId: string; courseTitle: string; batchName: string; lastReminderAt: string;
    }[] = [];

    for (const cid of courseIds) {
      const batchFilter = await assignedBatchFilterForCourse(db, staff.id, staff.staffRole, cid);
      const rows = await db
        .prepare(`SELECT e.id AS enrollmentId, a.id AS studentId, a.name AS studentName, a.email, a.phone, a.roll_number AS rollNumber,
          e.course_id AS courseId, c.title AS courseTitle, e.status, e.total,
          COALESCE((SELECT SUM(r.amount) FROM receipts r WHERE r.enrollment_id = e.id), 0) AS paid,
          COALESCE((SELECT eb.batch_id FROM enrollment_batches eb WHERE eb.enrollment_id = e.id), '') AS batchId,
          COALESCE((SELECT b.name FROM course_batches b JOIN enrollment_batches eb ON eb.batch_id = b.id WHERE eb.enrollment_id = e.id), 'General') AS batchName,
          COALESCE((SELECT MAX(pr.sent_at) FROM payment_reminders pr WHERE pr.enrollment_id = e.id AND pr.status = 'sent'), '') AS lastReminderAt
          FROM enrollments e
          JOIN accounts a ON a.id = e.account_id
          JOIN courses c ON c.id = e.course_id
          WHERE e.course_id = ? AND e.status <> 'rejected'
          ORDER BY a.name`)
        .all(cid);

      for (const r of rows) {
        if (batchFilter && !batchFilter.has(String(r.batchId))) continue;
        students.push({
          id: String(r.studentId),
          name: String(r.studentName),
          email: String(r.email),
          phone: String(r.phone || ''),
          rollNumber: String(r.rollNumber || ''),
          courseId: String(r.courseId),
          courseTitle: String(r.courseTitle),
          batchName: String(r.batchName || ''),
          status: String(r.status),
        });
        if (String(r.status) === 'approved' && Number(r.total) > Number(r.paid)) {
          outstandingFeeStudents.push({
            enrollmentId: String(r.enrollmentId),
            studentId: String(r.studentId),
            studentName: String(r.studentName),
            email: String(r.email),
            courseId: String(r.courseId),
            courseTitle: String(r.courseTitle),
            batchName: String(r.batchName || ''),
            lastReminderAt: String(r.lastReminderAt || ''),
          });
        }
      }
    }

    const courseSet = await assignedCourseSet(db, staff.id, staff.staffRole);
    const tickets = await loadTickets(db, { courseIds: courseSet });

    const quizRows = courseIds.length
      ? await db
          .prepare(`SELECT q.*, c.title AS courseTitle,
            (SELECT COUNT(*) FROM quiz_attempts qa WHERE qa.quiz_id = q.id AND qa.status = 'submitted') AS submissionsCount
            FROM learning_quizzes q JOIN courses c ON c.id = q.course_id
            WHERE q.course_id IN (${courseIds.map(() => '?').join(',')})
            ORDER BY q.created_at DESC`)
          .all(...courseIds)
      : [];

    const quizzes = quizRows.map((row) => ({
      id: String(row.id),
      courseId: String(row.course_id),
      courseTitle: String(row.courseTitle),
      scope: String(row.scope),
      moduleId: row.module_id ? String(row.module_id) : null,
      lessonId: row.lesson_id ? String(row.lesson_id) : null,
      title: String(row.title),
      instructions: String(row.instructions || ''),
      mode: String(row.mode),
      questions: JSON.parse(String(row.questions || '[]')),
      passingScore: Number(row.passing_score || 70),
      maxAttempts: Number(row.max_attempts || 0),
      timeLimit: Number(row.time_limit || 0),
      reviewReleased: Boolean(row.review_released),
      published: Boolean(row.published),
      revision: String(row.revision),
      submissionsCount: Number(row.submissionsCount || 0),
    }));

    const submissions = courseIds.length
      ? await db
          .prepare(`SELECT x.id, a.id AS studentId, a.name AS studentName, c.id AS courseId, c.title AS courseTitle,
            x.url, x.note, x.feedback, x.submitted_at AS submittedAt, x.reviewed_at AS reviewedAt
            FROM assignments x JOIN accounts a ON a.id = x.account_id JOIN courses c ON c.id = x.course_id
            WHERE x.course_id IN (${courseIds.map(() => '?').join(',')})
            ORDER BY x.submitted_at DESC LIMIT 150`)
          .all(...courseIds)
      : [];

    const mailReady = Boolean(await manualMailSender(db));

    res.json({
      assignments,
      courses,
      batches,
      students,
      outstandingFeeStudents,
      tickets,
      quizzes,
      submissions,
      mailReady,
    });
  }));

  app.post('/api/coordinator/enroll', limitAttempts(20, hosted ? db : undefined), route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    const courseId = field(req.body?.courseId, 'course', 80);
    await requireAssignedCourse(db, staff.id, staff.staffRole, courseId);
    const course = await courseById(db, courseId);
    if (course.paused) throw conflict('This course is currently paused.');

    const email = emailAddress(req.body?.email);
    const name = field(req.body?.name, 'student full name', 120);
    const phone = phoneNumber(req.body?.phone);
    const batchId = field(req.body?.batchId, 'batch', 80, false);

    const existing = await db.prepare('SELECT id, role FROM accounts WHERE email = ? COLLATE NOCASE').get(email) as { id: string; role: string } | undefined;
    const studentId = existing?.id || makeStudentId();
    const hash = existing ? '' : await hashPassword(temporaryPassword());
    const stamp = now();

    const enrollmentId = await transaction(db, async (tx) => {
      if (!existing) {
        await tx
          .prepare(`INSERT INTO accounts (id, role, name, email, phone, roll_number, password_hash, must_change, created_at)
            VALUES (?, 'student', ?, ?, ?, ?, ?, 1, ?)`)
          .run(studentId, name, email, phone, studentId, hash, stamp);
        await tx.prepare('INSERT OR IGNORE INTO student_admissions (account_id, approved_at) VALUES (?, \'\')').run(studentId);
      } else {
        const existingFull = await findAccount(tx, studentId);
        const priorRoles = existingFull?.roles || [];
        for (const r of Array.from(new Set<PortalRole>([...priorRoles, 'student']))) {
          await tx
            .prepare('INSERT OR IGNORE INTO account_roles (account_id, role, assigned_by, created_at) VALUES (?, ?, ?, ?)')
            .run(studentId, r, staff.id, stamp);
        }
      }
      const prior = await tx.prepare('SELECT id, status FROM enrollments WHERE account_id = ? AND course_id = ?').get(studentId, course.id) as { id: string; status: string } | undefined;
      if (prior?.status === 'approved') throw conflict('This student is already enrolled in this course.');
      if (prior?.status === 'pending') throw conflict('An enrollment application is already pending Admin approval for this student.');

      const nextId = prior?.id || makeId();
      await tx
        .prepare(`INSERT INTO enrollments (id, account_id, course_id, total, status, requested_payment, reference, submitted_at, approved_at, notes)
          VALUES (?, ?, ?, ?, 'pending', 0, '', ?, '', ?)
          ON CONFLICT(account_id, course_id) DO UPDATE SET total = excluded.total, status = 'pending', submitted_at = excluded.submitted_at, notes = excluded.notes`)
        .run(nextId, studentId, course.id, course.fee, stamp, `Submitted by Coordinator (${staff.name}) at default course fee. Awaiting Admin approval.`);
      await tx
        .prepare(`INSERT INTO enrollment_details (enrollment_id, source) VALUES (?, 'coordinator')
          ON CONFLICT(enrollment_id) DO UPDATE SET source = 'coordinator'`)
        .run(nextId);
      if (batchId) await assignEnrollmentBatch(tx, nextId, batchId, course.id, true);
      await audit(tx, staff.id, 'Coordinator submitted enrollment (pending Admin approval)', nextId, `${name} · ${course.title}`);
      return nextId;
    });

    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'student_enrolled', courseId: course.id, targetId: enrollmentId,
      detail: `Submitted enrollment for ${name} (${email}) at default fee — awaiting Admin approval`, location: requestLocation(req),
    });

    res.status(201).json({ enrollmentId, status: 'pending', message: 'Enrollment submitted at default course fee. Admin will review and approve fees & access.' });
  }));

  app.post('/api/coordinator/fee-reminder', limitAttempts(25, hosted ? db : undefined), route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    const enrollmentId = field(req.body?.enrollmentId, 'enrollment', 80);
    const note = field(req.body?.note, 'reminder note', 500, false);

    const row = await db
      .prepare(`SELECT e.id, e.account_id AS studentId, e.course_id AS courseId, e.total,
        COALESCE((SELECT SUM(r.amount) FROM receipts r WHERE r.enrollment_id = e.id), 0) AS paid,
        a.name AS studentName, a.email, c.title AS courseTitle
        FROM enrollments e
        JOIN accounts a ON a.id = e.account_id
        JOIN courses c ON c.id = e.course_id
        WHERE e.id = ? AND e.status = 'approved'`)
      .get(enrollmentId);
    if (!row) throw notFound('This approved enrollment is unavailable.');
    await requireAssignedCourse(db, staff.id, staff.staffRole, String(row.courseId));
    if (Number(row.total) <= Number(row.paid)) {
      throw conflict('This student has no outstanding fee balance.');
    }

    const senderId = await manualMailSender(db);
    if (!senderId) throw conflict('Ask the administrator to connect a company mailbox in OneDrive & email before sending fee reminders.');

    const origin = portalOrigin(req);
    const subject = `Course Fee Reminder — ${String(row.courseTitle)}`;
    const body = [
      `Hello ${String(row.studentName)},`,
      '',
      `This is a gentle reminder from Pragmatic BIM Solution regarding your pending course fee installment for ${String(row.courseTitle)}.`,
      note ? `\nNote from your course coordinator: ${note}` : '',
      '',
      'Please sign in to your PBS student workspace → Fees & payments to view your current fee statement and submit your payment reference:',
      origin,
      '',
      'If you have already completed your payment, please share the transaction reference inside Fees & payments or contact the academic office.',
    ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === '')).join('\n');

    await sendPortalMail(db, senderId, String(row.email), subject, body);

    const stamp = now();
    await transaction(db, async (tx) => {
      await tx
        .prepare('INSERT INTO payment_reminders (id, enrollment_id, request_key, channel, status, body, sent_at, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(makeId(), enrollmentId, `coord-rem:${enrollmentId}:${Date.now()}`, 'email', 'sent', 'Fee reminder sent via email by Coordinator', stamp, '');
      await audit(tx, staff.id, 'Coordinator sent fee reminder email', enrollmentId, `${row.studentName} · ${row.courseTitle}`);
    });
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'fee_reminder', courseId: String(row.courseId), targetId: String(row.studentId),
      detail: `Sent fee reminder email to ${row.studentName} (${row.courseTitle})`, location: requestLocation(req),
    });

    res.json({ sent: true, sentAt: stamp });
  }));

  app.get('/api/coordinator/courses/:courseId/assessment', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    await requireAssignedCourse(db, staff.id, staff.staffRole, req.params.courseId);
    const row = await db.prepare('SELECT questions, passing_score AS passingScore FROM assessments WHERE course_id = ?').get(req.params.courseId);
    res.json(row ? { questions: JSON.parse(String(row.questions)), passingScore: Number(row.passingScore) } : { questions: [], passingScore: 70 });
  }));

  app.put('/api/coordinator/courses/:courseId/assessment', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    await requireAssignedCourse(db, staff.id, staff.staffRole, req.params.courseId);
    await courseById(db, req.params.courseId);
    const input = req.body?.questions;
    if (!Array.isArray(input) || input.length < 1 || input.length > 50) throw badRequest('Add between 1 and 50 assessment questions.');
    const questions = input.map((question) => {
      if (!Array.isArray(question?.options) || question.options.length < 2 || question.options.length > 6) {
        throw badRequest('Each question needs two to six options.');
      }
      return {
        prompt: field(question.prompt, 'question', 600),
        options: question.options.map((option: unknown) => field(option, 'answer option', 300)),
        answer: integer(question.answer, 'correct answer', 0, question.options.length - 1),
      };
    });
    const passingScore = integer(req.body?.passingScore ?? 70, 'passing score', 1, 100);
    await db
      .prepare('INSERT INTO assessments VALUES (?, ?, ?) ON CONFLICT(course_id) DO UPDATE SET questions = excluded.questions, passing_score = excluded.passing_score')
      .run(req.params.courseId, JSON.stringify(questions), passingScore);
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'mcq_saved', courseId: req.params.courseId, targetId: req.params.courseId,
      detail: `Saved final course assessment (${questions.length} questions, pass ${passingScore}%)`, location: requestLocation(req),
    });
    res.status(204).end();
  }));

  app.post('/api/coordinator/quizzes', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    const scope = await educationScope(db, req.body || {});
    await requireAssignedCourse(db, staff.id, staff.staffRole, scope.courseId);
    const id = field(req.body?.id, 'test reference', 80, false) || makeId();
    const items = parseQuizQuestions(req.body?.questions);
    const mode = field(req.body?.mode || 'practice', 'test type', 20);
    if (!['practice', 'assignment'].includes(mode)) throw badRequest('Choose practice test or graded assignment.');
    const title = field(req.body?.title, 'test title', 180);
    const instructions = field(req.body?.instructions, 'instructions', 4000, false);
    const resourceIds = await validateResourceIds(db, req.body?.resourceIds || [], scope.courseId);
    const passingScore = integer(req.body?.passingScore ?? 70, 'passing percentage', 1, 100);
    const maxAttempts = integer(req.body?.maxAttempts ?? 0, 'maximum attempts', 0, 100);
    const timeLimit = integer(req.body?.timeLimit ?? 0, 'time limit in minutes', 0, 180);
    const stamp = now();
    await transaction(db, async (tx) => {
      await tx
        .prepare(`INSERT INTO learning_quizzes(id,course_id,module_id,lesson_id,scope,title,instructions,mode,questions,resource_ids,passing_score,max_attempts,time_limit,review_released,published,revision,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET module_id=excluded.module_id,lesson_id=excluded.lesson_id,scope=excluded.scope,
          title=excluded.title,instructions=excluded.instructions,mode=excluded.mode,questions=excluded.questions,
          resource_ids=excluded.resource_ids,passing_score=excluded.passing_score,max_attempts=excluded.max_attempts,
          time_limit=excluded.time_limit,review_released=excluded.review_released,published=excluded.published,
          revision=excluded.revision,updated_at=excluded.updated_at`)
        .run(id, scope.courseId, scope.moduleId, scope.lessonId, scope.scope, title, instructions, mode, JSON.stringify(items), JSON.stringify(resourceIds), passingScore, maxAttempts, timeLimit, Number(req.body?.reviewReleased === true), Number(req.body?.published !== false), makeId(), stamp, stamp);
      await audit(tx, staff.id, 'Coordinator saved MCQ test', id, `${title} · ${items.length} questions`);
    });
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'mcq_saved', courseId: scope.courseId, targetId: id,
      detail: `Saved MCQ test: ${title} (${items.length} questions)`, location: requestLocation(req),
    });
    res.status(201).json({ id });
  }));

  app.get('/api/coordinator/quizzes/:id/results', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    const quiz = await db.prepare('SELECT id, course_id FROM learning_quizzes WHERE id = ?').get(req.params.id);
    if (!quiz) throw notFound('This test is unavailable.');
    const quizId = String(quiz.id);
    await requireAssignedCourse(db, staff.id, staff.staffRole, String(quiz.course_id));
    const rows = await db
      .prepare(`SELECT qa.id, qa.status, qa.score, qa.passed, qa.started_at AS startedAt, qa.submitted_at AS submittedAt,
        qa.feedback, a.name, a.email
        FROM quiz_attempts qa JOIN accounts a ON a.id = qa.account_id
        WHERE qa.quiz_id = ? ORDER BY qa.started_at DESC`)
      .all(quizId);
    res.json({ attempts: rows.map((r) => ({ ...r, passed: r.passed === null ? null : Boolean(r.passed) })) });
  }));

  app.patch('/api/coordinator/quiz-attempts/:id/feedback', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    const row = await db
      .prepare('SELECT qa.id, q.course_id FROM quiz_attempts qa JOIN learning_quizzes q ON q.id = qa.quiz_id WHERE qa.id = ?')
      .get(req.params.id);
    if (!row) throw notFound('This attempt is unavailable.');
    const attemptId = String(row.id);
    await requireAssignedCourse(db, staff.id, staff.staffRole, String(row.course_id));
    const feedback = field(req.body?.feedback, 'test feedback', 4000, false);
    await db.prepare("UPDATE quiz_attempts SET feedback = ?, updated_at = ? WHERE id = ? AND status = 'submitted'").run(feedback, now(), attemptId);
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'mcq_saved', courseId: String(row.course_id), targetId: attemptId,
      detail: 'Reviewed student MCQ attempt & added feedback', location: requestLocation(req),
    });
    res.status(204).end();
  }));

  app.patch('/api/coordinator/assignments/:id', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    const row = await db.prepare('SELECT id, course_id, account_id FROM assignments WHERE id = ?').get(req.params.id);
    if (!row) throw notFound('This project submission is unavailable.');
    const assignmentId = String(row.id);
    await requireAssignedCourse(db, staff.id, staff.staffRole, String(row.course_id));
    const feedback = field(req.body?.feedback, 'feedback', 4000);
    await db.prepare('UPDATE assignments SET feedback = ?, reviewed_at = ? WHERE id = ?').run(feedback, now(), assignmentId);
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'mcq_saved', courseId: String(row.course_id), targetId: assignmentId,
      detail: 'Reviewed student project submission', location: requestLocation(req),
    });
    res.status(204).end();
  }));

  /* =========================================================================
     5. SUPPORT TICKETS (WITH AUTOMATIC EMAIL ALERTS ON OPEN / REPLY / CLOSE)
     ========================================================================= */
  app.get('/api/student/tickets', route(async (req, res) => {
    const student = await requireAccount(db, req, 'student');
    res.json({ tickets: await loadTickets(db, { studentId: student.id }) });
  }));

  app.post('/api/student/tickets', limitAttempts(15, hosted ? db : undefined), route(async (req, res) => {
    const student = await requireAccount(db, req, 'student');
    const category = field(req.body?.category, 'issue category', 30);
    if (!['revit_install', 'software', 'website', 'other'].includes(category)) {
      throw badRequest('Choose Revit installation, software issue, website issue, or other.');
    }
    const courseId = field(req.body?.courseId, 'course', 80, false);
    const subject = field(req.body?.subject, 'issue title', 160);
    const description = field(req.body?.description, 'issue details', 3000);
    const id = makeId();
    const stamp = now();
    await transaction(db, async (tx) => {
      await tx
        .prepare(`INSERT INTO support_tickets (id, student_id, course_id, category, subject, description, status, assigned_to, resolved_by, resolved_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 'open', '', '', '', ?, ?)`)
        .run(id, student.id, courseId, category, subject, description, stamp, stamp);
      await tx
        .prepare(`INSERT INTO support_ticket_messages (id, ticket_id, sender_id, sender_role, body, created_at)
          VALUES (?, ?, ?, 'student', ?, ?)`)
        .run(makeId(), id, student.id, description, stamp);
    });
    await recordActivity(db, {
      actorId: student.id, actorName: student.name, actorRole: 'student',
      eventType: 'ticket_created', courseId, targetId: id,
      detail: `[${category}] ${subject}`, location: requestLocation(req),
    });
    schedule(notifyTicketLifecycle(db, portalOrigin(req), 'created', id, student.name, 'student', description));
    res.status(201).json({ id });
  }));

  app.post('/api/student/tickets/:id/reply', limitAttempts(30, hosted ? db : undefined), route(async (req, res) => {
    const student = await requireAccount(db, req, 'student');
    const ticket = await db.prepare('SELECT id, course_id, status FROM support_tickets WHERE id = ? AND student_id = ?').get(req.params.id, student.id);
    if (!ticket) throw notFound('This support ticket is unavailable.');
    const ticketId = String(ticket.id);
    const body = field(req.body?.body, 'reply', 2500);
    const stamp = now();
    const reopened = ticket.status === 'resolved';
    await transaction(db, async (tx) => {
      await tx
        .prepare('INSERT INTO support_ticket_messages (id, ticket_id, sender_id, sender_role, body, created_at) VALUES (?, ?, ?, \'student\', ?, ?)')
        .run(makeId(), ticketId, student.id, body, stamp);
      const nextStatus = reopened ? 'open' : String(ticket.status);
      await tx.prepare('UPDATE support_tickets SET status = ?, updated_at = ? WHERE id = ?').run(nextStatus, stamp, ticketId);
    });
    await recordActivity(db, {
      actorId: student.id, actorName: student.name, actorRole: 'student',
      eventType: 'ticket_reply', courseId: String(ticket.course_id || ''), targetId: ticketId,
      detail: reopened ? 'Student replied & reopened support ticket' : 'Student replied on support ticket',
      location: requestLocation(req),
    });
    schedule(notifyTicketLifecycle(db, portalOrigin(req), reopened ? 'status_changed' : 'student_reply', ticketId, student.name, 'student', body));
    res.status(201).json({ createdAt: stamp });
  }));

  app.get('/api/tickets', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    const courseSet = await assignedCourseSet(db, staff.id, staff.staffRole);
    const tickets = await loadTickets(db, { courseIds: courseSet });
    const summary = {
      open: tickets.filter((t) => t.status === 'open').length,
      inProgress: tickets.filter((t) => t.status === 'in_progress').length,
      resolved: tickets.filter((t) => t.status === 'resolved').length,
      total: tickets.length,
    };
    res.json({ tickets, summary });
  }));

  app.post('/api/tickets/:id/reply', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    const ticket = await db.prepare('SELECT id, student_id, course_id, subject, status FROM support_tickets WHERE id = ?').get(req.params.id);
    if (!ticket) throw notFound('This support ticket is unavailable.');
    const ticketId = String(ticket.id);
    if (ticket.course_id) await requireAssignedCourse(db, staff.id, staff.staffRole, String(ticket.course_id));
    const body = field(req.body?.body, 'reply', 2500);
    const stamp = now();
    await transaction(db, async (tx) => {
      await tx
        .prepare('INSERT INTO support_ticket_messages (id, ticket_id, sender_id, sender_role, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(makeId(), ticketId, staff.id, staff.staffRole === 'admin' ? 'admin' : 'coordinator', body, stamp);
      const nextStatus = ticket.status === 'open' ? 'in_progress' : String(ticket.status);
      await tx.prepare('UPDATE support_tickets SET status = ?, assigned_to = ?, updated_at = ? WHERE id = ?').run(nextStatus, staff.id, stamp, ticketId);
      await notifyAccount(tx, String(ticket.student_id), `Update on ticket: ${ticket.subject}`, body.slice(0, 180), 'ticket', 'tickets');
    });
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: 'ticket_reply', courseId: String(ticket.course_id || ''), targetId: ticketId,
      detail: `Replied on ticket "${ticket.subject}"`, location: requestLocation(req),
    });
    schedule(notifyTicketLifecycle(db, portalOrigin(req), 'staff_reply', ticketId, staff.name, staff.staffRole, body));
    res.status(201).json({ createdAt: stamp });
  }));

  app.patch('/api/tickets/:id/status', route(async (req, res) => {
    const staff = await requireStaff(db, req, ['coordinator', 'admin']);
    const ticket = await db.prepare('SELECT id, student_id, course_id, subject FROM support_tickets WHERE id = ?').get(req.params.id);
    if (!ticket) throw notFound('This support ticket is unavailable.');
    const ticketId = String(ticket.id);
    if (ticket.course_id) await requireAssignedCourse(db, staff.id, staff.staffRole, String(ticket.course_id));
    const status = field(req.body?.status, 'ticket status', 20);
    if (!['open', 'in_progress', 'resolved'].includes(status)) throw badRequest('Choose Open, In Progress, or Resolved.');
    const stamp = now();
    await transaction(db, async (tx) => {
      await tx
        .prepare(`UPDATE support_tickets SET status = ?, resolved_by = CASE WHEN ? = 'resolved' THEN ? ELSE '' END,
          resolved_at = CASE WHEN ? = 'resolved' THEN ? ELSE '' END, updated_at = ? WHERE id = ?`)
        .run(status, status, staff.id, status, stamp, stamp, ticketId);
      await notifyAccount(tx, String(ticket.student_id), `Ticket ${status.replace('_', ' ')}: ${ticket.subject}`, `Your support ticket status is now ${status.replace('_', ' ')}.`, 'ticket', 'tickets');
    });
    await recordActivity(db, {
      actorId: staff.id, actorName: staff.name, actorRole: staff.staffRole,
      eventType: status === 'resolved' ? 'ticket_resolved' : 'ticket_reply',
      courseId: String(ticket.course_id || ''), targetId: ticketId,
      detail: `Marked ticket "${ticket.subject}" as ${status}`, location: requestLocation(req),
    });
    schedule(notifyTicketLifecycle(db, portalOrigin(req), 'status_changed', ticketId, staff.name, staff.staffRole));
    res.json({ status, updatedAt: stamp });
  }));
}
