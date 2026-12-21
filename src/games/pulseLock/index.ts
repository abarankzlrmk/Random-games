import type { GameCallbacks, MiniGameInstance } from '../../types/arcade';
import { arcadeAudio } from '../../utils/audio';
import {
  FloatingTextSystem,
  HitStop,
  ParticleSystem,
  ScreenShake,
  drawFeverBackground,
  drawStartPrompt,
  drawTierHud,
  getMultiplier,
  hexToRgba,
  setupHiDPICanvas,
} from '../../utils/canvasEffects';
import { DifficultyTracker, getEscalatedAccent } from '../../utils/difficulty';

const ACCENT = '#a855f7';

function normalizeAngle(a: number): number {
  const twoPi = Math.PI * 2;
  let r = a % twoPi;
  if (r < 0) r += twoPi;
  return r;
}

function shortestAngleDiff(a: number, b: number): number {
  let d = normalizeAngle(a - b);
  if (d > Math.PI) d -= Math.PI * 2;
  return Math.abs(d);
}

export function createPulseLockGame(
  canvas: HTMLCanvasElement,
  callbacks: GameCallbacks
): MiniGameInstance {
  let width = canvas.clientWidth || 800;
  let height = canvas.clientHeight || 520;
  let ctx = setupHiDPICanvas(canvas, width, height).ctx;

  const particles = new ParticleSystem();
  const texts = new FloatingTextSystem();
  const shake = new ScreenShake();
  const hitStop = new HitStop();
  const difficulty = new DifficultyTracker();

  let rafId = 0;
  let lastTime = performance.now();
  let time = 0;

  let phase: 'ready' | 'playing' | 'gameover' = 'ready';
  let score = 0;
  let combo = 0;
  let maxCombo = 0;
  let locksCleared = 0;
  let diffFactor = 0;

  let needleAngle = -Math.PI / 2;
  let direction = 1;
  let angularSpeed = 2.35;
  let targetAngle = Math.PI * 0.15;
  let targetSpan = 0.92; // radians (~53 deg)
  let ringPulse = 0;
  let spinAccum = 0; // tracks how long player waits on current ring
  let feintTimer = 0;
  let trail: number[] = [];

  const getRadius = () => Math.max(82, Math.min(138, Math.min(width, height) * 0.27));
  const getNeedleHalfAngle = () => 4.5 / getRadius(); // exact rendered needle thickness (9px / 2)
  const getCoreHalfAngle = () =>
    Math.max(0.07, (targetSpan / 2) * (difficulty.tier >= 3 ? 0.2 : 0.25));

  function spawnNextTarget(): void {
    const minDistance = 1.48; // at least ~85 degrees away from needle
    let next = targetAngle;
    for (let i = 0; i < 14; i++) {
      const candidate = Math.random() * Math.PI * 2;
      if (shortestAngleDiff(candidate, needleAngle) >= minDistance) {
        next = candidate;
        break;
      }
    }
    targetAngle = next;
    // Shrink smoothly with a fair floor of ~22 deg (0.38 rad)
    targetSpan = Math.max(0.38, 0.92 - diffFactor * 0.52);
    angularSpeed = Math.min(5.7, 2.35 + diffFactor * 3.15);
    direction *= -1;
    spinAccum = 0;
    feintTimer = 0;
    ringPulse = 1;
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    locksCleared = 0;
    diffFactor = 0;
    needleAngle = -Math.PI / 2;
    direction = 1;
    angularSpeed = 2.35;
    targetAngle = Math.PI * 0.15;
    targetSpan = 0.92;
    ringPulse = 0;
    spinAccum = 0;
    feintTimer = 0;
    trail = [];
    particles.clear();
    texts.clear();
    hitStop.reset();
    difficulty.reset();
    callbacks.onScoreChange(0, 0, 1);
  }

  function endGame(reason: string): void {
    if (phase === 'gameover') return;
    phase = 'gameover';
    arcadeAudio.playFail();
    shake.trigger(15);
    const cx = width / 2;
    const cy = height / 2;
    const r = getRadius();
    const nx = cx + Math.cos(needleAngle) * r;
    const ny = cy + Math.sin(needleAngle) * r;
    particles.burst(nx, ny, '#f43f5e', 24, 'spark', 260);
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat: `${locksCleared} Kilit`,
    });
  }

  function triggerAction(): void {
    if (phase === 'gameover') return;
    arcadeAudio.unlock();

    if (phase === 'ready') {
      phase = 'playing';
      callbacks.onStarted?.();
      return;
    }

    const diff = shortestAngleDiff(needleAngle, targetAngle);
    const needleHalfAng = getNeedleHalfAngle();
    const halfSpan = targetSpan / 2;
    // Exact visual alignment: if ANY part of the visible needle touches the glowing arc, it hits
    const hitHalfSpan = halfSpan + needleHalfAng;
    const coreHalf = getCoreHalfAngle();
    const coreHitHalf = coreHalf + needleHalfAng * 0.55;
    const perfectHalf = halfSpan * 0.56 + needleHalfAng * 0.4;

    const cx = width / 2;
    const cy = height / 2;
    const r = getRadius();
    const hitX = cx + Math.cos(needleAngle) * r;
    const hitY = cy + Math.sin(needleAngle) * r;

    if (diff > hitHalfSpan) {
      arcadeAudio.playMissCrack();
      texts.spawn(cx, cy - r - 28, 'KAÇTI!', '#f43f5e', 1.25);
      endGame('Hedef yayın dışında bastın');
      return;
    }

    locksCleared += 1;

    if (diff <= coreHitHalf) {
      combo += 2;
      maxCombo = Math.max(maxCombo, combo);
      hitStop.trigger(0.045);
      shake.trigger(8.5);
      const mult = getMultiplier(combo);
      const basePts = difficulty.tier >= 3 ? 200 : 180;
      const pts = basePts * mult;
      score += pts;
      arcadeAudio.playCritical();
      particles.burst(hitX, hitY, '#facc15', 26, 'spark', 320);
      particles.burst(cx, cy, '#facc15', 1, 'ring', r + 42);
      texts.spawn(cx, cy - r * 0.56, `KRİTİK x3!`, '#facc15', 1.28);
      texts.spawn(cx, cy - r * 0.3, `+${pts}`, '#f8fafc', 0.98);
    } else if (diff <= perfectHalf) {
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      hitStop.trigger(0.025);
      shake.trigger(5);
      const mult = getMultiplier(combo);
      const pts = 100 * mult;
      score += pts;
      arcadeAudio.playComboChime(combo, difficulty.tier);
      particles.burst(hitX, hitY, getEscalatedAccent(ACCENT, difficulty.tier, combo), 18, 'shard', 240);
      particles.burst(cx, cy, getEscalatedAccent(ACCENT, difficulty.tier, combo), 1, 'ring', r + 24);
      texts.spawn(cx, cy - r * 0.45, `TAM İSABET +${pts}`, '#d8b4fe', 1.1);
    } else {
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      const mult = getMultiplier(combo);
      const pts = 60 * mult;
      score += pts;
      arcadeAudio.playTick();
      arcadeAudio.playComboChime(Math.max(1, combo - 1), difficulty.tier);
      particles.burst(hitX, hitY, '#38bdf8', 10, 'spark', 180);
      texts.spawn(cx, cy - r * 0.45, `İYİ +${pts}`, '#7dd3fc', 0.96);
    }

    spawnNextTarget();
    callbacks.onScoreChange(score, combo, getMultiplier(combo));
  }

  function update(dt: number): void {
    time += dt;
    shake.update(dt);
    particles.update(dt);
    texts.update(dt);
    ringPulse = Math.max(0, ringPulse - dt * 4.5);
    feintTimer = Math.max(0, feintTimer - dt);

    const diffState = difficulty.update(dt, locksCleared, phase === 'playing');
    diffFactor = diffState.factor;
    if (diffState.leveledUp) {
      arcadeAudio.playPhaseUp(diffState.tier);
      particles.burst(
        width / 2,
        height / 2,
        getEscalatedAccent(ACCENT, diffState.tier, combo),
        1,
        'ring',
        getRadius() + 58
      );
    }

    if (phase === 'gameover') return;
    if (hitStop.consume(dt)) return;

    const speedFactor = phase === 'ready' ? 0.55 : 1;
    // Slight impatience ramp if player hesitates > 1.2 full revolutions at tier >= 3
    const hesitationBoost =
      phase === 'playing' && difficulty.tier >= 3 && spinAccum > Math.PI * 2.4
        ? Math.min(1.22, 1 + (spinAccum - Math.PI * 2.4) * 0.04)
        : 1;

    const step = direction * angularSpeed * speedFactor * hesitationBoost * dt;
    needleAngle = normalizeAngle(needleAngle + step);
    if (phase === 'playing') {
      spinAccum += Math.abs(step);
    }

    // Occasional subtle reverse feint when lingering too long on tier >= 2
    if (
      phase === 'playing' &&
      difficulty.tier >= 2 &&
      spinAccum > Math.PI * 3.1 &&
      feintTimer <= 0 &&
      shortestAngleDiff(needleAngle, targetAngle) > 1.35
    ) {
      direction *= -1;
      spinAccum = 0;
      feintTimer = 0.35;
      ringPulse = 0.55;
      arcadeAudio.playWarningTick(0.6);
    }

    trail.push(needleAngle);
    if (trail.length > 10) trail.shift();
  }

  function render(): void {
    const cx = width / 2;
    const cy = height / 2;
    const r = getRadius() + ringPulse * 10;
    const offset = shake.getOffset();
    const liveAccent = getEscalatedAccent(ACCENT, difficulty.tier, combo);

    ctx.save();
    drawFeverBackground(
      ctx,
      width,
      height,
      ACCENT,
      combo,
      time,
      difficulty.tier,
      difficulty.phaseFlash
    );
    ctx.translate(offset.x, offset.y);

    // Base ring track
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // Inner subtle ring
    ctx.strokeStyle = feintTimer > 0 ? 'rgba(250, 204, 21, 0.45)' : 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = feintTimer > 0 ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 24, 0, Math.PI * 2);
    ctx.stroke();

    // Outer target arc (exact match with triggerAction hitHalfSpan)
    const startA = targetAngle - targetSpan / 2;
    const endA = targetAngle + targetSpan / 2;
    ctx.save();
    ctx.strokeStyle = liveAccent;
    ctx.lineWidth = 22;
    ctx.lineCap = 'butt';
    ctx.shadowColor = liveAccent;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(cx, cy, r, startA, endA);
    ctx.stroke();

    // Bright critical core inside arc (exact match with getCoreHalfAngle)
    const coreHalf = getCoreHalfAngle();
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 24;
    ctx.shadowColor = '#facc15';
    ctx.shadowBlur = 20;
    ctx.beginPath();
    ctx.arc(cx, cy, r, targetAngle - coreHalf, targetAngle + coreHalf);
    ctx.stroke();
    ctx.restore();

    // Orbit trail
    for (let i = 0; i < trail.length - 1; i++) {
      const t = i / trail.length;
      const a = trail[i];
      ctx.save();
      ctx.fillStyle = hexToRgba('#f8fafc', t * 0.35);
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 4 + t * 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Center counter
    ctx.save();
    ctx.font = '800 44px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(String(locksCleared), cx, cy - 4);
    ctx.font = '700 11px "Inter", sans-serif';
    ctx.fillStyle = feintTimer > 0 ? '#facc15' : 'rgba(148, 163, 184, 0.72)';
    ctx.fillText(direction > 0 ? 'SAAT YÖNÜ →' : '← TERS YÖN', cx, cy + 28);
    ctx.restore();

    // Orbiting needle (9px thick -> exact half-angle used in collision)
    const nx = cx + Math.cos(needleAngle) * r;
    const ny = cy + Math.sin(needleAngle) * r;
    ctx.save();
    ctx.translate(nx, ny);
    ctx.rotate(needleAngle);
    ctx.fillStyle = '#f8fafc';
    ctx.shadowColor = '#f8fafc';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.roundRect(-18, -4.5, 36, 9, 999);
    ctx.fill();
    ctx.restore();

    particles.draw(ctx);
    texts.draw(ctx);

    drawTierHud(
      ctx,
      width,
      height,
      difficulty.tier,
      ACCENT,
      difficulty.bannerText,
      difficulty.getBannerAlpha()
    );

    if (phase === 'ready') {
      drawStartPrompt(ctx, width, height, ACCENT, 'SARI ÇEKİRDEKTE BAS', time);
    }

    ctx.restore();
  }

  function loop(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    update(dt);
    render();
    rafId = requestAnimationFrame(loop);
  }

  reset();
  rafId = requestAnimationFrame(loop);

  return {
    triggerAction,
    restart: reset,
    resize(w: number, h: number) {
      width = w;
      height = h;
      ctx = setupHiDPICanvas(canvas, width, height).ctx;
    },
    destroy() {
      cancelAnimationFrame(rafId);
    },
  };
}
