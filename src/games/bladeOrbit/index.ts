import type { GameCallbacks, MiniGameInstance } from '../../types/arcade';
import { arcadeAudio } from '../../utils/audio';
import {
  gameCancelRaf,
  gameNow,
  gameRaf,
  isGameFastForwarding,
  isReplayProtected,
} from '../../utils/gameClock';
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

interface StuckBlade {
  angle: number; // angle relative to disc rotation
  isObstacle?: boolean;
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
  let lastTime = gameNow();
  let time = 0;

  let phase: 'ready' | 'playing' | 'gameover' = 'ready';
  let score = 0;
  let combo = 0;
  let maxCombo = 0;
  let stage = 1;
  let bladesLeft = 7;
  let totalStuck = 0;
  let diffFactor = 0;
  let overdrive = 0;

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

  const getDiscRadius = () => {
    if (height < 440) return Math.max(48, Math.min(82, height * 0.17));
    // Proportional to viewport min-side on both Mobile (360x584 -> ~85px) and PC (1280x744 -> 150px)
    return Math.max(76, Math.min(150, Math.min(width, height) * 0.235, (width - 116) / 2));
  };
  const getBladeScale = () => Math.max(1.02, Math.min(1.52, getDiscRadius() / 76));
  const getBladeTipLen = () => Math.round(BLADE_TIP_LEN * getBladeScale());
  const getDiscCenter = () => {
    const r = getDiscRadius();
    return {
      x: width / 2,
      y: height < 440 ? Math.max(r + 42, height * 0.34) : Math.max(r + 74, height * 0.39),
    };
  };
  const getLaunchY = () => {
    const r = getDiscRadius();
    const { y: cy } = getDiscCenter();
    const s = getBladeScale();
    const preferred = height < 440 ? height - 42 : height - Math.round(58 + 30 * s);
    // Always keep the waiting blade clear of the stuck blades at the bottom of the disc
    return Math.max(preferred, cy + r + getBladeTipLen() + Math.round(24 * s));
  };
  const FLIGHT_DURATION_SEC = 0.14; // Identical knife travel time in seconds on Mobile & PC
  // Exact radial clearance derived from scaled guard width and disc radius so visuals never overlap safely
  const getMinBladeAngle = () => Math.max(0.24, (18 * getBladeScale()) / getDiscRadius());

