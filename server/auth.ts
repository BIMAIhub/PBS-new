import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { Account, Role, StaffRole } from '../src/live/types.js';
import { type Database, type WritableDatabase, makeId, transaction } from './database.js';
import { audit, saveSetting, setting } from './academy-data.js';
import { RequestError, badRequest, conflict, field, limitAttempts, route } from './http.js';
import { hashPassword, validPassword, verifyPassword } from './passwords.js';
import { manualMailSender } from './mail-senders.js';
import { sendPortalMail } from './mail-transport.js';
import { recordActivity, requestLocation } from './activity.js';

export type PortalRole = 'student' | 'instructor' | 'coordinator' | 'admin';
export type AccountRow = Omit<Account, 'mustChangePassword'> & {
  mustChangePassword: number;
  passwordHash: string;
  roles?: PortalRole[];
};

export const accountFields = `id, role, name, email, phone, roll_number AS rollNumber,
  created_at AS createdAt, must_change AS mustChangePassword, password_hash AS passwordHash,
  COALESCE((SELECT status FROM account_controls WHERE account_id = accounts.id), 'active') AS accountStatus,
  COALESCE((SELECT reason FROM account_controls WHERE account_id = accounts.id), '') AS accountReason,
  CASE WHEN role = 'admin' THEN COALESCE((SELECT staff_role FROM staff_roles WHERE account_id = accounts.id), 'admin') ELSE NULL END AS staffRole`;
const cookieName = 'pbs_session';
const hour = 60 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const ROLE_ORDER: PortalRole[] = ['admin', 'instructor', 'coordinator', 'student'];
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export async function accountRoles(
  db: Database,
  account: { id: string; role: Role; staffRole?: StaffRole | null }
): Promise<PortalRole[]> {
  const set = new Set<PortalRole>();
  let explicitRows: Record<string, unknown>[] = [];
  try {
    explicitRows = await db.prepare('SELECT role FROM account_roles WHERE account_id = ?').all(account.id);
  } catch {
    explicitRows = [];
  }
  for (const row of explicitRows) {
    const r = String(row.role) as PortalRole;
    if (ROLE_ORDER.includes(r)) set.add(r);
  }
  // Always include implicit legacy role if no explicit account_roles override removed it,
  // or keep base role synced so existing accounts work identically.
  if (!explicitRows.length) {
    if (account.role === 'student') set.add('student');
    else set.add(account.staffRole || 'admin');
  } else if (account.role === 'student' && !set.size) {
    set.add('student');
  }
  return ROLE_ORDER.filter((r) => set.has(r));
}

function primaryStaffRole(roles: PortalRole[], fallback?: StaffRole | null): StaffRole | undefined {
  if (roles.includes('admin')) return 'admin';
  if (roles.includes('instructor')) return 'instructor';
  if (roles.includes('coordinator')) return 'coordinator';
  return fallback || undefined;
}

export function publicAccount(row: AccountRow): Account & { roles: PortalRole[] } {
  const { passwordHash: _passwordHash, ...account } = row;
  const roles: PortalRole[] = row.roles?.length
    ? row.roles
    : [row.role === 'student' ? 'student' : (row.staffRole || 'admin')];
  const staff = primaryStaffRole(roles, row.staffRole);
  return {
    ...account,
    staffRole: staff,
    roles,
    mustChangePassword: Boolean(row.mustChangePassword),
  };
}

export async function findAccount(db: Database, id: string): Promise<AccountRow | undefined> {
  const row = await db.prepare(`SELECT ${accountFields} FROM accounts WHERE id = ?`).get(id) as unknown as AccountRow | undefined;
  if (!row) return undefined;
  const roles = await accountRoles(db, row);
  return { ...row, roles, staffRole: primaryStaffRole(roles, row.staffRole) };
}

async function findAccountForTab(db: Database, identifier: string, tab: Role): Promise<AccountRow | undefined> {
  const clause = tab === 'student'
    ? `(role = 'student' OR EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = accounts.id AND ar.role = 'student'))`
    : `(role = 'admin' OR EXISTS (SELECT 1 FROM account_roles ar WHERE ar.account_id = accounts.id AND ar.role IN ('admin', 'instructor', 'coordinator')))`;
  const row = await db.prepare(`SELECT ${accountFields} FROM accounts
    WHERE ${clause} AND (email = ? COLLATE NOCASE OR id = ? COLLATE NOCASE OR roll_number = ? COLLATE NOCASE)`)
    .get(identifier, identifier, identifier) as unknown as AccountRow | undefined;
  if (!row) return undefined;
  const roles = await accountRoles(db, row);
  if (tab === 'student' && !roles.includes('student')) return undefined;
  if (tab === 'admin' && !roles.some((r) => r === 'admin' || r === 'instructor' || r === 'coordinator')) return undefined;
  return { ...row, roles, staffRole: primaryStaffRole(roles, row.staffRole) };
}

