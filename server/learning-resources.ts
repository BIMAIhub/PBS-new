import type { Express } from 'express';
import { requireAccount } from './auth.js';
import { type Database, type WritableDatabase, makeId, now, transaction } from './database.js';
import { audit } from './academy-data.js';
import { hasCourseAccess } from './records.js';
import { lessonAccess, moduleAccess } from './learning-access.js';
import { badRequest, conflict, field, notFound, route } from './http.js';
import { httpsLink } from './inputs.js';
import { fileDownloadLocation } from './learning-files.js';
import { graphContentLocation } from './microsoft.js';
import { recordActivity, requestLocation } from './activity.js';
import type { Account } from '../src/live/types.js';
import type { LearningResource } from '../src/live/education-types.js';

const MAX_PROXY_BYTES = 4 * 1024 * 1024;
const MIME_EXTENSIONS: Record<string, string> = {
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.ms-powerpoint': '.ppt',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'text/csv': '.csv',
  'text/plain': '.txt',
};

function isOneDriveHost(host: string) {
  return host === '1drv.ms' || host.endsWith('.1drv.ms') || host === 'onedrive.live.com' || host.endsWith('.onedrive.live.com') || host.endsWith('.sharepoint.com') || host === 'sharepoint.com';
}

function shareTokenFor(url: string) {
  return `u!${Buffer.from(url, 'utf8').toString('base64url')}`;
}

function rewriteCloudDownloadUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('.sharepoint.com') || host === 'sharepoint.com') {
      parsed.searchParams.set('download', '1');
      return parsed.toString();
    }
    if (host === 'onedrive.live.com' || host.endsWith('.onedrive.live.com')) {
      if (/^\/(?:redir|view\.aspx|edit\.aspx|embed)$/i.test(parsed.pathname)) {
        parsed.pathname = '/download';
      } else {
        parsed.searchParams.set('download', '1');
      }
      return parsed.toString();
    }
    if (host === 'drive.google.com') {
      const match = parsed.pathname.match(/\/file\/d\/([^/]+)/);
      const fileId = match?.[1] || parsed.searchParams.get('id');
      if (fileId) return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
    }
    if (host === 'docs.google.com') {
      const doc = parsed.pathname.match(/\/(document|spreadsheets|presentation)\/d\/([^/]+)/);
      if (doc) {
        const format = doc[1] === 'spreadsheets' ? 'xlsx' : doc[1] === 'presentation' ? 'pptx' : 'pdf';
        return `https://docs.google.com/${doc[1]}/d/${encodeURIComponent(doc[2])}/export?format=${format}`;
      }
    }
  } catch { /* keep original URL */ }
  return rawUrl;
}

async function resolveDirectDownloadUrl(db: Database, courseId: string, rawUrl: string): Promise<string> {
  let host = '';
  try { host = new URL(rawUrl).hostname.toLowerCase(); } catch { return rawUrl; }
  if (!isOneDriveHost(host)) return rewriteCloudDownloadUrl(rawUrl);

  const sharePath = `/shares/${shareTokenFor(rawUrl)}/driveItem/content`;
  const adminIds: string[] = [];
  const mapped = await db.prepare('SELECT admin_id FROM course_storage WHERE course_id=?').get(courseId);
  if (mapped?.admin_id) adminIds.push(String(mapped.admin_id));
  const connected = await db.prepare('SELECT admin_id FROM microsoft_connections ORDER BY connected_at DESC LIMIT 3').all();
  for (const row of connected) {
    const id = String(row.admin_id);
    if (!adminIds.includes(id)) adminIds.push(id);
  }
  for (const adminId of adminIds) {
    try {
      const direct = await graphContentLocation(db, adminId, sharePath);
      if (direct) return direct;
    } catch { /* try next admin or public fallback */ }
  }

  try {
    const apiRes = await fetch(`https://api.onedrive.com/v1.0/shares/${shareTokenFor(rawUrl)}/root/content`, {
      method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000),
    });
    const loc = apiRes.headers.get('location');
    await apiRes.body?.cancel();
    if (loc && loc.startsWith('https://')) return loc;
  } catch { /* try redirect expansion */ }

  if (host === '1drv.ms' || host.endsWith('.1drv.ms')) {
    try {
      const shortRes = await fetch(rawUrl, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000) });
      const loc = shortRes.headers.get('location');
      await shortRes.body?.cancel();
      if (loc && loc.startsWith('https://')) return rewriteCloudDownloadUrl(loc);
    } catch { /* fallback to original */ }
  }

  return rewriteCloudDownloadUrl(rawUrl);
}

