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

interface StuckBlade {
  angle: number; // angle relative to disc rotation
}

interface BonusCrystal {
  angle: number;
  collected: boolean;
}

interface FlyingBlade {
  y: number;
  vy: number;
}

const ACCENT = '#f43f5e';
const BLADE_TIP_LEN = 26;

function angleDist(a: number, b: number): number {
  const twoPi = Math.PI * 2;
  let d = Math.abs((a - b) % twoPi);
  if (d > Math.PI) d = twoPi - d;
  return d;
}

export function createBladeOrbitGame(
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
  let stage = 1;
  let bladesLeft = 7;
  let totalStuck = 0;
  let diffFactor = 0;

  let discAngle = 0;
  let baseSpeed = 1.6;
  let currentSpeed = 1.6;
  let targetSpeed = 1.6;
  let patternTimer = 2.2;
  let reverseWarningTimer = 0;
  let pendingReverseSpeed = 0;
  let discBounce = 0;
  let stageFlash = 0;

  let stuck: StuckBlade[] = [];
  let crystals: BonusCrystal[] = [];
  let flying: FlyingBlade | null = null;
  let deflectBlade: { x: number; y: number; vx: number; vy: number; rot: number } | null = null;

  const getDiscCenter = () => ({ x: width / 2, y: Math.max(155, height * 0.37) });
  const getDiscRadius = () => Math.max(60, Math.min(82, Math.min(width, height) * 0.145));
  const getLaunchY = () => height - 88;
  // Exact radial clearance derived from guard width (~18px) and disc radius so visuals never overlap safely
  const getMinBladeAngle = () => Math.max(0.24, 17 / getDiscRadius());

  function setupStage(stageNum: number): void {
    stage = stageNum;
    const minAngle = getMinBladeAngle();
    const maxTotalBlades = Math.max(10, Math.floor((Math.PI * 2) / minAngle) - 4);

    // Pre-stuck blades increase cleanly while guaranteeing every stage is solvable
    const preCount = Math.min(7, Math.max(1, Math.floor((stageNum - 1) * 0.95)));
    bladesLeft = Math.min(maxTotalBlades - preCount, 6 + Math.floor(stageNum * 0.85));

    baseSpeed = Math.min(3.55, 1.55 + stageNum * 0.18 + diffFactor * 0.45);
    currentSpeed = baseSpeed * (stageNum % 2 === 0 ? -1 : 1);
    targetSpeed = currentSpeed;
    patternTimer = Math.max(1.1, 2.2 - stageNum * 0.08 + Math.random() * 0.9);
    reverseWarningTimer = 0;
    pendingReverseSpeed = 0;
    stuck = [];
    crystals = [];
    flying = null;

    for (let i = 0; i < preCount; i++) {
      const angle = (Math.PI * 2 * i) / preCount + 0.3;
      stuck.push({ angle });
    }

    // Spawn 1-2 glowing bonus crystals on open arcs
    const crystalCount = stageNum % 2 === 0 ? 2 : 1;
    for (let i = 0; i < crystalCount; i++) {
      for (let attempt = 0; attempt < 18; attempt++) {
        const a = Math.random() * Math.PI * 2;
        const ok =
          stuck.every((s) => angleDist(s.angle, a) > minAngle + 0.14) &&
          crystals.every((c) => angleDist(c.angle, a) > 0.65);
        if (ok) {
          crystals.push({ angle: a, collected: false });
          break;
        }
      }
    }
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    totalStuck = 0;
    diffFactor = 0;
    discAngle = 0;
    discBounce = 0;
    stageFlash = 0;
    deflectBlade = null;
    particles.clear();
    texts.clear();
    hitStop.reset();
    difficulty.reset();
    setupStage(1);
    callbacks.onScoreChange(0, 0, 1);
  }

  function endGame(reason: string): void {
    if (phase === 'gameover') return;
    phase = 'gameover';
    arcadeAudio.playMetalClink();
    arcadeAudio.playFail();
    shake.trigger(18);
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat: `Aşama ${stage}`,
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

    if (flying) return;
    flying = {
      y: getLaunchY(),
      vy: -1420,
    };
    arcadeAudio.playShot(difficulty.tier);
  }

  function handleBladeImpact(): void {
    const { x: cx, y: cy } = getDiscCenter();
    const r = getDiscRadius();
    const minAngle = getMinBladeAngle();
    // Bottom of the disc in world angle is PI/2
    const relAngle = Math.PI / 2 - discAngle;

    // Check collision with existing blades using exact radial clearance
    const collided = stuck.some((s) => angleDist(s.angle, relAngle) < minAngle);
    if (collided) {
      flying = null;
      deflectBlade = {
        x: cx,
        y: cy + r + 24,
        vx: (Math.random() > 0.5 ? 1 : -1) * 290,
        vy: 150,
        rot: 0,
      };
      particles.burst(cx, cy + r + 8, '#facc15', 22, 'spark', 320);
      particles.burst(cx, cy + r + 8, '#f43f5e', 14, 'shard', 240);
      texts.spawn(cx, cy + r + 48, 'ÇARPTI!', '#f43f5e', 1.3);
      endGame('Başka bir bıçağa çarptın');
      return;
    }

    // Check crystal pickup
    let crystalBonus = 0;
    for (const c of crystals) {
      if (!c.collected && angleDist(c.angle, relAngle) < 0.28) {
        c.collected = true;
        crystalBonus = 120;
        const cX = cx + Math.cos(c.angle + discAngle) * (r + 16);
        const cY = cy + Math.sin(c.angle + discAngle) * (r + 16);
        particles.burst(cX, cY, '#22d3ee', 20, 'spark', 260);
        texts.spawn(cX, cY - 22, 'KRİSTAL +120!', '#22d3ee', 1.15);
        arcadeAudio.playCritical();
      }
    }

    // Stick the blade
    stuck.push({ angle: relAngle });
    flying = null;
    bladesLeft -= 1;
    totalStuck += 1;
    combo += 1;
    maxCombo = Math.max(maxCombo, combo);
    discBounce = 9;
    shake.trigger(4.5);

    const mult = getMultiplier(combo);
    const pts = 60 * mult + crystalBonus;
    score += pts;

    arcadeAudio.playWoodThud(combo, difficulty.tier);
    arcadeAudio.playComboChime(combo, difficulty.tier);
    particles.burst(cx, cy + r, getEscalatedAccent(ACCENT, difficulty.tier, combo), 10, 'spark', 180);
    texts.spawn(cx, cy + r + 44, `+${pts}`, '#fda4af', 0.96);

    if (bladesLeft <= 0) {
      const stageBonus = 250 + stage * 50;
      score += stageBonus;
      stageFlash = 1;
      hitStop.trigger(0.06);
      arcadeAudio.playStageClear();
      particles.burst(cx, cy, '#facc15', 26, 'confetti', 340);
      particles.burst(cx, cy, '#22d3ee', 20, 'confetti', 300);
      particles.burst(cx, cy, ACCENT, 1, 'ring', r + 75);
      texts.spawn(cx, cy - r - 28, `AŞAMA ${stage} TEMİZ! +${stageBonus}`, '#facc15', 1.25);
      setupStage(stage + 1);
    }

    callbacks.onScoreChange(score, combo, getMultiplier(combo));
  }

  function update(dt: number): void {
    time += dt;
    shake.update(dt);
    particles.update(dt);
    texts.update(dt);
    discBounce = Math.max(0, discBounce - dt * 52);
    stageFlash = Math.max(0, stageFlash - dt * 2.5);

    const diffState = difficulty.update(dt, totalStuck, phase === 'playing');
    diffFactor = diffState.factor;
    if (diffState.leveledUp) {
      arcadeAudio.playPhaseUp(diffState.tier);
      const { x: cx, y: cy } = getDiscCenter();
      particles.burst(cx, cy, getEscalatedAccent(ACCENT, diffState.tier, combo), 1, 'ring', getDiscRadius() + 58);
    }

    if (deflectBlade) {
      deflectBlade.vy += 900 * dt;
      deflectBlade.x += deflectBlade.vx * dt;
      deflectBlade.y += deflectBlade.vy * dt;
      deflectBlade.rot += 16 * dt;
    }

    if (phase === 'gameover') return;
    if (hitStop.consume(dt)) return;

    // Telegraphed spin patterns: brake -> reverse jerk, irregular turbo bursts
    if (phase === 'playing') {
      if (reverseWarningTimer > 0) {
        reverseWarningTimer -= dt;
        // Brief deceleration telegraph before snapping to reverse speed
        currentSpeed *= Math.pow(0.25, dt * 4);
        if (reverseWarningTimer <= 0) {
          targetSpeed = pendingReverseSpeed;
          currentSpeed = pendingReverseSpeed * 0.72;
        }
      } else {
        patternTimer -= dt;
        if (patternTimer <= 0) {
          const liveBase = Math.min(3.85, baseSpeed + diffFactor * 0.55);
          const roll = Math.random();
          if (roll < 0.36 && (stage >= 2 || difficulty.tier >= 1)) {
            reverseWarningTimer = 0.25;
            pendingReverseSpeed =
              -Math.sign(targetSpeed || 1) * liveBase * (0.95 + Math.random() * 0.42);
            arcadeAudio.playWarningTick(0.5);
          } else if (roll < 0.68) {
            targetSpeed =
              Math.sign(targetSpeed || 1) * liveBase * (1.28 + Math.random() * 0.42);
          } else {
            targetSpeed = Math.sign(targetSpeed || 1) * liveBase * 0.58;
          }
          patternTimer = Math.max(0.85, 2.2 - stage * 0.11 + Math.random() * 0.95);
        }
      }
    }

    if (reverseWarningTimer <= 0) {
      currentSpeed += (targetSpeed - currentSpeed) * Math.min(1, dt * 4.8);
    }
    discAngle += currentSpeed * (phase === 'ready' ? 0.55 : 1) * dt;

    if (flying) {
      flying.y += flying.vy * dt;
      const { y: cy } = getDiscCenter();
      // Trigger impact when blade tip hits the disc rim (exact physical contact)
      if (flying.y - BLADE_TIP_LEN <= cy + getDiscRadius()) {
        handleBladeImpact();
      }
    }
  }

  function drawBladeShape(ctxLocal: CanvasRenderingContext2D, len = BLADE_TIP_LEN): void {
    // Handle extends outward (+y)
    ctxLocal.fillStyle = '#334155';
    ctxLocal.strokeStyle = '#94a3b8';
    ctxLocal.lineWidth = 1.2;
    ctxLocal.beginPath();
    ctxLocal.roundRect(-4, 0, 8, 22, 3);
    ctxLocal.fill();
    ctxLocal.stroke();

    // Guard sits flush at y = 0 (disc rim)
    ctxLocal.fillStyle = ACCENT;
    ctxLocal.fillRect(-9, -2, 18, 4.5);

    // Steel blade tip points into the disc (-y)
    ctxLocal.fillStyle = '#f8fafc';
    ctxLocal.beginPath();
    ctxLocal.moveTo(-4, -2);
    ctxLocal.lineTo(0, -len);
    ctxLocal.lineTo(4, -2);
    ctxLocal.closePath();
    ctxLocal.fill();
  }

  function render(): void {
    const { x: cx, y: cyBase } = getDiscCenter();
    const cy = cyBase - discBounce;
    const r = getDiscRadius();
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

    // Left-side blades remaining pips
    ctx.save();
    for (let i = 0; i < bladesLeft; i++) {
      const py = height - 42 - i * 16;
      const px = 34;
      ctx.fillStyle = i === 0 ? liveAccent : 'rgba(248, 250, 252, 0.45)';
      ctx.beginPath();
      ctx.roundRect(px - 11, py - 2.5, 22, 5, 999);
      ctx.fill();
    }
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.fillStyle = 'rgba(248, 250, 252, 0.65)';
    ctx.textAlign = 'left';
    ctx.fillText(`AŞAMA ${stage}`, 22, 38);
    ctx.fillStyle = liveAccent;
    ctx.fillText(`KALAN: ${bladesLeft}`, 22, 56);
    ctx.restore();

    // Reverse telegraph ring pulse around the disc
    if (reverseWarningTimer > 0) {
      ctx.save();
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 3;
      ctx.globalAlpha = 0.45 + 0.55 * Math.sin(time * 36);
      ctx.beginPath();
      ctx.arc(cx, cy, r + 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Draw stuck blades cleanly anchored with guard flush at r and handle outward
    for (const s of stuck) {
      const a = s.angle + discAngle;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.rotate(a - Math.PI / 2);
      drawBladeShape(ctx, BLADE_TIP_LEN);
      ctx.restore();
    }

    // Bonus crystals
    for (const c of crystals) {
      if (c.collected) continue;
      const a = c.angle + discAngle;
      const kx = cx + Math.cos(a) * (r + 14);
      const ky = cy + Math.sin(a) * (r + 14);
      ctx.save();
      ctx.translate(kx, ky);
      ctx.rotate(a + Math.PI / 2);
      ctx.fillStyle = '#22d3ee';
      ctx.shadowColor = '#22d3ee';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.moveTo(0, -10);
      ctx.lineTo(7, 0);
      ctx.lineTo(0, 10);
      ctx.lineTo(-7, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Main rotating cyber-wood disc
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(discAngle);

    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = stageFlash > 0.2 ? '#facc15' : liveAccent;
    ctx.lineWidth = 5;
    ctx.shadowColor = liveAccent;
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = 'rgba(248, 250, 252, 0.1)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.45, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(liveAccent, 0.24);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.25, Math.sin(a) * r * 0.25);
      ctx.lineTo(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9);
      ctx.stroke();
    }

    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Center counter text (upright)
    ctx.save();
    ctx.font = '800 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = reverseWarningTimer > 0 ? '#facc15' : '#f8fafc';
    ctx.fillText(reverseWarningTimer > 0 ? '↺' : String(totalStuck), cx, cy + 1);
    ctx.restore();

    // Flying blade
    if (flying) {
      ctx.save();
      ctx.translate(cx, flying.y);
      drawBladeShape(ctx, BLADE_TIP_LEN);
      ctx.restore();
    }

    // Waiting blade in launcher
    if (phase !== 'gameover' && !flying && bladesLeft > 0) {
      ctx.save();
      ctx.translate(cx, getLaunchY());
      drawBladeShape(ctx, BLADE_TIP_LEN);
      ctx.restore();
    }

    // Deflected blade on fail
    if (deflectBlade) {
      ctx.save();
      ctx.translate(deflectBlade.x, deflectBlade.y);
      ctx.rotate(deflectBlade.rot);
      drawBladeShape(ctx, BLADE_TIP_LEN);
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
      drawStartPrompt(ctx, width, height, ACCENT, 'BOŞ ALANA BIÇAK FIRLAT', time);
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
