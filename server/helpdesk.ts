import { GoogleGenAI } from '@google/genai';
import type { Express } from 'express';
import { requireAccount } from './auth.js';
import { audit, saveSetting, setting } from './academy-data.js';
import { publicBranding } from './branding.js';
import { type Database, type WritableDatabase, makeId, now, transaction } from './database.js';
import { badRequest, conflict, field, limitAttempts, route } from './http.js';
import { manualMailSender } from './mail-senders.js';
import { sendPortalMail } from './mail-transport.js';
import { portalOrigin, seal, unseal } from './microsoft.js';
import { recordActivity, requestLocation } from './activity.js';

const KEY_GEMINI_SEALED = 'helpdesk_gemini_key_sealed';
const KEY_AI_ENABLED = 'helpdesk_ai_enabled';
const KEY_AI_MODEL = 'helpdesk_gemini_model';
const KEY_AI_KNOWLEDGE = 'helpdesk_custom_knowledge';
const KEY_PUSH_ALWAYS_ON_GLOBAL = 'push_always_on_global';

const ALLOWED_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-4-neon',
  'gemini-4-carbon',
] as const;
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const encryptionReady = () => /^[a-f0-9]{64}$/i.test(process.env.PBS_INTEGRATION_KEY || '');

function normalizeModel(raw: string | undefined): string {
  const value = (raw || '').trim();
  if (ALLOWED_MODELS.includes(value as (typeof ALLOWED_MODELS)[number])) {
    return value;
  }
  return DEFAULT_MODEL;
}

function maskApiKey(key: string): string {
  const clean = key.trim();
  if (!clean) return '';
  if (clean.length <= 10) return '••••••••';
  return `${clean.slice(0, 6)}••••••${clean.slice(-4)}`;
}

async function resolveGeminiConfig(db: Database): Promise<{
  apiKey: string;
  source: 'admin' | 'env' | 'none';
  enabled: boolean;
  model: string;
  customKnowledge: string;
}> {
  const [sealedKey, enabledRaw, modelRaw, customKnowledge] = await Promise.all([
    setting(db, KEY_GEMINI_SEALED),
    setting(db, KEY_AI_ENABLED),
    setting(db, KEY_AI_MODEL),
    setting(db, KEY_AI_KNOWLEDGE),
  ]);

  let apiKey = '';
  let source: 'admin' | 'env' | 'none' = 'none';
  if (sealedKey) {
    try {
      apiKey = unseal(sealedKey).trim();
      if (apiKey) source = 'admin';
    } catch {
      apiKey = '';
    }
  }
  if (!apiKey && process.env.GEMINI_API_KEY) {
    apiKey = process.env.GEMINI_API_KEY.trim();
    if (apiKey) source = 'env';
  }

  const enabled = enabledRaw === '' ? Boolean(apiKey) : enabledRaw === '1';
  const model = normalizeModel(modelRaw || process.env.PBS_GEMINI_MODEL);

  return { apiKey, source, enabled, model, customKnowledge };
}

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

