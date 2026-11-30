import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { Account, Role } from '../src/live/types.js';
import { type Database, type WritableDatabase, transaction } from './database.js';
import { RequestError, badRequest, field, limitAttempts, route } from './http.js';
import { hashPassword, validPassword, verifyPassword } from './passwords.js';
import { sendLoginCode, type OtpSender } from './otp-mail.js';

type AccountRow = Omit<Account, 'mustChangePassword'> & { mustChangePassword: number; passwordHash: string };
export const accountFields = `id, role, name, email, phone, roll_number AS rollNumber,
  created_at AS createdAt, must_change AS mustChangePassword, password_hash AS passwordHash,
  COALESCE((SELECT status FROM account_controls WHERE account_id = accounts.id), 'active') AS accountStatus,
  COALESCE((SELECT reason FROM account_controls WHERE account_id = accounts.id), '') AS accountReason`;
const cookieName = 'pbs_session';
const pendingCookie = 'pbs_pending_login';
const otpLifetime = 5 * 60_000;
const resendDelay = 45_000;
const hour = 60 * 60 * 1000;
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');


function pendingToken(req: Request) {
  const value = req.headers.cookie?.split(/;\\s*/).find(cookie => cookie.startsWith(`${pendingCookie}=`))?.slice(pendingCookie.length + 1);
  return value && /^[\\w-]{43}$/.test(value) ? value : '';
}
const codeDigest = (token: string, code: string) => createHash('sha256').update(`pbs-login-otp:${token}:${code}`).digest('hex');
const maskedEmail = (email: string) => {
  const [user, domain] = email.split('@');
  return `${user.slice(0, 2)}***@${domain}`;
};
type ChallengeRow = {
  token_hash: string; account_id: string; code_hash: string; password_hash: string; email: string;
  expires_at: number; attempts: number; resends: number; sent_at: number; remember: number;
};
const pendingChallenge = async (db: Database, req: Request) => {
  const token = pendingToken(req);
  if (!token) return null;
  const row = await db.prepare('SELECT * FROM otp_login_challenges WHERE token_hash = ?').get(tokenHash(token));
  return row ? { token, row: row as unknown as ChallengeRow } : null;
};

export function publicAccount(row: AccountRow): Account {
  const { passwordHash: _passwordHash, ...account } = row;
  return { ...account, mustChangePassword: Boolean(row.mustChangePassword) };
}

export async function findAccount(db: Database, id: string) {
  return await db.prepare(`SELECT ${accountFields} FROM accounts WHERE id = ?`).get(id) as unknown as AccountRow | undefined;
}

