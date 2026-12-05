import type {Database} from './database.js';
import {setting} from './academy-data.js';

export type MailProvider='microsoft'|'titan'|'gmail';
export type MailSender={id:string;email:string;name:string;provider:MailProvider};

async function providerOverrides(db:Database):Promise<Record<string,MailProvider>> {
  try {
    return JSON.parse(await setting(db,'mail_provider_overrides')||'{}') as Record<string,MailProvider>;
  } catch {
    return {};
  }
}

export async function connectedMailSenders(db:Database):Promise<MailSender[]> {
  const overrides = await providerOverrides(db);
  const rows = await db.prepare(`SELECT a.id, a.name,
    COALESCE(p.provider,'microsoft') AS prefProvider,
    s.email AS titanEmail,
    m.profile_email AS msEmail,
    m.profile_name AS msName,
    g.email AS gmailEmail
    FROM accounts a
    LEFT JOIN mail_sender_preferences p ON p.admin_id=a.id
    LEFT JOIN smtp_mail_connections s ON s.admin_id=a.id
    LEFT JOIN microsoft_mail_connections m ON m.admin_id=a.id
    LEFT JOIN gmail_mail_connections g ON g.admin_id=a.id
    WHERE a.role='admin'
      AND NOT EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.account_id=a.id)`).all();

  const senders: MailSender[] = [];
  for (const row of rows) {
    const id = String(row.id);
    const activeProvider = (overrides[id] || String(row.prefProvider || 'microsoft')) as MailProvider;
    if (activeProvider === 'gmail' && row.gmailEmail) {
      senders.push({ id, email: String(row.gmailEmail), name: String(row.name), provider: 'gmail' });
    } else if (activeProvider === 'titan' && row.titanEmail) {
      senders.push({ id, email: String(row.titanEmail), name: String(row.name), provider: 'titan' });
    } else if (activeProvider === 'microsoft' && row.msEmail) {
      senders.push({ id, email: String(row.msEmail), name: String(row.msName || row.name), provider: 'microsoft' });
    }
  }
  return senders;
}

export async function connectedMailSender(db:Database,id:string) {
  return (await connectedMailSenders(db)).find(sender=>sender.id===id);
}

export async function manualMailSender(db:Database,preferred='') {
  const options=JSON.parse(await setting(db,'mail_automation')||'{}') as {senderId?:string};
  const connections=await connectedMailSenders(db);
  // An explicitly selected, disconnected company mailbox must never silently fall back.
  if(options.senderId)return connections.some(s=>s.id===options.senderId)?options.senderId:'';
  if(preferred&&connections.some(s=>s.id===preferred))return preferred;
  return connections.length>=1?connections[0].id:'';
}
