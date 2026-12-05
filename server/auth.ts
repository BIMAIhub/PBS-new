import { createHash, randomBytes } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { Account, Role, StaffRole } from '../src/live/types.js';
import { type Database, type WritableDatabase, transaction } from './database.js';
import { RequestError, badRequest, field, limitAttempts, route } from './http.js';
import { hashPassword, validPassword, verifyPassword } from './passwords.js';
import { recordActivity, requestLocation } from './activity.js';

export type AccountRow = Omit<Account, 'mustChangePassword'> & { mustChangePassword: number; passwordHash: string };
export const accountFields = `id, role, name, email, phone, roll_number AS rollNumber,
  created_at AS createdAt, must_change AS mustChangePassword, password_hash AS passwordHash,
  COALESCE((SELECT status FROM account_controls WHERE account_id = accounts.id), 'active') AS accountStatus,
  COALESCE((SELECT reason FROM account_controls WHERE account_id = accounts.id), '') AS accountReason,
  CASE WHEN role = 'admin' THEN COALESCE((SELECT staff_role FROM staff_roles WHERE account_id = accounts.id), 'admin') ELSE NULL END AS staffRole`;
const cookieName = 'pbs_session';
const hour = 60 * 60 * 1000;
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

export function publicAccount(row: AccountRow): Account {
  const { passwordHash: _passwordHash, ...account } = row;
  return {
    ...account,
    staffRole: row.role === 'admin' ? (row.staffRole || 'admin') : undefined,
    mustChangePassword: Boolean(row.mustChangePassword),
  };
}

export async function findAccount(db: Database, id: string) {
  return await db.prepare(`SELECT ${accountFields} FROM accounts WHERE id = ?`).get(id) as unknown as AccountRow | undefined;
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
  if (account?.role === 'student' && await db.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(account.id)) return undefined;
  return account;
}

export async function requireAccount(db: Database, req: Request, role?: Role, allowPasswordChange = false) {
  const account = await sessionAccount(db, req);
  if (!account) throw new RequestError(401, 'Sign in to continue.');
  if (role === 'admin') {
    const staffRole = account.staffRole || 'admin';
    if (account.role !== 'admin' || staffRole !== 'admin') {
      throw new RequestError(403, 'This action requires the main administrator account.');
    }
  } else if (role && account.role !== role) {
    throw new RequestError(403, 'This action requires a different account role.');
  }
  if (account.mustChangePassword && !allowPasswordChange) {
    throw new RequestError(403, 'Set a new password to continue.');
  }
  return account;
}

