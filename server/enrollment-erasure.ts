import {createHash} from 'node:crypto';
import type {Express} from 'express';
import {requireAccount} from './auth.js';
import {audit} from './academy-data.js';
import {type Database,type WritableDatabase,transaction} from './database.js';
import {badRequest,conflict,notFound,route} from './http.js';
import {verifyPassword} from './passwords.js';
import {releaseExpiredMailLocks} from './mail-history.js';
import {forgetStudentCertificateFiles} from './certificate-documents.js';
import {queueStudentStorageCleanup,cleanupStudentStorage} from './student-storage-cleanup.js';
import {mountExpenses} from './expenses.js';
import type {graph} from './microsoft.js';

function enrollmentIds(input:unknown){
  if(!Array.isArray(input)||!input.length||input.length>25||input.some(id=>typeof id!=='string'||!id||id.length>80))throw badRequest('Select between 1 and 25 enrollments.');
  const ids=[...new Set(input as string[])].sort();if(ids.length!==input.length)throw badRequest('Choose each enrollment only once.');return ids;
}

async function safeCount(db:Database,sql:string,params:unknown[]){
  try{return Number((await db.prepare(sql).get(...params))?.n||0);}catch{return 0;}
}

async function safeRun(db:Database,sql:string,params:unknown[]){
  try{await db.prepare(sql).run(...params);}catch{}
}

async function courseScopedCounts(db:Database,pairs:{studentId:string;courseId:string}[]){
  let tickets=0,instructorMessages=0,completions=0,assignments=0,quizzes=0,liveAttendance=0,certificates=0,feedback=0,posts=0,assignmentFiles=0;
  for(const {studentId,courseId} of pairs){
    tickets+=await safeCount(db,'SELECT COUNT(*) AS n FROM support_tickets WHERE student_id=? AND course_id=?',[studentId,courseId]);
    instructorMessages+=await safeCount(db,'SELECT COUNT(*) AS n FROM instructor_messages WHERE student_id=? AND course_id=?',[studentId,courseId]);
    completions+=await safeCount(db,'SELECT COUNT(*) AS n FROM completions WHERE account_id=? AND lesson_id IN (SELECT l.id FROM lessons l JOIN modules m ON m.id=l.module_id WHERE m.course_id=?)',[studentId,courseId]);
    assignments+=await safeCount(db,'SELECT COUNT(*) AS n FROM task_submissions WHERE account_id=? AND task_id IN (SELECT id FROM learning_tasks WHERE course_id=?)',[studentId,courseId])
      +await safeCount(db,'SELECT COUNT(*) AS n FROM assignments WHERE account_id=? AND course_id=?',[studentId,courseId]);
    quizzes+=await safeCount(db,'SELECT COUNT(*) AS n FROM quiz_attempts WHERE account_id=? AND quiz_id IN (SELECT id FROM learning_quizzes WHERE course_id=?)',[studentId,courseId])
      +await safeCount(db,'SELECT COUNT(*) AS n FROM assessment_results WHERE account_id=? AND course_id=?',[studentId,courseId]);
    liveAttendance+=await safeCount(db,'SELECT COUNT(*) AS n FROM live_attendance WHERE account_id=? AND class_id IN (SELECT id FROM live_classes WHERE course_id=?)',[studentId,courseId]);
    certificates+=await safeCount(db,'SELECT COUNT(*) AS n FROM certificates WHERE account_id=? AND course_id=?',[studentId,courseId]);
    feedback+=await safeCount(db,'SELECT COUNT(*) AS n FROM course_feedback WHERE account_id=? AND course_id=?',[studentId,courseId]);
    posts+=await safeCount(db,'SELECT COUNT(*) AS n FROM course_posts WHERE account_id=? AND course_id=?',[studentId,courseId]);
    assignmentFiles+=await safeCount(db,'SELECT COUNT(*) AS n FROM assignment_drive_files WHERE account_id=? AND course_id=?',[studentId,courseId]);
  }
  return {tickets,instructorMessages,completions,assignments,quizzes,liveAttendance,certificates,feedback,posts,assignmentFiles};
}