export type TicketEmailEvent = 'created' | 'ai_escalated' | 'student_reply' | 'staff_reply' | 'status_changed';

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

    // 1. In-app bell notification for Coordinators on new / AI-escalated / student reply
    if (event === 'created' || event === 'ai_escalated' || event === 'student_reply') {
      for (const coord of coordinators) {
        const title =
          event === 'ai_escalated' ? `AI Helpdesk Ticket (${shortRef})`
          : event === 'created' ? `New Support Ticket (${shortRef})`
          : `Student Reply on ${shortRef}`;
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

    if (event === 'created' || event === 'ai_escalated') {
      await notifyCoords(
        `[${shortRef}] ${event === 'ai_escalated' ? 'AI Helpdesk Escalated Ticket' : 'New Support Ticket'} — ${String(ticket.subject)}`,
        event === 'ai_escalated'
          ? `PBS AI Helpdesk escalated a student query from ${String(ticket.studentName)} that needs Coordinator assistance.`
          : `${String(ticket.studentName)} raised a new technical support ticket.`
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

function buildHelpdeskSystemPrompt(customKnowledge: string): string {
  const extra = customKnowledge.trim()
    ? `\n\nADDITIONAL PBS ADMIN KNOWLEDGE & RULES:\n${customKnowledge.trim()}`
    : '';

  return `You are the Official PBS AI Helpdesk Assistant for Pragmatic BIM Solution (PBS).

STRICT KNOWLEDGE SCOPE — YOU ARE TRAINED ONLY ON THESE TOPICS:
1. Basic Autodesk Revit concepts & workflows (Architecture, Structure, MEP basics, families, templates, views, schedules, links, worksets, visibility/graphics, sheets).
2. Basic BIM fundamentals (BIM workflow, LOD 100-400, ISO 19650 basics, interdisciplinary coordination).
3. Basic Autodesk Navisworks workflows (NWC/NWD export from Revit, Clash Detective basics, viewpoints, Timeliner basics).
4. Basic common student issue resolution:
   - Revit / Navisworks installation tips (Windows 10/11 64-bit, disk space, disabling antivirus temporarily, Autodesk Student Education license verification, C++ redistributables, clean uninstall/reinstall steps).
   - Missing Revit templates / family libraries (Metric/Imperial content packs, File Locations in Revit Options).
   - Graphics / slow Revit model basics (Hardware Acceleration toggle, Audit & Purge Unused, closing hidden windows).
   - Basic PBS portal tips (refreshing browser/clearing cache for video playback, checking Spam/Promotions for 6-digit OTP email, downloading verified certificates).

STRICT ESCALATION RULE (VERY IMPORTANT):
You MUST set "escalate": true whenever ANY of the following is true:
- The student asks about something OUTSIDE basic Revit, BIM, Navisworks, or basic troubleshooting (e.g., fees, discounts, installments, receipts, course enrollment, batch changes, live session rescheduling, personal certificate edits, job placements, career counseling, refund/admin queries, or unrelated topics).
- The issue requires hands-on/remote assistance from a human (e.g., persistent Revit installation error code, corrupted license, broken account access, video locked/missing in their account, or the student says they already tried basic steps and it still doesn't work).
- The student explicitly asks to talk to a coordinator, admin, human, or raise a ticket.

When "escalate" is true:
- Politely acknowledge their request/issue, do NOT hallucinate account-specific facts, and clearly include the exact reassurance: "Our PBS Coordinator will connect with you soon."
- Explain that a support ticket has been automatically created and emailed to the PBS Coordinator so they can help directly.

When "escalate" is false:
- Give a crisp, friendly, step-by-step, easy-to-follow answer tailored for engineering students (use short bullet points or numbered steps).
- End with a short check like asking if that resolved their issue or if they want to connect with a PBS Coordinator.

OUTPUT FORMAT:
Always return a valid JSON object matching this exact schema (no markdown fences):
{
  "reply": "Clear helpful answer or polite escalation message containing 'Our PBS Coordinator will connect with you soon.'",
  "escalate": false,
  "category": "revit_install" | "software" | "website" | "other",
  "ticketSubject": "Short 4-10 word ticket title if escalating, else empty string",
  "ticketSummary": "Concise technical summary for the coordinator if escalating, else empty string",
  "suggestedFollowups": ["Short follow-up prompt 1", "Short follow-up prompt 2"]
}${extra}`;
}

interface ParsedAiHelpdesk {
  reply: string;
  escalate: boolean;
  category: 'revit_install' | 'software' | 'website' | 'other';
  ticketSubject: string;
  ticketSummary: string;
  suggestedFollowups: string[];
}

function parseHelpdeskResponse(rawText: string, fallbackQuestion: string): ParsedAiHelpdesk {
  const cleaned = rawText.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
  try {
    const parsed = JSON.parse(cleaned) as Partial<ParsedAiHelpdesk>;
    const validCat = ['revit_install', 'software', 'website', 'other'].includes(String(parsed.category))
      ? (parsed.category as ParsedAiHelpdesk['category'])
      : 'other';
    const escalate = parsed.escalate === true;
    let reply = typeof parsed.reply === 'string' && parsed.reply.trim()
      ? parsed.reply.trim()
      : 'Thank you for reaching out. Our PBS Coordinator will connect with you soon.';
    if (escalate && !/coordinator will connect/i.test(reply)) {
      reply = `${reply}\n\nOur PBS Coordinator will connect with you soon.`;
    }
    return {
      reply,
      escalate,
      category: validCat,
      ticketSubject: (parsed.ticketSubject || fallbackQuestion).trim().slice(0, 140),
      ticketSummary: (parsed.ticketSummary || fallbackQuestion).trim().slice(0, 1500),
      suggestedFollowups: Array.isArray(parsed.suggestedFollowups)
        ? parsed.suggestedFollowups.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 3)
        : [],
    };
  } catch {
    const mentionsEscalate = /coordinator will connect/i.test(cleaned);
    return {
      reply: cleaned || 'Thank you for reaching out. Our PBS Coordinator will connect with you soon.',
      escalate: mentionsEscalate,
      category: 'other',
      ticketSubject: fallbackQuestion.slice(0, 140),
      ticketSummary: fallbackQuestion.slice(0, 1500),
      suggestedFollowups: [],
    };
  }
}

export function mountHelpdesk(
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
     1. PBS APPLICATION NOTIFICATIONS — "ALWAYS ON" OPTION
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

  /* =========================================================================
     2. ADMIN GEMINI API KEY & PBS AI HELPDESK SETTINGS
     ========================================================================= */
  app.get('/api/admin/helpdesk/ai-config', route(async (req, res) => {
    await requireAccount(db, req, 'admin');
    const cfg = await resolveGeminiConfig(db);
    res.json({
      configured: Boolean(cfg.apiKey),
      source: cfg.source,
      keyPreview: cfg.apiKey ? maskApiKey(cfg.apiKey) : '',
      enabled: cfg.enabled,
      model: cfg.model,
      customKnowledge: cfg.customKnowledge,
      encryptionReady: encryptionReady(),
      allowedModels: ALLOWED_MODELS,
    });
  }));

  app.put('/api/admin/helpdesk/ai-config', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const rawKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
    const requestedModel = field(req.body?.model || DEFAULT_MODEL, 'Gemini model', 60);
    if (!ALLOWED_MODELS.includes(requestedModel as (typeof ALLOWED_MODELS)[number])) {
      throw badRequest('Choose a supported Gemini model.');
    }
    const enabled = req.body?.enabled !== false;
    const customKnowledge = field(req.body?.customKnowledge, 'custom PBS helpdesk notes', 4000, false);

    let verifiedModel = requestedModel;
    let sealedKeyToSave: string | undefined;
    if (rawKey) {
      if (rawKey.length < 20 || rawKey.length > 200) {
        throw badRequest('Enter a valid Google Gemini API key from Google AI Studio.');
      }
      if (!encryptionReady()) {
        throw conflict('Configure PBS_INTEGRATION_KEY on the server before storing an encrypted Gemini API key.');
      }
      // Verify the Gemini API key live; if the chosen model isn't enabled on this key tier, fall back to gemini-3.5-flash-lite
      const client = new GoogleGenAI({ apiKey: rawKey });
      const candidates = Array.from(new Set([requestedModel, DEFAULT_MODEL, 'gemini-4-hydrogen']));
      let verified = false;
      let lastErr = 'Gemini rejected this API key.';
      for (const candidate of candidates) {
        try {
          await client.models.generateContent({
            model: candidate,
            contents: 'Reply with OK.',
            config: { maxOutputTokens: 8 },
          });
          verifiedModel = candidate;
          verified = true;
          break;
        } catch (err) {
          lastErr = err instanceof Error ? err.message : 'Gemini rejected this API key.';
          if (!/404|not found|no longer available|not supported/i.test(lastErr)) {
            break;
          }
        }
      }
      if (!verified) {
        throw badRequest(`Could not verify Gemini API key: ${lastErr.slice(0, 220)}`);
      }
      sealedKeyToSave = seal(rawKey);
    }

    await transaction(db, async (tx) => {
      if (sealedKeyToSave !== undefined) {
        await saveSetting(tx, KEY_GEMINI_SEALED, sealedKeyToSave);
      }
      await saveSetting(tx, KEY_AI_ENABLED, enabled ? '1' : '0');
      await saveSetting(tx, KEY_AI_MODEL, verifiedModel);
      await saveSetting(tx, KEY_AI_KNOWLEDGE, customKnowledge);
      await audit(tx, admin.id, 'Updated PBS AI Helpdesk settings', '', `Model: ${verifiedModel} · ${enabled ? 'Enabled' : 'Paused'}${rawKey ? ' · API key verified & saved' : ''}`);
    });

    const latest = await resolveGeminiConfig(db);
    res.json({
      configured: Boolean(latest.apiKey),
      source: latest.source,
      keyPreview: latest.apiKey ? maskApiKey(latest.apiKey) : '',
      enabled: latest.enabled,
      model: latest.model,
      customKnowledge: latest.customKnowledge,
      encryptionReady: encryptionReady(),
    });
  }));

  app.delete('/api/admin/helpdesk/ai-config', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    await transaction(db, async (tx) => {
      await saveSetting(tx, KEY_GEMINI_SEALED, '');
      await saveSetting(tx, KEY_AI_ENABLED, '0');
      await audit(tx, admin.id, 'Removed Admin Gemini API key', '', 'AI Helpdesk disabled');
    });
    res.status(204).end();
  }));

  /* =========================================================================
     3. STUDENT PBS AI HELPDESK — GUARDED GEMINI CHAT + AUTO TICKET ESCALATION
     ========================================================================= */
  app.get('/api/student/helpdesk/status', route(async (req, res) => {
    await requireAccount(db, req, 'student');
    const [cfg, brand] = await Promise.all([resolveGeminiConfig(db), publicBranding(db)]);
    res.json({
      aiEnabled: Boolean(cfg.apiKey && cfg.enabled),
      modelLabel: cfg.model,
      supportEmail: brand.supportEmail,
    });
  }));

  app.post('/api/student/helpdesk/chat', limitAttempts(25, hosted ? db : undefined), route(async (req, res) => {
    const student = await requireAccount(db, req, 'student');
    const message = field(req.body?.message, 'question or issue', 2000);
    const courseId = field(req.body?.courseId, 'course', 80, false);
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
    const origin = portalOrigin(req);

    const cfg = await resolveGeminiConfig(db);

    const createEscalatedTicket = async (
      category: 'revit_install' | 'software' | 'website' | 'other',
      subject: string,
      summary: string
    ) => {
      const ticketId = makeId();
      const stamp = now();
      const description = `[Auto-escalated from PBS AI Helpdesk]\n\nStudent Question:\n${message}${summary && summary !== message ? `\n\nAI Summary:\n${summary}` : ''}`;
      await transaction(db, async (tx) => {
        await tx
          .prepare(`INSERT INTO support_tickets (id, student_id, course_id, category, subject, description, status, assigned_to, resolved_by, resolved_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'open', '', '', '', ?, ?)`)
          .run(ticketId, student.id, courseId, category, subject.slice(0, 160), description.slice(0, 3000), stamp, stamp);
        await tx
          .prepare(`INSERT INTO support_ticket_messages (id, ticket_id, sender_id, sender_role, body, created_at)
            VALUES (?, ?, ?, 'student', ?, ?)`)
          .run(makeId(), ticketId, student.id, description.slice(0, 3000), stamp);
      });
      await recordActivity(db, {
        actorId: student.id,
        actorName: student.name,
        actorRole: 'student',
        eventType: 'ticket_created',
        courseId,
        targetId: ticketId,
        detail: `[AI Helpdesk · ${category}] ${subject.slice(0, 120)}`,
        location: requestLocation(req),
      });
      schedule(notifyTicketLifecycle(db, origin, 'ai_escalated', ticketId, student.name, 'student', description));
      return {
        id: ticketId,
        ref: `TKT-${ticketId.replaceAll('-', '').slice(0, 6).toUpperCase()}`,
        category,
        subject: subject.slice(0, 160),
        status: 'open' as const,
        createdAt: stamp,
      };
    };

    if (!cfg.apiKey || !cfg.enabled) {
      const ticket = await createEscalatedTicket('other', message.slice(0, 120), message);
      res.json({
        reply: `I have logged your request as ticket **${ticket.ref}** and emailed our coordination desk.\n\nOur PBS Coordinator will connect with you soon.`,
        escalated: true,
        ticket,
        suggestedFollowups: [],
      });
      return;
    }

    const transcript = rawHistory
      .filter((h: unknown): h is { role: string; text: string } => Boolean(h && typeof (h as { text?: unknown }).text === 'string'))
      .map((h) => `${h.role === 'assistant' ? 'PBS AI' : 'Student'}: ${String(h.text).slice(0, 600)}`)
      .join('\n');

    const prompt = transcript
      ? `Recent conversation:\n${transcript}\n\nLatest Student message:\n${message}`
      : `Student message:\n${message}`;

    let parsed: ParsedAiHelpdesk | null = null;
    const client = new GoogleGenAI({ apiKey: cfg.apiKey });
    const tryModels = Array.from(new Set([cfg.model, DEFAULT_MODEL]));
    for (const modelName of tryModels) {
      try {
        const response = await client.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            systemInstruction: buildHelpdeskSystemPrompt(cfg.customKnowledge),
            responseMimeType: 'application/json',
            temperature: 0.3,
          },
        });
        parsed = parseHelpdeskResponse(response.text || '', message);
        break;
      } catch {
        // Try fallback model
      }
    }

    if (!parsed) {
      const ticket = await createEscalatedTicket('other', message.slice(0, 120), message);
      res.json({
        reply: `I couldn't reach our AI assistant right now, so I created support ticket **${ticket.ref}** and notified the coordination team by email.\n\nOur PBS Coordinator will connect with you soon.`,
        escalated: true,
        ticket,
        suggestedFollowups: [],
      });
      return;
    }

    if (parsed.escalate) {
      const ticket = await createEscalatedTicket(parsed.category, parsed.ticketSubject, parsed.ticketSummary);
      res.json({
        reply: parsed.reply,
        escalated: true,
        ticket,
        suggestedFollowups: parsed.suggestedFollowups,
      });
      return;
    }

    res.json({
      reply: parsed.reply,
      escalated: false,
      ticket: null,
      suggestedFollowups: parsed.suggestedFollowups,
    });
  }));

  app.post('/api/student/helpdesk/escalate', limitAttempts(15, hosted ? db : undefined), route(async (req, res) => {
    const student = await requireAccount(db, req, 'student');
    const subject = field(req.body?.subject, 'issue summary', 160);
    const description = field(req.body?.description, 'issue details', 3000);
    const courseId = field(req.body?.courseId, 'course', 80, false);
    const rawCat = field(req.body?.category || 'other', 'category', 30);
    const category = (['revit_install', 'software', 'website', 'other'].includes(rawCat) ? rawCat : 'other') as
      'revit_install' | 'software' | 'website' | 'other';
    const origin = portalOrigin(req);

    const ticketId = makeId();
    const stamp = now();
    await transaction(db, async (tx) => {
      await tx
        .prepare(`INSERT INTO support_tickets (id, student_id, course_id, category, subject, description, status, assigned_to, resolved_by, resolved_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, 'open', '', '', '', ?, ?)`)
        .run(ticketId, student.id, courseId, category, subject, description, stamp, stamp);
      await tx
        .prepare(`INSERT INTO support_ticket_messages (id, ticket_id, sender_id, sender_role, body, created_at)
          VALUES (?, ?, ?, 'student', ?, ?)`)
        .run(makeId(), ticketId, student.id, description, stamp);
    });
    await recordActivity(db, {
      actorId: student.id,
      actorName: student.name,
      actorRole: 'student',
      eventType: 'ticket_created',
      courseId,
      targetId: ticketId,
      detail: `[Helpdesk Escalation · ${category}] ${subject}`,
      location: requestLocation(req),
    });
    schedule(notifyTicketLifecycle(db, origin, 'ai_escalated', ticketId, student.name, 'student', description));

    res.status(201).json({
      ticket: {
        id: ticketId,
        ref: `TKT-${ticketId.replaceAll('-', '').slice(0, 6).toUpperCase()}`,
        category,
        subject,
        status: 'open',
        createdAt: stamp,
      },
      message: 'Support ticket created & emailed to our PBS Coordinator. Our PBS Coordinator will connect with you soon.',
    });
  }));
}
