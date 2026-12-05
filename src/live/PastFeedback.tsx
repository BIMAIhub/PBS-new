import { useState, type ChangeEvent } from 'react';
import {
  Award, BookOpen, Briefcase, Check, CheckCircle2, Copy, ExternalLink as ExtIcon, Gift, Mail, Pencil, Play, Plus, RefreshCw, Send, Star, Trash2, Video
} from 'lucide-react';
import { PortalBrand, PortalDialog } from '../components/student-dashboard/PortalUI';
import { messageFrom, send } from './api';
import type { CourseLead } from './education-types';
import { Button, dateLabel, DialogForm, Empty, Field, FormError, Input, Panel, Status, useApiResource, value } from './ui';
import './past-feedback.css';

export interface ShowcaseFeedbackItem {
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
  photo: string;
  status: 'pending' | 'approved' | 'rejected';
  showOnExplore: boolean;
  featuredVideo: boolean;
  featuredBrochure: boolean;
  displayOrder: number;
  source: string;
  createdAt: string;
}

export interface PublicShowcaseResponse {
  videos: ShowcaseFeedbackItem[];
  exploreReviews: ShowcaseFeedbackItem[];
  brochureReviews: ShowcaseFeedbackItem[];
  courses: { id: string; title: string }[];
}

export function resolveVideoEmbed(url: string): { kind: 'iframe' | 'video' | 'link'; src: string } {
  const trimmed = url.trim();
  if (!trimmed) return { kind: 'link', src: '' };
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
      let id = '';
      if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
      else if (u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2] || '';
      else if (u.pathname.startsWith('/embed/')) id = u.pathname.split('/')[2] || '';
      else id = u.searchParams.get('v') || '';
      if (/^[\w-]{6,20}$/.test(id)) return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${id}` };
    }
    if (host === 'vimeo.com') {
      const id = u.pathname.split('/').filter(Boolean)[0] || '';
      if (/^\d+$/.test(id)) return { kind: 'iframe', src: `https://player.vimeo.com/video/${id}` };
    }
    if (host === 'drive.google.com') {
      const match = u.pathname.match(/\/file\/d\/([^/]+)/);
      const id = match?.[1] || u.searchParams.get('id') || '';
      if (id) return { kind: 'iframe', src: `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview` };
    }
    if (host === 'loom.com' && u.pathname.startsWith('/share/')) {
      const id = u.pathname.split('/')[2] || '';
      if (id) return { kind: 'iframe', src: `https://www.loom.com/embed/${encodeURIComponent(id)}` };
    }
    if (/\.(?:mp4|webm|ogg)(?:\?|$)/i.test(u.pathname + u.search)) {
      return { kind: 'video', src: trimmed };
    }
  } catch { /* fallback to link */ }
  return { kind: 'link', src: trimmed };
}

async function compressPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected photo.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format. Choose JPG, PNG, or WebP.'));
      img.onload = () => {
        const max = 260;
        const scale = Math.min(max / img.width, max / img.height, 1);
        const w = Math.max(40, Math.round(img.width * scale));
        const h = Math.max(40, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable.'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function StarRow({ rating }: { rating: number }) {
  return (
    <span className="pbs-stars-inline" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} size={14} fill={n <= rating ? 'currentColor' : 'none'} />
      ))}
    </span>
  );
}

function initialsOf(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || 'ST';
}

/* ============================================================================
   1. EXPLORE COURSES SHOWCASE: WELCOME KIT, SAMPLE CERTIFICATE, TOP 5 VIDEOS & REVIEWS
   ============================================================================ */
