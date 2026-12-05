import { type WritableDatabase, makeId, now, transaction } from './database.js';
import { hashPassword, temporaryPassword } from './passwords.js';

export const DEFAULT_ADMIN_ACCOUNTS: { email: string; name: string }[] = [
  { email: 'pravinsyadavpsy99@gmail.com', name: 'Pravin Yadav (PBS Admin)' },
  { email: 'info@pragmaticbim.com', name: 'Pragmatic BIM Solution Admin' },
];

export async function ensureDefaultAdministrators(db: WritableDatabase) {
  const extraRaw = (process.env.PBS_DEFAULT_ADMIN_EMAILS || '').trim();
  const extra = extraRaw
    ? extraRaw
        .split(/[\s,;]+/)
        .map((v) => v.trim().toLowerCase())
        .filter((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
        .map((email) => ({ email, name: 'PBS Administrator' }))
    : [];

  const list = [...DEFAULT_ADMIN_ACCOUNTS, ...extra];
  const seen = new Set<string>();

  for (const item of list) {
    const email = item.email.toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);

    const existing = await db.prepare('SELECT id, role FROM accounts WHERE email = ? COLLATE NOCASE').get(email);
    if (existing) continue;

    // Provision missing default admin with a strong random password hash;
    // they can sign in immediately via Email OTP or have a password reset from Staff & Roles.
    const id = makeId();
    const hash = await hashPassword(temporaryPassword());
    await transaction(db, async (tx) => {
      if (await tx.prepare('SELECT 1 FROM accounts WHERE email = ? COLLATE NOCASE').get(email)) return;
      await tx
        .prepare(`INSERT INTO accounts (id, role, name, email, phone, roll_number, password_hash, must_change, created_at)
          VALUES (?, 'admin', ?, ?, '', ?, ?, 0, ?)`)
        .run(id, item.name, email, `ADMIN-${id.slice(0, 12).toUpperCase()}`, hash, now());
    });
  }
}
