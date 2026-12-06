import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Award, BookOpen, Briefcase, Check, CheckCircle2, Cloud, Copy, Download, ExternalLink as ExtIcon,
  FileText, Gift, Mail, Maximize2, Pause, Pencil, Play, Plus, RefreshCw, RotateCcw, Send, Star, Trash2, Upload, Video, Volume2, VolumeX
} from 'lucide-react';
import { PortalBrand, PortalDialog } from '../components/student-dashboard/PortalUI';
import type { CertificateTemplate } from './academy-types';
import { messageFrom, send } from './api';
import { useBranding } from './Branding';
import type { CourseLead } from './education-types';
import { clearSampleCertificateCache, convertSampleCertFileToDataUrl, renderOfficialSampleCertificatePng } from './sample-certificate-render';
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
  hostedVideoUrl: string;
  playbackUrl: string;
  hasVideo?: boolean;
  videoMode?: 'stream' | 'embed' | 'none';
  streamUrl?: string;
  posterUrl?: string;
  previewEmbedUrl?: string;
  playEmbedUrl?: string;
  embedProvider?: 'gdrive' | 'youtube' | 'vimeo' | 'loom' | 'none';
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
  sampleTemplate?: CertificateTemplate;
  hasCustomSampleCertificate?: boolean;
  sampleCertificateUrl?: string;
}

export function directDownloadUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'drive.google.com') {
      const match = u.pathname.match(/\/file\/d\/([^/]+)/);
      const id = match?.[1] || u.searchParams.get('id') || '';
      if (id) return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
    }
    if (host.endsWith('sharepoint.com') || host === '1drv.ms' || host === 'onedrive.live.com') {
      u.searchParams.set('download', '1');
      return u.toString();
    }
  } catch { /* fallback */ }
  return trimmed;
}

async function compressImage(file: File, maxDim: number, quality = 0.85): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format. Choose JPG, PNG, or WebP.'));
      img.onload = () => {
        const scale = Math.min(maxDim / img.width, maxDim / img.height, 1);
        const w = Math.max(40, Math.round(img.width * scale));
        const h = Math.max(40, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable.'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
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
        <Star key={n} size={13} fill={n <= rating ? 'currentColor' : 'none'} />
      ))}
    </span>
  );
}

function initialsOf(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || 'ST';
}

function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/* ============================================================================
   AUTO-PLAYING, LOCKED VIDEO PREVIEW CARD (NO RATIO BADGE, NO EXTERNAL LINKS)
   ============================================================================ */