  function setupStage(stageNum: number): void {
    stage = stageNum;
    const minAngle = getMinBladeAngle();
    const maxTotalBlades = Math.max(12, Math.floor((Math.PI * 2) / minAngle) - 3);

    // Real pre-stuck obstacle patterns right from Stage 1 (no more blind Space spamming!)
    const preCount = Math.min(8, Math.min(maxTotalBlades - 7, 2 + stageNum));
    bladesLeft = Math.min(maxTotalBlades - preCount, 6 + Math.floor(stageNum * 0.8));

    baseSpeed = Math.min(5.2, 2.05 + stageNum * 0.2 + diffFactor * 0.85 + overdrive * 0.8);
    currentSpeed = baseSpeed * (stageNum % 2 === 0 ? -1 : 1);
    targetSpeed = currentSpeed;
    patternTimer = Math.max(0.7, 1.95 - stageNum * 0.08 - overdrive * 0.12 + Math.random() * 0.5);
    reverseWarningTimer = 0;
    pendingReverseSpeed = 0;
    stuck = [];
    crystals = [];
    flying = null;

    // Asymmetric clusters (tight pairs + spaced singles) so player must time gaps
    const baseOffset = Math.random() * Math.PI * 2;
    if (stageNum === 1 && preCount === 3) {
      stuck.push(
        { angle: baseOffset, isObstacle: true },
        { angle: baseOffset + minAngle + 0.16, isObstacle: true },
        { angle: baseOffset + Math.PI, isObstacle: true }
      );
    } else {
      let placed = 0;
      let cursor = baseOffset;
      while (placed < preCount) {
        if (stuck.every((s) => angleDist(s.angle, cursor) >= minAngle + 0.08)) {
          stuck.push({ angle: cursor, isObstacle: true });
          placed += 1;
          // Alternate tight pairs and wider gaps for rhythmic challenge
          const step =
            placed % 2 === 1 && preCount >= 4
              ? minAngle + 0.16 + Math.random() * 0.1
              : (Math.PI * 2) / Math.max(3, Math.ceil(preCount * 0.62));
          cursor += step;
        } else {
          cursor += 0.24;
        }
        if (cursor > baseOffset + Math.PI * 4) break;
      }
      // Guarantee requested count even on tight disc sizes
      while (stuck.length < preCount) {
        let added = false;
        for (let attempt = 0; attempt < 24; attempt++) {
          const a = Math.random() * Math.PI * 2;
          if (stuck.every((s) => angleDist(s.angle, a) >= minAngle + 0.08)) {
            stuck.push({ angle: a, isObstacle: true });
            added = true;
            break;
          }
        }
        if (!added) break;
      }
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
    overdrive = 0;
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
      extraStat: getCanvasStrings().bladeStat(stage),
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
    const launchY = getLaunchY();
    const { y: cy } = getDiscCenter();
    const flightDist = Math.max(60, launchY - getBladeTipLen() - (cy + getDiscRadius()));
    flying = {
      y: launchY,
      vy: -flightDist / FLIGHT_DURATION_SEC,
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
    if (collided && !isReplayProtected()) {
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
      texts.spawn(cx, cy + r + 48, getCanvasStrings().bladeHit, '#f43f5e', 1.3);
      endGame(getCanvasStrings().bladeHitReason);
      return;
    }

    // Check crystal pickup
    let crystalBonus = 0;
    for (const c of crystals) {
      if (!c.collected && angleDist(c.angle, relAngle) < 0.28) {
        c.collected = true;
        crystalBonus = 100;
        const cX = cx + Math.cos(c.angle + discAngle) * (r + 16);
        const cY = cy + Math.sin(c.angle + discAngle) * (r + 16);
        particles.burst(cX, cY, '#22d3ee', 20, 'spark', 260);
        texts.spawn(cX, cY - 22, getCanvasStrings().crystalBonus, '#22d3ee', 1.15);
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
    const pts = 40 * mult + crystalBonus;
    score += pts;

    arcadeAudio.playWoodThud(combo, difficulty.tier);
    arcadeAudio.playComboChime(combo, difficulty.tier);
    particles.burst(cx, cy + r, getEscalatedAccent(ACCENT, difficulty.tier, combo), 10, 'spark', 180);
    texts.spawn(cx, cy + r + 44, `+${pts}`, '#fda4af', 0.96);

    if (bladesLeft <= 0) {
      const stageBonus = 180 + stage * 35;
      score += stageBonus;
      stageFlash = 1;
      hitStop.trigger(0.06);
      arcadeAudio.playStageClear();
      particles.burst(cx, cy, '#facc15', 26, 'confetti', 340);
      particles.burst(cx, cy, '#22d3ee', 20, 'confetti', 300);
      particles.burst(cx, cy, ACCENT, 1, 'ring', r + 75);
      texts.spawn(cx, cy - r - 28, getCanvasStrings().stageClear(stage, stageBonus), '#facc15', 1.25);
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

    const diffState = difficulty.update(dt, totalStuck, phase === 'playing', score);
    diffFactor = diffState.factor;
    overdrive = diffState.overdrive;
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

    // Telegraphed spin patterns starting right from Stage 1
    if (phase === 'playing') {
      if (reverseWarningTimer > 0) {
        reverseWarningTimer -= dt;
        currentSpeed *= Math.pow(0.22, dt * 4);
        if (reverseWarningTimer <= 0) {
          targetSpeed = pendingReverseSpeed;
          currentSpeed = pendingReverseSpeed * 0.78;
        }
      } else {
        patternTimer -= dt;
        if (patternTimer <= 0) {
          const liveBase = Math.min(5.4, baseSpeed + diffFactor * 0.65 + overdrive * 0.65);
          const roll = Math.random();
          if (roll < 0.38) {
            reverseWarningTimer = Math.max(0.18, 0.24 - stage * 0.005);
            pendingReverseSpeed =
              -Math.sign(targetSpeed || 1) * liveBase * (0.98 + Math.random() * 0.36);
            arcadeAudio.playWarningTick(0.55);
          } else if (roll < 0.72) {
            targetSpeed =
              Math.sign(targetSpeed || 1) * liveBase * (1.2 + Math.random() * 0.24);
          } else {
            targetSpeed = Math.sign(targetSpeed || 1) * liveBase * 0.64;
          }
          patternTimer = Math.max(0.68, 1.95 - stage * 0.09 - overdrive * 0.12 + Math.random() * 0.5);
        }
      }
    }

    if (reverseWarningTimer <= 0) {
      currentSpeed += (targetSpeed - currentSpeed) * Math.min(1, dt * 4.8);
    }
    discAngle += currentSpeed * dt;

    if (flying) {
      flying.y += flying.vy * dt;
      const { y: cy } = getDiscCenter();
      // Trigger impact when scaled blade tip hits the disc rim (exact physical contact)
      if (flying.y - getBladeTipLen() <= cy + getDiscRadius()) {
        handleBladeImpact();
      }
    }
  }

  function drawBladeShape(
    ctxLocal: CanvasRenderingContext2D,
    len = BLADE_TIP_LEN,
    isObstacle = false
  ): void {
    const s = getBladeScale();
    ctxLocal.save();
    ctxLocal.scale(s, s);
    // Handle extends outward (+y)
    ctxLocal.fillStyle = isObstacle ? '#451a03' : '#334155';
    ctxLocal.strokeStyle = isObstacle ? '#f59e0b' : '#94a3b8';
    ctxLocal.lineWidth = 1.2;
    ctxLocal.beginPath();
    ctxLocal.roundRect(-4, 0, 8, 22, 3);
    ctxLocal.fill();
    ctxLocal.stroke();

    // Guard sits flush at y = 0 (disc rim)
    ctxLocal.fillStyle = isObstacle ? '#f59e0b' : ACCENT;
    ctxLocal.fillRect(-9, -2, 18, 4.5);

    // Steel blade tip points into the disc (-y)
    const dark = isDarkTheme();
    ctxLocal.fillStyle = isObstacle ? '#fde68a' : dark ? '#f4f4f5' : '#27272a';
    ctxLocal.beginPath();
    ctxLocal.moveTo(-4, -2);
    ctxLocal.lineTo(0, -len);
    ctxLocal.lineTo(4, -2);
    ctxLocal.closePath();
    ctxLocal.fill();
    ctxLocal.restore();
  }

  function render(): void {
    const { x: cx, y: cyBase } = getDiscCenter();
    const cy = cyBase - discBounce;
    const r = getDiscRadius();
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

    // Left-side blades remaining pips (compact on short landscape screens)
    ctx.save();
    const pipSpacing = height < 440 ? 11 : 16;
    const pipBottom = height < 440 ? height - 22 : height - 42;
    for (let i = 0; i < bladesLeft; i++) {
      const py = pipBottom - i * pipSpacing;
      const px = width < 400 ? 24 : 34;
      if (py < 74) break;
      ctx.fillStyle =
        i === 0 ? liveAccent : dark ? 'rgba(248, 250, 252, 0.42)' : 'rgba(24, 24, 27, 0.25)';
      ctx.beginPath();
      ctx.roundRect(px - 10, py - 2.5, 20, 5, 999);
      ctx.fill();
    }
    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.fillStyle = dark ? 'rgba(244, 244, 245, 0.72)' : 'rgba(24, 24, 27, 0.75)';
    ctx.textAlign = 'left';
    ctx.fillText(getCanvasStrings().stageLabel(stage), 22, 38);
    ctx.fillStyle = liveAccent;
    ctx.fillText(getCanvasStrings().leftLabel(bladesLeft), 22, 56);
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
      drawBladeShape(ctx, BLADE_TIP_LEN, Boolean(s.isObstacle));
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

    ctx.fillStyle = dark ? '#181c26' : '#f4f4f5';
    ctx.strokeStyle = stageFlash > 0.2 ? '#facc15' : liveAccent;
    ctx.lineWidth = 5;
    ctx.shadowColor = dark ? liveAccent : 'rgba(0,0,0,0.14)';
    ctx.shadowBlur = dark ? 16 : 12;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    ctx.strokeStyle = dark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(24, 24, 27, 0.1)';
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

    ctx.fillStyle = dark ? '#0d0f14' : '#18181b';
    ctx.beginPath();
    ctx.arc(0, 0, Math.round(22 * getBladeScale()), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Center counter text (upright)
    ctx.save();
    ctx.font = `800 ${Math.round(18 * getBladeScale())}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = reverseWarningTimer > 0 ? '#facc15' : '#fafafa';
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
      drawStartPrompt(ctx, width, height, ACCENT, getCanvasStrings().bladeHint, time);
    }

    ctx.restore();
  }

  let paused = false;

  function loop(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    if (!paused) {
      update(dt);
    }
    if (!isGameFastForwarding()) render();
    rafId = gameRaf(loop);
  }

  reset();
  rafId = gameRaf(loop);

  return {
    triggerAction: () => {
      if (!paused) triggerAction();
    },
    restart: reset,
    setPaused: (p: boolean) => {
      paused = p;
      lastTime = gameNow();
    },
    resize(w: number, h: number) {
      width = w;
      height = h;
      ctx = setupHiDPICanvas(canvas, width, height).ctx;
    },
    destroy() {
      gameCancelRaf(rafId);
    },
  };
}
