import type { Express } from 'express';
import { requireAccount, sessionAccount } from './auth.js';
import { audit, saveSetting, setting } from './academy-data.js';
import { publicBranding } from './branding.js';
import { type Database, type WritableDatabase, makeId, now, transaction } from './database.js';
import { badRequest, conflict, field, limitAttempts, route } from './http.js';
import { connectedMailSender, manualMailSender } from './mail-senders.js';
import { sendPortalMail } from './mail-transport.js';
import { portalOrigin } from './microsoft.js';

const KEY_MAINTENANCE = 'portal_maintenance_v1';

export interface MaintenanceNotificationSummary {
  sentAt: string;
  sent: number;
  failed: number;
  total: number;
  audience: 'all_students' | 'enrolled';
  provider: string;
  senderEmail: string;
}

export interface MaintenanceConfig {
  enabled: boolean;
  title: string;
  message: string;
  durationMinutes: number;
  startedAt: string;
  expectedEndAt: string;
  completedAt: string;
  updatedAt: string;
  updatedBy: string;
  liveSubject: string;
  liveMessage: string;
  lastNotification: MaintenanceNotificationSummary | null;
}

const DEFAULT_MAINTENANCE: MaintenanceConfig = {
  enabled: false,
  title: 'Upgrading PBS for a Faster Learning Experience',
  message:
    'We are currently performing scheduled improvements on the Pragmatic BIM Solution portal to make your courses, video playback, and student tools faster and smoother. Your progress, enrollments, and certificates remain 100% safe.',
  durationMinutes: 30,
  startedAt: '',
  expectedEndAt: '',
  completedAt: '',
  updatedAt: '',
  updatedBy: '',
  liveSubject: "We're Live! Pragmatic BIM Solution Portal is Back Online",
  liveMessage:
    'Great news! Our scheduled maintenance and upgrades are now complete, and the Pragmatic BIM Solution portal is live again. You can sign in right away to continue your BIM courses, watch recorded lessons, and access live sessions.',
  lastNotification: null,
};

function sanitizeConfig(raw: Partial<MaintenanceConfig> | null | undefined): MaintenanceConfig {
  const src = raw && typeof raw === 'object' ? raw : {};
  const duration =
    typeof src.durationMinutes === 'number' && Number.isFinite(src.durationMinutes) && src.durationMinutes >= 1
      ? Math.min(10080, Math.round(src.durationMinutes))
      : DEFAULT_MAINTENANCE.durationMinutes;
  return {
    enabled: src.enabled === true,
    title: typeof src.title === 'string' && src.title.trim() ? src.title.trim().slice(0, 140) : DEFAULT_MAINTENANCE.title,
    message: typeof src.message === 'string' && src.message.trim() ? src.message.trim().slice(0, 2000) : DEFAULT_MAINTENANCE.message,
    durationMinutes: duration,
    startedAt: typeof src.startedAt === 'string' ? src.startedAt : '',
    expectedEndAt: typeof src.expectedEndAt === 'string' ? src.expectedEndAt : '',
    completedAt: typeof src.completedAt === 'string' ? src.completedAt : '',
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt : '',
    updatedBy: typeof src.updatedBy === 'string' ? src.updatedBy : '',
    liveSubject:
      typeof src.liveSubject === 'string' && src.liveSubject.trim()
        ? src.liveSubject.trim().slice(0, 160)
        : DEFAULT_MAINTENANCE.liveSubject,
    liveMessage:
      typeof src.liveMessage === 'string' && src.liveMessage.trim()
        ? src.liveMessage.trim().slice(0, 2500)
        : DEFAULT_MAINTENANCE.liveMessage,
    lastNotification:
      src.lastNotification && typeof src.lastNotification === 'object' ? src.lastNotification : null,
  };
}

export async function getMaintenanceConfig(db: Database): Promise<MaintenanceConfig> {
  const saved = await setting(db, KEY_MAINTENANCE);
  if (!saved) return { ...DEFAULT_MAINTENANCE };
  try {
    return sanitizeConfig(JSON.parse(saved) as Partial<MaintenanceConfig>);
  } catch {
    return { ...DEFAULT_MAINTENANCE };
  }
}

async function saveMaintenanceConfig(db: Database, config: MaintenanceConfig) {
  await saveSetting(db, KEY_MAINTENANCE, JSON.stringify(config));
}

async function studentRecipients(
  db: Database,
  audience: 'all_students' | 'enrolled'
): Promise<{ id: string; name: string; email: string }[]> {
  const enrolledClause =
    audience === 'enrolled'
      ? `AND EXISTS (SELECT 1 FROM enrollments e WHERE e.account_id = a.id AND e.status = 'approved')`
      : '';
  const rows = await db
    .prepare(
      `SELECT DISTINCT a.id, a.name, a.email
       FROM accounts a
       WHERE (
         a.role = 'student'
         OR EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = a.id AND ar.role = 'student')
       )
         AND COALESCE((SELECT status FROM account_controls ac WHERE ac.account_id = a.id), 'active') = 'active'
         ${enrolledClause}
       ORDER BY a.created_at DESC`
    )
    .all();

  const seen = new Set<string>();
  const list: { id: string; name: string; email: string }[] = [];
  for (const row of rows) {
    const email = String(row.email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen.has(email)) continue;
    seen.add(email);
    list.push({
      id: String(row.id),
      name: String(row.name || 'Student').trim() || 'Student',
      email,
    });
  }
  return list;
}