export async function requireStaff(db: Database, req: Request, allowed: StaffRole[], allowPasswordChange = false) {
  const account = await sessionAccount(db, req);
  if (!account) throw new RequestError(401, 'Sign in to continue.');
  if (account.role !== 'admin') throw new RequestError(403, 'This action requires a staff or administrator account.');
  const staffRole: StaffRole = account.staffRole || 'admin';
  if (!allowed.includes(staffRole)) {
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

function googleOAuthConfig() {
  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  return { configured: Boolean(clientId && clientSecret), clientId, clientSecret };
}

function resolveOrigin(req: Request, hosted: boolean): string {
  if (process.env.PBS_PUBLIC_ORIGIN) return new URL(process.env.PBS_PUBLIC_ORIGIN).origin;
  return `${hosted ? 'https' : req.protocol}://${req.get('host')}`;
}

export function mountAuth(app: Express, db: WritableDatabase, hosted: boolean) {
  app.get('/api/session', route(async (req, res) => {
    const account = await sessionAccount(db, req);
    res.json({ account: account ? publicAccount(account) : null });
  }));

  app.get('/api/auth/google/status', route(async (_req, res) => {
    res.json({ configured: googleOAuthConfig().configured });
  }));

  app.get('/api/auth/google/start', limitAttempts(24, hosted ? db : undefined), route(async (req, res) => {
    const cfg = googleOAuthConfig();
    if (!cfg.configured) {
      return res.redirect(302, `/?auth_error=${encodeURIComponent('Google sign-in is not configured yet. Ask the administrator to add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel environment settings.')}`);
    }
    const loginTab = req.query.role === 'admin' ? 'admin' : 'student';
    const state = randomBytes(24).toString('base64url');
    const redirectUri = `${resolveOrigin(req, hosted)}/api/auth/google/callback`;
    await db.prepare('DELETE FROM google_oauth_states WHERE expires_at <= ?').run(Date.now());
    await db.prepare('INSERT INTO google_oauth_states VALUES (?, ?, ?, ?)')
      .run(tokenHash(state), loginTab, redirectUri, Date.now() + 10 * 60 * 1000);

    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', cfg.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('prompt', 'select_account');
    authUrl.searchParams.set('state', state);
    res.redirect(302, authUrl.toString());
  }));

  app.get('/api/auth/google/callback', limitAttempts(24, hosted ? db : undefined), route(async (req, res) => {
    const fail = (msg: string) => res.redirect(302, `/?auth_error=${encodeURIComponent(msg)}`);
    const cfg = googleOAuthConfig();
    if (!cfg.configured) return fail('Google sign-in is not configured on this server.');
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    if (!code || !state) return fail('Google sign-in was cancelled or incomplete.');

    const stateRow = await db.prepare('SELECT login_tab, redirect_uri, expires_at FROM google_oauth_states WHERE state_hash = ?').get(tokenHash(state));
    await db.prepare('DELETE FROM google_oauth_states WHERE state_hash = ?').run(tokenHash(state));
    if (!stateRow || Number(stateRow.expires_at) <= Date.now()) {
      return fail('Your Google sign-in session expired. Please try again.');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        redirect_uri: String(stateRow.redirect_uri),
        grant_type: 'authorization_code',
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!tokenRes.ok) return fail('Google sign-in could not be verified. Please try again.');
    const tokens = (await tokenRes.json()) as { access_token?: string };
    if (!tokens.access_token) return fail('Google sign-in did not return an access token.');

    const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(10000),
    });
    if (!profileRes.ok) return fail('Could not read your Google email profile.');
    const profile = (await profileRes.json()) as { email?: string; email_verified?: boolean };
    const email = (profile.email || '').trim().toLowerCase();
    if (!email || profile.email_verified !== true) {
      return fail('Use a verified Google email address to sign in.');
    }

    const loginTab = String(stateRow.login_tab) === 'admin' ? 'admin' : 'student';
    const account = await db.prepare(`SELECT ${accountFields} FROM accounts WHERE role = ? AND email = ? COLLATE NOCASE`)
      .get(loginTab, email) as unknown as AccountRow | undefined;
    if (!account) {
      return fail(loginTab === 'admin'
        ? `No Admin, Instructor, or Coordinator account exists for ${email}. Ask the administrator to register this email.`
        : `No approved student account found for ${email}. Apply for a course or sign in with your registered email.`);
    }
    if (account.accountStatus !== 'active') {
      return fail('This account is inactive. Contact PBS for help.');
    }
    if (account.role === 'student' && await db.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(account.id)) {
      return fail('Your application is awaiting PBS approval. You can sign in once approved.');
    }

    await transaction(db, async (tx) => {
      if (account.mustChangePassword) {
        await tx.prepare('UPDATE accounts SET must_change = 0 WHERE id = ?').run(account.id);
      }
      await startSession(tx, req, res, account.id, true);
    });
    const actorRole = account.role === 'student' ? 'student' : (account.staffRole || 'admin');
    await recordActivity(db, {
      actorId: account.id,
      actorName: account.name,
      actorRole,
      eventType: 'login',
      detail: 'Signed in with Google',
      location: requestLocation(req),
    });
    res.redirect(302, '/');
  }));

  app.post('/api/auth/login', limitAttempts(12, hosted ? db : undefined), route(async (req, res) => {
    const identifier = field(req.body?.identifier, 'email or student ID', 254).toLowerCase();
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const role = req.body?.role;
    if (!password || (role !== 'admin' && role !== 'student')) throw badRequest('Enter your sign-in details.');
    const account = await db.prepare(`SELECT ${accountFields} FROM accounts
      WHERE role = ? AND (email = ? COLLATE NOCASE OR id = ? COLLATE NOCASE OR roll_number = ? COLLATE NOCASE)`)
      .get(role, identifier, identifier, identifier) as unknown as AccountRow | undefined;
    const matches = await verifyPassword(password, account?.passwordHash ?? '');
    if (!account || !matches) throw new RequestError(401, 'Check your email or student ID and password.');
    const signedIn = await transaction(db, async tx => {
      const latest = await findAccount(tx, account.id);
      if (!latest || latest.passwordHash !== account.passwordHash || latest.email !== account.email || latest.rollNumber !== account.rollNumber) {
        throw new RequestError(401, 'Check your email or student ID and password.');
      }
      if (latest.accountStatus !== 'active') throw new RequestError(403, 'This account is inactive. Contact PBS for help.');
      if (latest.role === 'student' && await tx.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(latest.id)) {
        throw new RequestError(403, 'Your application is awaiting PBS approval. Your sign-in details will be issued after approval.');
      }
      await startSession(tx, req, res, latest.id, req.body.remember === true);
      return publicAccount(latest);
    });
    const actorRole = signedIn.role === 'student' ? 'student' : (signedIn.staffRole || 'admin');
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
