import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Layers,
  LockKeyhole,
  Mail,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { api } from './api';
import { useBranding } from './Branding';
import './maintenance.css';

export interface MaintenanceStatus {
  enabled: boolean;
  title: string;
  message: string;
  durationMinutes: number;
  startedAt: string;
  expectedEndAt: string;
  completedAt: string;
  updatedAt: string;
  academyName?: string;
  supportEmail?: string;
  isAdmin?: boolean;
}

const STORAGE_BEST_KEY = 'pbs_maint_bim_tower_best_v1';

function formatDurationLabel(minutes: number): string {
  const safe = Math.max(1, Math.round(minutes || 30));
  if (safe < 60) return `${safe} min`;
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  return mins ? `${hrs} hr ${mins} min` : `${hrs} ${hrs === 1 ? 'hour' : 'hours'}`;
}

function formatExpectedTime(iso: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(ts)) + ' IST';
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function bimMilestone(floors: number): string {
  if (floors < 3) return 'LOD 100 · Site Foundation';
  if (floors < 6) return 'LOD 200 · Structural Frame';
  if (floors < 10) return 'LOD 300 · MEP Coordination';
  if (floors < 15) return 'LOD 350 · Clash-Free Core';
  if (floors < 20) return 'LOD 400 · Fabrication Spec';
  return 'LOD 500 · Digital Twin Skyline';
}

/* ============================================================================
   INTERACTIVE MINI-GAME: BIM TOWER BUILDER (60fps Canvas Stacking Game)
   ============================================================================ */
interface TowerSlab {
  x: number;
  width: number;
  level: number;
  colorTop: string;
  colorFront: string;
  perfect?: boolean;
}