function filenameFromHeaders(disposition: string | null, fallbackName: string, contentType: string): string {
  let name = '';
  if (disposition) {
    const utf8 = disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
    if (utf8) {
      try { name = decodeURIComponent(utf8[1].trim()); } catch { /* ignore */ }
    }
    if (!name) {
      const basic = disposition.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i);
      if (basic) name = (basic[1] || basic[2] || '').trim();
    }
  }
  if (!name) name = fallbackName || 'practice-file';
  name = name.replace(/[\r\n"/\\:*?<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'practice-file';
  if (!/\.[a-z0-9]{1,8}$/i.test(name)) {
    const ext = MIME_EXTENSIONS[contentType.split(';')[0].trim().toLowerCase()];
    if (ext) name += ext;
  }
  return name.slice(0, 160);
}

function attachmentHeader(filename: string) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'download';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export async function educationScope(db: Database, body: Record<string, unknown>) {
  const courseId=field(body.courseId,'course',80), scope=field(body.scope,'resource scope',20);
  if (!await db.prepare('SELECT 1 FROM courses WHERE id=?').get(courseId)) throw notFound('This course is unavailable.');
  if (!['course','module','lesson'].includes(scope)) throw badRequest('Choose course, module or video.');
  let moduleId: string|null=null, lessonId: string|null=null;
  if (scope==='module') {
    moduleId=field(body.moduleId,'module',80);
    if (!await db.prepare('SELECT 1 FROM modules WHERE id=? AND course_id=?').get(moduleId,courseId)) throw badRequest('Choose a module in this course.');
  }
  if (scope==='lesson') {
    lessonId=field(body.lessonId,'video',80);
    const lesson=await db.prepare('SELECT m.id FROM lessons l JOIN modules m ON m.id=l.module_id WHERE l.id=? AND m.course_id=?').get(lessonId,courseId);
    if (!lesson) throw badRequest('Choose a video in this course.'); moduleId=String(lesson.id);
  }
  return {courseId,scope:scope as LearningResource['scope'],moduleId,lessonId};
}
export async function educationAccess(db: Database, account: Pick<Account,'id'|'role'>, row: {courseId:string;scope:string;moduleId:string|null;lessonId:string|null}) {
  if (account.role==='admin') return {available:true,reason:''};
  if (!await hasCourseAccess(db,account,row.courseId)) return {available:false,reason:'Approved, active course access is required.'};
  if (row.scope==='course') return {available:true,reason:''};
  if (row.scope==='module'&&!row.moduleId || row.scope==='lesson'&&!row.lessonId) return {available:false,reason:'This module or video has been removed.'};
  if(row.scope==='lesson'){
    const lesson=await db.prepare('SELECT l.module_id,m.course_id FROM lessons l JOIN modules m ON m.id=l.module_id WHERE l.id=?').get(row.lessonId);
    if(!lesson||lesson.course_id!==row.courseId)return {available:false,reason:'This video is no longer part of the course.'};
    const access=await lessonAccess(db,account.id,row.lessonId!);
    return {available:access.unlocked,reason:access.reason};
  }
  if(!await db.prepare('SELECT 1 FROM modules WHERE id=? AND course_id=?').get(row.moduleId,row.courseId))return {available:false,reason:'This module is no longer part of the course.'};
  const access=await moduleAccess(db,account.id,row.moduleId!);
  return {available:access.unlocked,reason:access.reason};
}
export async function learningResources(db: Database, account: Pick<Account,'id'|'role'>, courseId='') {
  const admin=account.role==='admin';
  const rows=await db.prepare(`SELECT r.id,r.course_id AS courseId,c.title AS courseTitle,r.scope,CASE WHEN r.scope='lesson' THEN l.module_id ELSE r.module_id END AS moduleId,r.lesson_id AS lessonId,
    m.title AS moduleTitle,l.title AS lessonTitle,r.title,r.description,r.kind,r.file_id AS fileId,
    COALESCE(f.original_name,'Linked file') AS filename,COALESCE(f.size,0) AS size,r.url,r.published,r.revision
    FROM learning_resources r JOIN courses c ON c.id=r.course_id LEFT JOIN lessons l ON l.id=r.lesson_id
    LEFT JOIN modules m ON m.id=CASE WHEN r.scope='lesson' THEN l.module_id ELSE r.module_id END LEFT JOIN academy_files f ON f.id=r.file_id
    WHERE 1=1 ${courseId?'AND r.course_id=?':''} ${admin?'':'AND r.published=1'} ORDER BY r.created_at DESC`).all(...(courseId?[courseId]:[]));
  const result:LearningResource[]=[];
  for (const raw of rows) {
    const row=raw as unknown as LearningResource, access=await educationAccess(db,account,row);
    if (!admin && !access.available) continue;
    result.push({...row,published:Boolean(row.published),size:Number(row.size),available:access.available,url:admin?String(row.url):undefined,downloadUrl:`/api/learning-resources/${row.id}/download`});
  }
  return result;
}
export async function validateResourceIds(db:Database, input:unknown, courseId:string) {
  if (!Array.isArray(input)||input.length>20||input.some(id=>typeof id!=='string')) throw badRequest('Choose up to 20 course resources.');
  const ids=[...new Set(input as string[])];
  for (const id of ids) if (!await db.prepare('SELECT 1 FROM learning_resources WHERE id=? AND course_id=?').get(id,courseId)) throw badRequest('An attachment is not part of this course.');
  return ids;
}
export function mountLearningResources(app:Express,db:WritableDatabase) {
  app.get('/api/admin/learning-resources',route(async(req,res)=>{const admin=await requireAccount(db,req,'admin');res.json({resources:await learningResources(db,admin,String(req.query.courseId||''))});}));
  app.get('/api/student/learning-resources',route(async(req,res)=>{const account=await requireAccount(db,req,'student');res.json({resources:await learningResources(db,account,String(req.query.courseId||''))});}));
  app.post('/api/admin/learning-resources',route(async(req,res)=>{
    const admin=await requireAccount(db,req,'admin'), scope=await educationScope(db,req.body||{}), id=field(req.body?.id,'resource ID',80,false)||makeId();
    const title=field(req.body?.title,'resource title',180),description=field(req.body?.description,'resource description',2500,false),kind=field(req.body?.kind,'resource type',20);
    if (!['model','document','reference'].includes(kind)) throw badRequest('Choose a model, document or reference.');
    const fileId=field(req.body?.fileId,'uploaded file',80,false),url=fileId?'':httpsLink(req.body?.url,'resource link');
    if (fileId) {
      if (!await db.prepare("SELECT 1 FROM academy_files WHERE id=? AND kind='resource' AND course_id=? AND completed_at<>''").get(fileId,scope.courseId)) throw badRequest('This uploaded file is no longer available. Paste a resource link instead.');
    }
    await transaction(db,async tx=>{
      const existing=await tx.prepare('SELECT revision,course_id FROM learning_resources WHERE id=?').get(id);
      if(existing&&existing.course_id!==scope.courseId)throw badRequest('Keep a resource in its original course so assignment attachments remain valid.');
      if (existing&&existing.revision!==req.body?.revision) throw conflict('This resource changed. Refresh before saving.');
      await tx.prepare(`INSERT INTO learning_resources(id,course_id,scope,module_id,lesson_id,title,description,kind,file_id,url,published,revision,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET course_id=excluded.course_id,scope=excluded.scope,module_id=excluded.module_id,lesson_id=excluded.lesson_id,
        title=excluded.title,description=excluded.description,kind=excluded.kind,file_id=excluded.file_id,url=excluded.url,published=excluded.published,revision=excluded.revision,updated_at=excluded.updated_at`)
        .run(id,scope.courseId,scope.scope,scope.moduleId,scope.lessonId,title,description,kind,fileId||null,url,Number(req.body?.published===true),makeId(),now(),now());
      await audit(tx,admin.id,'Practice resource saved',id,title);
    });res.status(201).json({id});
  }));
  app.delete('/api/admin/learning-resources/:id',route(async(req,res)=>{
    const admin=await requireAccount(db,req,'admin');
    await transaction(db,async tx=>{
      const row=await tx.prepare('SELECT revision,title FROM learning_resources WHERE id=?').get(req.params.id);
      if (!row) throw notFound('This resource is unavailable.');
      if (row.revision!==req.body?.revision) throw conflict('This resource changed. Refresh before removing it.');
      await tx.prepare('DELETE FROM learning_resources WHERE id=?').run(req.params.id);await audit(tx,admin.id,'Practice resource removed',req.params.id,String(row.title));
    });res.status(204).end();
  }));
  app.get('/api/learning-resources/:id/download',route(async(req,res)=>{
    const account=await requireAccount(db,req), resources=await learningResources(db,account),resource=resources.find(row=>row.id===req.params.id);
    if (!resource) throw notFound('This resource is unavailable or its module is locked.');
    await recordActivity(db, {
      actorId: account.id,
      actorName: account.name,
      actorRole: account.role === 'student' ? 'student' : (account.staffRole || 'admin'),
      eventType: 'file_download',
      courseId: resource.courseId,
      targetId: resource.id,
      detail: `Downloaded practice file: ${resource.title}`,
      location: requestLocation(req),
    });
    let directUrl='';
    if (resource.fileId) {
      directUrl=(await fileDownloadLocation(db,resource.fileId)).url;
    } else {
      const rawUrl=resource.url||String((await db.prepare('SELECT url FROM learning_resources WHERE id=?').get(resource.id))?.url||'');
      if (!rawUrl) throw notFound('Ask PBS to reconnect this practice file.');
      directUrl=await resolveDirectDownloadUrl(db,resource.courseId,rawUrl);
    }
    if (!directUrl) throw notFound('Ask PBS to reconnect this practice file.');

    try {
      const upstream = await fetch(directUrl, { redirect: 'follow', signal: AbortSignal.timeout(12000) });
      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const contentLength = Number(upstream.headers.get('content-length') || '0');
      const isHtml = contentType.toLowerCase().includes('text/html');
      if (upstream.ok && !isHtml && contentLength > 0 && contentLength <= MAX_PROXY_BYTES) {
        const buffer = Buffer.from(await upstream.arrayBuffer());
        const fallbackName = resource.fileId ? resource.filename : resource.title;
        const filename = filenameFromHeaders(upstream.headers.get('content-disposition'), fallbackName, contentType);
        res.set('Content-Type', contentType);
        res.set('Content-Disposition', attachmentHeader(filename));
        res.set('Cache-Control', 'private, no-store');
        res.send(buffer);
        return;
      }
      await upstream.body?.cancel();
    } catch { /* fall through to direct redirect */ }

    res.redirect(302, directUrl);
  }));
}