export function requestSessionHash(req: Request) {
  const value = req.headers.cookie?.split(/;\s*/).find(cookie => cookie.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  return value && /^[\w-]{43}$/.test(value) ? tokenHash(value) : '';
}
const requestToken = requestSessionHash;

function cookieSettings(req: Request) {
  const host = req.hostname;
  const loopback = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: '/',
    secure: req.secure || process.env.PBS_PUBLIC_ORIGIN?.startsWith('https:') === true ||
      (process.env.NODE_ENV === 'production' && !loopback)
  };
}

export async function sessionAccount(db: Database, req: Request) {
  const token = requestToken(req);
  if (!token) return undefined;
  const session = await db.prepare('SELECT account_id AS id FROM sessions WHERE token_hash = ? AND expires_at > ?')
    .get(token, Date.now()) as { id: string } | undefined;
  const account = session ? await findAccount(db, session.id) : undefined;
  if (account?.accountStatus !== undefined && account.accountStatus !== 'active') return undefined;
  const hasStaffRole = Boolean(account?.roles?.some((r) => r === 'admin' || r === 'instructor' || r === 'coordinator'));
  if (account && !hasStaffRole && account.role === 'student' && await db.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(account.id)) {
    return undefined;
  }
  return account;
}

export async function requireAccount(db: Database, req: Request, role?: Role, allowPasswordChange = false) {
  const account = await sessionAccount(db, req);
  if (!account) throw new RequestError(401, 'Sign in to continue.');
  const roles = account.roles || [account.role === 'student' ? 'student' : (account.staffRole || 'admin')];
  if (role === 'admin') {
    if (!roles.includes('admin')) {
      throw new RequestError(403, 'This action requires the main administrator account.');
    }
  } else if (role === 'student') {
    if (!roles.includes('student')) {
      throw new RequestError(403, 'This action requires a student account.');
    }
  }
  if (account.mustChangePassword && !allowPasswordChange) {
    throw new RequestError(403, 'Set a new password to continue.');
  }
  return account;
}

export async function requireStaff(db: Database, req: Request, allowed: StaffRole[], allowPasswordChange = false) {
  const account = await sessionAccount(db, req);
  if (!account) throw new RequestError(401, 'Sign in to continue.');
  const roles = account.roles || [account.role === 'student' ? 'student' : (account.staffRole || 'admin')];
  const staffRole: StaffRole | undefined = allowed.includes('admin') && roles.includes('admin')
    ? 'admin'
    : allowed.find((r) => roles.includes(r));
  if (!staffRole) {
    throw new RequestError(403, 'Your account role does not have permission for this section.');
  }
  if (account.mustChangePassword && !allowPasswordChange) {
    throw new RequestError(403, 'Set a new password to continue.');
  }
  return { ...account, staffRole };
}

export async function startSession(db: Database, req: Request, res: Response, accountId: string, remember: boolean) {
  const token = randomBytes(32).toString('base64url');
  const duration = remember ? 7 * 24 * hour : 12 * hour;
  const existing = requestToken(req);
  await db.prepare('DELETE FROM sessions WHERE expires_at <= ? OR token_hash = ?').run(Date.now(), existing);
  await db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenHash(token), accountId, Date.now() + duration);
  res.cookie(cookieName, token, { ...cookieSettings(req), ...(remember ? { maxAge: duration } : {}) });
}

export async function renewAccountSession(db: Database, req: Request, res: Response, accountId: string) {
  await db.prepare('DELETE FROM sessions WHERE account_id = ?').run(accountId);
  await startSession(db, req, res, accountId, false);
}

interface TwoFactorConfig {
  requireAdmin2fa: boolean;
  requireStudent2fa: boolean;
}