function requestToken(req: Request) {
  const value = req.headers.cookie?.split(/;\s*/).find(cookie => cookie.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  return value && /^[\w-]{43}$/.test(value) ? tokenHash(value) : '';
}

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
  if (role && account.role !== role) throw new RequestError(403, 'This action requires a different account role.');
  if (account.mustChangePassword && !allowPasswordChange) {
    throw new RequestError(403, 'Set a new password to continue.');
  }
  return account;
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

export function mountAuth(app: Express, db: WritableDatabase, hosted: boolean, otpSender: OtpSender = sendLoginCode) {
  app.get('/api/session', route(async (req, res) => {
    const account = await sessionAccount(db, req);
    res.json({ account: account ? publicAccount(account) : null });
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
    // Password verification is not authorization. No authenticated session is
    // issued until the owner of the account proves access to its email inbox.
    const token = randomBytes(32).toString('base64url');
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const issuedAt = Date.now();
    await transaction(db, async tx => {
      const latest = await findAccount(tx, account.id);
      if (!latest || latest.passwordHash !== account.passwordHash || latest.email !== account.email || latest.rollNumber !== account.rollNumber) {
        throw new RequestError(401, 'Check your email or student ID and password.');
      }
      if (latest.accountStatus !== 'active') throw new RequestError(403, 'This account is inactive. Contact PBS for help.');
      if (latest.role === 'student' && await tx.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(latest.id)) {
        throw new RequestError(403, 'Your application is awaiting PBS approval. Your sign-in details will be issued after approval.');
      }
      const previous = await tx.prepare('SELECT sent_at AS sentAt FROM otp_login_challenges WHERE account_id = ? AND expires_at > ?')
        .get(latest.id, issuedAt);
      if (previous && Number(previous.sentAt) + resendDelay > issuedAt) {
        throw new RequestError(429, 'A verification code was recently sent. Try again shortly.');
      }
      await tx.prepare('DELETE FROM otp_login_challenges WHERE account_id = ? OR expires_at <= ?').run(latest.id, issuedAt);
      await tx.prepare(`INSERT INTO otp_login_challenges
        (token_hash,account_id,code_hash,password_hash,email,expires_at,attempts,resends,sent_at,remember)
        VALUES (?,?,?,?,?,?,0,0,?,?)`).run(
        tokenHash(token), latest.id, codeDigest(token, code), latest.passwordHash, latest.email,
        issuedAt + otpLifetime, issuedAt, Number(req.body.remember === true));
    });
    try {
      await otpSender(db, account.email, code);
    } catch {
      await db.prepare('DELETE FROM otp_login_challenges WHERE token_hash = ?').run(tokenHash(token));
      throw new RequestError(503, 'PBS could not send your verification email. Contact PBS support.');
    }
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(requestToken(req));
    res.clearCookie(cookieName, cookieSettings(req));
    res.cookie(pendingCookie, token, { ...cookieSettings(req), maxAge: otpLifetime });
    res.status(202).json({ otpRequired: true, email: maskedEmail(account.email) });
  }));


  app.get('/api/auth/otp/status', route(async (req, res) => {
    const challenge = await pendingChallenge(db, req);
    if (!challenge || challenge.row.expires_at <= Date.now() || challenge.row.attempts >= 5) {
      res.json({ pending: false }); return;
    }
    res.json({ pending: true, email: maskedEmail(challenge.row.email) });
  }));

  app.post('/api/auth/otp/verify', limitAttempts(20, hosted ? db : undefined), route(async (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!/^\\d{6}$/.test(code)) throw badRequest('Enter the six-digit email verification code.');
    const token = pendingToken(req);
    if (!token) throw new RequestError(401, 'Start sign-in again to receive a new code.');
    const result = await transaction(db, async tx => {
      const row = await tx.prepare('SELECT * FROM otp_login_challenges WHERE token_hash = ?')
        .get(tokenHash(token)) as unknown as ChallengeRow | undefined;
      if (!row || row.expires_at <= Date.now() || row.attempts >= 5) {
        await tx.prepare('DELETE FROM otp_login_challenges WHERE token_hash = ?').run(tokenHash(token));
        return { state: 'expired' as const };
      }
      const expected = Buffer.from(row.code_hash, 'hex');
      const actual = Buffer.from(codeDigest(token, code), 'hex');
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
        await tx.prepare('UPDATE otp_login_challenges SET attempts = attempts + 1 WHERE token_hash = ?').run(tokenHash(token));
        if (row.attempts + 1 >= 5) await tx.prepare('DELETE FROM otp_login_challenges WHERE token_hash = ?').run(tokenHash(token));
        return { state: 'invalid' as const };
      }
      const account = await findAccount(tx, row.account_id);
      if (!account || account.accountStatus !== 'active' || account.passwordHash !== row.password_hash || account.email !== row.email ||
        account.role === 'student' && await tx.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(account.id)) {
        await tx.prepare('DELETE FROM otp_login_challenges WHERE token_hash = ?').run(tokenHash(token));
        return { state: 'expired' as const };
      }
      await tx.prepare('DELETE FROM otp_login_challenges WHERE token_hash = ?').run(tokenHash(token));
      await startSession(tx, req, res, account.id, row.remember === 1);
      return { state: 'success' as const, account: publicAccount(account) };
    });
    if (result.state === 'expired') {
      res.clearCookie(pendingCookie, cookieSettings(req));
      throw new RequestError(401, 'Verification expired. Please sign in again.');
    }
    if (result.state === 'invalid') throw new RequestError(401, 'Incorrect verification code. Try again.');
    res.clearCookie(pendingCookie, cookieSettings(req));
    res.json({ account: result.account });
  }));

  app.post('/api/auth/otp/resend', limitAttempts(5, hosted ? db : undefined), route(async (req, res) => {
    const token = pendingToken(req);
    if (!token) throw new RequestError(401, 'Please sign in again.');
    const sentAt = Date.now();
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const result = await transaction(db, async tx => {
      const row = await tx.prepare('SELECT * FROM otp_login_challenges WHERE token_hash = ?')
        .get(tokenHash(token)) as unknown as ChallengeRow | undefined;
      if (!row || row.expires_at <= sentAt || row.attempts >= 5) throw new RequestError(401, 'Please sign in again.');
      if (row.resends >= 3 || row.sent_at + resendDelay > sentAt) throw new RequestError(429, 'Please wait before requesting another code.');
      const account = await findAccount(tx, row.account_id);
      if (!account || account.accountStatus !== 'active' || account.passwordHash !== row.password_hash || account.email !== row.email ||
        account.role === 'student' && await tx.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(account.id)) {
        throw new RequestError(401, 'Please sign in again.');
      }
      await tx.prepare('UPDATE otp_login_challenges SET code_hash=?,resends=resends+1,sent_at=? WHERE token_hash=?')
        .run(codeDigest(token, code), sentAt, tokenHash(token));
      return { email: row.email };
    });
    try {
      await otpSender(db, result.email, code);
    } catch {
      await db.prepare('DELETE FROM otp_login_challenges WHERE token_hash = ?').run(tokenHash(token));
      res.clearCookie(pendingCookie, cookieSettings(req));
      throw new RequestError(503, 'PBS could not resend your code. Sign in again or contact PBS support.');
    }
    res.json({ sent: true });
  }));

  app.post('/api/auth/otp/cancel', route(async (req, res) => {
    const token = pendingToken(req);
    if (token) await db.prepare('DELETE FROM otp_login_challenges WHERE token_hash = ?').run(tokenHash(token));
    res.clearCookie(pendingCookie, cookieSettings(req));
    res.status(204).end();
  }));

  app.post('/api/auth/logout', route(async (req, res) => {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(requestToken(req));
    const token = pendingToken(req);
    if (token) await db.prepare('DELETE FROM otp_login_challenges WHERE token_hash = ?').run(tokenHash(token));
    res.clearCookie(cookieName, cookieSettings(req));
    res.clearCookie(pendingCookie, cookieSettings(req));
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