export function ExploreFeedbackAndCertificate() {
  const { data } = useApiResource<PublicShowcaseResponse>('/public/showcase-feedback');
  const videos = data?.videos || [];
  const reviews = data?.exploreReviews || [];

  return (
    <div className="pbs-showcase-extras">
      {/* Branded ₹2,000 Welcome Kit + Sample Verified Certification */}
      <div className="pbs-showcase-split">
        <article className="pbs-showcase-feature-panel pbs-showcase-feature-panel--navy">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Gift size={18} color="#D4A94D" />
            <span style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.1em', color: '#D4A94D', textTransform: 'uppercase' }}>
              Free Welcome Kit · Worth ₹2,000
            </span>
          </div>
          <h3>Official PBS Branded Welcome Kit Box Included</h3>
          <p>
            Every enrolled learner receives our complete branded gift box set — designed for your daily BIM studio and site practice.
          </p>
          <div className="pbs-showcase-visual">
            <img src="/brochure-assets/welcome-kit.svg" alt="PBS Branded Welcome Kit with Box, Insulated Bottle, Laptop Bag and USB Pen Drive" loading="lazy" />
          </div>
          <ul className="pbs-showcase-bullets">
            <li>Branded Gift Box</li>
            <li>PBS Insulated Steel Bottle</li>
            <li>PBS Laptop Backpack / Bag</li>
            <li>Branded USB Pen Drive + BIM Templates</li>
          </ul>
        </article>

        <article className="pbs-showcase-feature-panel">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Award size={18} color="#176BB7" />
            <span style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.1em', color: '#176BB7', textTransform: 'uppercase' }}>
              Sample PBS Verified Certification
            </span>
          </div>
          <h3>Online Verified Certificate with QR &amp; LinkedIn Ready</h3>
          <p>
            Earn a tamper-proof Pragmatic BIM Solution certificate upon completing lessons &amp; assessment — verifiable online by recruiters at global AEC firms.
          </p>
          <div className="pbs-showcase-visual">
            <img src="/brochure-assets/sample-certificate.svg" alt="Sample Pragmatic BIM Solution Certificate of Completion" loading="lazy" />
          </div>
          <ul className="pbs-showcase-bullets">
            <li>Unique Credential ID &amp; QR Scan</li>
            <li>One-Click LinkedIn Verification</li>
            <li>ISO 19650 &amp; LOD 350–400 Standards</li>
          </ul>
        </article>
      </div>

      {/* Top 5 Student Video Testimonials */}
      {videos.length > 0 && (
        <section className="pbs-video-section" aria-label="Our student video feedback">
          <div className="pbs-video-head">
            <div>
              <p className="pbs-editorial-kicker">Our Student Video Feedback</p>
              <h3>Hear Directly From Placed PBS Learners</h3>
              <p>Real experiences, course journeys, and placement stories shared by our students.</p>
            </div>
            <a className="pbs-text-button" href="/feedback">Share your PBS feedback →</a>
          </div>

          <div className="pbs-video-grid">
            {videos.map((item) => {
              const embed = resolveVideoEmbed(item.videoUrl);
              return (
                <article className="pbs-video-card" key={item.id}>
                  <div className="pbs-video-frame">
                    {embed.kind === 'iframe' ? (
                      <iframe
                        src={embed.src}
                        title={`${item.studentName} video feedback`}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                        loading="lazy"
                      />
                    ) : embed.kind === 'video' ? (
                      <video controls preload="metadata" src={embed.src} />
                    ) : (
                      <a className="pbs-video-external-cover" href={embed.src} target="_blank" rel="noopener noreferrer">
                        <span className="pbs-video-play-circle"><Play size={22} fill="currentColor" /></span>
                        <strong>Watch {item.studentName}’s Video</strong>
                        <span style={{ fontSize: 12, color: '#cfe0f0' }}>Opens video testimonial ↗</span>
                      </a>
                    )}
                  </div>
                  <div className="pbs-video-body">
                    <div className="pbs-video-meta-top">
                      <strong style={{ fontSize: 15, color: '#0A1D30' }}>{item.studentName}</strong>
                      <StarRow rating={item.rating} />
                    </div>
                    <p style={{ margin: 0, fontSize: 12.5, color: '#476177' }}>
                      {item.courseTitle}{item.completedAt ? ` · Completed ${item.completedAt}` : ''}
                    </p>
                    {item.placed && (item.company || item.roleTitle) && (
                      <span className="pbs-placement-tag">
                        <Briefcase size={12} />
                        Placed{item.company ? ` at ${item.company}` : ''}{item.roleTitle ? ` (${item.roleTitle})` : ''}{item.placedAt ? ` · ${item.placedAt}` : ''}
                      </span>
                    )}
                    {item.textFeedback && (
                      <p className="pbs-review-quote" style={{ fontSize: 13 }}>“{item.textFeedback.slice(0, 180)}{item.textFeedback.length > 180 ? '…' : ''}”</p>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Approved Text Reviews & Placement Journeys */}
      {reviews.length > 0 && (
        <section className="pbs-video-section" aria-label="Verified past student reviews">
          <div className="pbs-video-head">
            <div>
              <p className="pbs-editorial-kicker">Verified Alumni &amp; Placement Stories</p>
              <h3>Student Reviews &amp; Career Transitions</h3>
            </div>
            <a className="pbs-text-button" href="/feedback">Past PBS student? Submit your review →</a>
          </div>
          <div className="pbs-reviews-grid">
            {reviews.map((item) => (
              <article className="pbs-review-card" key={item.id}>
                <div className="pbs-review-author">
                  {item.photo ? (
                    <img className="pbs-review-avatar" src={item.photo} alt={item.studentName} loading="lazy" />
                  ) : (
                    <span className="pbs-review-avatar">{initialsOf(item.studentName)}</span>
                  )}
                  <div>
                    <strong style={{ display: 'block', fontSize: 14.5, color: '#0A1D30' }}>{item.studentName}</strong>
                    <span className="pbs-review-timeline">
                      {item.qualification ? `${item.qualification} · ` : ''}{item.courseTitle}
                    </span>
                  </div>
                </div>
                <StarRow rating={item.rating} />
                {item.placed && (item.company || item.roleTitle) && (
                  <span className="pbs-placement-tag">
                    <Briefcase size={12} />
                    Placed{item.company ? ` at ${item.company}` : ''}{item.roleTitle ? ` · ${item.roleTitle}` : ''}{item.placedAt ? ` (${item.placedAt})` : ''}
                  </span>
                )}
                <p className="pbs-review-quote">“{item.textFeedback}”</p>
                {item.completedAt && (
                  <span className="pbs-review-timeline">Course completed: {item.completedAt}</span>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/* ============================================================================
   2. PUBLIC SHAREABLE PAST-STUDENT FEEDBACK PAGE (/feedback)
   ============================================================================ */
export function PublicStudentFeedbackPage() {
  const { data } = useApiResource<PublicShowcaseResponse>('/public/showcase-feedback');
  const [courseId, setCourseId] = useState('');
  const [placed, setPlaced] = useState(true);
  const [rating, setRating] = useState(5);
  const [photo, setPhoto] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submittedMsg, setSubmittedMsg] = useState('');

  async function onPhotoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) { setPhoto(''); return; }
    try {
      setError('');
      setPhoto(await compressPhoto(file));
    } catch (err) {
      setError(messageFrom(err));
    }
  }

  return (
    <div className="pbs-public-feedback-shell">
      <div className="pbs-public-feedback-card">
        <div className="pbs-section-top">
          <PortalBrand />
          <a className="pbs-text-button" href="/explore"><BookOpen size={15} /> Explore courses</a>
        </div>

        <div>
          <p className="pbs-editorial-kicker">PBS Alumni &amp; Past Student Feedback</p>
          <h1 style={{ margin: '4px 0 8px', fontSize: 26, color: '#0A1D30' }}>Share Your Learning &amp; Placement Story</h1>
          <p className="pbs-muted" style={{ margin: 0 }}>
            Share your text review and optional video testimonial along with your course completion and placement journey. Once reviewed by the PBS Admin team, approved stories appear on our Explore Courses page and official Course Brochure.
          </p>
        </div>

        <FormError error={error} />

        {submittedMsg ? (
          <div className="pbs-inset pbs-live-stack" role="status">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <CheckCircle2 size={26} color="#176BB7" />
              <div>
                <h2 style={{ margin: 0, fontSize: 19, color: '#0A1D30' }}>Thank you for sharing your story!</h2>
                <p className="pbs-muted" style={{ margin: '4px 0 0' }}>{submittedMsg}</p>
              </div>
            </div>
            <div className="pbs-actions">
              <a className="pbs-button pbs-button-primary" href="/explore">Explore PBS Courses</a>
              <Button quiet onClick={() => { setSubmittedMsg(''); setPhoto(''); setVideoUrl(''); }}>Submit another response</Button>
            </div>
          </div>
        ) : (
          <form
            className="pbs-live-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              setBusy(true); setError('');
              try {
                const res = await send<{ message: string }>('/public/past-feedback', {
                  studentName: value(form, 'studentName'),
                  email: value(form, 'email'),
                  phone: value(form, 'phone'),
                  qualification: value(form, 'qualification'),
                  courseId,
                  courseTitle: value(form, 'customCourse'),
                  completedAt: value(form, 'completedAt'),
                  placed,
                  company: placed ? value(form, 'company') : '',
                  roleTitle: placed ? value(form, 'roleTitle') : '',
                  placedAt: placed ? value(form, 'placedAt') : '',
                  rating,
                  textFeedback: value(form, 'textFeedback'),
                  videoUrl: videoUrl.trim(),
                  photo,
                  consent: form.has('consent'),
                });
                setSubmittedMsg(res.message);
              } catch (problem) {
                setError(messageFrom(problem));
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="pbs-form-grid">
              <Input label="Your full name" name="studentName" maxLength={120} required placeholder="e.g. Prathamesh Desai" />
              <Input label="Email address" name="email" type="email" required placeholder="you@example.com" />
              <Input label="Phone / WhatsApp (optional)" name="phone" type="tel" placeholder="+91 98XXXXXXXX" />
              <Input label="Qualification / Branch" name="qualification" maxLength={160} placeholder="e.g. B.E. Mechanical / B.Tech Civil" />
              <Field label="PBS Course completed">
                <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                  <option value="">Other / Type course name manually</option>
                  {(data?.courses || []).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                </select>
              </Field>
              {!courseId && (
                <Input label="Course name" name="customCourse" maxLength={160} required={!courseId} placeholder="e.g. Autodesk Revit MEP / BIM Automation" />
              )}
              <Input label="When did you complete the course?" name="completedAt" maxLength={60} placeholder="e.g. Nov 2026 / Oct 2025" />
              <Field label="Overall Rating">
                <select value={rating} onChange={(e) => setRating(Number(e.target.value))}>
                  <option value={5}>★★★★★ (5 / 5 — Excellent)</option>
                  <option value={4}>★★★★☆ (4 / 5 — Very Good)</option>
                  <option value={3}>★★★☆☆ (3 / 5 — Good)</option>
                  <option value={2}>★★☆☆☆ (2 / 5 — Fair)</option>
                  <option value={1}>★☆☆☆☆ (1 / 5 — Needs improvement)</option>
                </select>
              </Field>
            </div>

            <div className="pbs-inset pbs-live-stack">
              <label className="pbs-check">
                <input type="checkbox" checked={placed} onChange={(e) => setPlaced(e.target.checked)} />
                <strong>I am currently placed / working in an AEC / BIM firm</strong>
              </label>
              {placed && (
                <div className="pbs-form-grid">
                  <Input label="Company name" name="company" maxLength={120} placeholder="e.g. Dar Al-Handasah, WSP, AECOM, Neilsoft, Pinnacle" />
                  <Input label="Designation / Role" name="roleTitle" maxLength={120} placeholder="e.g. BIM Engineer / Revit MEP Modeler" />
                  <Input label="When were you placed?" name="placedAt" maxLength={80} placeholder="e.g. Dec 2026 / Within 1 month of completion" />
                </div>
              )}
            </div>

            <Field
              label="Your Text Feedback (shown on Explore Courses & Top 5 Course Brochure)"
              note="Share how PBS mentors, live projects, and practical training helped your BIM skills and career."
            >
              <textarea name="textFeedback" rows={4} maxLength={2000} placeholder="Write your honest experience with Pragmatic BIM Solution…" />
            </Field>

            <Input
              label="Video Feedback Link (Optional — YouTube, Shorts, Google Drive, Vimeo, Loom, or MP4)"
              type="url"
              value={videoUrl}
              maxLength={500}
              placeholder="https://youtu.be/... or https://drive.google.com/file/d/.../view"
              note="Upload your 30–90 sec video on YouTube (Unlisted/Public) or Google Drive (Anyone with link) and paste the link here."
              onChange={(e) => setVideoUrl(e.target.value)}
            />

            <Field label="Your photo (optional, JPG/PNG/WebP)">
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => void onPhotoChange(e)} />
            </Field>
            {photo && <img className="pbs-review-avatar" src={photo} alt="Uploaded preview" style={{ width: 64, height: 64 }} />}

            <label className="pbs-check">
              <input type="checkbox" name="consent" required />
              I permit Pragmatic BIM Solution to publish my name, placement details, text review, and video feedback on the PBS website and course brochures after Admin approval.
            </label>

            <div className="pbs-actions">
              <button className="pbs-button pbs-button-primary" type="submit" disabled={busy}>
                <Send size={16} /> {busy ? 'Submitting…' : 'Submit Feedback'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
   3. ADMIN PAST STUDENT FEEDBACK MANAGER (APPROVE, TOP 5 VIDEO, TOP 5 BROCHURE)
   ============================================================================ */
interface AdminPastFeedbackResponse {
  items: ShowcaseFeedbackItem[];
  courses: { id: string; title: string }[];
  counts: { pending: number; approved: number; featuredVideos: number; featuredBrochure: number };
  shareUrl: string;
}

export function PastFeedbackAdmin() {
  const { data, error, refresh } = useApiResource<AdminPastFeedbackResponse>('/admin/past-feedback');
  const [editing, setEditing] = useState<ShowcaseFeedbackItem | 'new'>();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [opError, setOpError] = useState('');

  const shareUrl = data?.shareUrl || `${window.location.origin}/feedback`;

  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setNotice(`Copy this link: ${shareUrl}`);
    }
  }

  async function quickPatch(item: ShowcaseFeedbackItem, patch: Record<string, unknown>, msg: string) {
    setBusyId(item.id); setOpError(''); setNotice('');
    try {
      await send(`/admin/past-feedback/${item.id}`, patch, 'PATCH');
      setNotice(msg);
      await refresh();
    } catch (e) {
      setOpError(messageFrom(e));
    } finally {
      setBusyId('');
    }
  }

  async function removeItem(item: ShowcaseFeedbackItem) {
    if (!window.confirm(`Delete feedback from ${item.studentName}?`)) return;
    setBusyId(item.id); setOpError(''); setNotice('');
    try {
      await send(`/admin/past-feedback/${item.id}`, undefined, 'DELETE');
      setNotice(`Removed feedback from ${item.studentName}.`);
      await refresh();
    } catch (e) {
      setOpError(messageFrom(e));
    } finally {
      setBusyId('');
    }
  }

  return (
    <div className="pbs-live-stack">
      <div className="pbs-kpi-strip">
        <div className="pbs-kpi-tile"><strong>{data?.counts.pending ?? 0}</strong><span>Pending Approval</span></div>
        <div className="pbs-kpi-tile"><strong>{data?.counts.approved ?? 0}</strong><span>Approved Reviews</span></div>
        <div className="pbs-kpi-tile"><strong>{data?.counts.featuredVideos ?? 0} / 5</strong><span>Top 5 Video Feedback (Explore)</span></div>
        <div className="pbs-kpi-tile"><strong>{data?.counts.featuredBrochure ?? 0} / 5</strong><span>Top 5 Text Feedback (Brochure)</span></div>
      </div>

      <Panel
        title="Past Student Feedback (Video & Text · Explore & Brochure Top 5)"
        action={
          <div className="pbs-actions">
            <Button quiet onClick={() => setInviteOpen(true)}><Mail size={15} /> Mail link to past students</Button>
            <Button onClick={() => setEditing('new')}><Plus size={15} /> Add past student feedback</Button>
          </div>
        }
      >
        <div className="pbs-share-bar">
          <strong style={{ fontSize: 13 }}>Public feedback link:</strong>
          <code>{shareUrl}</code>
          <Button quiet onClick={() => void copyShareLink()}>
            {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied!' : 'Copy link'}
          </Button>
          <a className="pbs-text-button" href="/feedback" target="_blank" rel="noopener noreferrer">
            Open form <ExtIcon size={13} />
          </a>
        </div>

        <FormError error={error || opError} />
        {notice && <p className="pbs-form-status" role="status">{notice}</p>}

        {data && !data.items.length && (
          <Empty title="No past student feedback yet">
            Copy or email the public link above to past students, or click <strong>Add past student feedback</strong> to publish your top 5 video and brochure reviews immediately.
          </Empty>
        )}

        <div className="pbs-live-stack">
          {data?.items.map((item) => (
            <article className="pbs-admin-fb-card" key={item.id}>
              <div className="pbs-section-top">
                <div className="pbs-review-author">
                  {item.photo ? (
                    <img className="pbs-review-avatar" src={item.photo} alt={item.studentName} />
                  ) : (
                    <span className="pbs-review-avatar">{initialsOf(item.studentName)}</span>
                  )}
                  <div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 15 }}>{item.studentName}</strong>
                      <Status value={item.status} />
                      <StarRow rating={item.rating} />
                      {item.videoUrl && <span className="pbs-assignment-chip"><Video size={12} /> Has Video</span>}
                    </div>
                    <p className="pbs-muted pbs-small" style={{ margin: '3px 0 0' }}>
                      {item.courseTitle}{item.completedAt ? ` · Completed ${item.completedAt}` : ''}
                      {item.qualification ? ` · ${item.qualification}` : ''}
                      {item.email ? ` · ${item.email}` : ''}
                    </p>
                    {item.placed && (item.company || item.roleTitle) && (
                      <p style={{ margin: '4px 0 0' }}>
                        <span className="pbs-placement-tag">
                          <Briefcase size={12} />
                          Placed{item.company ? ` at ${item.company}` : ''}{item.roleTitle ? ` (${item.roleTitle})` : ''}{item.placedAt ? ` · ${item.placedAt}` : ''}
                        </span>
                      </p>
                    )}
                  </div>
                </div>
                <div className="pbs-actions">
                  {item.status !== 'approved' && (
                    <Button
                      disabled={busyId === item.id}
                      onClick={() => void quickPatch(item, { status: 'approved', showOnExplore: true }, `Approved ${item.studentName}'s feedback for Explore Courses.`)}
                    >
                      <CheckCircle2 size={14} /> Approve &amp; Publish
                    </Button>
                  )}
                  <Button quiet disabled={busyId === item.id} onClick={() => setEditing(item)}><Pencil size={14} /> Edit</Button>
                  <Button quiet disabled={busyId === item.id} onClick={() => void removeItem(item)}><Trash2 size={14} /> Delete</Button>
                </div>
              </div>

              {item.textFeedback && <p className="pbs-review-quote">“{item.textFeedback}”</p>}
              {item.videoUrl && (
                <p className="pbs-small" style={{ margin: 0 }}>
                  <strong>Video link:</strong>{' '}
                  <a href={item.videoUrl} target="_blank" rel="noopener noreferrer">{item.videoUrl}</a>
                </p>
              )}

              {item.status === 'approved' && (
                <div className="pbs-admin-fb-toggles">
                  <label className="pbs-check">
                    <input
                      type="checkbox"
                      disabled={busyId === item.id}
                      checked={item.showOnExplore}
                      onChange={(e) => void quickPatch(item, { showOnExplore: e.target.checked }, 'Updated Explore Courses visibility.')}
                    />
                    Show text on Explore Courses
                  </label>
                  <label className="pbs-check">
                    <input
                      type="checkbox"
                      disabled={busyId === item.id || !item.videoUrl}
                      checked={item.featuredVideo}
                      onChange={(e) => void quickPatch(item, { featuredVideo: e.target.checked }, 'Updated Top 5 Video Feedback selection.')}
                    />
                    Top 5 Video Feedback (Explore){!item.videoUrl ? ' (add video URL first)' : ''}
                  </label>
                  <label className="pbs-check">
                    <input
                      type="checkbox"
                      disabled={busyId === item.id || !item.textFeedback}
                      checked={item.featuredBrochure}
                      onChange={(e) => void quickPatch(item, { featuredBrochure: e.target.checked }, 'Updated Top 5 Brochure Text Feedback selection.')}
                    />
                    Top 5 Text Feedback (Course Brochure)
                  </label>
                </div>
              )}
            </article>
          ))}
        </div>
      </Panel>

      {editing && data && (
        <AdminPastFeedbackDialog
          item={editing === 'new' ? undefined : editing}
          courses={data.courses}
          onClose={() => setEditing(undefined)}
          onSaved={async () => {
            setEditing(undefined);
            setNotice('Past student feedback saved.');
            await refresh();
          }}
        />
      )}

      {inviteOpen && (
        <DialogForm
          title="Circulate feedback link by email"
          detail={`Sends your public feedback form (${shareUrl}) so past students can submit text & video reviews.`}
          submit="Send feedback request emails"
          wide
          onClose={() => setInviteOpen(false)}
          onSubmit={async (form) => {
            const res = await send<{ sent: number; failed: number }>('/admin/past-feedback/send-invite', {
              recipients: value(form, 'recipients'),
              includeAlumni: form.has('includeAlumni'),
            });
            setInviteOpen(false);
            setNotice(`Feedback invitation emails sent: ${res.sent} delivered${res.failed ? `, ${res.failed} failed` : ''}.`);
          }}
        >
          <label className="pbs-check">
            <input type="checkbox" name="includeAlumni" defaultChecked />
            Include all verified past / offline alumni emails saved in PBS (up to 50)
          </label>
          <Field
            label="Additional past student emails (optional)"
            note="One email per line, optionally followed by a comma and name (e.g. student@gmail.com, Prathamesh Desai)."
          >
            <textarea name="recipients" rows={4} maxLength={8000} placeholder="student@gmail.com, Student Name" />
          </Field>
        </DialogForm>
      )}
    </div>
  );
}

function AdminPastFeedbackDialog({
  item,
  courses,
  onClose,
  onSaved,
}: {
  item?: ShowcaseFeedbackItem;
  courses: { id: string; title: string }[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [courseId, setCourseId] = useState(item?.courseId || courses[0]?.id || '');
  const [placed, setPlaced] = useState(item ? item.placed : true);
  const [photo, setPhoto] = useState(item?.photo || '');
  const [photoErr, setPhotoErr] = useState('');

  async function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try { setPhotoErr(''); setPhoto(await compressPhoto(file)); } catch (err) { setPhotoErr(messageFrom(err)); }
  }

  return (
    <DialogForm
      title={item ? `Edit feedback — ${item.studentName}` : 'Add past student feedback'}
      submit={item ? 'Save changes' : 'Save & publish feedback'}
      wide
      onClose={onClose}
      onSubmit={async (form) => {
        const payload = {
          studentName: value(form, 'studentName'),
          email: value(form, 'email'),
          phone: value(form, 'phone'),
          qualification: value(form, 'qualification'),
          courseId,
          courseTitle: value(form, 'customCourse'),
          completedAt: value(form, 'completedAt'),
          placed,
          company: placed ? value(form, 'company') : '',
          roleTitle: placed ? value(form, 'roleTitle') : '',
          placedAt: placed ? value(form, 'placedAt') : '',
          rating: Number(value(form, 'rating') || 5),
          textFeedback: value(form, 'textFeedback'),
          videoUrl: value(form, 'videoUrl'),
          photo,
          status: item ? value(form, 'status') : 'approved',
          showOnExplore: form.has('showOnExplore'),
          featuredVideo: form.has('featuredVideo'),
          featuredBrochure: form.has('featuredBrochure'),
          displayOrder: Number(value(form, 'displayOrder') || 10),
        };
        if (item) await send(`/admin/past-feedback/${item.id}`, payload, 'PATCH');
        else await send('/admin/past-feedback', payload);
        await onSaved();
      }}
    >
      <FormError error={photoErr} />
      <div className="pbs-form-grid">
        <Input label="Student name" name="studentName" defaultValue={item?.studentName} maxLength={120} required />
        <Input label="Email (optional)" name="email" type="email" defaultValue={item?.email} />
        <Input label="Phone (optional)" name="phone" type="tel" defaultValue={item?.phone} />
        <Input label="Qualification" name="qualification" defaultValue={item?.qualification} maxLength={160} placeholder="e.g. B.E. Civil / Mechanical" />
        <Field label="Course">
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">Other / custom course name</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </Field>
        {!courseId && <Input label="Custom course name" name="customCourse" defaultValue={item?.courseTitle} maxLength={160} />}
        <Input label="Course completed date" name="completedAt" defaultValue={item?.completedAt} maxLength={60} placeholder="e.g. Nov 2026" />
        <Field label="Rating">
          <select name="rating" defaultValue={String(item?.rating ?? 5)}>
            <option value="5">5 Stars</option><option value="4">4 Stars</option><option value="3">3 Stars</option><option value="2">2 Stars</option><option value="1">1 Star</option>
          </select>
        </Field>
      </div>

      <label className="pbs-check">
        <input type="checkbox" checked={placed} onChange={(e) => setPlaced(e.target.checked)} />
        Student placed in AEC / BIM company
      </label>
      {placed && (
        <div className="pbs-form-grid">
          <Input label="Company" name="company" defaultValue={item?.company} maxLength={120} placeholder="e.g. DAR, WSP, AECOM, Neilsoft, Pinnacle" />
          <Input label="Designation / Role" name="roleTitle" defaultValue={item?.roleTitle} maxLength={120} placeholder="e.g. BIM Engineer" />
          <Input label="When placed" name="placedAt" defaultValue={item?.placedAt} maxLength={80} placeholder="e.g. Dec 2026 / 1 month after course" />
        </div>
      )}

      <Field label="Text feedback"><textarea name="textFeedback" rows={4} maxLength={2000} defaultValue={item?.textFeedback} /></Field>
      <Input label="Video feedback URL (YouTube, Google Drive, Vimeo, Loom, MP4)" name="videoUrl" type="url" defaultValue={item?.videoUrl} maxLength={500} />

      <div className="pbs-form-grid">
        <Input label="Display priority (1 = first)" name="displayOrder" type="number" min="1" max="999" defaultValue={item?.displayOrder ?? 10} />
        {item && (
          <Field label="Approval status">
            <select name="status" defaultValue={item.status}>
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
              <option value="rejected">Hidden / Rejected</option>
            </select>
          </Field>
        )}
      </div>

      <Field label="Student photo (optional)">
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => void onPhoto(e)} />
      </Field>

      <label className="pbs-check"><input type="checkbox" name="showOnExplore" defaultChecked={item ? item.showOnExplore : true} /> Show text review on Explore Courses</label>
      <label className="pbs-check"><input type="checkbox" name="featuredVideo" defaultChecked={item ? item.featuredVideo : false} /> Feature in Top 5 Video Feedback on Explore Courses</label>
      <label className="pbs-check"><input type="checkbox" name="featuredBrochure" defaultChecked={item ? item.featuredBrochure : false} /> Include in Top 5 Text Feedback on Course Brochure PDF</label>
    </DialogForm>
  );
}

/* ============================================================================
   4. ADMIN BROCHURE LEAD DELETE PANEL (SINGLE & BULK DELETE)
   ============================================================================ */
export function LeadDeletePanel({ onDeleted }: { onDeleted: () => void }) {
  const { data, error, refresh } = useApiResource<{ leads: CourseLead[] }>('/admin/leads');
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [opError, setOpError] = useState('');
  const [notice, setNotice] = useState('');

  const leads = data?.leads || [];
  const filtered = leads.filter((l) =>
    `${l.name} ${l.email} ${l.phone} ${l.courseTitle}`.toLowerCase().includes(query.trim().toLowerCase())
  );

  async function deleteOne(lead: CourseLead) {
    if (!window.confirm(`Permanently delete lead "${lead.name}" (${lead.email})?`)) return;
    setBusy(true); setOpError(''); setNotice('');
    try {
      await send(`/admin/leads/${lead.id}`, undefined, 'DELETE');
      setSelected((prev) => prev.filter((id) => id !== lead.id));
      setNotice(`Deleted brochure lead ${lead.name}.`);
      await refresh();
      onDeleted();
    } catch (e) {
      setOpError(messageFrom(e));
    } finally {
      setBusy(false);
    }
  }

  async function deleteSelected() {
    if (!selected.length) return;
    if (!window.confirm(`Permanently delete ${selected.length} selected brochure lead(s)?`)) return;
    setBusy(true); setOpError(''); setNotice('');
    try {
      const res = await send<{ deleted: number }>('/admin/leads/bulk-delete', { ids: selected });
      setSelected([]);
      setNotice(`Deleted ${res.deleted} brochure lead(s).`);
      await refresh();
      onDeleted();
    } catch (e) {
      setOpError(messageFrom(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Delete Brochure Lead Student Data"
      action={
        <div className="pbs-actions">
          {selected.length > 0 && (
            <Button disabled={busy} onClick={() => void deleteSelected()}>
              <Trash2 size={14} /> Delete selected ({selected.length})
            </Button>
          )}
          <Button quiet disabled={busy} onClick={() => void refresh()}><RefreshCw size={14} /> Refresh</Button>
        </div>
      }
    >
      <p className="pbs-muted">
        Remove test inquiries, duplicate entries, or lead records permanently. Whenever a prospective student downloads a brochure, PBS automatically sends them a branded <strong>Thanks for your inquiry</strong> email via your connected mailbox.
      </p>
      <FormError error={error || opError} />
      {notice && <p className="pbs-form-status" role="status">{notice}</p>}
      <Input label="Filter leads to delete" value={query} placeholder="Search by name, email, phone or course…" onChange={(e) => setQuery(e.target.value)} />
      {!filtered.length ? (
        <Empty title="No matching brochure leads" />
      ) : (
        <div className="pbs-table-scroll">
          <table className="pbs-table">
            <thead>
              <tr>
                <th style={{ width: 36 }}>
                  <input
                    type="checkbox"
                    aria-label="Select all visible leads"
                    checked={filtered.length > 0 && filtered.every((l) => selected.includes(l.id))}
                    onChange={(e) => setSelected(e.target.checked ? filtered.map((l) => l.id) : [])}
                  />
                </th>
                <th>Lead Student</th>
                <th>Course</th>
                <th>Date</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((lead) => (
                <tr key={lead.id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.includes(lead.id)}
                      onChange={(e) => setSelected((prev) => e.target.checked ? [...prev, lead.id] : prev.filter((id) => id !== lead.id))}
                    />
                  </td>
                  <td><strong>{lead.name}</strong><small>{lead.email}{lead.phone ? ` · ${lead.phone}` : ''}</small></td>
                  <td>{lead.courseTitle}</td>
                  <td><small>{dateLabel(lead.updatedAt || lead.createdAt)}</small></td>
                  <td>
                    <Button quiet disabled={busy} onClick={() => void deleteOne(lead)}>
                      <Trash2 size={14} /> Delete
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
