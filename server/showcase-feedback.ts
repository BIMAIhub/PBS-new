import type { Express } from 'express';
import { requireAccount } from './auth.js';
import { type Database, type WritableDatabase, makeId, now, transaction } from './database.js';
import { audit, certificateTemplate, saveSetting, setting } from './academy-data.js';
import { publicBranding } from './branding.js';
import { badRequest, conflict, emailAddress, field, integer, limitAttempts, notFound, route } from './http.js';
import { httpsLink, phoneNumber } from './inputs.js';
import { manualMailSender } from './mail-senders.js';
import { sendPortalMail } from './mail-transport.js';
import { portalOrigin } from './microsoft.js';

export interface PastStudentFeedbackItem {
  id: string;
  studentName: string;
  email: string;
  phone: string;
  qualification: string;
  courseId: string;
  courseTitle: string;
  completedAt: string;
  placed: boolean;
  company: string;
  roleTitle: string;
  placedAt: string;
  rating: number;
  textFeedback: string;
  videoUrl: string;
  hostedVideoUrl: string;
  playbackUrl: string;
  hasVideo: boolean;
  videoMode: 'stream' | 'embed' | 'none';
  streamUrl: string;
  posterUrl: string;
  previewEmbedUrl: string;
  playEmbedUrl: string;
  embedProvider: 'gdrive' | 'youtube' | 'vimeo' | 'loom' | 'none';
  photo: string;
  consent: boolean;
  status: 'pending' | 'approved' | 'rejected';
  showOnExplore: boolean;
  featuredVideo: boolean;
  featuredBrochure: boolean;
  displayOrder: number;
  source: string;
  reviewedAt: string;
  createdAt: string;
  updatedAt: string;
}

const MAX_PHOTO_CHARS = 320_000;
const MAX_SAMPLE_CERT_CHARS = 2_400_000;
const THANKS_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const SAMPLE_CERT_SETTING_KEY = 'showcase_sample_certificate_image';
const SAMPLE_CERT_REV_KEY = 'showcase_sample_certificate_rev';
const STREAM_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB chunk keeps every Range response well under Vercel's 4.5 MB limit
const PROXY_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface ClassifiedVideo {
  mode: 'stream' | 'embed' | 'none';
  provider: 'gdrive' | 'youtube' | 'vimeo' | 'loom' | 'direct' | 'none';
  streamSource: string;
  posterSources: string[];
  previewEmbedUrl: string;
  playEmbedUrl: string;
}

function classifyVideoSource(rawUrl: string): ClassifiedVideo {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { mode: 'none', provider: 'none', streamSource: '', posterSources: [], previewEmbedUrl: '', playEmbedUrl: '' };
  }
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');

    if (host === 'drive.google.com' || host === 'drive.usercontent.google.com') {
      const match = u.pathname.match(/\/file\/d\/([^/]+)/);
      const id = (match?.[1] || u.searchParams.get('id') || '').trim();
      if (id && /^[\w-]{10,80}$/.test(id)) {
        const enc = encodeURIComponent(id);
        return {
          mode: 'stream',
          provider: 'gdrive',
          streamSource: `https://drive.usercontent.google.com/download?id=${enc}&export=download&confirm=t`,
          posterSources: [
            `https://drive.google.com/thumbnail?id=${enc}&sz=w720`,
            `https://lh3.googleusercontent.com/d/${enc}=w720`,
          ],
          previewEmbedUrl: '',
          playEmbedUrl: `https://drive.google.com/file/d/${enc}/preview`,
        };
      }
    }

    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
      let id = '';
      if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0] || '';
      else if (u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2] || '';
      else if (u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2] || '';
      else id = u.searchParams.get('v') || '';
      if (/^[\w-]{6,20}$/.test(id)) {
        const enc = encodeURIComponent(id);
        return {
          mode: 'embed',
          provider: 'youtube',
          streamSource: '',
          posterSources: [
            `https://i.ytimg.com/vi/${enc}/hqdefault.jpg`,
            `https://i.ytimg.com/vi/${enc}/mqdefault.jpg`,
          ],
          previewEmbedUrl: `https://www.youtube-nocookie.com/embed/${enc}?autoplay=1&mute=1&loop=1&playlist=${enc}&controls=0&modestbranding=1&rel=0&disablekb=1&fs=0&iv_load_policy=3&playsinline=1`,
          playEmbedUrl: `https://www.youtube-nocookie.com/embed/${enc}?autoplay=1&rel=0&modestbranding=1&playsinline=1&iv_load_policy=3&fs=0`,
        };
      }
    }

    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const segments = u.pathname.split('/').filter(Boolean);
      const id = segments.find((seg) => /^\d+$/.test(seg)) || '';
      if (id) {
        return {
          mode: 'embed',
          provider: 'vimeo',
          streamSource: '',
          posterSources: [],
          previewEmbedUrl: `https://player.vimeo.com/video/${id}?autoplay=1&muted=1&loop=1&background=1&dnt=1`,
          playEmbedUrl: `https://player.vimeo.com/video/${id}?autoplay=1&title=0&byline=0&portrait=0&dnt=1`,
        };
      }
    }

    if (host === 'loom.com' && (u.pathname.startsWith('/share/') || u.pathname.startsWith('/embed/'))) {
      const id = u.pathname.split('/')[2] || '';
      if (id) {
        const enc = encodeURIComponent(id);
        return {
          mode: 'embed',
          provider: 'loom',
          streamSource: '',
          posterSources: [],
          previewEmbedUrl: `https://www.loom.com/embed/${enc}?hide_owner=true&hide_share=true&hide_title=true&hideEmbedTopBar=true&autoplay=1&muted=1`,
          playEmbedUrl: `https://www.loom.com/embed/${enc}?hide_owner=true&hide_share=true&hide_title=true&hideEmbedTopBar=true&autoplay=1`,
        };
      }
    }

    if (host.endsWith('sharepoint.com') || host === '1drv.ms' || host === 'onedrive.live.com') {
      if (host === 'onedrive.live.com' && u.pathname.includes('embed')) {
        return {
          mode: 'embed',
          provider: 'none',
          streamSource: '',
          posterSources: [],
          previewEmbedUrl: '',
          playEmbedUrl: trimmed,
        };
      }
      const dl = new URL(trimmed);
      dl.searchParams.set('download', '1');
      return {
        mode: 'stream',
        provider: 'direct',
        streamSource: dl.toString(),
        posterSources: [],
        previewEmbedUrl: '',
        playEmbedUrl: '',
      };
    }

    if (u.protocol === 'https:') {
      return {
        mode: 'stream',
        provider: 'direct',
        streamSource: trimmed,
        posterSources: [],
        previewEmbedUrl: '',
        playEmbedUrl: '',
      };
    }
  } catch {
    // ignore malformed URL
  }
  return { mode: 'none', provider: 'none', streamSource: '', posterSources: [], previewEmbedUrl: '', playEmbedUrl: '' };
}