function PortraitVideoCard({
  item,
  isUnmuted,
  onToggleAudio,
  onOpenModal,
}: {
  item: ShowcaseFeedbackItem;
  isUnmuted: boolean;
  onToggleAudio: (id: string) => void;
  onOpenModal: (item: ShowcaseFeedbackItem) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [streamFailed, setStreamFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);

  const canStream = item.videoMode === 'stream' && Boolean(item.streamUrl) && !streamFailed;
  const canEmbedPreview = item.videoMode === 'embed' && Boolean(item.previewEmbedUrl);
  const posterSrc = (!posterFailed && item.posterUrl) ? item.posterUrl : item.photo;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !isUnmuted;
    if (isUnmuted) {
      void el.play().catch(() => {});
    }
  }, [isUnmuted]);

  return (
    <article
      className="pbs-portrait-card"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="pbs-portrait-frame"
        onContextMenu={(e) => e.preventDefault()}
      >
        {canStream ? (
          <>
            <video
              ref={videoRef}
              className="pbs-portrait-live-video"
              src={item.streamUrl}
              poster={posterSrc || undefined}
              autoPlay
              muted={!isUnmuted}
              loop
              playsInline
              preload="metadata"
              controlsList="nodownload noplaybackrate noremoteplayback"
              disablePictureInPicture
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              onError={() => setStreamFailed(true)}
            />
            <button
              type="button"
              className="pbs-video-click-shield"
              aria-label={`Play ${item.studentName} story`}
              onClick={() => onOpenModal(item)}
            />
            <div className="pbs-portrait-top-overlay">
              <StarRow rating={item.rating} />
            </div>
            <div className="pbs-portrait-bottom-controls">
              <button
                type="button"
                className="pbs-video-mini-btn"
                aria-label={isUnmuted ? 'Mute video' : 'Unmute video'}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleAudio(item.id);
                }}
              >
                {isUnmuted ? <Volume2 size={15} /> : <VolumeX size={15} />}
                <span>{isUnmuted ? 'Sound On' : 'Tap for Sound'}</span>
              </button>
              <button
                type="button"
                className="pbs-video-mini-icon"
                aria-label={`Expand ${item.studentName} video`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenModal(item);
                }}
              >
                <Maximize2 size={14} />
              </button>
            </div>
          </>
        ) : canEmbedPreview ? (
          <>
            <iframe
              className="pbs-portrait-embed-preview"
              src={item.previewEmbedUrl}
              title={`${item.studentName} preview`}
              allow="autoplay; encrypted-media; picture-in-picture"
              tabIndex={-1}
            />
            {/* Full lock layer so visitors cannot click YouTube/Vimeo links — clicking plays inside our locked modal */}
            <button
              type="button"
              className="pbs-video-click-shield"
              aria-label={`Watch ${item.studentName} story`}
              onClick={() => onOpenModal(item)}
            >
              <span className="pbs-video-play-circle pbs-video-play-circle--sm">
                <Play size={20} fill="currentColor" style={{ marginLeft: 2 }} />
              </span>
            </button>
            <div className="pbs-portrait-top-overlay">
              <StarRow rating={item.rating} />
            </div>
          </>
        ) : (
          <button
            type="button"
            className="pbs-portrait-poster"
            aria-label={`Play video feedback from ${item.studentName}`}
            onClick={() => onOpenModal(item)}
          >
            {posterSrc && (
              <img
                className="pbs-portrait-poster-bg"
                src={posterSrc}
                alt=""
                loading="lazy"
                draggable={false}
                onError={() => setPosterFailed(true)}
              />
            )}
            <span className="pbs-portrait-poster-scrim" aria-hidden="true" />
            <div className="pbs-portrait-top-overlay">
              <StarRow rating={item.rating} />
            </div>
            <div className="pbs-portrait-play-wrap">
              <span className="pbs-video-play-circle"><Play size={24} fill="currentColor" style={{ marginLeft: 3 }} /></span>
              <span className="pbs-portrait-play-label">Play Story</span>
            </div>
          </button>
        )}
      </div>

      {/* Student feedback & info directly below video box */}
      <div className="pbs-portrait-body">
        <div className="pbs-video-meta-top">
          <strong style={{ fontSize: 14, color: '#0A1D30' }}>{item.studentName}</strong>
        </div>
        <p style={{ margin: 0, fontSize: 11.5, color: '#476177', lineHeight: 1.35 }}>
          {item.qualification ? `${item.qualification} · ` : ''}{item.courseTitle}
          {item.completedAt ? ` · ${item.completedAt}` : ''}
        </p>
        {item.placed && (item.company || item.roleTitle) && (
          <span className="pbs-placement-tag">
            <Briefcase size={11} />
            {item.company ? `Placed at ${item.company}` : 'Placed'}
            {item.roleTitle ? ` (${item.roleTitle})` : ''}
            {item.placedAt ? ` · ${item.placedAt}` : ''}
          </span>
        )}
        {item.textFeedback && (
          <p className="pbs-review-quote" style={{ fontSize: 12.2 }}>
            “{item.textFeedback.length > 155 ? `${item.textFeedback.slice(0, 155)}…` : item.textFeedback}”
          </p>
        )}
      </div>
    </article>
  );
}

/* ============================================================================
   LOCKED MODAL VIDEO PLAYER (CUSTOM CONTROLS, NO DOWNLOAD, NO EXTERNAL LINKS)
   ============================================================================ */
