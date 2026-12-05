import type {Database} from './database.js';
import {setting} from './academy-data.js';

export type MailProvider='microsoft'|'titan'|'gmail';
export type MailSender={id:string;email:string;name:string;provider:MailProvider};

export async function connectedMailSenders(db:Database):Promise<MailSender[]> {
  return await db.prepare(`SELECT a.id,
    CASE
      WHEN COALESCE(o.provider, p.provider, 'microsoft')='gmail' THEN g.email
      WHEN COALESCE(o.provider, p.provider, 'microsoft')='titan' THEN s.email
      ELSE m.profile_email
    END AS email,
    CASE
      WHEN COALESCE(o.provider, p.provider, 'microsoft') IN ('titan','gmail') THEN a.name
      ELSE m.profile_name
    END AS name,
    COALESCE(o.provider, p.provider, 'microsoft') AS provider
    FROM accounts a
    LEFT JOIN mail_sender_preferences p ON p.admin_id=a.id
    LEFT JOIN mail_provider_overrides o ON o.admin_id=a.id
    LEFT JOIN smtp_mail_connections s ON s.admin_id=a.id
    LEFT JOIN gmail_mail_connections g ON g.admin_id=a.id
    LEFT JOIN microsoft_mail_connections m ON m.admin_id=a.id
    WHERE a.role='admin'
      AND NOT EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.account_id = a.id)
      AND (
        (COALESCE(o.provider, p.provider, 'microsoft')='gmail' AND g.admin_id IS NOT NULL)
        OR (COALESCE(o.provider, p.provider, 'microsoft')='titan' AND s.admin_id IS NOT NULL)
        OR (COALESCE(o.provider, p.provider, 'microsoft')='microsoft' AND m.admin_id IS NOT NULL)
      )`).all() as MailSender[];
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
  return connections.length===1?connections[0].id:'';
}