export function mountMaintenance(
  app: Express,
  db: WritableDatabase,
  hosted: boolean,
  _defer?: (task: Promise<unknown>) => void
) {
  // Public status endpoint used by the portal shell and student maintenance page
  app.get('/api/maintenance/status', route(async (req, res) => {
    const [config, brand, account] = await Promise.all([
      getMaintenanceConfig(db),
      publicBranding(db),
      sessionAccount(db, req).catch(() => undefined),
    ]);
    const isAdmin = Boolean(
      account && (account.roles?.includes('admin') || (account.role === 'admin' && (!account.staffRole || account.staffRole === 'admin')))
    );
    res.json({
      enabled: config.enabled,
      title: config.title,
      message: config.message,
      durationMinutes: config.durationMinutes,
      startedAt: config.startedAt,
      expectedEndAt: config.expectedEndAt,
      completedAt: config.completedAt,
      updatedAt: config.updatedAt,
      academyName: brand.academyName,
      supportEmail: brand.supportEmail,
      isAdmin,
    });
  }));

  // Admin full maintenance state + student recipient counts + connected mailbox status
  app.get('/api/admin/maintenance', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const [config, allStudents, enrolledStudents, senderId] = await Promise.all([
      getMaintenanceConfig(db),
      studentRecipients(db, 'all_students'),
      studentRecipients(db, 'enrolled'),
      manualMailSender(db, admin.id),
    ]);
    const sender = senderId ? await connectedMailSender(db, senderId) : null;
    res.json({
      maintenance: config,
      counts: {
        allStudents: allStudents.length,
        enrolledStudents: enrolledStudents.length,
      },
      mailReady: Boolean(sender),
      sender: sender ? { email: sender.email, name: sender.name, provider: sender.provider } : null,
    });
  }));

  // Admin update maintenance settings / toggle maintenance ON or OFF
  app.put('/api/admin/maintenance', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const current = await getMaintenanceConfig(db);

    const enabled = req.body?.enabled === true;
    const title = field(req.body?.title || current.title || DEFAULT_MAINTENANCE.title, 'maintenance headline', 140);
    const message = field(req.body?.message || current.message || DEFAULT_MAINTENANCE.message, 'custom student message', 2000);
    const liveSubject = field(
      req.body?.liveSubject || current.liveSubject || DEFAULT_MAINTENANCE.liveSubject,
      'live announcement email subject',
      160
    );
    const liveMessage = field(
      req.body?.liveMessage || current.liveMessage || DEFAULT_MAINTENANCE.liveMessage,
      'live announcement message',
      2500
    );

    const rawDuration = Number(req.body?.durationMinutes ?? current.durationMinutes ?? 30);
    if (!Number.isFinite(rawDuration) || rawDuration < 1 || rawDuration > 10080) {
      throw badRequest('Enter a maintenance duration between 1 minute and 7 days (10080 minutes).');
    }
    const durationMinutes = Math.round(rawDuration);

    const stamp = now();
    const nowMs = Date.now();
    const rawExpectedEnd = typeof req.body?.expectedEndAt === 'string' ? req.body.expectedEndAt.trim() : '';

    let startedAt = current.startedAt;
    let expectedEndAt = current.expectedEndAt;
    let completedAt = current.completedAt;

    if (enabled) {
      const justEnabled = !current.enabled;
      if (justEnabled || !startedAt || req.body?.resetTimer === true) {
        startedAt = stamp;
      }
      if (rawExpectedEnd) {
        const parsedEnd = Date.parse(rawExpectedEnd);
        if (!Number.isFinite(parsedEnd)) {
          throw badRequest('Choose a valid expected completion date and time.');
        }
        expectedEndAt = new Date(parsedEnd).toISOString();
      } else {
        const baseMs = justEnabled || req.body?.resetTimer === true ? nowMs : Date.parse(startedAt) || nowMs;
        expectedEndAt = new Date(baseMs + durationMinutes * 60_000).toISOString();
      }
    } else if (current.enabled) {
      completedAt = stamp;
    }

    const next: MaintenanceConfig = {
      ...current,
      enabled,
      title,
      message,
      durationMinutes,
      startedAt,
      expectedEndAt,
      completedAt,
      updatedAt: stamp,
      updatedBy: admin.name,
      liveSubject,
      liveMessage,
    };

    await transaction(db, async (tx) => {
      await saveMaintenanceConfig(tx, next);
      await audit(
        tx,
        admin.id,
        enabled ? 'Maintenance mode enabled' : 'Maintenance mode disabled',
        '',
        enabled
          ? `Duration: ${durationMinutes} min · ETA: ${expectedEndAt}`
          : 'Website restored to live mode'
      );
    });

    res.json({ maintenance: next });
  }));

  // Admin mark maintenance completed & send "Our Website is Live Now" email + portal notification to students
  app.post('/api/admin/maintenance/complete', limitAttempts(12, hosted ? db : undefined), route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const current = await getMaintenanceConfig(db);

    const sendEmail = req.body?.sendEmail !== false;
    const sendNotification = req.body?.sendNotification !== false;
    const audience: 'all_students' | 'enrolled' =
      req.body?.audience === 'enrolled' ? 'enrolled' : 'all_students';
    const subject = field(
      req.body?.subject || current.liveSubject || DEFAULT_MAINTENANCE.liveSubject,
      'email subject',
      160
    );
    const liveMessage = field(
      req.body?.liveMessage || current.liveMessage || DEFAULT_MAINTENANCE.liveMessage,
      'website live message',
      2500
    );
    const offset = Math.max(0, Math.floor(Number(req.body?.offset || 0) || 0));

    const stamp = now();
    const nextConfig: MaintenanceConfig = {
      ...current,
      enabled: false,
      completedAt: stamp,
      updatedAt: stamp,
      updatedBy: admin.name,
      liveSubject: subject,
      liveMessage,
    };

    // Always turn Maintenance Mode OFF immediately in the database first
    await transaction(db, async (tx) => {
      await saveMaintenanceConfig(tx, nextConfig);
      if (offset === 0) {
        await audit(
          tx,
          admin.id,
          'Maintenance completed',
          '',
          `Website is live now · Audience: ${audience}${sendEmail ? ' · Sending live emails' : ''}`
        );
      }
    });

    const recipients = await studentRecipients(db, audience);

    // Post in-app portal notification on the first batch
    if (sendNotification && offset === 0 && recipients.length > 0) {
      const notifBody = liveMessage.slice(0, 380);
      for (const student of recipients) {
        await db
          .prepare('INSERT INTO notifications (id, account_id, title, body, kind, page, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(makeId(), student.id, 'PBS Portal is Live Now!', notifBody, 'notice', 'overview', stamp)
          .catch(() => {});
      }
    }

    if (!sendEmail) {
      res.json({
        maintenance: nextConfig,
        delivery: {
          total: recipients.length,
          attempted: 0,
          sent: 0,
          failed: 0,
          remaining: 0,
          nextOffset: recipients.length,
          provider: '',
          senderEmail: '',
          error: '',
        },
      });
      return;
    }

    const senderId = await manualMailSender(db, admin.id);
    const sender = senderId ? await connectedMailSender(db, senderId) : null;
    if (!sender) {
      throw conflict(
        'Maintenance mode has been turned OFF and your website is live, but no company mailbox is connected in OneDrive & email to send student emails.'
      );
    }

    const brand = await publicBranding(db);
    const origin = portalOrigin(req);
    const slice = recipients.slice(offset, offset + 50);
    const deadline = Date.now() + 20_000;

    let sent = 0;
    let failed = 0;
    let attempted = 0;
    let lastError = '';

    // Send in small concurrent chunks of 5 to maximize throughput within serverless timeouts
    for (let i = 0; i < slice.length; i += 5) {
      if (Date.now() >= deadline) break;
      const chunk = slice.slice(i, i + 5);
      const results = await Promise.allSettled(
        chunk.map(async (student) => {
          const body = [
            `Hello ${student.name},`,
            '',
            liveMessage,
            '',
            `Open your PBS Portal now: ${origin}`,
            '',
            `Thank you for your patience and continued learning with us!`,
            `— ${brand.academyName} Team`,
          ].join('\n');
          await sendPortalMail(db, sender.id, student.email, subject, body);
        })
      );
      for (const r of results) {
        attempted++;
        if (r.status === 'fulfilled') {
          sent++;
        } else {
          failed++;
          lastError = r.reason instanceof Error ? r.reason.message : 'Mail provider rejected a recipient.';
        }
      }
    }

    const nextOffset = offset + attempted;
    const remaining = Math.max(0, recipients.length - nextOffset);

    const priorSummary = offset > 0 ? nextConfig.lastNotification : null;
    const summary: MaintenanceNotificationSummary = {
      sentAt: now(),
      sent: (priorSummary?.sent || 0) + sent,
      failed: (priorSummary?.failed || 0) + failed,
      total: recipients.length,
      audience,
      provider: sender.provider,
      senderEmail: sender.email,
    };
    const finalConfig: MaintenanceConfig = { ...nextConfig, lastNotification: summary };
    await saveMaintenanceConfig(db, finalConfig);
    await audit(
      db,
      admin.id,
      'Website live email dispatched',
      '',
      `Sent ${sent}/${attempted} via ${sender.provider} (${sender.email})${failed ? ` · ${failed} failed` : ''}${remaining ? ` · ${remaining} remaining` : ''}`
    );

    res.json({
      maintenance: finalConfig,
      delivery: {
        total: recipients.length,
        attempted,
        sent,
        failed,
        remaining,
        nextOffset,
        provider: sender.provider,
        senderEmail: sender.email,
        error: lastError,
      },
    });
  }));
}