interface FallingPiece {
  x: number;
  y: number;
  width: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  color: string;
  alpha: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

const SLAB_PALETTE: [string, string][] = [
  ['#2b8ce0', '#176bb7'],
  ['#3ea0f2', '#1d78ca'],
  ['#e5be67', '#c79731'],
  ['#38bdf8', '#0284c7'],
  ['#f0cf80', '#d4a94d'],
  ['#60a5fa', '#2563eb'],
];

function BimTowerGame() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [phase, setPhase] = useState<'ready' | 'playing' | 'gameover'>('ready');
  const [score, setScore] = useState(0);
  const [floors, setFloors] = useState(0);
  const [streak, setStreak] = useState(0);
  const [best, setBest] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(STORAGE_BEST_KEY) || 0) || 0;
    } catch {
      return 0;
    }
  });
  const [bannerText, setBannerText] = useState('');

  const stateRef = useRef<{
    phase: 'ready' | 'playing' | 'gameover';
    stack: TowerSlab[];
    moving: { x: number; width: number; dir: 1 | -1; speed: number; level: number };
    falling: FallingPiece[];
    sparks: Spark[];
    cameraY: number;
    targetCameraY: number;
    score: number;
    streak: number;
    flashAlpha: number;
    banner: { text: string; timer: number };
  }>({
    phase: 'ready',
    stack: [{ x: 105, width: 150, level: 0, colorTop: '#2b8ce0', colorFront: '#176bb7' }],
    moving: { x: 20, width: 150, dir: 1, speed: 2.3, level: 1 },
    falling: [],
    sparks: [],
    cameraY: 0,
    targetCameraY: 0,
    score: 0,
    streak: 0,
    flashAlpha: 0,
    banner: { text: '', timer: 0 },
  });

  const W = 360;
  const H = 330;
  const SLAB_H = 24;
  const BASE_Y = H - 38;

  const startNewGame = useCallback(() => {
    const s = stateRef.current;
    s.phase = 'playing';
    s.stack = [{ x: (W - 150) / 2, width: 150, level: 0, colorTop: '#2b8ce0', colorFront: '#176bb7' }];
    s.moving = { x: 24, width: 150, dir: 1, speed: 2.35, level: 1 };
    s.falling = [];
    s.sparks = [];
    s.cameraY = 0;
    s.targetCameraY = 0;
    s.score = 0;
    s.streak = 0;
    s.flashAlpha = 0;
    s.banner = { text: 'Drop precisely!', timer: 55 };
    setPhase('playing');
    setScore(0);
    setFloors(0);
    setStreak(0);
    setBannerText('');
  }, []);

  const dropSlab = useCallback(() => {
    const s = stateRef.current;
    if (s.phase !== 'playing') {
      startNewGame();
      return;
    }

    const prev = s.stack[s.stack.length - 1];
    const curr = s.moving;
    const delta = curr.x - prev.x;
    const absDelta = Math.abs(delta);
    const slabWorldY = BASE_Y - curr.level * SLAB_H;

    // Missed completely
    if (absDelta >= curr.width) {
      s.falling.push({
        x: curr.x,
        y: slabWorldY,
        width: curr.width,
        vx: curr.dir * 1.4,
        vy: -1.5,
        rot: 0,
        vrot: curr.dir * 0.05,
        color: '#ef4444',
        alpha: 1,
      });
      s.phase = 'gameover';
      setPhase('gameover');
      setBannerText('Slab slipped! Tap Play Again to beat your skyline.');
      return;
    }

    const palette = SLAB_PALETTE[curr.level % SLAB_PALETTE.length];
    let nextX = curr.x;
    let nextWidth = curr.width;
    let isPerfect = false;

    if (absDelta <= 6) {
      // Perfect BIM Alignment!
      isPerfect = true;
      nextX = prev.x;
      s.streak += 1;
      // Reward 3+ streak by gently expanding slab width up to 154px
      if (s.streak >= 3 && nextWidth < 154) {
        const bonus = Math.min(8, 154 - nextWidth);
        nextX = Math.max(12, nextX - bonus / 2);
        nextWidth = Math.min(154, nextWidth + bonus);
      }
      const pts = 15 + s.streak * 5;
      s.score += pts;
      s.flashAlpha = 0.55;
      s.banner = { text: s.streak >= 2 ? `PERFECT ALIGN x${s.streak}! +${pts}` : `PERFECT ALIGN! +${pts}`, timer: 60 };
      for (let i = 0; i < 16; i++) {
        s.sparks.push({
          x: nextX + Math.random() * nextWidth,
          y: slabWorldY,
          vx: (Math.random() - 0.5) * 4.5,
          vy: -Math.random() * 4.2 - 1.2,
          life: 32 + Math.random() * 18,
          color: i % 2 === 0 ? '#f6dc96' : '#60a5fa',
        });
      }
    } else {
      // Slice off overhang
      s.streak = 0;
      const overlapStart = Math.max(curr.x, prev.x);
      const overlapEnd = Math.min(curr.x + curr.width, prev.x + prev.width);
      nextX = overlapStart;
      nextWidth = overlapEnd - overlapStart;

      const cutWidth = curr.width - nextWidth;
      const cutX = delta > 0 ? overlapEnd : curr.x;
      s.falling.push({
        x: cutX,
        y: slabWorldY,
        width: cutWidth,
        vx: delta > 0 ? 1.8 : -1.8,
        vy: -1.2,
        rot: 0,
        vrot: delta > 0 ? 0.06 : -0.06,
        color: palette[1],
        alpha: 1,
      });

      s.score += 10;
      s.banner = { text: '+10 Floor Locked', timer: 38 };
    }

    s.stack.push({
      x: nextX,
      width: nextWidth,
      level: curr.level,
      colorTop: isPerfect ? '#f4d58d' : palette[0],
      colorFront: isPerfect ? '#c9972e' : palette[1],
      perfect: isPerfect,
    });

    const nextLevel = curr.level + 1;
    const nextSpeed = Math.min(5.2, 2.35 + nextLevel * 0.13);
    const spawnLeft = nextLevel % 2 === 1;
    s.moving = {
      x: spawnLeft ? 10 : Math.max(10, W - nextWidth - 10),
      width: nextWidth,
      dir: spawnLeft ? 1 : -1,
      speed: nextSpeed,
      level: nextLevel,
    };

    if (nextLevel >= 6) {
      s.targetCameraY = (nextLevel - 5) * SLAB_H;
    }

    setScore(s.score);
    setFloors(nextLevel);
    setStreak(s.streak);
    setBannerText(s.banner.text);
    setBest((prevBest) => {
      if (s.score > prevBest) {
        try {
          localStorage.setItem(STORAGE_BEST_KEY, String(s.score));
        } catch {
          /* ignore */
        }
        return s.score;
      }
      return prevBest;
    });
  }, [startNewGame]);

  // Keyboard support (Space / Enter / ArrowDown)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select')) return;
      if (e.code === 'Space' || e.code === 'ArrowDown') {
        e.preventDefault();
        dropSlab();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dropSlab]);

  // 60fps Canvas Render Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const render = () => {
      const s = stateRef.current;

      // Update moving slab
      if (s.phase === 'playing') {
        s.moving.x += s.moving.dir * s.moving.speed;
        if (s.moving.x <= 8) {
          s.moving.x = 8;
          s.moving.dir = 1;
        } else if (s.moving.x + s.moving.width >= W - 8) {
          s.moving.x = W - 8 - s.moving.width;
          s.moving.dir = -1;
        }
      }

      // Smooth camera follow
      s.cameraY += (s.targetCameraY - s.cameraY) * 0.12;
      if (s.flashAlpha > 0) s.flashAlpha = Math.max(0, s.flashAlpha - 0.03);
      if (s.banner.timer > 0) s.banner.timer -= 1;

      // Update falling overhangs
      for (const piece of s.falling) {
        piece.x += piece.vx;
        piece.y += piece.vy;
        piece.vy += 0.28;
        piece.rot += piece.vrot;
        piece.alpha = Math.max(0, piece.alpha - 0.018);
      }
      s.falling = s.falling.filter((p) => p.alpha > 0.02);

      // Update sparks
      for (const sp of s.sparks) {
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.vy += 0.14;
        sp.life -= 1;
      }
      s.sparks = s.sparks.filter((sp) => sp.life > 0);

      // Draw Blueprint Sky Backdrop
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, '#051222');
      sky.addColorStop(1, '#0b2540');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);

      // Blueprint Grid Lines (scrolls with tower camera)
      ctx.strokeStyle = 'rgba(96, 165, 250, 0.11)';
      ctx.lineWidth = 1;
      const gridStep = 24;
      const offsetY = s.cameraY % gridStep;
      for (let x = 0; x <= W; x += gridStep) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = offsetY; y <= H; y += gridStep) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }

      // Ground Foundation Pad
      const groundScreenY = BASE_Y + SLAB_H + s.cameraY;
      if (groundScreenY < H + 40) {
        ctx.fillStyle = '#0f3052';
        ctx.fillRect(0, groundScreenY, W, H - groundScreenY + 40);
        ctx.strokeStyle = '#d4a94d';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, groundScreenY);
        ctx.lineTo(W, groundScreenY);
        ctx.stroke();
      }

      // Draw Stacked BIM Floors
      for (const slab of s.stack) {
        const sy = BASE_Y - slab.level * SLAB_H + s.cameraY;
        if (sy > H + 30 || sy < -40) continue;

        // Main floor block
        ctx.fillStyle = slab.colorFront;
        ctx.fillRect(slab.x, sy, slab.width, SLAB_H - 1);

        // Top bevel highlight
        ctx.fillStyle = slab.colorTop;
        ctx.fillRect(slab.x, sy, slab.width, 5);

        // Architectural window/grid ticks
        ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        const winCount = Math.max(1, Math.floor((slab.width - 14) / 18));
        const span = slab.width / (winCount + 1);
        for (let i = 1; i <= winCount; i++) {
          ctx.fillRect(slab.x + i * span - 4, sy + 9, 8, 8);
        }

        // Crisp border
        ctx.strokeStyle = slab.perfect ? '#f8e2a6' : 'rgba(255, 255, 255, 0.25)';
        ctx.lineWidth = slab.perfect ? 1.4 : 0.8;
        ctx.strokeRect(slab.x + 0.5, sy + 0.5, slab.width - 1, SLAB_H - 2);
      }

      // Draw Active Moving Floor Slab + Crane Cable
      if (s.phase === 'playing') {
        const my = BASE_Y - s.moving.level * SLAB_H + s.cameraY;
        const pal = SLAB_PALETTE[s.moving.level % SLAB_PALETTE.length];

        // Crane guide lines
        ctx.strokeStyle = 'rgba(212, 169, 77, 0.45)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(s.moving.x + s.moving.width / 2, 0);
        ctx.lineTo(s.moving.x + s.moving.width / 2, my);
        ctx.stroke();
        ctx.setLineDash([]);

        // Moving block
        ctx.fillStyle = pal[1];
        ctx.fillRect(s.moving.x, my, s.moving.width, SLAB_H - 1);
        ctx.fillStyle = pal[0];
        ctx.fillRect(s.moving.x, my, s.moving.width, 5);
        ctx.strokeStyle = '#f4d58d';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(s.moving.x + 0.5, my + 0.5, s.moving.width - 1, SLAB_H - 2);
      }

      // Draw Falling Trimmed Pieces
      for (const piece of s.falling) {
        const py = piece.y + s.cameraY;
        ctx.save();
        ctx.globalAlpha = piece.alpha;
        ctx.translate(piece.x + piece.width / 2, py + SLAB_H / 2);
        ctx.rotate(piece.rot);
        ctx.fillStyle = piece.color;
        ctx.fillRect(-piece.width / 2, -SLAB_H / 2, piece.width, SLAB_H - 1);
        ctx.restore();
      }

      // Draw Sparks
      for (const sp of s.sparks) {
        ctx.fillStyle = sp.color;
        ctx.globalAlpha = Math.min(1, sp.life / 25);
        ctx.beginPath();
        ctx.arc(sp.x, sp.y + s.cameraY, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Golden flash on Perfect Alignment
      if (s.flashAlpha > 0) {
        ctx.fillStyle = `rgba(244, 213, 141, ${s.flashAlpha * 0.25})`;
        ctx.fillRect(0, 0, W, H);
      }

      // Floating Feedback Toast on Canvas
      if (s.banner.timer > 0 && s.banner.text) {
        ctx.save();
        ctx.globalAlpha = Math.min(1, s.banner.timer / 20);
        ctx.font = '700 13px "Instrument Sans", system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#f6dc96';
        ctx.fillText(s.banner.text, W / 2, 28);
        ctx.restore();
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <section className="pbs-maint-game-card" aria-label="BIM Tower Builder mini-game">
      <div className="pbs-maint-game-head">
        <div>
          <h2>
            <Layers size={18} color="#D4A94D" />
            BIM Tower Builder
          </h2>
          <p>Tap, click, or press Space to stack clash-free floors while we upgrade!</p>
        </div>
      </div>

      <div className="pbs-maint-game-stats">
        <div className="pbs-maint-game-stat">
          <small>Score</small>
          <strong>{score}</strong>
        </div>
        <div className="pbs-maint-game-stat">
          <small>Floors</small>
          <strong>{floors}</strong>
        </div>
        <div className="pbs-maint-game-stat is-gold">
          <small>Best</small>
          <strong>{best}</strong>
        </div>
      </div>

      <div className="pbs-maint-milestone-bar">
        <span className="pbs-maint-milestone-pill">
          <Trophy size={13} color="#D4A94D" /> {bimMilestone(floors)}
        </span>
        {streak >= 2 && (
          <span style={{ color: '#f4d58d', fontWeight: 800 }}>
            {streak}x Perfect Streak!
          </span>
        )}
      </div>

      <div
        className="pbs-maint-canvas-frame"
        role="button"
        tabIndex={0}
        aria-label={phase === 'playing' ? 'Drop BIM floor slab' : 'Start BIM Tower Builder game'}
        onPointerDown={(e) => {
          e.preventDefault();
          dropSlab();
        }}
      >
        <canvas ref={canvasRef} width={W} height={H} />

        {phase === 'ready' && (
          <div className="pbs-maint-game-overlay">
            <Sparkles size={28} color="#D4A94D" />
            <h3>Build a Clash-Free Tower</h3>
            <p>Drop each floor slab directly on top of the level below. Land 3 perfect alignments in a row to widen your deck!</p>
            <button
              type="button"
              className="pbs-maint-game-btn is-gold"
              style={{ maxWidth: 210 }}
              onPointerDown={(e) => {
                e.stopPropagation();
                startNewGame();
              }}
            >
              <Play size={16} /> Play Now
            </button>
          </div>
        )}

        {phase === 'gameover' && (
          <div className="pbs-maint-game-overlay">
            <Trophy size={30} color="#D4A94D" />
            <h3>Tower Complete: {floors} Floors!</h3>
            <p>
              Final Score: <strong>{score}</strong> · Best: <strong>{best}</strong>
              <br />
              Reached {bimMilestone(floors)}
            </p>
            <button
              type="button"
              className="pbs-maint-game-btn is-gold"
              style={{ maxWidth: 210 }}
              onPointerDown={(e) => {
                e.stopPropagation();
                startNewGame();
              }}
            >
              <RefreshCw size={15} /> Play Again
            </button>
          </div>
        )}
      </div>

      <button
        type="button"
        className={`pbs-maint-game-btn ${phase !== 'playing' ? 'is-gold' : ''}`}
        onPointerDown={(e) => {
          e.preventDefault();
          dropSlab();
        }}
      >
        {phase === 'playing' ? (
          <>Drop Floor Slab (Tap / Space)</>
        ) : phase === 'gameover' ? (
          <>
            <RefreshCw size={16} /> Restart Tower
          </>
        ) : (
          <>
            <Play size={16} /> Start Building
          </>
        )}
      </button>

      {bannerText && phase === 'gameover' && (
        <p style={{ margin: 0, fontSize: 12, color: '#a8c4dc', textAlign: 'center' }}>{bannerText}</p>
      )}
    </section>
  );
}

/* ============================================================================
   MAIN ANIMATED MAINTENANCE SCREEN
   ============================================================================ */
export function MaintenanceScreen({
  status,
  preview = false,
  signedInNonAdmin = false,
  onExitPreview,
  onAdminLogin,
  onSignOut,
  onLiveAgain,
}: {
  status: MaintenanceStatus;
  preview?: boolean;
  signedInNonAdmin?: boolean;
  onExitPreview?: () => void;
  onAdminLogin?: () => void;
  onSignOut?: () => void;
  onLiveAgain?: (latest: MaintenanceStatus) => void;
}) {
  const { brand } = useBranding();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [checking, setChecking] = useState(false);
  const [backLive, setBackLive] = useState(false);

  // Tick live countdown every second
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const checkLiveStatus = useCallback(async () => {
    if (preview) return;
    setChecking(true);
    try {
      const latest = await api<MaintenanceStatus>('/maintenance/status');
      if (!latest.enabled) {
        setBackLive(true);
        onLiveAgain?.(latest);
      }
    } catch {
      /* retry on next cycle */
    } finally {
      setChecking(false);
    }
  }, [preview, onLiveAgain]);

  // Auto-poll every 25 seconds + on window focus so students enter automatically when live
  useEffect(() => {
    if (preview) return;
    const poll = () => {
      if (document.visibilityState === 'visible') void checkLiveStatus();
    };
    const timer = window.setInterval(poll, 25_000);
    window.addEventListener('focus', poll);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
    };
  }, [preview, checkLiveStatus]);

  const startMs = Date.parse(status.startedAt || '') || nowMs;
  const endMs = Date.parse(status.expectedEndAt || '') || startMs + (status.durationMinutes || 30) * 60_000;
  const remainingMs = Math.max(0, endMs - nowMs);
  const totalSpanMs = Math.max(60_000, endMs - startMs);
  const elapsedPct = backLive
    ? 100
    : remainingMs === 0
    ? 96
    : Math.max(8, Math.min(95, Math.round(((nowMs - startMs) / totalSpanMs) * 100)));

  const totalSeconds = Math.ceil(remainingMs / 1000);
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  const academyName = status.academyName || brand.academyName || 'Pragmatic BIM Solution';
  const supportEmail = status.supportEmail || brand.supportEmail || 'info@pragmaticbim.com';
  const etaLabel = formatExpectedTime(status.expectedEndAt);

  return (
    <div className="pbs-maint-page">
      <div className="pbs-maint-blueprint-bg" aria-hidden="true" />
      <div className="pbs-maint-glow-orb orb-a" aria-hidden="true" />
      <div className="pbs-maint-glow-orb orb-b" aria-hidden="true" />

      {preview && (
        <div className="pbs-maint-preview-banner" role="region" aria-label="Admin preview banner">
          <span>
            <Sparkles size={15} style={{ verticalAlign: '-2px', marginRight: 6 }} />
            Admin Preview Mode — This is the exact animated maintenance page &amp; game students see.
          </span>
          {onExitPreview && (
            <button type="button" className="pbs-maint-bar-btn" style={{ background: '#071728', color: '#f6dc96' }} onClick={onExitPreview}>
              Exit Preview · Back to Admin
            </button>
          )}
        </div>
      )}

      <main className="pbs-maint-shell">
        <header className="pbs-maint-header">
          <div className="pbs-maint-brand">
            <img src={brand.logoUrl || '/pbs-logo.svg'} alt={academyName} />
            <div>
              <strong>{academyName}</strong>
              <span>{brand.tagline || 'Practical BIM Education & Career Portal'}</span>
            </div>
          </div>

          <span className={`pbs-maint-status-pill ${backLive ? 'is-live' : ''}`} role="status">
            <span className="pbs-maint-status-dot" aria-hidden="true" />
            {backLive ? 'Portal Live Now' : 'Scheduled Upgrade Active'}
          </span>
        </header>

        <div className="pbs-maint-grid">
          {/* LEFT COLUMN: Animated BIM Core + Custom Message + Countdown */}
          <section className="pbs-maint-hero-card">
            <div className="pbs-maint-visual-stage">
              <div className="pbs-maint-orbital" aria-hidden="true">
                <span className="pbs-maint-ring ring-outer" />
                <span className="pbs-maint-ring ring-mid" />
                <span className="pbs-maint-ring ring-pulse" />
                <div className="pbs-maint-cube-wrap">
                  <svg width="58" height="58" viewBox="0 0 64 64" fill="none">
                    <polygon points="32,7 55,20 32,33 9,20" fill="rgba(59, 158, 240, 0.35)" stroke="#60a5fa" strokeWidth="2.2" strokeLinejoin="round" />
                    <polygon points="9,20 32,33 32,57 9,44" fill="rgba(23, 107, 183, 0.45)" stroke="#93c5fd" strokeWidth="2.2" strokeLinejoin="round" />
                    <polygon points="32,33 55,20 55,44 32,57" fill="rgba(212, 169, 77, 0.32)" stroke="#f4d58d" strokeWidth="2.2" strokeLinejoin="round" />
                    <circle cx="32" cy="33" r="3.5" fill="#f6dc96" />
                    <circle cx="32" cy="7" r="2.6" fill="#ffffff" />
                    <circle cx="55" cy="20" r="2.6" fill="#f4d58d" />
                    <circle cx="9" cy="20" r="2.6" fill="#60a5fa" />
                  </svg>
                  <span className="pbs-maint-scan-beam" />
                </div>
              </div>

              <div className="pbs-maint-headline-wrap">
                <p className="pbs-maint-eyebrow">PBS Portal Improvement</p>
                <h1>{status.title || 'Upgrading PBS for a Faster Learning Experience'}</h1>
              </div>
            </div>

            {backLive && (
              <div className="pbs-maint-live-card" role="status">
                <h2>
                  <CheckCircle2 size={22} color="#4ade80" />
                  Maintenance Complete — Website is Live Now!
                </h2>
                <p>Everything is ready. Click below to open your PBS portal immediately.</p>
                <div>
                  <button
                    type="button"
                    className="pbs-maint-game-btn is-gold"
                    style={{ maxWidth: 240 }}
                    onClick={() => window.location.reload()}
                  >
                    Enter PBS Portal <ArrowRight size={16} />
                  </button>
                </div>
              </div>
            )}

            <div className="pbs-maint-message-box">
              <span className="pbs-maint-message-label">
                <Sparkles size={13} /> Message from {academyName}
              </span>
              <div>{status.message}</div>
            </div>

            <div className="pbs-maint-timer-section">
              <div className="pbs-maint-timer-meta">
                <span>
                  <Clock size={14} style={{ verticalAlign: '-2px', marginRight: 5, color: '#f0cb75' }} />
                  Estimated duration: <strong>{formatDurationLabel(status.durationMinutes)}</strong>
                </span>
                {etaLabel && (
                  <span>
                    Expected back by: <strong>{etaLabel}</strong>
                  </span>
                )}
              </div>

              <div className="pbs-maint-countdown-grid" aria-label="Estimated maintenance countdown">
                <div className="pbs-maint-time-tile">
                  <strong>{pad2(hrs)}</strong>
                  <span>Hours</span>
                </div>
                <div className="pbs-maint-time-tile">
                  <strong>{pad2(mins)}</strong>
                  <span>Minutes</span>
                </div>
                <div className="pbs-maint-time-tile">
                  <strong>{pad2(secs)}</strong>
                  <span>Seconds</span>
                </div>
              </div>

              <div className="pbs-maint-progress-track" aria-label={`Upgrade progress ${elapsedPct}%`}>
                <div className="pbs-maint-progress-fill" style={{ width: `${elapsedPct}%` }} />
              </div>

              <div className="pbs-maint-timer-meta" style={{ fontSize: 12 }}>
                <span>
                  {backLive
                    ? 'Upgrade complete — ready to enter!'
                    : remainingMs === 0
                    ? 'Wrapping up final verification checks…'
                    : `Live upgrade progress · ${elapsedPct}%`}
                </span>
                {!preview && (
                  <button
                    type="button"
                    className="pbs-maint-bar-btn"
                    disabled={checking}
                    onClick={() => void checkLiveStatus()}
                  >
                    <RefreshCw size={13} /> {checking ? 'Checking…' : 'Check if Live'}
                  </button>
                )}
              </div>
            </div>

            <div className="pbs-maint-reassurance">
              <span>
                <ShieldCheck size={15} /> All courses, progress &amp; certificates are 100% safe
              </span>
              <span>
                <Mail size={15} /> We&apos;ll email you the moment PBS is back live
              </span>
            </div>
          </section>

          {/* RIGHT COLUMN: Playable BIM Mini-Game */}
          <BimTowerGame />
        </div>

        <footer className="pbs-maint-footer">
          <span>&copy; {new Date().getFullYear()} {academyName}</span>
          <div className="pbs-maint-footer-links">
            <a href={`mailto:${supportEmail}`}>
              <Mail size={14} /> Support: {supportEmail}
            </a>
            {signedInNonAdmin && onSignOut && (
              <button type="button" onClick={onSignOut}>
                Sign out
              </button>
            )}
            {!preview && onAdminLogin && (
              <button type="button" onClick={onAdminLogin}>
                <LockKeyhole size={14} /> Admin Sign-In
              </button>
            )}
          </div>
        </footer>
      </main>
    </div>
  );
}