function LockedVideoPlayer({ item }: { item: ShowcaseFeedbackItem }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [streamFailed, setStreamFailed] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const useNative = item.videoMode === 'stream' && Boolean(item.streamUrl) && !streamFailed;

  function togglePlay() {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      el.pause();
      setPlaying(false);
    }
  }

  function toggleMute() {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setMuted(el.muted);
  }

  function seekTo(next: number) {
    const el = videoRef.current;
    if (!el || !Number.isFinite(next)) return;
    el.currentTime = next;
    setCurrentTime(next);
  }

  if (useNative) {
    return (
      <div
        className="pbs-portrait-modal-player"
        onContextMenu={(e) => e.preventDefault()}
      >
        <video
          ref={videoRef}
          src={item.streamUrl}
          poster={item.posterUrl || item.photo || undefined}
          autoPlay
          playsInline
          controlsList="nodownload noplaybackrate noremoteplayback"
          disablePictureInPicture
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          onClick={togglePlay}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
          onError={() => setStreamFailed(true)}
        />
        <div className="pbs-locked-controls" onContextMenu={(e) => e.preventDefault()}>
          <button
            type="button"
            className="pbs-locked-ctrl-btn"
            aria-label={playing ? 'Pause video' : 'Play video'}
            onClick={togglePlay}
          >
            {playing ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}
          </button>
          <input
            type="range"
            className="pbs-locked-seek"
            min={0}
            max={duration > 0 ? duration : 100}
            step={0.1}
            value={Math.min(currentTime, duration > 0 ? duration : 100)}
            aria-label="Seek video"
            onChange={(e) => seekTo(Number(e.target.value))}
          />
          <span className="pbs-locked-time">{formatClock(currentTime)}</span>
          <button
            type="button"
            className="pbs-locked-ctrl-btn"
            aria-label={muted ? 'Unmute' : 'Mute'}
            onClick={toggleMute}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </div>
      </div>
    );
  }

  if (item.playEmbedUrl) {
    return (
      <div
        className="pbs-portrait-modal-player"
        onContextMenu={(e) => e.preventDefault()}
      >
        <iframe
          src={item.playEmbedUrl}
          title={`${item.studentName} student story`}
          allow="autoplay; encrypted-media; picture-in-picture"
          sandbox="allow-scripts allow-same-origin allow-presentation"
        />
        {/* Transparent corner/bar shields lock pop-out buttons (Drive top-right pop-out, YouTube title & logo) so users can only play */}
        <span className="pbs-embed-lock-top" aria-hidden="true" />
        {item.embedProvider === 'youtube' && <span className="pbs-embed-lock-yt-logo" aria-hidden="true" />}
      </div>
    );
  }

  return (
    <div className="pbs-portrait-modal-player pbs-portrait-modal-unavailable">
      <p style={{ color: '#e6eff7', fontSize: 13, textAlign: 'center', padding: 18 }}>
        Video preview is currently processing. Please check back shortly.
      </p>
    </div>
  );
}

/* ============================================================================
   1. EXPLORE COURSES SHOWCASE (PBS WEBSITE THEME):
      - OFFICIAL LIVE PREVIEW CERTIFICATE (synced with Certificate Signatures & Details, or custom uploaded PDF/Image)
      - AUTO-PLAYING LOCKED VIDEO STORIES (no ratio tag, no external links)
      - DEDUPLICATED TEXT REVIEWS
   ============================================================================ */