function sanitizeImageDataUrl(input: unknown, maxChars = MAX_PHOTO_CHARS): string {
  if (typeof input !== 'string' || !input.trim()) return '';
  const trimmed = input.trim();
  if (trimmed.length > maxChars) {
    throw badRequest(
      maxChars > 500_000
        ? 'Rendered sample certificate is too large. Try a smaller PDF or image file.'
        : 'Student photo is too large. Choose an image under 200 KB.'
    );
  }
  if (!/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    throw badRequest('Upload a valid PDF, JPG, PNG, or WebP file.');
  }
  return trimmed;
}

let columnChecked = false;
async function ensureHostedVideoColumn(db: WritableDatabase) {
  if (columnChecked) return;
  try {
    const cols = await db.prepare('PRAGMA table_info(past_student_feedback)').all();
    const hasCol = cols.some((c) => String(c.name) === 'hosted_video_url');
    if (!hasCol) {
      await db.prepare("ALTER TABLE past_student_feedback ADD COLUMN hosted_video_url TEXT NOT NULL DEFAULT ''").run();
    }
    columnChecked = true;
  } catch {
    // Table already has column or is newly created
  }
}

function shapeFeedback(row: Record<string, unknown>, includePrivate = false): PastStudentFeedbackItem {
  const id = String(row.id);
  const submittedVideo = String(row.video_url || '');
  const hostedVideo = String(row.hosted_video_url || '');
  const playback = hostedVideo || submittedVideo;
  const info = classifyVideoSource(playback);
  const hasVideo = info.mode !== 'none';
  const embedProvider: PastStudentFeedbackItem['embedProvider'] =
    info.provider === 'gdrive' || info.provider === 'youtube' || info.provider === 'vimeo' || info.provider === 'loom'
      ? info.provider
      : 'none';

  return {
    id,
    studentName: String(row.student_name || ''),
    email: includePrivate ? String(row.email || '') : '',
    phone: includePrivate ? String(row.phone || '') : '',
    qualification: String(row.qualification || ''),
    courseId: String(row.course_id || ''),
    courseTitle: String(row.course_title || ''),
    completedAt: String(row.completed_at || ''),
    placed: Boolean(row.placed),
    company: String(row.company || ''),
    roleTitle: String(row.role_title || ''),
    placedAt: String(row.placed_at || ''),
    rating: Number(row.rating || 5),
    textFeedback: String(row.text_feedback || ''),
    // Never expose raw Drive / hosted video URLs to public visitors
    videoUrl: includePrivate ? submittedVideo : '',
    hostedVideoUrl: includePrivate ? hostedVideo : '',
    playbackUrl: includePrivate ? playback : '',
    hasVideo,
    videoMode: info.mode,
    streamUrl: info.mode === 'stream' ? `/api/public/showcase-video/${encodeURIComponent(id)}/stream` : '',
    posterUrl: hasVideo ? `/api/public/showcase-video/${encodeURIComponent(id)}/poster` : '',
    previewEmbedUrl: info.previewEmbedUrl,
    playEmbedUrl: info.playEmbedUrl,
    embedProvider,
    photo: String(row.photo || ''),
    consent: Boolean(row.consent),
    status: (row.status as PastStudentFeedbackItem['status']) || 'pending',
    showOnExplore: Boolean(row.show_on_explore),
    featuredVideo: Boolean(row.featured_video),
    featuredBrochure: Boolean(row.featured_brochure),
    displayOrder: Number(row.display_order ?? 100),
    source: String(row.source || 'public'),
    reviewedAt: String(row.reviewed_at || ''),
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function parseClampedRange(rangeHeader: string | undefined): { upstreamRange: string; requestedRange: boolean } {
  if (!rangeHeader) {
    return { upstreamRange: `bytes=0-${STREAM_CHUNK_BYTES - 1}`, requestedRange: false };
  }
  const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) {
    return { upstreamRange: `bytes=0-${STREAM_CHUNK_BYTES - 1}`, requestedRange: true };
  }
  const start = Number.parseInt(match[1], 10);
  const rawEnd = match[2] ? Number.parseInt(match[2], 10) : start + STREAM_CHUNK_BYTES - 1;
  const end = Math.max(start, Math.min(rawEnd, start + STREAM_CHUNK_BYTES - 1));
  return { upstreamRange: `bytes=${start}-${end}`, requestedRange: true };
}

async function resolveCourseTitle(db: Database, courseId: string, fallbackTitle: string): Promise<string> {
  if (courseId) {
    const row = await db.prepare('SELECT title FROM courses WHERE id = ?').get(courseId);
    if (row?.title) return String(row.title);
  }
  return fallbackTitle || 'BIM Professional Program';
}

async function sendBrochureThankYouEmail(
  db: WritableDatabase,
  courseId: string,
  leadEmail: string,
  leadName: string,
  origin: string
) {
  try {
    const email = leadEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;

    const senderId = await manualMailSender(db);
    if (!senderId) return;

    const recent = await db
      .prepare('SELECT sent_at FROM brochure_thanks_emails WHERE course_id = ? AND email = ? COLLATE NOCASE ORDER BY sent_at DESC LIMIT 1')
      .get(courseId, email);
    if (recent && Date.now() - Date.parse(String(recent.sent_at)) < THANKS_COOLDOWN_MS) return;

    const course = await db.prepare('SELECT title, category, fee FROM courses WHERE id = ?').get(courseId);
    if (!course) return;
    const brand = await publicBranding(db);
    const courseUrl = `${origin}/courses/${encodeURIComponent(courseId)}`;
    const feeText = `INR ${(Number(course.fee || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

    const subject = `Thank you for your inquiry — ${String(course.title)} | ${brand.academyName}`;
    const body = [
      `Hello ${leadName || 'Future BIM Professional'},`,
      '',
      `Thank you for downloading the course brochure for ${String(course.title)} from ${brand.academyName}!`,
      '',
      'Here is what makes PBS stand out for civil, mechanical, electrical, and architectural engineers:',
      '- 50+ Students Placed across DAR, WSP, AECOM, Stantec, Zamil Steel, Neilsoft, Pinnacle, Jacobs, Ramboll, AtkinsRealis, Mott MacDonald, L&T, Arup & Shapoorji Pallonji.',
      '- 15+ Years Experienced Industry Mentors guiding real production BIM workflows (Revit, Navisworks, Clash Coordination, LOD 350-400 & ISO 19650).',
      `- Pocket-Friendly Course Fee (${feeText}) vs. overpriced INR 2,50,000+ market programs.`,
      '- FREE Official PBS Welcome Kit Worth INR 2,000 included on enrollment.',
      '- Official Online Verified Certificate of Completion with unique PBS-CERT credential ID & LinkedIn verification.',
      '',
      'Explore batch dates, syllabus, student video reviews, and apply online anytime:',
      courseUrl,
      '',
      `Have questions about syllabus, career guidance, or upcoming batches? Simply reply to this email or write to ${brand.supportEmail}.`,
    ].join('\n');

    await sendPortalMail(db, senderId, email, subject, body);
    await db
      .prepare('INSERT INTO brochure_thanks_emails (id, course_id, email, sent_at) VALUES (?, ?, ?, ?)')
      .run(makeId(), courseId, email, now());
  } catch {
    // Non-blocking: never break brochure PDF download if mail fails.
  }
}

export function mountShowcaseFeedback(
  app: Express,
  db: WritableDatabase,
  hosted: boolean,
  defer?: (task: Promise<unknown>) => void
) {
  // 1. Auto-send "Thanks for your inquiry" email after successful brochure download
  app.post('/api/courses/:id/brochure-request', (req, res, next) => {
    const courseId = String(req.params.id || '');
    const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const origin = portalOrigin(req);
    res.once('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 300 && email) {
        const task = sendBrochureThankYouEmail(db, courseId, email, name, origin);
        if (defer) defer(task);
        else void task;
      }
    });
    next();
  });

  // 2. Locked Public Video Poster & Range-Stream Proxy (Hides underlying Drive / Video URLs completely)
  app.get('/api/public/showcase-video/:id/poster', route(async (req, res) => {
    await ensureHostedVideoColumn(db);
    const id = field(req.params.id, 'video ID', 80);
    const row = await db
      .prepare("SELECT video_url, hosted_video_url, photo FROM past_student_feedback WHERE id = ? AND status = 'approved'")
      .get(id);
    if (!row) {
      res.status(404).end();
      return;
    }
    const rawUrl = String(row.hosted_video_url || row.video_url || '');
    const info = classifyVideoSource(rawUrl);

    for (const thumbUrl of info.posterSources) {
      try {
        const upstream = await fetch(thumbUrl, {
          redirect: 'follow',
          headers: { 'User-Agent': PROXY_USER_AGENT, Accept: 'image/webp,image/jpeg,image/png,*/*;q=0.8' },
          signal: AbortSignal.timeout(5000),
        });
        if (!upstream.ok) {
          await upstream.body?.cancel();
          continue;
        }
        const ct = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!ct.startsWith('image/')) {
          await upstream.body?.cancel();
          continue;
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.length < 300 || buf.length > 2 * 1024 * 1024) continue;
        res.set('Content-Type', ct);
        res.set('Cache-Control', 'public, max-age=86400');
        res.send(buf);
        return;
      } catch {
        // try next thumbnail candidate
      }
    }

    const photo = String(row.photo || '');
    const photoMatch = photo.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (photoMatch) {
      res.set('Content-Type', photoMatch[1] === 'image/jpg' ? 'image/jpeg' : photoMatch[1]);
      res.set('Cache-Control', 'public, max-age=86400');
      res.send(Buffer.from(photoMatch[2], 'base64'));
      return;
    }

    res.status(404).end();
  }));

  app.get('/api/public/showcase-video/:id/stream', route(async (req, res) => {
    await ensureHostedVideoColumn(db);
    const id = field(req.params.id, 'video ID', 80);
    const row = await db
      .prepare("SELECT video_url, hosted_video_url FROM past_student_feedback WHERE id = ? AND status = 'approved'")
      .get(id);
    if (!row) {
      res.status(404).end();
      return;
    }
    const rawUrl = String(row.hosted_video_url || row.video_url || '');
    const info = classifyVideoSource(rawUrl);
    if (info.mode !== 'stream' || !info.streamSource) {
      res.status(404).end();
      return;
    }

    const { upstreamRange } = parseClampedRange(req.headers.range);
    try {
      const upstream = await fetch(info.streamSource, {
        redirect: 'follow',
        headers: {
          'User-Agent': PROXY_USER_AGENT,
          Range: upstreamRange,
        },
        signal: AbortSignal.timeout(12000),
      });

      if (!upstream.ok && upstream.status !== 206) {
        await upstream.body?.cancel();
        res.status(502).end();
        return;
      }

      const rawCt = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (rawCt.includes('text/html') || rawCt.includes('application/json') || rawCt.includes('text/plain')) {
        await upstream.body?.cancel();
        res.status(502).end();
        return;
      }

      const buf = Buffer.from(await upstream.arrayBuffer());
      if (!buf.length || buf.length > 4 * 1024 * 1024) {
        res.status(502).end();
        return;
      }

      // Sniff HTML error pages that lacked text/html header
      const headAscii = buf.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
      if (headAscii.startsWith('<!doctype') || headAscii.startsWith('<html')) {
        res.status(502).end();
        return;
      }

      const contentType = rawCt.startsWith('video/') ? rawCt : 'video/mp4';
      const contentRange = upstream.headers.get('content-range');

      res.status(upstream.status === 206 && contentRange ? 206 : 200);
      res.set('Content-Type', contentType);
      res.set('Accept-Ranges', 'bytes');
      if (contentRange) res.set('Content-Range', contentRange);
      res.set('Content-Length', String(buf.length));
      res.set('Content-Disposition', 'inline');
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch {
      res.status(502).end();
    }
  }));

  // 3. Admin-Managed Sample Certificate (Uploaded from PDF or Image — Shared by Explore Courses & Brochure PDF)
  app.get('/api/public/showcase-assets/sample-certificate', route(async (_req, res) => {
    const dataUrl = await setting(db, SAMPLE_CERT_SETTING_KEY);
    if (!dataUrl) {
      res.status(404).end();
      return;
    }
    const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(404).end();
      return;
    }
    const buf = Buffer.from(match[2], 'base64');
    res.set('Content-Type', match[1] === 'image/jpg' ? 'image/jpeg' : match[1]);
    res.set('Cache-Control', 'public, max-age=600');
    res.send(buf);
  }));

  app.put('/api/admin/showcase-assets/sample-certificate', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const image = sanitizeImageDataUrl(req.body?.image, MAX_SAMPLE_CERT_CHARS);
    if (!image) throw badRequest('Select a Sample Certificate PDF or image to upload.');
    const rev = makeId().slice(0, 12);
    await transaction(db, async (tx) => {
      await saveSetting(tx, SAMPLE_CERT_SETTING_KEY, image);
      await saveSetting(tx, SAMPLE_CERT_REV_KEY, rev);
      await audit(tx, admin.id, 'Updated sample certificate', '', 'Live on Explore Courses & Course Brochure PDF');
    });
    res.json({ saved: true, url: `/api/public/showcase-assets/sample-certificate?v=${rev}` });
  }));

  app.delete('/api/admin/showcase-assets/sample-certificate', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    await transaction(db, async (tx) => {
      await saveSetting(tx, SAMPLE_CERT_SETTING_KEY, '');
      await saveSetting(tx, SAMPLE_CERT_REV_KEY, '');
      await audit(tx, admin.id, 'Reset sample certificate', '', 'Reverted to automatic PBS certificate template');
    });
    res.status(204).end();
  }));

  // 4. Delete Lead Student Data (Single & Bulk)
  app.delete('/api/admin/leads/:id', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const id = field(req.params.id, 'lead ID', 80);
    await transaction(db, async (tx) => {
      const existing = await tx.prepare('SELECT id, name, email FROM course_leads WHERE id = ?').get(id);
      if (!existing) throw notFound('This brochure lead is no longer available.');
      await tx.prepare('DELETE FROM brochure_requests WHERE lead_id = ?').run(id);
      await tx.prepare('DELETE FROM course_leads WHERE id = ?').run(id);
      await audit(tx, admin.id, 'Brochure lead deleted', id, `${existing.name} (${existing.email})`);
    });
    res.status(204).end();
  }));

  app.post('/api/admin/leads/bulk-delete', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const rawIds: unknown[] = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const ids: string[] = Array.from(
      new Set<string>(rawIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))
    ).slice(0, 200);
    if (!ids.length) throw badRequest('Select at least one lead to delete.');
    let removed = 0;
    await transaction(db, async (tx) => {
      for (const id of ids) {
        await tx.prepare('DELETE FROM brochure_requests WHERE lead_id = ?').run(id);
        const result = await tx.prepare('DELETE FROM course_leads WHERE id = ?').run(id);
        removed += Number(result.changes || 0);
      }
      await audit(tx, admin.id, 'Brochure leads deleted', `${removed} leads`, 'Bulk deletion from Brochure leads');
    });
    res.json({ deleted: removed });
  }));

  // 5. Public Showcase Data for Explore Courses & Brochure PDF
  app.get('/api/public/showcase-feedback', route(async (_req, res) => {
    await ensureHostedVideoColumn(db);
    const [videoRows, exploreRows, brochureRows, courseRows, sampleTemplate, customCert, customCertRev] = await Promise.all([
      db
        .prepare(`SELECT * FROM past_student_feedback
          WHERE status = 'approved' AND featured_video = 1 AND (hosted_video_url <> '' OR video_url <> '')
          ORDER BY display_order ASC, created_at DESC LIMIT 5`)
        .all(),
      db
        .prepare(`SELECT * FROM past_student_feedback
          WHERE status = 'approved' AND show_on_explore = 1 AND text_feedback <> ''
          ORDER BY display_order ASC, created_at DESC LIMIT 30`)
        .all(),
      db
        .prepare(`SELECT * FROM past_student_feedback
          WHERE status = 'approved' AND featured_brochure = 1 AND text_feedback <> ''
          ORDER BY display_order ASC, created_at DESC LIMIT 5`)
        .all(),
      db.prepare('SELECT id, title FROM courses WHERE published = 1 ORDER BY created_at DESC').all(),
      certificateTemplate(db, ''),
      setting(db, SAMPLE_CERT_SETTING_KEY),
      setting(db, SAMPLE_CERT_REV_KEY),
    ]);

    const videos = videoRows.map((r) => shapeFeedback(r, false));
    const videoIds = new Set(videos.map((v) => v.id));
    const videoNameKeys = new Set(videos.map((v) => `${v.studentName.trim().toLowerCase()}|${v.courseTitle.trim().toLowerCase()}`));

    const exploreReviews = exploreRows
      .map((r) => shapeFeedback(r, false))
      .filter((item) => !videoIds.has(item.id) && !videoNameKeys.has(`${item.studentName.trim().toLowerCase()}|${item.courseTitle.trim().toLowerCase()}`));

    const hasCustomSampleCertificate = Boolean(customCert);
    const sampleCertificateUrl = hasCustomSampleCertificate
      ? `/api/public/showcase-assets/sample-certificate?v=${encodeURIComponent(customCertRev || String(customCert.length))}`
      : '';

    res.json({
      videos,
      exploreReviews,
      brochureReviews: brochureRows.map((r) => shapeFeedback(r, false)),
      courses: courseRows.map((c) => ({ id: String(c.id), title: String(c.title) })),
      sampleTemplate,
      hasCustomSampleCertificate,
      sampleCertificateUrl,
    });
  }));

  // 6. Public Shareable Past-Student Feedback Submission (/feedback)
  app.post('/api/public/past-feedback', limitAttempts(10, hosted ? db : undefined), route(async (req, res) => {
    await ensureHostedVideoColumn(db);
    const studentName = field(req.body?.studentName, 'full name', 120);
    const email = req.body?.email ? emailAddress(req.body.email) : '';
    const phone = phoneNumber(req.body?.phone);
    const qualification = field(req.body?.qualification, 'qualification', 160, false);
    const courseId = field(req.body?.courseId, 'course', 80, false);
    const customCourse = field(req.body?.courseTitle, 'course name', 160, false);
    const courseTitle = await resolveCourseTitle(db, courseId, customCourse);
    const completedAt = field(req.body?.completedAt, 'course completion date', 60, false);
    const placed = req.body?.placed === true;
    const company = placed ? field(req.body?.company, 'company name', 120, false) : '';
    const roleTitle = placed ? field(req.body?.roleTitle, 'job role / designation', 120, false) : '';
    const placedAt = placed ? field(req.body?.placedAt, 'placement date / timeline', 80, false) : '';
    const rating = integer(req.body?.rating ?? 5, 'rating', 1, 5);
    const textFeedback = field(req.body?.textFeedback, 'text feedback', 2000, false);
    const videoUrl = httpsLink(req.body?.videoUrl, 'video feedback link', false);
    const photo = sanitizeImageDataUrl(req.body?.photo);
    const consent = req.body?.consent === true;

    if (!textFeedback && !videoUrl) {
      throw badRequest('Please write your text feedback or share a video feedback link.');
    }
    if (!consent) {
      throw badRequest('Please confirm consent so PBS can review and publish your feedback.');
    }

    const id = makeId();
    const stamp = now();
    await db
      .prepare(`INSERT INTO past_student_feedback (
        id, student_name, email, phone, qualification, course_id, course_title, completed_at,
        placed, company, role_title, placed_at, rating, text_feedback, video_url, hosted_video_url, photo,
        consent, status, show_on_explore, featured_video, featured_brochure, display_order,
        source, reviewed_by, reviewed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, 1, 'pending', 0, 0, 0, 100, 'public', '', '', ?, ?)`)
      .run(
        id, studentName, email, phone, qualification, courseId, courseTitle, completedAt,
        Number(placed), company, roleTitle, placedAt, rating, textFeedback, videoUrl, photo,
        stamp, stamp
      );

    res.status(201).json({
      id,
      message: 'Thank you! Your feedback has been submitted for PBS Admin review. Our team will archive your video to PBS Drive before publishing.',
    });
  }));

  // 7. Admin Past-Student Feedback Management
  app.get('/api/admin/past-feedback', route(async (req, res) => {
    await requireAccount(db, req, 'admin');
    await ensureHostedVideoColumn(db);
    const [rows, courseRows, customCert, customCertRev] = await Promise.all([
      db
        .prepare(`SELECT * FROM past_student_feedback
          ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, display_order ASC, created_at DESC LIMIT 200`)
        .all(),
      db.prepare('SELECT id, title FROM courses ORDER BY created_at DESC').all(),
      setting(db, SAMPLE_CERT_SETTING_KEY),
      setting(db, SAMPLE_CERT_REV_KEY),
    ]);
    const items = rows.map((r) => shapeFeedback(r, true));
    const hasCustomSampleCertificate = Boolean(customCert);
    res.json({
      items,
      courses: courseRows.map((c) => ({ id: String(c.id), title: String(c.title) })),
      counts: {
        pending: items.filter((i) => i.status === 'pending').length,
        approved: items.filter((i) => i.status === 'approved').length,
        featuredVideos: items.filter((i) => i.status === 'approved' && i.featuredVideo && Boolean(i.playbackUrl)).length,
        featuredBrochure: items.filter((i) => i.status === 'approved' && i.featuredBrochure && i.textFeedback).length,
      },
      shareUrl: `${portalOrigin(req)}/feedback`,
      hasCustomSampleCertificate,
      sampleCertificateUrl: hasCustomSampleCertificate
        ? `/api/public/showcase-assets/sample-certificate?v=${encodeURIComponent(customCertRev || String(customCert.length))}`
        : '',
    });
  }));

  app.post('/api/admin/past-feedback', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    await ensureHostedVideoColumn(db);
    const studentName = field(req.body?.studentName, 'student name', 120);
    const email = req.body?.email ? emailAddress(req.body.email) : '';
    const phone = phoneNumber(req.body?.phone);
    const qualification = field(req.body?.qualification, 'qualification', 160, false);
    const courseId = field(req.body?.courseId, 'course', 80, false);
    const customCourse = field(req.body?.courseTitle, 'course name', 160, false);
    const courseTitle = await resolveCourseTitle(db, courseId, customCourse);
    const completedAt = field(req.body?.completedAt, 'course completion date', 60, false);
    const placed = req.body?.placed === true;
    const company = placed ? field(req.body?.company, 'company name', 120, false) : '';
    const roleTitle = placed ? field(req.body?.roleTitle, 'job role', 120, false) : '';
    const placedAt = placed ? field(req.body?.placedAt, 'placement date', 80, false) : '';
    const rating = integer(req.body?.rating ?? 5, 'rating', 1, 5);
    const textFeedback = field(req.body?.textFeedback, 'text feedback', 2000, false);
    const videoUrl = httpsLink(req.body?.videoUrl, 'student video link', false);
    const hostedVideoUrl = httpsLink(req.body?.hostedVideoUrl, 'PBS Drive hosted video link', false);
    const photo = sanitizeImageDataUrl(req.body?.photo);
    const hasVideo = Boolean(hostedVideoUrl || videoUrl);
    if (!textFeedback && !hasVideo) throw badRequest('Enter text feedback or a video link.');

    const showOnExplore = req.body?.showOnExplore !== false;
    const featuredVideo = hasVideo && req.body?.featuredVideo === true;
    const featuredBrochure = Boolean(textFeedback) && req.body?.featuredBrochure === true;
    const displayOrder = integer(req.body?.displayOrder ?? 10, 'display order', 1, 999);

    const id = makeId();
    const stamp = now();
    await transaction(db, async (tx) => {
      if (featuredVideo) {
        const count = Number((await tx.prepare("SELECT COUNT(*) AS n FROM past_student_feedback WHERE status = 'approved' AND featured_video = 1 AND (hosted_video_url <> '' OR video_url <> '')").get())?.n || 0);
        if (count >= 5) throw conflict('Maximum 5 student videos can be featured on Explore Courses. Unselect one first.');
      }
      if (featuredBrochure) {
        const count = Number((await tx.prepare("SELECT COUNT(*) AS n FROM past_student_feedback WHERE status = 'approved' AND featured_brochure = 1 AND text_feedback <> ''").get())?.n || 0);
        if (count >= 5) throw conflict('Maximum 5 text feedbacks can be featured in the Brochure PDF. Unselect one first.');
      }
      await tx
        .prepare(`INSERT INTO past_student_feedback (
          id, student_name, email, phone, qualification, course_id, course_title, completed_at,
          placed, company, role_title, placed_at, rating, text_feedback, video_url, hosted_video_url, photo,
          consent, status, show_on_explore, featured_video, featured_brochure, display_order,
          source, reviewed_by, reviewed_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'approved', ?, ?, ?, ?, 'admin', ?, ?, ?, ?)`)
        .run(
          id, studentName, email, phone, qualification, courseId, courseTitle, completedAt,
          Number(placed), company, roleTitle, placedAt, rating, textFeedback, videoUrl, hostedVideoUrl, photo,
          Number(showOnExplore), Number(featuredVideo), Number(featuredBrochure), displayOrder,
          admin.id, stamp, stamp, stamp
        );
      await audit(tx, admin.id, 'Added past student feedback', id, `${studentName} · ${courseTitle}`);
    });

    res.status(201).json({ id });
  }));

  app.patch('/api/admin/past-feedback/:id', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    await ensureHostedVideoColumn(db);
    const existing = await db.prepare('SELECT * FROM past_student_feedback WHERE id = ?').get(req.params.id);
    if (!existing) throw notFound('This feedback entry is unavailable.');
    const feedbackId = String(existing.id);

    const status = field(req.body?.status ?? existing.status, 'status', 20);
    if (!['pending', 'approved', 'rejected'].includes(status)) throw badRequest('Choose pending, approved, or rejected.');

    const studentName = req.body?.studentName !== undefined ? field(req.body.studentName, 'student name', 120) : String(existing.student_name);
    const qualification = req.body?.qualification !== undefined ? field(req.body.qualification, 'qualification', 160, false) : String(existing.qualification);
    const courseId = req.body?.courseId !== undefined ? field(req.body.courseId, 'course', 80, false) : String(existing.course_id);
    const courseTitle = req.body?.courseTitle !== undefined
      ? await resolveCourseTitle(db, courseId, field(req.body.courseTitle, 'course name', 160, false))
      : String(existing.course_title);
    const completedAt = req.body?.completedAt !== undefined ? field(req.body.completedAt, 'completion date', 60, false) : String(existing.completed_at);
    const placed = req.body?.placed !== undefined ? Boolean(req.body.placed) : Boolean(existing.placed);
    const company = placed ? (req.body?.company !== undefined ? field(req.body.company, 'company', 120, false) : String(existing.company)) : '';
    const roleTitle = placed ? (req.body?.roleTitle !== undefined ? field(req.body.roleTitle, 'job role', 120, false) : String(existing.role_title)) : '';
    const placedAt = placed ? (req.body?.placedAt !== undefined ? field(req.body.placedAt, 'placement date', 80, false) : String(existing.placed_at)) : '';
    const rating = req.body?.rating !== undefined ? integer(req.body.rating, 'rating', 1, 5) : Number(existing.rating);
    const textFeedback = req.body?.textFeedback !== undefined ? field(req.body.textFeedback, 'text feedback', 2000, false) : String(existing.text_feedback);
    const videoUrl = req.body?.videoUrl !== undefined ? httpsLink(req.body.videoUrl, 'student video link', false) : String(existing.video_url);
    const hostedVideoUrl = req.body?.hostedVideoUrl !== undefined ? httpsLink(req.body.hostedVideoUrl, 'PBS Drive hosted video link', false) : String(existing.hosted_video_url || '');
    const photo = req.body?.photo !== undefined ? sanitizeImageDataUrl(req.body.photo) : String(existing.photo);
    const hasVideo = Boolean(hostedVideoUrl || videoUrl);

    const showOnExplore = status === 'approved' ? (req.body?.showOnExplore !== undefined ? Boolean(req.body.showOnExplore) : Boolean(existing.show_on_explore)) : false;
    const featuredVideo = status === 'approved' && hasVideo ? (req.body?.featuredVideo !== undefined ? Boolean(req.body.featuredVideo) : Boolean(existing.featured_video)) : false;
    const featuredBrochure = status === 'approved' && Boolean(textFeedback) ? (req.body?.featuredBrochure !== undefined ? Boolean(req.body.featuredBrochure) : Boolean(existing.featured_brochure)) : false;
    const displayOrder = req.body?.displayOrder !== undefined ? integer(req.body.displayOrder, 'display order', 1, 999) : Number(existing.display_order ?? 100);
    const stamp = now();

    await transaction(db, async (tx) => {
      if (featuredVideo) {
        const count = Number((await tx.prepare("SELECT COUNT(*) AS n FROM past_student_feedback WHERE id <> ? AND status = 'approved' AND featured_video = 1 AND (hosted_video_url <> '' OR video_url <> '')").get(feedbackId))?.n || 0);
        if (count >= 5) throw conflict('Maximum 5 student videos can be featured on Explore Courses. Unselect another video first.');
      }
      if (featuredBrochure) {
        const count = Number((await tx.prepare("SELECT COUNT(*) AS n FROM past_student_feedback WHERE id <> ? AND status = 'approved' AND featured_brochure = 1 AND text_feedback <> ''").get(feedbackId))?.n || 0);
        if (count >= 5) throw conflict('Maximum 5 text feedbacks can be featured in the Brochure PDF. Unselect another review first.');
      }
      await tx
        .prepare(`UPDATE past_student_feedback SET
          student_name = ?, qualification = ?, course_id = ?, course_title = ?, completed_at = ?,
          placed = ?, company = ?, role_title = ?, placed_at = ?, rating = ?,
          text_feedback = ?, video_url = ?, hosted_video_url = ?, photo = ?, status = ?,
          show_on_explore = ?, featured_video = ?, featured_brochure = ?, display_order = ?,
          reviewed_by = ?, reviewed_at = ?, updated_at = ?
          WHERE id = ?`)
        .run(
          studentName, qualification, courseId, courseTitle, completedAt,
          Number(placed), company, roleTitle, placedAt, rating,
          textFeedback, videoUrl, hostedVideoUrl, photo, status,
          Number(showOnExplore), Number(featuredVideo), Number(featuredBrochure), displayOrder,
          admin.id, stamp, stamp, feedbackId
        );
      await audit(tx, admin.id, 'Updated past student feedback', feedbackId, `${studentName} · ${status}`);
    });

    res.json({ updated: true });
  }));

  app.delete('/api/admin/past-feedback/:id', route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const existing = await db.prepare('SELECT id, student_name FROM past_student_feedback WHERE id = ?').get(req.params.id);
    if (!existing) throw notFound('This feedback entry is unavailable.');
    const feedbackId = String(existing.id);
    await transaction(db, async (tx) => {
      await tx.prepare('DELETE FROM past_student_feedback WHERE id = ?').run(feedbackId);
      await audit(tx, admin.id, 'Deleted past student feedback', feedbackId, String(existing.student_name));
    });
    res.status(204).end();
  }));

  // 8. Circulate Feedback Link to Past Students by Email
  app.post('/api/admin/past-feedback/send-invite', limitAttempts(10, hosted ? db : undefined), route(async (req, res) => {
    const admin = await requireAccount(db, req, 'admin');
    const senderId = await manualMailSender(db, admin.id);
    if (!senderId) throw conflict('Connect a company mailbox in OneDrive & email before sending feedback invitations.');

    const rawList = field(req.body?.recipients, 'student emails', 8000, false);
    const includeAlumni = req.body?.includeAlumni === true;
    const targets = new Map<string, string>();

    if (rawList) {
      for (const line of rawList.split(/[\n;]+/).map((l) => l.trim()).filter(Boolean).slice(0, 50)) {
        const [rawEmail, rawName = 'PBS Alumni'] = line.split(',').map((s) => s.trim());
        const cleanEmail = emailAddress(rawEmail);
        targets.set(cleanEmail.toLowerCase(), rawName.slice(0, 100));
      }
    }
    if (includeAlumni) {
      const rows = await db
        .prepare(`SELECT DISTINCT a.email, a.name FROM accounts a
          WHERE a.role = 'student' AND (EXISTS(SELECT 1 FROM legacy_training h WHERE h.account_id = a.id) OR EXISTS(SELECT 1 FROM past_student_contacts p WHERE p.account_id = a.id))
          ORDER BY a.name LIMIT 50`)
        .all();
      for (const r of rows) {
        const email = String(r.email).toLowerCase();
        if (!targets.has(email)) targets.set(email, String(r.name || 'PBS Alumni'));
      }
    }
    if (!targets.size) throw badRequest('Enter at least one student email or check Include past/offline alumni.');

    const brand = await publicBranding(db);
    const feedbackUrl = `${portalOrigin(req)}/feedback`;
    const subject = `Share your BIM journey & placement story — ${brand.academyName}`;
    let sent = 0;
    let failed = 0;

    for (const [email, name] of targets.entries()) {
      const body = [
        `Hello ${name},`,
        '',
        `We are proud of your journey with ${brand.academyName}!`,
        'Could you spare 2 minutes to share your text review and a short vertical video about your training & placement journey? Your story inspires upcoming BIM engineers and may be featured on our Explore Courses page and official Course Brochure.',
        '',
        'Submit your text or video feedback directly here (no login required):',
        feedbackUrl,
        '',
        'Thank you for being part of the PBS community!',
      ].join('\n');
      try {
        await sendPortalMail(db, senderId, email, subject, body);
        sent++;
      } catch {
        failed++;
      }
    }
    await audit(db, admin.id, 'Sent past student feedback invitations', '', `${sent} sent · ${failed} failed`);
    res.json({ sent, failed, shareUrl: feedbackUrl });
  }));
}
