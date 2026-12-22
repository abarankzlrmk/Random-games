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
import { getCanvasStrings } from '../../i18n/translations';
import { isDarkTheme } from '../../context/ThemeContext';

interface Gate {
  x: number;
  phase: number;
  speed: number;
  gapMin: number;
  gapMax: number;
  offsetAmp: number;
  offsetSpeed: number;
  offsetPhase: number;
  passed: boolean;
}

const ACCENT = '#06b6d4';

export function createRazorGapGame(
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
  let gatesCleared = 0;
  let diffFactor = 0;

  let orbX = width * 0.2;
  let orbTrail: { x: number; y: number; color: string; alpha: number }[] = [];
  let dashTimer = 0;
  let dashCooldown = 0;
  let scrollSpeed = 220;
  let gates: Gate[] = [];
  let speedLines: { x: number; y: number; len: number; speed: number }[] = [];

  const getCenterY = () => (height < 420 ? height * 0.49 : height * 0.54);
  const getOrbX = () => width * 0.2;
  const getAheadSpan = () => Math.max(200, width - getOrbX());
  const getGateWidth = () => (width < 520 ? 18 : 24);
  const getOrbVisualRadius = () => (width < 520 ? 11 : 13);
  const getOrbHitRadius = () => (width < 520 ? 8.5 : 10); // Proportionally forgiving hitbox
  const getGateSpacing = () => {
    // Always fit ~3 upcoming gates ahead on BOTH Mobile (360x640) and PC (1280x800)
    const span = getAheadSpan();
    return Math.max(88, span * (0.31 - diffFactor * 0.055));
  };
  const getGateIntervalSec = () => Math.max(0.56, 1.04 - diffFactor * 0.46);

  function initSpeedLines(): void {
    speedLines = Array.from({ length: 22 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      len: 30 + Math.random() * 68,
      speed: 360 + Math.random() * 480,
    }));
  }

  function currentGapSize(g: Gate): number {
    const wave = 0.5 + 0.5 * Math.sin(g.phase);
    const shaped = Math.pow(wave, 0.85);
    return g.gapMin + (g.gapMax - g.gapMin) * shaped;
  }

  function currentGapOffset(g: Gate): number {
    if (g.offsetAmp <= 0) return 0;
    return Math.sin(g.offsetPhase) * g.offsetAmp;
  }

  function makeGate(atX: number, phaseVal: number, isPairMember = false): Gate {
    // Proportional passable floor so Mobile & PC share exact gap-to-orb ratio
    const hitD = getOrbHitRadius() * 2;
    const minPassableGap = hitD * 2.8;
    const maxGap = Math.max(minPassableGap, hitD * (5.4 - diffFactor * 2.2));
    const oscAmp =
      !isPairMember && difficulty.tier >= 1
        ? Math.min(20, (maxGap - hitD * 1.8) * 0.36)
        : 0;
    return {
      x: atX,
      phase: phaseVal,
      speed: 2.6 + diffFactor * 2.7 + Math.random() * 0.35,
      gapMin: 6,
      gapMax: maxGap,
      offsetAmp: Math.max(0, oscAmp),
      offsetSpeed: 2.0 + diffFactor * 1.2,
      offsetPhase: Math.random() * Math.PI * 2,
      passed: false,
    };
  }

  function spawnNextGates(lastX: number): void {
    const baseSpacing = getGateSpacing();
    const jitter = (Math.random() - 0.5) * (baseSpacing * 0.14);
    const firstX = Math.max(width + 48, lastX + baseSpacing + jitter);

    // At tier >= 2 occasionally spawn a synchronized double-gate rhythm pair
    if (difficulty.tier >= 2 && Math.random() < 0.35) {
      const p0 = Math.random() * Math.PI * 2;
      const g1 = makeGate(firstX, p0, true);
      const g2 = makeGate(firstX + baseSpacing * 0.72, p0 + Math.PI * 0.38, true);
      g2.speed = g1.speed; // lock rhythm so both are cleanly passable
      gates.push(g1, g2);
    } else {
      gates.push(makeGate(firstX, Math.random() * Math.PI * 2, false));
    }
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    gatesCleared = 0;
    diffFactor = 0;
    orbX = getOrbX();
    orbTrail = [];
    dashTimer = 0;
    dashCooldown = 0;
    scrollSpeed = getGateSpacing() / getGateIntervalSec();
    gates = [];
    particles.clear();
    texts.clear();
    hitStop.reset();
    difficulty.reset();
    initSpeedLines();

    const spacing = getGateSpacing();
    let gx = orbX + spacing * 1.15;
    for (let i = 0; i < 4; i++) {
      gates.push(makeGate(gx, Math.random() * Math.PI * 2, false));
      gx += spacing;
    }
    callbacks.onScoreChange(0, 0, 1);
  }

  function endGame(reason: string): void {
    if (phase === 'gameover') return;
    phase = 'gameover';
    arcadeAudio.playFail();
    shake.trigger(18);
    particles.burst(orbX, getCenterY(), '#ef4444', 28, 'shard', 300);
    particles.burst(orbX, getCenterY(), '#f97316', 18, 'spark', 220);
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat: getCanvasStrings().gapStat(gatesCleared),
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

    if (dashCooldown > 0) return;

    dashTimer = 0.16;
    dashCooldown = 0.21;
    arcadeAudio.playShot(difficulty.tier);
    particles.burst(orbX - 10, getCenterY(), getEscalatedAccent(ACCENT, difficulty.tier, combo), 10, 'spark', 170);
  }

  function evaluateGatePass(g: Gate): void {
    g.passed = true;
    const gap = currentGapSize(g);
    const offsetY = currentGapOffset(g);
    const cy = getCenterY();

    const topJawY = cy + offsetY - gap / 2;
    const botJawY = cy + offsetY + gap / 2;
    const topClearance = cy - topJawY;
    const botClearance = botJawY - cy;
    const minClearance = Math.min(topClearance, botClearance);

    const orbHitR = getOrbHitRadius();
    const hitR = dashTimer > 0 ? orbHitR - 1 : orbHitR;

    if (minClearance < hitR) {
      texts.spawn(g.x, cy - 64, getCanvasStrings().crushed, '#ef4444', 1.3);
      endGame(getCanvasStrings().crushedReason);
      return;
    }

    gatesCleared += 1;
    const isCloseCall = minClearance <= hitR + 10;
    const isCenterPeak = gap >= g.gapMax * 0.88 && Math.abs(offsetY) < 10;

    if (isCloseCall) {
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      hitStop.trigger(0.042);
      shake.trigger(9.5);
      const mult = getMultiplier(combo);
      const pts = 150 * mult;
      score += pts;
      arcadeAudio.playCloseCall();
      arcadeAudio.playComboChime(combo, difficulty.tier);
      // Sparks from both jaw rims!
      particles.burst(g.x, topJawY + 4, '#facc15', 14, 'spark', 280);
      particles.burst(g.x, botJawY - 4, '#facc15', 14, 'spark', 280);
      particles.burst(g.x, cy, '#f97316', 10, 'shard', 220);
      particles.burst(g.x, cy, '#facc15', 1, 'ring', 76);
      texts.spawn(g.x, cy - 72, `${getCanvasStrings().closeCall} +${pts}`, '#facc15', 1.25);
    } else if (isCenterPeak) {
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      shake.trigger(5);
      const mult = getMultiplier(combo);
      const pts = 120 * mult;
      score += pts;
      arcadeAudio.playComboChime(combo, difficulty.tier);
      particles.burst(g.x, cy, '#22d3ee', 18, 'spark', 240);
      particles.burst(g.x, cy, '#facc15', 1, 'ring', 60);
      texts.spawn(g.x, cy - 68, `${getCanvasStrings().perfect} +${pts}`, '#34d399', 1.1);
    } else {
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      const mult = getMultiplier(combo);
      const pts = 75 * mult;
      score += pts;
      arcadeAudio.playComboChime(Math.max(1, combo - 1), difficulty.tier);
      particles.burst(g.x, cy, ACCENT, 12, 'spark', 180);
      texts.spawn(g.x, cy - 62, `${getCanvasStrings().good} +${pts}`, '#7dd3fc', 0.96);
    }

    callbacks.onScoreChange(score, combo, getMultiplier(combo));
  }

  function update(dt: number): void {
    time += dt;
    shake.update(dt);
    particles.update(dt);
    texts.update(dt);

    const diffState = difficulty.update(dt, gatesCleared, phase === 'playing', score);
    diffFactor = diffState.factor;
    if (diffState.leveledUp) {
      arcadeAudio.playPhaseUp(diffState.tier);
      particles.burst(orbX, getCenterY(), getEscalatedAccent(ACCENT, diffState.tier, combo), 1, 'ring', 120);
    }

    // Speed lines accelerate with difficulty & dash
    const lineFactor = (dashTimer > 0 ? 2.5 : 1) * (1 + diffFactor * 0.85);
    for (const l of speedLines) {
      l.x -= l.speed * lineFactor * dt;
      if (l.x + l.len < 0) {
        l.x = width + Math.random() * 80;
        l.y = Math.random() * height;
      }
    }

    for (const g of gates) {
      g.phase += g.speed * dt;
      if (g.offsetAmp > 0) {
        g.offsetPhase += g.offsetSpeed * dt;
      }
    }

    if (phase !== 'playing') return;
    if (hitStop.consume(dt)) return;

    dashTimer = Math.max(0, dashTimer - dt);
    dashCooldown = Math.max(0, dashCooldown - dt);

    const targetScroll = getGateSpacing() / getGateIntervalSec();
    scrollSpeed += (targetScroll - scrollSpeed) * Math.min(1, dt * 5.2);
    const effectiveSpeed = dashTimer > 0 ? scrollSpeed * 3.1 : scrollSpeed;

    orbX = getOrbX() + (dashTimer > 0 ? Math.min(18, width * 0.03) : 0);
    orbTrail.push({
      x: orbX,
      y: getCenterY(),
      color: dashTimer > 0 ? '#facc15' : getEscalatedAccent(ACCENT, difficulty.tier, combo),
      alpha: 0.85,
    });
    for (let i = orbTrail.length - 1; i >= 0; i--) {
      orbTrail[i].x -= effectiveSpeed * dt * 0.9;
      orbTrail[i].alpha -= dt * 4.2;
      if (orbTrail[i].alpha <= 0) orbTrail.splice(i, 1);
    }

    for (const g of gates) {
      const prevX = g.x;
      g.x -= effectiveSpeed * dt;

      if (!g.passed && prevX >= orbX && g.x <= orbX) {
        evaluateGatePass(g);
        if (phase !== 'playing') return;
      }
    }

    gates = gates.filter((g) => g.x > -100);
    while (gates.length < 4) {
      const lastX = gates.length > 0 ? gates[gates.length - 1].x : width * 0.7;
      spawnNextGates(lastX);
    }
  }

  function render(): void {
    const cy = getCenterY();
    const offset = shake.getOffset();
    const dark = isDarkTheme();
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

    // Speed lines
    ctx.strokeStyle = hexToRgba(liveAccent, 0.14 + diffFactor * 0.1);
    ctx.lineWidth = 1.5;
    for (const l of speedLines) {
      ctx.beginPath();
      ctx.moveTo(l.x, l.y);
      ctx.lineTo(l.x + l.len, l.y);
      ctx.stroke();
    }

    // Center laser track
    ctx.strokeStyle = hexToRgba(liveAccent, 0.28);
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 10]);
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(width, cy);
    ctx.stroke();
    ctx.setLineDash([]);

    // Next gate visual cue: highlight passable opening
    const nextGate = gates.find((g) => !g.passed);
    if (nextGate) {
      const dist = nextGate.x - orbX;
      const gap = currentGapSize(nextGate);
      const offY = currentGapOffset(nextGate);
      const topJaw = cy + offY - gap / 2;
      const botJaw = cy + offY + gap / 2;
      const clear = Math.min(cy - topJaw, botJaw - cy) >= getOrbHitRadius();
      if (dist > 0 && dist < 240 && clear) {
        ctx.save();
        ctx.fillStyle = 'rgba(16, 185, 129, 0.12)';
        ctx.beginPath();
        ctx.roundRect(nextGate.x - 16, topJaw, 32, gap, 8);
        ctx.fill();
        ctx.restore();
      }
    }

    // Draw gates
    for (const g of gates) {
      const gap = currentGapSize(g);
      const offY = currentGapOffset(g);
      const topJawY = Math.max(0, cy + offY - gap / 2);
      const botJawY = cy + offY + gap / 2;
      const isDanger = Math.min(cy - topJawY, botJawY - cy) < getOrbHitRadius();
      const jawColor = g.passed ? '#34d399' : isDanger ? '#f43f5e' : liveAccent;
      const gateW = getGateWidth();

      const topGrad = ctx.createLinearGradient(g.x - gateW / 2, 0, g.x + gateW / 2, 0);
      if (dark) {
        topGrad.addColorStop(0, '#0f141e');
        topGrad.addColorStop(0.5, '#1e2636');
        topGrad.addColorStop(1, '#0f141e');
      } else {
        topGrad.addColorStop(0, '#d4d4d8');
        topGrad.addColorStop(0.5, '#e4e4e7');
        topGrad.addColorStop(1, '#d4d4d8');
      }

      // Upper jaw
      ctx.fillStyle = topGrad;
      ctx.fillRect(g.x - gateW / 2, 0, gateW, topJawY);
      ctx.strokeStyle = hexToRgba(jawColor, 0.85);
      ctx.lineWidth = 2;
      ctx.strokeRect(g.x - gateW / 2, 0, gateW, topJawY);

      ctx.fillStyle = jawColor;
      ctx.shadowColor = jawColor;
      ctx.shadowBlur = 14;
      ctx.fillRect(g.x - gateW / 2 - 3, topJawY - 6, gateW + 6, 6);
      ctx.shadowBlur = 0;

      // Lower jaw
      const botH = Math.max(0, height - botJawY);
      ctx.fillStyle = topGrad;
      ctx.fillRect(g.x - gateW / 2, botJawY, gateW, botH);
      ctx.strokeStyle = hexToRgba(jawColor, 0.85);
      ctx.lineWidth = 2;
      ctx.strokeRect(g.x - gateW / 2, botJawY, gateW, botH);

      ctx.fillStyle = jawColor;
      ctx.shadowColor = jawColor;
      ctx.shadowBlur = 14;
      ctx.fillRect(g.x - gateW / 2 - 3, botJawY, gateW + 6, 6);
      ctx.shadowBlur = 0;
    }

    // Orb trail
    for (const tr of orbTrail) {
      ctx.save();
      ctx.globalAlpha = tr.alpha * 0.55;
      ctx.fillStyle = tr.color;
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, getOrbVisualRadius() * tr.alpha * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Player orb
    if (phase !== 'gameover') {
      ctx.save();
      ctx.translate(orbX, cy);
      if (dashTimer > 0) {
        ctx.scale(1.45, 0.72);
      }
      ctx.shadowColor = dashTimer > 0 ? '#facc15' : liveAccent;
      ctx.shadowBlur = dashTimer > 0 ? 28 : 18;
      const orbVisR = getOrbVisualRadius();
      const orbGrad = ctx.createRadialGradient(-3, -3, 2, 0, 0, orbVisR);
      orbGrad.addColorStop(0, '#f8fafc');
      orbGrad.addColorStop(0.5, dashTimer > 0 ? '#facc15' : '#22d3ee');
      orbGrad.addColorStop(1, dashTimer > 0 ? '#f97316' : '#0284c7');
      ctx.fillStyle = orbGrad;
      ctx.beginPath();
      ctx.arc(0, 0, orbVisR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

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
      drawStartPrompt(ctx, width, height, ACCENT, getCanvasStrings().gapHint, time);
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
      const oldOrbX = orbX;
      width = w;
      height = h;
      orbX = getOrbX();
      const dx = orbX - oldOrbX;
      for (const g of gates) g.x += dx;
      for (const tr of orbTrail) tr.x += dx;
      ctx = setupHiDPICanvas(canvas, width, height).ctx;
    },
    destroy() {
      cancelAnimationFrame(rafId);
    },
  };
}