export function ExploreFeedbackAndCertificate() {
  const { brand } = useBranding();
  const { data } = useApiResource<PublicShowcaseResponse>('/public/showcase-feedback');
  const [livePreviewPng, setLivePreviewPng] = useState('');
  const [viewMode, setViewMode] = useState<'scroll' | 'grid'>('scroll');
  const [scrollPaused, setScrollPaused] = useState(false);
  const [unmutedId, setUnmutedId] = useState('');
  const [activeVideo, setActiveVideo] = useState<ShowcaseFeedbackItem | null>(null);

  const videos = data?.videos || [];
  const videoIdSet = new Set(videos.map((v) => v.id));
  const videoPersonSet = new Set(videos.map((v) => `${v.studentName.trim().toLowerCase()}|${v.courseTitle.trim().toLowerCase()}`));
  const reviews = (data?.exploreReviews || []).filter(
    (r) => !videoIdSet.has(r.id) && !videoPersonSet.has(`${r.studentName.trim().toLowerCase()}|${r.courseTitle.trim().toLowerCase()}`)
  );

  const customCertUrl = data?.sampleCertificateUrl || '';
  const sampleCourseTitle = data?.courses?.[0]?.title || 'Autodesk Revit MEP';

  useEffect(() => {
    if (customCertUrl || !data) return;
    let mounted = true;
    void renderOfficialSampleCertificatePng(brand, data.sampleTemplate, undefined, sampleCourseTitle).then((url) => {
      if (mounted && url) setLivePreviewPng(url);
    });
    return () => { mounted = false; };
  }, [brand, data, customCertUrl, sampleCourseTitle]);

  const displayedCertSrc = customCertUrl || livePreviewPng || '/brochure-assets/sample-certificate.svg';

  function handleToggleCardAudio(id: string) {
    setUnmutedId((prev) => (prev === id ? '' : id));
  }

  function handleOpenModal(item: ShowcaseFeedbackItem) {
    setUnmutedId('');
    setActiveVideo(item);
  }

  return (
    <div className="pbs-showcase-extras">
      {/* Executive Navy & Gold Certificate Showcase matching PBS Website Theme */}
      <section className="pbs-cert-showcase" aria-label="Official Pragmatic BIM Solution Sample Certificate">
        <div className="pbs-cert-visual-frame">
          <img
            src={displayedCertSrc}
            alt="Official Pragmatic BIM Solution Certificate of Completion Sample"
            loading="lazy"
          />
        </div>

        <div className="pbs-cert-copy">
          <span className="pbs-cert-kicker"><Award size={16} /> Official PBS Verified Certification</span>
          <h3>Your Official Certificate of Completion</h3>
          <p>
            Every graduate who completes their lessons, industrial practice assignments, and assessment receives this official Pragmatic BIM Solution credential — complete with a unique credential reference, PBS Authorized Record seal, and instant online verification for recruiters.
          </p>
          <ul className="pbs-cert-points">
            <li><span className="pbs-cert-bullet-dot" aria-hidden="true" />Unique PBS-CERT credential reference verifiable online at student.pragmaticbim.com</li>
            <li><span className="pbs-cert-bullet-dot" aria-hidden="true" />Official PBS Authorized Record seal &amp; dual authorized academic signatories</li>
            <li><span className="pbs-cert-bullet-dot" aria-hidden="true" />One-click LinkedIn Licenses &amp; Certifications integration for global AEC hiring teams</li>
            <li><span className="pbs-cert-bullet-dot" aria-hidden="true" />Documents verified training duration, course specialization &amp; ISO 19650 workflows</li>
          </ul>
          <div className="pbs-cert-kit-strip">
            <Gift size={18} color="#D4A94D" style={{ flexShrink: 0 }} />
            <span>
              <strong>Free Welcome Kit Worth ₹2,000 Included:</strong> Branded PBS Backpack, Insulated Bottle, Diary, Pen &amp; USB Pen Drive with BIM Templates &amp; Families.
            </span>
          </div>
        </div>
      </section>

      {/* Auto-Playing Locked Student Video Testimonials */}
      {videos.length > 0 && (
        <section className="pbs-video-section" aria-label="Our student video feedback">
          <div className="pbs-video-head">
            <div>
              <p className="pbs-editorial-kicker">Our Student Video Stories</p>
              <h3>Hear Directly From Placed PBS Learners</h3>
              <p>Tap any video to listen or watch full story directly here.</p>
            </div>
            <div className="pbs-showcase-video-actions">
              {videos.length > 1 && (
                <Button
                  quiet
                  onClick={() => setViewMode((m) => (m === 'scroll' ? 'grid' : 'scroll'))}
                >
                  {viewMode === 'scroll' ? 'Show grid view' : 'Continuous scroll'}
                </Button>
              )}
              {viewMode === 'scroll' && videos.length > 1 && (
                <Button quiet onClick={() => setScrollPaused((p) => !p)}>
                  {scrollPaused ? <Play size={14} /> : <Pause size={14} />}
                  {scrollPaused ? 'Resume' : 'Pause'}
                </Button>
              )}
              <a className="pbs-text-button" href="/feedback">Share your feedback →</a>
            </div>
          </div>

          {viewMode === 'scroll' && videos.length >= 2 ? (
            <div className="pbs-portrait-stage">
              <div className={`pbs-portrait-track ${scrollPaused || activeVideo || unmutedId ? 'is-paused' : ''}`}>
                {videos.map((item) => (
                  <PortraitVideoCard
                    key={`a:${item.id}`}
                    item={item}
                    isUnmuted={unmutedId === item.id}
                    onToggleAudio={handleToggleCardAudio}
                    onOpenModal={handleOpenModal}
                  />
                ))}
                {videos.map((item) => (
                  <PortraitVideoCard
                    key={`b:${item.id}`}
                    item={item}
                    isUnmuted={false}
                    onToggleAudio={handleToggleCardAudio}
                    onOpenModal={handleOpenModal}
                  />
                ))}
              </div>
            </div>
          ) : (
            <div className="pbs-portrait-stage pbs-portrait-stage--grid">
              <div className="pbs-portrait-grid-5">
                {videos.map((item) => (
                  <PortraitVideoCard
                    key={item.id}
                    item={item}
                    isUnmuted={unmutedId === item.id}
                    onToggleAudio={handleToggleCardAudio}
                    onOpenModal={handleOpenModal}
                  />
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Text-only Student Reviews (Excludes anyone already shown in Videos) */}
      {reviews.length > 0 && (
        <section className="pbs-video-section" aria-label="Verified past student reviews">
          <div className="pbs-video-head">
            <div>
              <p className="pbs-editorial-kicker">More Alumni Reviews &amp; Placement Stories</p>
              <h3>Verified Written Feedback</h3>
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

      {/* Focused Locked Video Player Dialog (Zero External Links) */}
      {activeVideo && (
        <PortalDialog
          title={`${activeVideo.studentName} — Student Story`}
          className="pbs-dialog-wide"
          onClose={() => setActiveVideo(null)}
        >
          <div className="pbs-portrait-modal-layout">
            <LockedVideoPlayer item={activeVideo} />
            <div className="pbs-live-stack">
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0, fontSize: 21, color: '#0A1D30' }}>{activeVideo.studentName}</h3>
                  <StarRow rating={activeVideo.rating} />
                </div>
                <p className="pbs-muted" style={{ margin: '4px 0 0' }}>
                  {activeVideo.qualification ? `${activeVideo.qualification} · ` : ''}{activeVideo.courseTitle}
                  {activeVideo.completedAt ? ` · Completed ${activeVideo.completedAt}` : ''}
                </p>
              </div>
              {activeVideo.placed && (activeVideo.company || activeVideo.roleTitle) && (
                <span className="pbs-placement-tag">
                  <Briefcase size={13} />
                  Placed{activeVideo.company ? ` at ${activeVideo.company}` : ''}{activeVideo.roleTitle ? ` (${activeVideo.roleTitle})` : ''}{activeVideo.placedAt ? ` · ${activeVideo.placedAt}` : ''}
                </span>
              )}
              {activeVideo.textFeedback && (
                <div className="pbs-inset">
                  <p className="pbs-review-quote" style={{ fontSize: 14 }}>“{activeVideo.textFeedback}”</p>
                </div>
              )}
              <div className="pbs-actions">
                <Button quiet onClick={() => setActiveVideo(null)}>Close</Button>
              </div>
            </div>
          </div>
        </PortalDialog>
      )}
    </div>
  );
}

/* ============================================================================
   2. ADMIN SAMPLE CERTIFICATE MANAGER (LIVE PREVIEW BY DEFAULT + OPTIONAL PDF/IMAGE UPLOAD)
   ============================================================================ */
export function SampleCertificateAdmin({ refreshTick = 0, onChanged }: { refreshTick?: number; onChanged?: () => void }) {
  const { brand } = useBranding();
  const { data, error, refresh } = useApiResource<PublicShowcaseResponse>('/public/showcase-feedback');
  const [livePreviewPng, setLivePreviewPng] = useState('');
  const [busy, setBusy] = useState(false);
  const [opError, setOpError] = useState('');
  const [notice, setNotice] = useState('');

  const customUrl = data?.sampleCertificateUrl || '';
  const sampleCourseTitle = data?.courses?.[0]?.title || 'Autodesk Revit MEP';

  useEffect(() => {
    if (refreshTick > 0) {
      clearSampleCertificateCache();
      void refresh();
    }
  }, [refreshTick, refresh]);

  useEffect(() => {
    if (customUrl || !data) return;
    let active = true;
    void renderOfficialSampleCertificatePng(brand, data.sampleTemplate, undefined, sampleCourseTitle).then((url) => {
      if (active && url) setLivePreviewPng(url);
    });
    return () => { active = false; };
  }, [brand, data, customUrl, sampleCourseTitle]);

  async function handleUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true); setOpError(''); setNotice('');
    try {
      const image = await convertSampleCertFileToDataUrl(file);
      await send('/admin/showcase-assets/sample-certificate', { image }, 'PUT');
      setNotice('Custom sample certificate saved! It is now live on both Explore Courses and every downloaded Course Brochure PDF.');
      await refresh();
      onChanged?.();
    } catch (err) {
      setOpError(messageFrom(err));
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  async function handleUseLivePreview() {
    setBusy(true); setOpError(''); setNotice('');
    try {
      await send('/admin/showcase-assets/sample-certificate', undefined, 'DELETE');
      clearSampleCertificateCache();
      setNotice('Switched to automatic Live Certificate Preview for Explore Courses & Course Brochure PDF.');
      await refresh();
      onChanged?.();
    } catch (err) {
      setOpError(messageFrom(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Sample Certificate for Explore Courses & Brochure PDF"
      action={<Status value={data?.hasCustomSampleCertificate ? 'Custom PDF/Image active' : 'Live Certificate Preview active'} />}
    >
      <FormError error={error || opError} />
      {notice && <p className="pbs-form-status" role="status">{notice}</p>}
      <div className="pbs-sample-cert-admin-grid">
        <div className="pbs-sample-cert-admin-thumb">
          <img
            src={customUrl || livePreviewPng || '/brochure-assets/sample-certificate.svg'}
            alt="Current Sample Certificate shown on Explore Courses & Brochure PDF"
          />
        </div>
        <div className="pbs-live-stack">
          <p className="pbs-muted" style={{ margin: 0 }}>
            <strong>Live Certificate Preview is active automatically:</strong> Explore Courses and every Course Brochure PDF render the exact Live Preview from your saved <strong>Certificate signatures &amp; details</strong> (with your PBS logo, gold seal, signatory names, and uploaded signature PNGs — and each course brochure automatically inserts that course's title).
          </p>
          <div className="pbs-actions">
            <label className="pbs-button pbs-button-outline" style={{ cursor: 'pointer' }}>
              <Upload size={15} /> {busy ? 'Processing PDF / Image…' : 'Optional: Upload Custom Sample PDF / Image'}
              <input
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                hidden
                disabled={busy}
                onChange={(e) => void handleUpload(e)}
              />
            </label>
            {data?.hasCustomSampleCertificate && (
              <Button disabled={busy} onClick={() => void handleUseLivePreview()}>
                <RotateCcw size={14} /> Use Live Certificate Preview
              </Button>
            )}
          </div>
          <p className="pbs-muted pbs-small" style={{ margin: 0 }}>
            <FileText size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
            Any update saved in <strong>Certificate signatures &amp; details</strong> below immediately updates this Live Preview on Explore Courses &amp; Brochures.
          </p>
        </div>
      </div>
    </Panel>
  );
}

/* ============================================================================
   3. PUBLIC SHAREABLE PAST-STUDENT FEEDBACK PAGE (/feedback)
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
      setPhoto(await compressImage(file, 320, 0.84));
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
            Share your written review and optional <strong>vertical video</strong> feedback along with your course completion and placement details. Our Admin team reviews and archives your video to PBS Drive before publishing it on Explore Courses and our Course Brochure.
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
              label="Your Text Feedback (shown below your video card or in Brochure Top 5)"
              note="Share how PBS mentors, live projects, and practical training helped your BIM skills and career."
            >
              <textarea name="textFeedback" rows={4} maxLength={2000} placeholder="Write your honest experience with Pragmatic BIM Solution…" />
            </Field>

            <Input
              label="Video Feedback Link (Google Drive, YouTube Shorts, OneDrive, or MP4)"
              type="url"
              value={videoUrl}
              maxLength={500}
              placeholder="https://drive.google.com/file/d/.../view or https://youtube.com/shorts/..."
              note="Record vertically for 30–90 seconds, upload to Google Drive (Anyone with link) or YouTube Shorts, and paste the link here."
              onChange={(e) => setVideoUrl(e.target.value)}
            />

            <Field label="Your portrait photo / thumbnail (optional, JPG/PNG/WebP)">
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => void onPhotoChange(e)} />
            </Field>
            {photo && <img className="pbs-review-avatar" src={photo} alt="Uploaded preview" style={{ width: 64, height: 64 }} />}

            <label className="pbs-check">
              <input type="checkbox" name="consent" required />
              I permit Pragmatic BIM Solution to archive my video on PBS Drive and publish my name, placement details, text review, and video feedback on the PBS website and course brochures after Admin approval.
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
   4. ADMIN PAST STUDENT FEEDBACK + SAMPLE CERT + PBS DRIVE VIDEO MANAGEMENT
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
  const [hostedDrafts, setHostedDrafts] = useState<Record<string, string>>({});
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
        <div className="pbs-kpi-tile"><strong>{data?.counts.featuredVideos ?? 0} / 5</strong><span>Top 5 Student Videos (Explore)</span></div>
        <div className="pbs-kpi-tile"><strong>{data?.counts.featuredBrochure ?? 0} / 5</strong><span>Top 5 Text Feedback (Brochure)</span></div>
      </div>

      {/* Live Preview Certificate / Optional Custom PDF Manager */}
      <SampleCertificateAdmin />

      <Panel
        title="Past Student Feedback (Videos Managed via PBS Drive + Brochure Top 5)"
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
            Circulate the public link above or click <strong>Add past student feedback</strong>. For student videos, download the student's clip, upload it to your PBS Drive (shared as Anyone with the link), and paste your PBS Drive link so it streams locked directly inside Explore Courses.
          </Empty>
        )}

        <div className="pbs-live-stack">
          {data?.items.map((item) => {
            const draftHosted = hostedDrafts[item.id] ?? item.hostedVideoUrl;
            const hasVideo = Boolean(item.hostedVideoUrl || item.videoUrl);
            return (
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
                        {item.hostedVideoUrl ? (
                          <span className="pbs-assignment-chip"><Cloud size={12} /> Hosted on PBS Drive</span>
                        ) : item.videoUrl ? (
                          <span className="pbs-category-pill"><Video size={11} /> Student video (download &amp; re-host)</span>
                        ) : null}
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
                        onClick={() => void quickPatch(item, { status: 'approved', showOnExplore: true }, `Approved ${item.studentName}'s feedback.`)}
                      >
                        <CheckCircle2 size={14} /> Approve
                      </Button>
                    )}
                    <Button quiet disabled={busyId === item.id} onClick={() => setEditing(item)}><Pencil size={14} /> Edit</Button>
                    <Button quiet disabled={busyId === item.id} onClick={() => void removeItem(item)}><Trash2 size={14} /> Delete</Button>
                  </div>
                </div>

                {item.textFeedback && <p className="pbs-review-quote">“{item.textFeedback}”</p>}

                <div className="pbs-admin-drive-box">
                  <div className="pbs-section-top">
                    <strong style={{ fontSize: 12.5, color: '#0A1D30' }}>
                      Video Drive Management (Download student clip → Upload to PBS Drive → Save PBS Drive link — plays locked on Explore)
                    </strong>
                    {item.videoUrl && (
                      <a
                        className="pbs-button pbs-button-outline"
                        style={{ padding: '5px 10px', fontSize: 12 }}
                        href={directDownloadUrl(item.videoUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Download size={13} /> Download student video
                      </a>
                    )}
                  </div>
                  {item.videoUrl && (
                    <p className="pbs-muted pbs-small" style={{ margin: 0, wordBreak: 'break-all' }}>
                      Student submitted link: <a href={item.videoUrl} target="_blank" rel="noopener noreferrer">{item.videoUrl}</a>
                    </p>
                  )}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input
                      type="url"
                      style={{ flex: '1 1 280px', padding: '8px 10px', borderRadius: 8, border: '1px solid #b9cfe3', fontSize: 13 }}
                      placeholder="Paste PBS Google Drive / OneDrive / YouTube Shorts / MP4 link…"
                      value={draftHosted}
                      onChange={(e) => setHostedDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                    />
                    <Button
                      disabled={busyId === item.id}
                      onClick={() => void quickPatch(item, { hostedVideoUrl: draftHosted.trim() }, `Saved PBS Drive video link for ${item.studentName}.`)}
                    >
                      <Cloud size={14} /> Save PBS Drive Link
                    </Button>
                  </div>
                </div>

                {item.status === 'approved' && (
                  <div className="pbs-admin-fb-toggles">
                    <label className="pbs-check">
                      <input
                        type="checkbox"
                        disabled={busyId === item.id || !hasVideo}
                        checked={item.featuredVideo}
                        onChange={(e) => void quickPatch(item, { featuredVideo: e.target.checked }, 'Updated Top 5 Video selection (text & info appear right under video; never duplicated below).')}
                      />
                      Top 5 Student Video (Explore — auto-plays locked, review below video){!hasVideo ? ' (add PBS Drive video link first)' : ''}
                    </label>
                    <label className="pbs-check">
                      <input
                        type="checkbox"
                        disabled={busyId === item.id}
                        checked={item.showOnExplore}
                        onChange={(e) => void quickPatch(item, { showOnExplore: e.target.checked }, 'Updated Explore Courses written review visibility.')}
                      />
                      Show in text-only reviews (if not in Top 5 Videos)
                    </label>
                    <label className="pbs-check">
                      <input
                        type="checkbox"
                        disabled={busyId === item.id || !item.textFeedback}
                        checked={item.featuredBrochure}
                        onChange={(e) => void quickPatch(item, { featuredBrochure: e.target.checked }, 'Updated Top 5 Brochure Text Feedback selection.')}
                      />
                      Top 5 Text Feedback (Course Brochure PDF)
                    </label>
                  </div>
                )}
              </article>
            );
          })}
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
    try { setPhotoErr(''); setPhoto(await compressImage(file, 360, 0.84)); } catch (err) { setPhotoErr(messageFrom(err)); }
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
          hostedVideoUrl: value(form, 'hostedVideoUrl'),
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

      <Field label="Text feedback (appears right below video box & in Brochure Top 5)">
        <textarea name="textFeedback" rows={4} maxLength={2000} defaultValue={item?.textFeedback} />
      </Field>

      <Input
        label="PBS Drive Hosted Video Link (Plays Locked on Website — Google Drive / OneDrive / YouTube Shorts / MP4)"
        name="hostedVideoUrl"
        type="url"
        defaultValue={item?.hostedVideoUrl}
        maxLength={500}
        placeholder="https://drive.google.com/file/d/.../view"
      />
      <Input
        label="Original Student Submitted Video Link (for reference / download)"
        name="videoUrl"
        type="url"
        defaultValue={item?.videoUrl}
        maxLength={500}
      />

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

      <Field label="Student portrait thumbnail / photo (optional)">
        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => void onPhoto(e)} />
      </Field>

      <label className="pbs-check"><input type="checkbox" name="featuredVideo" defaultChecked={item ? item.featuredVideo : false} /> Feature in Top 5 Student Video Feedback on Explore Courses (no duplicate text card)</label>
      <label className="pbs-check"><input type="checkbox" name="showOnExplore" defaultChecked={item ? item.showOnExplore : true} /> Show text review on Explore Courses (for non-video reviews)</label>
      <label className="pbs-check"><input type="checkbox" name="featuredBrochure" defaultChecked={item ? item.featuredBrochure : false} /> Include in Top 5 Text Feedback on Course Brochure PDF</label>
    </DialogForm>
  );
}

/* ============================================================================
   5. ADMIN BROCHURE LEAD DELETE PANEL (SINGLE & BULK DELETE)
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