async function purgeCourseRecords(db:Database,pairs:{studentId:string;courseId:string}[]){
  for(const {studentId,courseId} of pairs){
    // Queue OneDrive cleanup for student's private uploads & assignment files in this course
    const uploads=await db.prepare('SELECT * FROM drive_uploads WHERE account_id=? AND course_id=?').all(studentId,courseId);
    const assignmentFiles=await db.prepare('SELECT f.*,u.admin_id FROM assignment_drive_files f JOIN drive_uploads u ON u.id=f.upload_id WHERE f.account_id=? AND f.course_id=?').all(studentId,courseId);
    const privateCertificates=await db.prepare(`SELECT f.* FROM academy_files f JOIN legacy_training h ON h.file_id=f.id WHERE h.account_id=? AND h.course_id=? AND f.kind='certificate' AND NOT EXISTS(SELECT 1 FROM learning_resources r WHERE r.file_id=f.id)`).all(studentId,courseId);
    for(const upload of uploads){
      if(upload.upload_url&&!upload.attached_id)await queueStudentStorageCleanup(db,{adminId:String(upload.admin_id),operation:'upload',uploadUrl:String(upload.upload_url)});
      if(upload.item_id)await queueStudentStorageCleanup(db,{adminId:String(upload.admin_id),operation:'item',driveId:String(upload.drive_id),itemId:String(upload.item_id)});
    }
    for(const file of [...assignmentFiles,...privateCertificates]){
      if(file.item_id)await queueStudentStorageCleanup(db,{adminId:String(file.admin_id),operation:'item',driveId:String(file.drive_id),itemId:String(file.item_id)});
    }

    // Delete support issues / tickets & replies for this course
    await safeRun(db,'DELETE FROM support_ticket_messages WHERE ticket_id IN (SELECT id FROM support_tickets WHERE student_id=? AND course_id=?)',[studentId,courseId]);
    await safeRun(db,'DELETE FROM support_tickets WHERE student_id=? AND course_id=?',[studentId,courseId]);

    // Delete instructor Q&A messages, course discussions, and course feedback
    await safeRun(db,'DELETE FROM instructor_messages WHERE student_id=? AND course_id=?',[studentId,courseId]);
    await db.prepare('DELETE FROM course_posts WHERE account_id=? AND course_id=?').run(studentId,courseId);
    await db.prepare('DELETE FROM course_feedback WHERE account_id=? AND course_id=?').run(studentId,courseId);

    // Delete video progress, watch sessions & completions for lessons in this course
    const lessonSubquery='SELECT l.id FROM lessons l JOIN modules m ON m.id=l.module_id WHERE m.course_id=?';
    for(const table of ['completions','lesson_progress','lesson_watch_totals','lesson_watch_sessions']){
      await db.prepare(`DELETE FROM ${table} WHERE account_id=? AND lesson_id IN (${lessonSubquery})`).run(studentId,courseId);
    }

    // Delete live session attendance for this course
    await db.prepare('DELETE FROM live_attendance WHERE account_id=? AND class_id IN (SELECT id FROM live_classes WHERE course_id=?)').run(studentId,courseId);

    // Delete assignment files, drive uploads, task submissions & capstone assignments
    await db.prepare('DELETE FROM assignment_drive_files WHERE account_id=? AND course_id=?').run(studentId,courseId);
    await db.prepare('DELETE FROM drive_uploads WHERE account_id=? AND course_id=?').run(studentId,courseId);
    await db.prepare('DELETE FROM task_submissions WHERE account_id=? AND task_id IN (SELECT id FROM learning_tasks WHERE course_id=?)').run(studentId,courseId);
    await db.prepare('DELETE FROM assignments WHERE account_id=? AND course_id=?').run(studentId,courseId);

    // Delete quizzes & final assessments for this course
    await db.prepare('DELETE FROM quiz_attempts WHERE account_id=? AND quiz_id IN (SELECT id FROM learning_quizzes WHERE course_id=?)').run(studentId,courseId);
    await db.prepare('DELETE FROM assessment_results WHERE account_id=? AND course_id=?').run(studentId,courseId);

    // Delete course-specific certificates & deliveries
    await db.prepare('DELETE FROM certificate_mail_deliveries WHERE certificate_id IN (SELECT id FROM certificates WHERE account_id=? AND course_id=?)').run(studentId,courseId);
    await db.prepare('DELETE FROM alumni_welcomes WHERE certificate_id IN (SELECT id FROM certificates WHERE account_id=? AND course_id=?)').run(studentId,courseId);
    await db.prepare('DELETE FROM legacy_training WHERE account_id=? AND course_id=?').run(studentId,courseId);
    for(const file of privateCertificates)await db.prepare('DELETE FROM academy_files WHERE id=?').run(file.id);
    await db.prepare('DELETE FROM certificates WHERE account_id=? AND course_id=?').run(studentId,courseId);

    // Delete course-scoped activity logs
    await safeRun(db,'DELETE FROM activity_logs WHERE actor_id=? AND course_id=?',[studentId,courseId]);
  }
}