async function readTwoFactorConfig(db: Database): Promise<TwoFactorConfig> {
  try {
    const raw = await setting(db, 'auth_2fa');
    if (!raw) return { requireAdmin2fa: false, requireStudent2fa: true };
    const parsed = JSON.parse(raw) as Partial<TwoFactorConfig>;
    return {
      requireAdmin2fa: parsed.requireAdmin2fa === true,
      requireStudent2fa: parsed.requireStudent2fa !== false,
    };
  } catch {
    return { requireAdmin2fa: false, requireStudent2fa: true };
  }
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return email;
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function hashOtp(challengeId: string, code: string): string {
  return createHash('sha256').update(`${challengeId}:${code}`).digest('hex');
}

function verifyHashMatch(expectedHex: string, actualHex: string): boolean {
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(actualHex, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function sendEmailOtpChallenge(
  db: WritableDatabase,
  account: AccountRow,
  loginTab: 'student' | 'admin',
  purpose: 'otp_login' | '2fa',
  remember: boolean
) {
  const senderId = await manualMailSender(db);
  if (!senderId) {
    throw conflict('No company mailbox is connected yet. Ask the PBS Administrator to connect Titan, Gmail, or Microsoft 365 in OneDrive & email.');
  }

  const nowMs = Date.now();
  const recent = await db
    .prepare('SELECT created_at FROM login_otps WHERE account_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(account.id);
  if (recent && nowMs - Number(recent.created_at) < OTP_COOLDOWN_MS) {
    const waitSec = Math.ceil((OTP_COOLDOWN_MS - (nowMs - Number(recent.created_at))) / 1000);
    throw new RequestError(429, `Please wait ${waitSec} seconds before requesting another OTP.`);
  }

  const challengeId = makeId();
  const code = String(randomInt(100000, 1000000));
  const codeHash = hashOtp(challengeId, code);
  const expiresAt = nowMs + OTP_TTL_MS;

  const subject = purpose === '2fa'
    ? 'PBS 2-Factor Verification Code'
    : 'Your PBS Sign-In Verification Code';
  const body = [
    `Hello ${account.name},`,
    '',
    purpose === '2fa'
      ? 'Use this 6-digit one-time verification code to complete your 2-factor sign-in to the PBS portal:'
      : 'Use this 6-digit one-time verification code to sign in to your PBS portal account:',
    '',
    `Verification Code: ${code}`,
    '',
    'This code expires in 10 minutes and can only be used once.',
    'PBS will never call or ask you to share this code. If you did not request this sign-in, ignore this email and change your password.',
  ].join('\n');

  await sendPortalMail(db, senderId, account.email, subject, body);

  await transaction(db, async (tx) => {
    await tx.prepare('DELETE FROM login_otps WHERE account_id = ? OR expires_at <= ?').run(account.id, nowMs);
    await tx
      .prepare('INSERT INTO login_otps (id, account_id, login_tab, purpose, code_hash, remember, attempts, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)')
      .run(challengeId, account.id, loginTab, purpose, codeHash, Number(remember), expiresAt, nowMs);
  });

  return {
    challengeId,
    maskedEmail: maskEmail(account.email),
    expiresInMinutes: 10,
  };
}

export function mountAuth(app: Express, db: WritableDatabase, hosted: boolean) {
  app.get('/api/session', route(async (req, res) => {
    const account = await sessionAccount(db, req);
    res.json({ account: account ? publicAccount(account) : null });
  }));

  app.get('/api/auth/2fa-status', route(async (_req, res) => {
    const [cfg, senderId] = await Promise.all([readTwoFactorConfig(db), manualMailSender(db)]);
    const otpAvailable = Boolean(senderId);
    res.json({
      otpAvailable,
      requireAdmin2fa: otpAvailable && cfg.requireAdmin2fa,
      requireStudent2fa: otpAvailable && cfg.requireStudent2fa,
    });
  }));

  app.get('/api/admin/security/2fa', route(async (req, res) => {
    await requireAccount(db, req, 'admin');
    const [cfg, senderId] = await Promise.all([readTwoFactorConfig(db), manualMailSender(db)]);
    res.json({ ...cfg, mailConnected: Boolean(senderId) });
  }));

  app.put('/api/admin/security/2fa', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const requireAdmin2fa = req.body?.requireAdmin2fa === true;
    const requireStudent2fa = req.body?.requireStudent2fa === true;
    if ((requireAdmin2fa || requireStudent2fa) && !await manualMailSender(db)) {
      throw conflict('Connect a company mailbox (Gmail, Titan, or Microsoft 365) before enabling mandatory Email OTP 2FA.');
    }
    const next: TwoFactorConfig = { requireAdmin2fa, requireStudent2fa };
    await transaction(db, async (tx) => {
      await saveSetting(tx, 'auth_2fa', JSON.stringify(next));
      await audit(tx, admin.id, 'Updated 2FA Email OTP policy', '', `Admin/Staff: ${requireAdmin2fa ? 'Required' : 'Optional'} · Students: ${requireStudent2fa ? 'Required' : 'Optional'}`);
    });
    res.json({ ...next, mailConnected: Boolean(await manualMailSender(db)) });
  }));

  app.post('/api/auth/login', limitAttempts(12, hosted ? db : undefined), route(async (req, res) => {
    const identifier = field(req.body?.identifier, 'email or student ID', 254).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const role = req.body?.role;
    if (!password || (role !== 'admin' && role !== 'student')) throw badRequest('Enter your sign-in details.');
    const account = await findAccountForTab(db, identifier, role);
    const matches = await verifyPassword(password, account?.passwordHash ?? '');
    if (!account || !matches) throw new RequestError(401, 'Check your email or student ID and password.');
    if (account.accountStatus !== 'active') throw new RequestError(403, 'This account is inactive. Contact PBS for help.');
    if (role === 'student' && await db.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(account.id)) {
      throw new RequestError(403, 'Your application is awaiting PBS approval. Your sign-in details will be issued after approval.');
    }

    const cfg = await readTwoFactorConfig(db);
    const mailReady = Boolean(await manualMailSender(db));
    const wantsTwoFactor = req.body?.useTwoFactor === true ||
      (mailReady && (role === 'admin' ? cfg.requireAdmin2fa : cfg.requireStudent2fa));

    if (wantsTwoFactor) {
      const challenge = await sendEmailOtpChallenge(db, account, role, '2fa', req.body?.remember === true);
      res.json({ twoFactorRequired: true, ...challenge });
      return;
    }

    const signedIn = await transaction(db, async tx => {
      const latest = await findAccount(tx, account.id);
      if (!latest || latest.passwordHash !== account.passwordHash || latest.email !== account.email || latest.rollNumber !== account.rollNumber) {
        throw new RequestError(401, 'Check your email or student ID and password.');
      }
      if (latest.accountStatus !== 'active') throw new RequestError(403, 'This account is inactive. Contact PBS for help.');
      if (role === 'student' && await tx.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(latest.id)) {
        throw new RequestError(403, 'Your application is awaiting PBS approval. Your sign-in details will be issued after approval.');
      }
      await startSession(tx, req, res, latest.id, req.body.remember === true);
      return publicAccount(latest);
    });
    const actorRole: PortalRole = role === 'student' ? 'student' : (signedIn.staffRole || 'admin');
    await recordActivity(db, {
      actorId: signedIn.id,
      actorName: signedIn.name,
      actorRole,
      eventType: 'login',
      detail: 'Signed in with email & password',
      location: requestLocation(req),
    });
    res.json({ account: signedIn });
  }));

  app.post('/api/auth/otp/request', limitAttempts(10, hosted ? db : undefined), route(async (req, res) => {
    const identifier = field(req.body?.identifier, 'email or student ID', 254).toLowerCase();
    const role = req.body?.role;
    if (role !== 'admin' && role !== 'student') throw badRequest('Choose Student or Admin sign-in.');
    const account = await findAccountForTab(db, identifier, role);
    if (!account) {
      throw new RequestError(404, role === 'admin'
        ? 'No Admin, Instructor, or Coordinator account matches that email.'
        : 'No student account matches that email or student ID.');
    }
    if (account.accountStatus !== 'active') throw new RequestError(403, 'This account is inactive. Contact PBS for help.');
    if (role === 'student' && await db.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(account.id)) {
      throw new RequestError(403, 'Your application is awaiting PBS approval. Sign-in is enabled after approval.');
    }
    const challenge = await sendEmailOtpChallenge(db, account, role, 'otp_login', req.body?.remember === true);
    res.json(challenge);
  }));

  app.post('/api/auth/otp/resend', limitAttempts(10, hosted ? db : undefined), route(async (req, res) => {
    const challengeId = field(req.body?.challengeId, 'verification session', 80);
    const existing = await db
      .prepare('SELECT account_id, login_tab, purpose, remember FROM login_otps WHERE id = ?')
      .get(challengeId);
    if (!existing) throw badRequest('Your verification session expired. Start sign-in again.');
    const account = await findAccount(db, String(existing.account_id));
    if (!account || account.accountStatus !== 'active') throw new RequestError(403, 'This account is inactive.');
    const challenge = await sendEmailOtpChallenge(
      db,
      account,
      String(existing.login_tab) === 'admin' ? 'admin' : 'student',
      String(existing.purpose) === '2fa' ? '2fa' : 'otp_login',
      Boolean(existing.remember)
    );
    res.json(challenge);
  }));

  app.post('/api/auth/otp/verify', limitAttempts(15, hosted ? db : undefined), route(async (req, res) => {
    const challengeId = field(req.body?.challengeId, 'verification session', 80);
    const code = field(req.body?.code, '6-digit OTP', 12).replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) throw badRequest('Enter the 6-digit verification code from your email.');

    const row = await db.prepare('SELECT * FROM login_otps WHERE id = ?').get(challengeId);
    if (!row) throw new RequestError(401, 'This verification code has expired or was already used. Request a new OTP.');
    if (Number(row.expires_at) <= Date.now()) {
      await db.prepare('DELETE FROM login_otps WHERE id = ?').run(challengeId);
      throw new RequestError(401, 'This verification code has expired. Request a new OTP.');
    }
    if (Number(row.attempts) >= OTP_MAX_ATTEMPTS) {
      await db.prepare('DELETE FROM login_otps WHERE id = ?').run(challengeId);
      throw new RequestError(429, 'Too many incorrect OTP attempts. Request a new verification code.');
    }

    const candidateHash = hashOtp(challengeId, code);
    if (!verifyHashMatch(String(row.code_hash), candidateHash)) {
      const nextAttempts = Number(row.attempts) + 1;
      if (nextAttempts >= OTP_MAX_ATTEMPTS) {
        await db.prepare('DELETE FROM login_otps WHERE id = ?').run(challengeId);
        throw new RequestError(429, 'Too many incorrect OTP attempts. Request a new verification code.');
      }
      await db.prepare('UPDATE login_otps SET attempts = ? WHERE id = ?').run(nextAttempts, challengeId);
      throw new RequestError(401, `Incorrect verification code. ${OTP_MAX_ATTEMPTS - nextAttempts} attempt(s) remaining.`);
    }

    const signedIn = await transaction(db, async (tx) => {
      const deleted = await tx.prepare('DELETE FROM login_otps WHERE id = ?').run(challengeId);
      if (!deleted.changes) throw new RequestError(401, 'This verification code was already used.');
      const latest = await findAccount(tx, String(row.account_id));
      if (!latest || latest.accountStatus !== 'active') throw new RequestError(403, 'This account is inactive.');
      const isStudentTab = String(row.login_tab) === 'student';
      if (isStudentTab && await tx.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(latest.id)) {
        throw new RequestError(403, 'Your application is awaiting PBS approval.');
      }
      await startSession(tx, req, res, latest.id, Boolean(row.remember));
      return publicAccount(latest);
    });

    const actorRole: PortalRole = String(row.login_tab) === 'student' ? 'student' : (signedIn.staffRole || 'admin');
    await recordActivity(db, {
      actorId: signedIn.id,
      actorName: signedIn.name,
      actorRole,
      eventType: 'login',
      detail: String(row.purpose) === '2fa' ? 'Signed in with Password + Email OTP (2FA)' : 'Signed in with Email OTP',
      location: requestLocation(req),
    });
    res.json({ account: signedIn });
  }));

  app.post('/api/auth/logout', route(async (req, res) => {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(requestToken(req));
    res.clearCookie(cookieName, cookieSettings(req));
    res.status(204).end();
  }));

  app.post('/api/auth/password', limitAttempts(10, hosted ? db : undefined), route(async (req, res) => {
    const account = await requireAccount(db, req, undefined, true);
    const current = typeof req.body?.current === 'string' ? req.body.current : '';
    const next = typeof req.body?.next === 'string' ? req.body.next : '';
    if (!validPassword(next) || current === next) throw badRequest('Use a different password with at least 12 characters.');
    if (!await verifyPassword(current, account.passwordHash)) throw badRequest('The current password is incorrect.');
    const hash = await hashPassword(next);
    await transaction(db, async tx => {
      await requireAccount(tx, req, undefined, true);
      const result = await tx.prepare('UPDATE accounts SET password_hash = ?, must_change = 0 WHERE id = ? AND password_hash = ?')
        .run(hash, account.id, account.passwordHash);
      if (!result.changes) throw new RequestError(409, 'The password changed during this request. Sign in again.');
      await renewAccountSession(tx, req, res, account.id);
    });
    res.json({ account: publicAccount((await findAccount(db, account.id))!) });
  }));
}
