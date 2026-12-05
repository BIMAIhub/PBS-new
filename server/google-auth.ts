import { createHash, randomBytes } from 'node:crypto';
import type { Express, Request } from 'express';
import { type WritableDatabase, transaction } from './database.js';
import { accountFields, publicAccount, startSession, type AccountRow } from './auth.js';
import { logUserActivity } from './activity-analytics.js';
import { portalOrigin } from './microsoft.js';
import { limitAttempts, route } from './http.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export function googleOAuthConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID?.trim() && process.env.GOOGLE_CLIENT_SECRET?.trim());
}

function googleRedirectUri(req: Request) {
  return `${portalOrigin(req)}/api/auth/google/callback`;
}

export function mountGoogleAuth(app: Express, db: WritableDatabase, hosted: boolean) {
  app.get('/api/auth/google/status', route(async (_req, res) => {
    res.json({ enabled: googleOAuthConfigured() });
  }));

  app.get('/api/auth/google/start', limitAttempts(24, hosted ? db : undefined), route(async (req, res) => {
    const role = req.query.role === 'admin' ? 'admin' : 'student';
    if (!googleOAuthConfigured()) {
      return res.redirect(302, `/?auth_error=${encodeURIComponent('Google sign-in is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel environment variables.')}`);
    }
    const state = randomBytes(32).toString('base64url');
    const redirectUri = googleRedirectUri(req);
    await db.prepare('DELETE FROM google_oauth_states WHERE expires_at <= ?').run(Date.now());
    await db.prepare('INSERT INTO google_oauth_states VALUES (?, ?, ?, ?)').run(sha256(state), role, redirectUri, Date.now() + 10 * 60_000);

    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
    });
    res.redirect(302, `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  }));

  app.get('/api/auth/google/callback', limitAttempts(24, hosted ? db : undefined), route(async (req, res) => {
    const fail = (message: string) => res.redirect(302, `/?auth_error=${encodeURIComponent(message)}`);
    if (!googleOAuthConfigured()) return fail('Google sign-in is not configured on this server.');
    if (req.query.error) return fail('Google sign-in was cancelled or denied.');

    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!state || !code) return fail('Google sign-in response was incomplete. Please try again.');

    const stateHash = sha256(state);
    const saved = await db.prepare('SELECT role, redirect_uri AS redirectUri, expires_at AS expiresAt FROM google_oauth_states WHERE state_hash = ?').get(stateHash);
    await db.prepare('DELETE FROM google_oauth_states WHERE state_hash = ?').run(stateHash);
    if (!saved || Number(saved.expiresAt) <= Date.now()) {
      return fail('This Google sign-in attempt expired. Please try again.');
    }

    let email = '';
    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: process.env.GOOGLE_CLIENT_ID!.trim(),
          client_secret: process.env.GOOGLE_CLIENT_SECRET!.trim(),
          redirect_uri: String(saved.redirectUri),
          grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!tokenRes.ok) return fail('Could not verify your Google account. Check your Google OAuth redirect URI.');
      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) return fail('Google did not return a sign-in token.');

      const profileRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!profileRes.ok) return fail('Could not read your Google email profile.');
      const profile = (await profileRes.json()) as { email?: string; email_verified?: boolean };
      if (!profile.email || profile.email_verified !== true) {
        return fail('Use a verified Google email address to sign in.');
      }
      email = profile.email.trim().toLowerCase();
    } catch {
      return fail('Google sign-in could not be completed right now. Please try again.');
    }

    const expectedRole = String(saved.role) === 'admin' ? 'admin' : 'student';
    const account = await db.prepare(`SELECT ${accountFields} FROM accounts WHERE role = ? AND email = ? COLLATE NOCASE`)
      .get(expectedRole, email) as unknown as AccountRow | undefined;

    if (!account) {
      return fail(
        expectedRole === 'admin'
          ? `No Admin, Instructor, or Coordinator account is registered for ${email}. Ask PBS Admin to add your email first.`
          : `No approved student account is registered for ${email}. Apply for a course or sign in with your registered PBS email.`
      );
    }
    if (account.accountStatus !== 'active') {
      return fail('This PBS account is inactive. Contact PBS for help.');
    }
    if (account.role === 'student' && await db.prepare("SELECT 1 FROM student_admissions WHERE account_id = ? AND approved_at = ''").get(account.id)) {
      return fail('Your enrollment application is still awaiting PBS approval.');
    }

    const signedIn = await transaction(db, async (tx) => {
      if (account.mustChangePassword) {
        await tx.prepare('UPDATE accounts SET must_change = 0 WHERE id = ?').run(account.id);
      }
      await startSession(tx, req, res, account.id, true);
      return publicAccount({ ...account, mustChangePassword: 0 });
    });

    await logUserActivity(db, req, signedIn, 'auth', 'Signed in with Google', '', '', `Google OAuth (${signedIn.staffRole || signedIn.role})`);
    res.redirect(302, '/');
  }));
}