async function removalSnapshot(db:Database,ids:string[],purgeCourseData=false){
  await releaseExpiredMailLocks(db);const slots=ids.map(()=>'?').join(',');
  const enrollments=await db.prepare(`SELECT e.*,a.name,a.email,c.title AS courseTitle FROM enrollments e JOIN accounts a ON a.id=e.account_id JOIN courses c ON c.id=e.course_id WHERE e.id IN (${slots}) ORDER BY e.id`).all(...ids);
  if(enrollments.length!==ids.length)throw notFound('An enrollment was removed. Refresh the ledger and select the current records.');
  const linked:Record<string,Record<string,any>[]>={};
  for(const table of ['receipts','enrollment_details','enrollment_prices','enrollment_batches','enrollment_controls','course_access_grants','payment_reminders','referrals'])linked[table]=await db.prepare(`SELECT * FROM ${table} WHERE enrollment_id IN (${slots}) ORDER BY enrollment_id`).all(...ids);
  linked.receipt_balances=await db.prepare(`SELECT b.* FROM receipt_balances b JOIN receipts r ON r.id=b.receipt_id WHERE r.enrollment_id IN (${slots}) ORDER BY r.id`).all(...ids);
  const mail=[];for(const id of ids)mail.push(...await db.prepare('SELECT id,event_key,status FROM mail_outbox WHERE instr(event_key,?)=1 ORDER BY id').all(`welcome:${id}:`));
  const wallet=await db.prepare(`SELECT id,account_id,amount,kind,note,referral_id FROM referral_wallet WHERE (kind='course_payment' AND note IN (${slots})) OR referral_id IN(SELECT id FROM referrals WHERE enrollment_id IN (${slots})) ORDER BY id`).all(...ids,...ids);
  const activeDirect=await db.prepare(`SELECT d.id,d.status FROM access_deliveries d WHERE d.account_id IN(SELECT account_id FROM enrollments WHERE id IN (${slots})) AND d.status='pending' AND d.created_at>? ORDER BY d.id`).all(...ids,new Date(Date.now()-120000).toISOString());
  const storages=await db.prepare(`SELECT s.* FROM course_storage s WHERE s.course_id IN(SELECT course_id FROM enrollments WHERE id IN (${slots})) ORDER BY s.course_id`).all(...ids);
  const recent=(r:Record<string,any>,key:string)=>Date.parse(String(r[key]||''))>Date.now()-120000;
  const blocked=wallet.length||linked.receipts.some(r=>r.method==='PBS wallet')?'A selected enrollment has wallet payments or credited referral rewards. Reconcile those wallet entries before removal.':
    mail.some(m=>m.status==='sending')||activeDirect.length||linked.payment_reminders.some(r=>r.status==='pending'&&recent(r,'sent_at'))?'An enrollment-related email is currently sending. Wait for its result before removal.':
    linked.course_access_grants.some(r=>r.status==='granting'&&recent(r,'updated_at'))?'OneDrive access is currently being granted. Wait for it to finish before removal.':'';
  const pairs=enrollments.map(e=>({studentId:String(e.account_id),courseId:String(e.course_id)}));
  const courseData=await courseScopedCounts(db,pairs);
  const summary={enrollments:enrollments.map(e=>({id:String(e.id),studentId:String(e.account_id),courseId:String(e.course_id),name:String(e.name),email:String(e.email),courseTitle:String(e.courseTitle),status:String(e.status),total:Number(e.total),paid:linked.receipts.filter(r=>r.enrollment_id===e.id).reduce((n,r)=>n+Number(r.amount),0)})),receipts:linked.receipts.length,paid:linked.receipts.reduce((n,r)=>n+Number(r.amount),0),reminders:linked.payment_reminders.length,courseGrants:linked.course_access_grants.filter(r=>r.status==='granted').length,courseData,blocked};
  const hashPayload=purgeCourseData?{enrollments,linked,mail,wallet,activeDirect,storages,courseData,purgeCourseData:true}:{enrollments,linked,mail,wallet,activeDirect,storages};
  return {ids,enrollments,pairs,linked,mail,storages,courseData,preview:{...summary,reviewToken:createHash('sha256').update(JSON.stringify(hashPayload)).digest('hex')}};
}

