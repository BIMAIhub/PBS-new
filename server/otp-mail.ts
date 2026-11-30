import nodemailer from 'nodemailer';
import type { Database } from './database.js';
import { RequestError } from './http.js';
import { sendMicrosoftMail } from './microsoft.js';

/** A delivery callback can be replaced by an in-memory sink in authentication tests. */
export type OtpSender = (db: Database, recipient: string, code: string) => Promise<void>;

export const sendLoginCode: OtpSender = async (db, recipient, code) => {
  const subject = 'PBS sign-in verification code';
  const body = `Your PBS verification code is ${code}.\n\nIt expires in five minutes and can be used only once.\nIf you did not request this login, ignore this message. PBS staff will never ask you for this code.`;
  // Reuse a connected, consented Microsoft mailbox. OneDrive-only accounts may not send mail.
  const connections = await db.prepare(`SELECT m.admin_id AS id FROM microsoft_connections m
    JOIN accounts a ON a.id = m.admin_id AND a.role = 'admin'
    LEFT JOIN account_controls c ON c.account_id = a.id
    WHERE COALESCE(c.status, 'active') = 'active' ORDER BY m.connected_at DESC`).all();
  for (const connection of connections) {
    try {
      await sendMicrosoftMail(db, String(connection.id), recipient, subject, body);
      return;
    } catch (error) {
      // A known missing/disconnected mail connection could not have accepted this message.
      // Other errors can be delivery-ambiguous: do not send a duplicate through fallback.
      if (!(error instanceof RequestError) || error.status !== 409) {
        throw new RequestError(503, 'Verification email could not be confirmed. Contact PBS support.');
      }
    }
  }

  // Titan Mail fallback is only activated when its credentials are configured securely
  // in the server's environment. Never send these credentials to the browser.
  const username = process.env.PBS_OTP_TITAN_EMAIL || '';
  const password = process.env.PBS_OTP_TITAN_PASSWORD || '';
  if (!username || !password) throw new RequestError(503, 'PBS verification email is not configured. Contact PBS support.');
  const client = nodemailer.createTransport({
    host: 'smtpout.secureserver.net', port: 465, secure: true,
    auth: { user: username, pass: password },
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
  });
  try {
    const result = await client.sendMail({ from: username, to: recipient, subject, text: body });
    if (!result.accepted?.length || result.rejected?.length) throw new Error('Recipient not accepted');
  } catch {
    throw new RequestError(503, 'Verification email could not be delivered. Contact PBS support.');
  } finally {
    client.close();
  }
};
