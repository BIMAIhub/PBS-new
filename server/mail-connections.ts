import type {Express} from 'express';
import {requireAccount} from './auth.js';
import {audit,saveSetting,setting} from './academy-data.js';
import {makeId,now,transaction,type Database,type WritableDatabase} from './database.js';
import {badRequest,conflict,emailAddress,limitAttempts,route} from './http.js';
import {verifyPassword} from './passwords.js';
import {seal} from './microsoft.js';
import {connectedMailSender,manualMailSender,type MailProvider} from './mail-senders.js';
import {gmailCredentials,smtpCredentials,verifyGmail,verifyTitan,type SmtpFactory} from './mail-transport.js';

async function revision(db:Database,adminId:string) {
  const ov=await db.prepare('SELECT revision FROM mail_provider_overrides WHERE admin_id=?').get(adminId);
  if(ov?.revision)return String(ov.revision);
  return String((await db.prepare('SELECT revision FROM mail_sender_preferences WHERE admin_id=?').get(adminId))?.revision||'');
}
async function checkRevision(db:Database,adminId:string,expected:unknown) {if(typeof expected!=='string'||await revision(db,adminId)!==expected)throw conflict('The mailing connection changed. Refresh its settings and try again.');}
async function activate(db:Database,adminId:string,provider:MailProvider) {
  const nextRev=makeId();
  await db.prepare('INSERT INTO mail_provider_overrides VALUES (?,?,?) ON CONFLICT(admin_id) DO UPDATE SET provider=excluded.provider,revision=excluded.revision').run(adminId,provider,nextRev);
  if(provider==='microsoft'||provider==='titan'){
    await db.prepare('INSERT INTO mail_sender_preferences VALUES (?,?,?) ON CONFLICT(admin_id) DO UPDATE SET provider=excluded.provider,revision=excluded.revision').run(adminId,provider,nextRev);
  }
  const automation=JSON.parse(await setting(db,'mail_automation')||'{}');
  await saveSetting(db,'mail_automation',JSON.stringify({...automation,senderId:adminId}));
}
export function mountMailConnections(app:Express,db:WritableDatabase,hosted:boolean,factory?:SmtpFactory) {
  app.get('/api/admin/integrations/mail',route(async(req,res)=>{
    const admin=await requireAccount(db,req,'admin');
    const smtp=await db.prepare('SELECT email,connected_at AS connectedAt FROM smtp_mail_connections WHERE admin_id=?').get(admin.id);
    const gmail=await db.prepare('SELECT email,connected_at AS connectedAt FROM gmail_mail_connections WHERE admin_id=?').get(admin.id);
    const microsoft=await db.prepare('SELECT profile_email AS email,profile_name AS name FROM microsoft_mail_connections WHERE admin_id=?').get(admin.id);
    const override=await db.prepare('SELECT provider,revision FROM mail_provider_overrides WHERE admin_id=?').get(admin.id);
    const preference=await db.prepare('SELECT provider,revision FROM mail_sender_preferences WHERE admin_id=?').get(admin.id);
    const senderId=await manualMailSender(db,admin.id),companySender=senderId?await connectedMailSender(db,senderId):null;
    res.json({provider:override?.provider||preference?.provider||'microsoft',revision:override?.revision||preference?.revision||'',
      smtp:smtp?{...smtp,passwordSaved:true}:null,gmail:gmail?{...gmail,passwordSaved:true}:null,microsoft:microsoft||null,companySender,
      encryptionReady:/^[a-f0-9]{64}$/i.test(process.env.PBS_INTEGRATION_KEY||''),host:'smtpout.secureserver.net',port:465,secure:true});
  }));
  app.put('/api/admin/integrations/mail/titan',limitAttempts(6,hosted?db:undefined),route(async(req,res)=>{
    const admin=await requireAccount(db,req,'admin');
    if(!await verifyPassword(String(req.body?.current||''),admin.passwordHash))throw badRequest('The current PBS administrator password is incorrect.');
    await checkRevision(db,admin.id,req.body?.revision);
    const email=emailAddress(req.body?.email);if(!/^[a-z0-9][a-z0-9._%+-]*@(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i.test(email))throw badRequest('Enter the full company mailbox email address.');
    let password=typeof req.body?.password==='string'?req.body.password:'';
    if(!password){const prior=await smtpCredentials(db,admin.id);if(prior.email!==email)throw badRequest('Enter the mailbox password when changing the email address.');password=prior.password;}
    if(password.length>1000||password.includes('\0'))throw badRequest('Enter a valid mailbox password.');
    const encrypted=seal(password);
    // Authentication only: never send a test or process the queue when saving credentials.
    await verifyTitan({email,password},factory);
    await transaction(db,async tx=>{
      await checkRevision(tx,admin.id,req.body.revision);
      await tx.prepare('INSERT INTO smtp_mail_connections VALUES (?,?,?,?) ON CONFLICT(admin_id) DO UPDATE SET email=excluded.email,password_sealed=excluded.password_sealed,connected_at=excluded.connected_at').run(admin.id,email,encrypted,now());
      await activate(tx,admin.id,'titan');await audit(tx,admin.id,'Titan mailing account connected','','SMTP credentials verified; selected for PBS mail.');
    });res.status(204).end();
  }));
  app.put('/api/admin/integrations/mail/gmail',limitAttempts(6,hosted?db:undefined),route(async(req,res)=>{
    const admin=await requireAccount(db,req,'admin');
    if(!await verifyPassword(String(req.body?.current||''),admin.passwordHash))throw badRequest('The current PBS administrator password is incorrect.');
    await checkRevision(db,admin.id,req.body?.revision);
    const email=emailAddress(req.body?.email);
    let password=typeof req.body?.password==='string'?req.body.password.replace(/\s+/g,''):'';
    if(!password){const prior=await gmailCredentials(db,admin.id);if(prior.email!==email)throw badRequest('Enter the Gmail App Password when changing the email address.');password=prior.password;}
    if(password.length>1000||password.includes('\0'))throw badRequest('Enter a valid Gmail App Password.');
    const encrypted=seal(password);
    await verifyGmail({email,password},factory);
    await transaction(db,async tx=>{
      await checkRevision(tx,admin.id,req.body.revision);
      await tx.prepare('INSERT INTO gmail_mail_connections VALUES (?,?,?,?) ON CONFLICT(admin_id) DO UPDATE SET email=excluded.email,password_sealed=excluded.password_sealed,connected_at=excluded.connected_at').run(admin.id,email,encrypted,now());
      await activate(tx,admin.id,'gmail');await audit(tx,admin.id,'Gmail mailing account connected','',`${email} verified via Gmail SMTP; selected for PBS mail.`);
    });res.status(204).end();
  }));
  app.post('/api/admin/integrations/mail/provider',limitAttempts(6,hosted?db:undefined),route(async(req,res)=>{
    const admin=await requireAccount(db,req,'admin');
    if(!await verifyPassword(String(req.body?.current||''),admin.passwordHash))throw badRequest('The current PBS administrator password is incorrect.');
    const provider=req.body?.provider;if(provider!=='microsoft'&&provider!=='titan'&&provider!=='gmail')throw badRequest('Choose Titan SMTP, Google Gmail, or Microsoft 365.');
    await checkRevision(db,admin.id,req.body?.revision);
    if(provider==='titan')await verifyTitan(await smtpCredentials(db,admin.id),factory);
    else if(provider==='gmail')await verifyGmail(await gmailCredentials(db,admin.id),factory);
    else if(!await db.prepare('SELECT 1 FROM microsoft_mail_connections WHERE admin_id=?').get(admin.id))throw conflict('Connect a Microsoft 365 mailbox before selecting it.');
    await transaction(db,async tx=>{await checkRevision(tx,admin.id,req.body.revision);await activate(tx,admin.id,provider);await audit(tx,admin.id,'PBS mailing provider selected','',provider==='gmail'?'Google Gmail SMTP':provider==='titan'?'Titan SMTP':'Microsoft 365');});res.status(204).end();
  }));
  app.delete('/api/admin/integrations/mail/titan',limitAttempts(6,hosted?db:undefined),route(async(req,res)=>{
    const admin=await requireAccount(db,req,'admin');
    if(!await verifyPassword(String(req.body?.current||''),admin.passwordHash))throw badRequest('The current PBS administrator password is incorrect.');
    await transaction(db,async tx=>{
      await checkRevision(tx,admin.id,req.body?.revision);
      const nextRev=makeId();
      const prior=await tx.prepare('SELECT provider FROM mail_provider_overrides WHERE admin_id=?').get(admin.id);
      await tx.prepare('DELETE FROM smtp_mail_connections WHERE admin_id=?').run(admin.id);
      await tx.prepare('INSERT INTO mail_provider_overrides VALUES (?,?,?) ON CONFLICT(admin_id) DO UPDATE SET revision=excluded.revision').run(admin.id,String(prior?.provider||'titan'),nextRev);
      await audit(tx,admin.id,'Titan mailing account disconnected','','Saved SMTP credentials removed. No messages sent.');
    });res.status(204).end();
  }));
  app.delete('/api/admin/integrations/mail/gmail',limitAttempts(6,hosted?db:undefined),route(async(req,res)=>{
    const admin=await requireAccount(db,req,'admin');
    if(!await verifyPassword(String(req.body?.current||''),admin.passwordHash))throw badRequest('The current PBS administrator password is incorrect.');
    await transaction(db,async tx=>{
      await checkRevision(tx,admin.id,req.body?.revision);
      const nextRev=makeId();
      const prior=await tx.prepare('SELECT provider FROM mail_provider_overrides WHERE admin_id=?').get(admin.id);
      await tx.prepare('DELETE FROM gmail_mail_connections WHERE admin_id=?').run(admin.id);
      await tx.prepare('INSERT INTO mail_provider_overrides VALUES (?,?,?) ON CONFLICT(admin_id) DO UPDATE SET revision=excluded.revision').run(admin.id,String(prior?.provider||'gmail'),nextRev);
      await audit(tx,admin.id,'Gmail mailing account disconnected','','Saved Gmail credentials removed. No messages sent.');
    });res.status(204).end();
  }));
}