export function mountEnrollmentErasure(app:Express,db:WritableDatabase,options:{defer?:(task:Promise<unknown>)=>void;request?:typeof graph}={}){
  mountExpenses(app,db);
  app.post('/api/admin/enrollments/removal-preview',route(async(req,res)=>{
    await requireAccount(db,req,'admin');
    const purgeCourseData=req.body?.purgeCourseData===true;
    res.json((await removalSnapshot(db,enrollmentIds(req.body?.ids),purgeCourseData)).preview);
  }));
  app.delete('/api/admin/enrollments',route(async(req,res)=>{
    const admin=await requireAccount(db,req,'admin');if(!await verifyPassword(String(req.body?.current||''),admin.passwordHash))throw badRequest('The current admin password is incorrect.');
    const purgeCourseData=req.body?.purgeCourseData===true;
    const confirmation=String(req.body?.confirmation||'').trim();
    const validConfirmation=confirmation==='REMOVE ENROLLMENTS'||(purgeCourseData&&confirmation==='DELETE COURSE');
    if(!validConfirmation)throw badRequest(purgeCourseData?'Type DELETE COURSE or REMOVE ENROLLMENTS to confirm permanent removal.':'Type REMOVE ENROLLMENTS to confirm permanent removal.');
    const ids=enrollmentIds(req.body?.ids),slots=ids.map(()=>'?').join(',');
    const studentIdsToForget:string[]=[];
    const removed=await transaction(db,async tx=>{
      const latest=await requireAccount(tx,req,'admin');if(latest.passwordHash!==admin.passwordHash)throw conflict('Your sign-in changed. Sign in again.');
      const snapshot=await removalSnapshot(tx,ids,purgeCourseData),{preview,linked}=snapshot;
      if(preview.reviewToken!==req.body?.reviewToken)throw conflict('Enrollment or payment records changed. Refresh the review before removing them.');if(preview.blocked)throw conflict(preview.blocked);
      for(const grant of linked.course_access_grants){const e=snapshot.enrollments.find(e=>e.id===grant.enrollment_id),storage=snapshot.storages.find(s=>s.course_id===e?.course_id);if(!storage)continue;let permissions:unknown=[];try{permissions=JSON.parse(String(grant.permission_ids||'[]'));}catch{}if(Array.isArray(permissions))for(const permission of permissions)if(typeof permission==='string'&&permission)await queueStudentStorageCleanup(tx,{adminId:String(storage.admin_id),operation:'permission',driveId:String(storage.drive_id),itemId:String(storage.item_id),permissionId:permission});}
      for(const mail of snapshot.mail){await tx.prepare('DELETE FROM mail_delivery_locks WHERE outbox_id=?').run(mail.id);await tx.prepare('DELETE FROM mail_outbox WHERE id=?').run(mail.id);}
      for(const reminder of linked.payment_reminders){const e=snapshot.enrollments.find(e=>e.id===reminder.enrollment_id);await tx.prepare("DELETE FROM messages WHERE account_id=? AND sender='admin' AND subject='Course fee reminder' AND body=? AND sent_at=?").run(e!.account_id,reminder.body,reminder.sent_at);}
      for(const receipt of linked.receipts)await tx.prepare('DELETE FROM notifications WHERE id=?').run(`receipt:${receipt.id}`);
      for(const id of ids)await tx.prepare('DELETE FROM notifications WHERE instr(id,?)=1 OR instr(id,?)=1 OR instr(id,?)=1 OR id=?').run(`payment:${id}:`,`application:${id}:`,`decision:${id}:`, `credential-ready:${id}`);
      await tx.prepare(`DELETE FROM academy_events WHERE target_id IN (${slots}) OR target_id IN(SELECT id FROM receipts WHERE enrollment_id IN (${slots}))`).run(...ids,...ids);
      await tx.prepare(`DELETE FROM receipt_balances WHERE receipt_id IN(SELECT id FROM receipts WHERE enrollment_id IN (${slots}))`).run(...ids);
      for(const table of ['receipts','payment_reminders','enrollment_details','enrollment_prices','enrollment_batches','enrollment_controls','course_access_grants','referrals'])await tx.prepare(`DELETE FROM ${table} WHERE enrollment_id IN (${slots})`).run(...ids);
      await tx.prepare(`DELETE FROM enrollments WHERE id IN (${slots})`).run(...ids);
      if(purgeCourseData){
        await purgeCourseRecords(tx,snapshot.pairs);
        for(const p of snapshot.pairs)studentIdsToForget.push(p.studentId);
      }
      await audit(tx,admin.id,purgeCourseData?'Assigned course, payments & course issues removed':'Enrollments and payment history removed','',purgeCourseData?`${ids.length} assigned courses, ${preview.receipts} receipts, ${snapshot.courseData.tickets} support issues, ${snapshot.courseData.certificates} certificates and all course access removed. Student login retained.`:`${ids.length} enrollments and ${preview.receipts} receipts removed. Student accounts and learning records retained.`);
      return {enrollments:ids.length,receipts:preview.receipts,paid:preview.paid};
    });
    for(const sid of studentIdsToForget)forgetStudentCertificateFiles(sid);
    const work=cleanupStudentStorage(db,options.request).catch(()=>undefined);if(options.defer)options.defer(work);else await work;
    res.json({removed,purgedCourseData:purgeCourseData,permissionCleanupPending:Number((await db.prepare('SELECT COUNT(*) AS n FROM student_storage_cleanup').get())?.n||0)});
  }));
}
