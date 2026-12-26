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

interface TargetItem {
  id: number;
  x: number;
  width: number;
  kind: 'bottle' | 'gold' | 'bomb';
  hue: string;
  destroyed: boolean;
  destroyProgress: number;
}

const ACCENT = '#10b981';

export function createBottleStreakGame(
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
  let bottlesBroken = 0;
  let baseSpeed = 285;
  let scrollSpeed = 285;
  let diffFactor = 0;
  let overdrive = 0;

  // Brief telegraphed speed burst ("TURBO DALGA") at tier >= 1
  let turboTimer = 0;
  let turboCooldown = 7;
  let nextId = 1;
  let spawnCursor = 0;
  let laserFlash = 0;
  let laserColor = ACCENT;
  let failKind: 'none' | 'miss' | 'bomb' = 'none';
  let targets: TargetItem[] = [];

  const getCrosshairX = () => (width < 520 ? width * 0.28 : width * 0.44);
  const getAheadSpan = () => Math.max(200, width - getCrosshairX());
  const getRailY = () => (height < 420 ? height * 0.68 : height * 0.62);
  const getTargetScale = () => (width < 520 ? 1.08 : 1.15);
  // Smooth endless belt speed: 1.95s -> 1.05s (Tier 4) -> 0.62s (asymptotic endless overdrive)
  const getTravelTimeSec = () => {
    const waveBoost = 1 - Math.exp(-bottlesBroken / 95);
    return Math.max(0.62, 1.95 - diffFactor * 0.85 - overdrive * 0.28 - waveBoost * 0.2);
  };
  const getSpeedMultiplier = () => +(1.95 / getTravelTimeSec()).toFixed(1);
  const getSpawnIntervalSec = () => {
    const minInt = Math.max(0.21, 0.54 - diffFactor * 0.22 - overdrive * 0.09);
    const maxInt = Math.max(minInt + 0.1, 0.8 - diffFactor * 0.34 - overdrive * 0.13);
    return minInt + Math.random() * (maxInt - minInt);
  };

  function pushNextTarget(fromX: number): void {
    // Purely span-proportional spacing so Mobile & PC share bit-identical bottle arrival ticks
    const gap = Math.max(getAheadSpan() * 0.17, scrollSpeed * getSpawnIntervalSec());
    const x = fromX + gap;

    const prevWasBomb = targets.length > 0 && targets[targets.length - 1].kind === 'bomb';
    let kind: TargetItem['kind'] = 'bottle';
    const roll = Math.random();
    const bombChance = Math.min(0.32, 0.13 + diffFactor * 0.14 + overdrive * 0.05);
    if (bottlesBroken >= 2 && !prevWasBomb && roll < bombChance) {
      kind = 'bomb';
    } else if (roll > 0.87) {
      kind = 'gold';
    }

    const palette = ['#10b981', '#22d3ee', '#34d399', '#38bdf8'];
    targets.push({
      id: nextId++,
      x,
      width: kind === 'bomb' ? 36 : 24, // exact visual width (bomb radius 18, bottle half-width 12)
      kind,
      hue:
        kind === 'gold'
          ? '#facc15'
          : kind === 'bomb'
            ? '#ef4444'
            : palette[Math.floor(Math.random() * palette.length)],
      destroyed: false,
      destroyProgress: 0,
    });
    spawnCursor = x;
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    bottlesBroken = 0;
    baseSpeed = getAheadSpan() / 1.95;
    scrollSpeed = baseSpeed;
    diffFactor = 0;
    overdrive = 0;
    turboTimer = 0;
    turboCooldown = 7;
    laserFlash = 0;
    laserColor = ACCENT;
    failKind = 'none';
    targets = [];
    particles.clear();
    texts.clear();
    hitStop.reset();
    difficulty.reset();

    // Seed visible targets well ahead of the crosshair (~0.72 of the ahead span on every device!)
    spawnCursor = getCrosshairX() + getAheadSpan() * 0.72;
    targets.push({
      id: nextId++,
      x: spawnCursor,
      width: 24,
      kind: 'bottle',
      hue: '#10b981',
      destroyed: false,
      destroyProgress: 0,
    });
    for (let i = 0; i < 10; i++) {
      pushNextTarget(spawnCursor);
    }
    callbacks.onScoreChange(0, 0, 1);
  }

  function endGame(reason: string): void {
    if (phase === 'gameover') return;
    phase = 'gameover';
    arcadeAudio.playFail();
    shake.trigger(failKind === 'bomb' ? 22 : 13);
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat: getCanvasStrings().bottleStat(bottlesBroken),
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

    const cx = getCrosshairX();
    const ry = getRailY();
    laserFlash = 1;

    // Find closest active target to the crosshair
    const replaySafe = isReplayProtected();
    let best: TargetItem | null = null;
    let bestDist = Infinity;
    for (const t of targets) {
      if (t.destroyed) continue;
      if (replaySafe && t.kind === 'bomb') continue;
      const dist = Math.abs(t.x - cx);
      if (dist < bestDist) {
        bestDist = dist;
        best = t;
      }
    }

    // Time-consistent hitboxes across Mobile & PC (never narrower on wide monitors)
    const tScale = getTargetScale();
    const bombRadius = Math.max(Math.round(20 * tScale), Math.round(scrollSpeed * 0.075));
    if (!replaySafe && best && best.kind === 'bomb' && bestDist <= bombRadius) {
      failKind = 'bomb';
      laserColor = '#ef4444';
      best.destroyed = true;
      arcadeAudio.playShot(difficulty.tier);
      particles.burst(best.x, ry - 26, '#ef4444', 34, 'shard', 360);
      particles.burst(best.x, ry - 26, '#f97316', 28, 'spark', 310);
      particles.burst(best.x, ry - 26, '#facc15', 14, 'spark', 220);
      particles.burst(best.x, ry - 26, '#ef4444', 1, 'ring', 120);
      particles.burst(best.x, ry - 26, '#f97316', 1, 'ring', 76);
      texts.spawn(cx, ry - 90, getCanvasStrings().bombBlast, '#ef4444', 1.35);
      endGame(getCanvasStrings().bombReason);
      return;
    }

    // Bottle hitbox scales cleanly with belt speed so timing window is identical on Mobile & PC
    const isBottle = best && best.kind !== 'bomb';
    const hitRadius = Math.max(Math.round(26 * tScale), Math.round(scrollSpeed * 0.095));
    const perfectRadius = Math.max(Math.round(13 * tScale), Math.round(scrollSpeed * 0.048));
    const effectiveHitRadius = replaySafe ? hitRadius * 4.2 : hitRadius;

    if (!isBottle || !best || bestDist > effectiveHitRadius) {
      if (replaySafe) {
        arcadeAudio.playShot(difficulty.tier);
        return;
      }
      failKind = 'miss';
      laserColor = '#f43f5e';
      arcadeAudio.playMissCrack();
      particles.burst(cx, ry - 26, '#f43f5e', 14, 'shard', 170);
      particles.burst(cx, ry - 26, '#94a3b8', 8, 'dust', 100);
      texts.spawn(cx, ry - 92, getCanvasStrings().whiff, '#f43f5e', 1.24);
      endGame(getCanvasStrings().whiffReason);
      return;
    }

    arcadeAudio.playShot(difficulty.tier);

    // Valid bottle hit
    best.destroyed = true;
    bottlesBroken += 1;
    const isPerfect = bestDist <= perfectRadius;
    const isGold = best.kind === 'gold';

    if (isPerfect) {
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      hitStop.trigger(0.03);
      shake.trigger(6.5);
      laserColor = isGold ? '#facc15' : '#34d399';
      const mult = getMultiplier(combo);
      const pts = (isGold ? 125 : 72) * mult;
      score += pts;
      arcadeAudio.playGlassShatter(combo, difficulty.tier);
      arcadeAudio.playComboChime(combo, difficulty.tier);
      particles.burst(best.x, ry - 32, isGold ? '#facc15' : best.hue, 22, 'shard', 300);
      particles.burst(best.x, ry - 32, '#f8fafc', 10, 'spark', 240);
      particles.burst(best.x, ry - 32, laserColor, 1, 'ring', 68);
      texts.spawn(
        cx,
        ry - 96,
        isGold
          ? `${getCanvasStrings().gold} +${pts}`
          : `${getCanvasStrings().perfect} +${pts}`,
        laserColor,
        isGold ? 1.25 : 1.1
      );
    } else {
      combo = 0;
      shake.trigger(3);
      laserColor = '#38bdf8';
      const pts = isGold ? 85 : 50;
      score += pts;
      arcadeAudio.playGlassShatter(1, difficulty.tier);
      particles.burst(best.x, ry - 32, best.hue, 12, 'shard', 210);
      texts.spawn(cx, ry - 90, `${getCanvasStrings().good} +${pts}`, '#93c5fd', 0.96);
    }

    callbacks.onScoreChange(score, combo, getMultiplier(combo));

    // Endless milestone pulse every 10 bottles (wave speed-up feedback)
    if (bottlesBroken > 0 && bottlesBroken % 10 === 0) {
      arcadeAudio.playPhaseUp(Math.min(4, Math.floor(bottlesBroken / 20) + 1));
      particles.burst(cx, ry - 32, '#facc15', 1, 'ring', 110);
      texts.spawn(cx, ry - 128, `${bottlesBroken} · ${getSpeedMultiplier()}x`, '#facc15', 1.12);
    }
  }

  function update(dt: number): void {
    time += dt;
    shake.update(dt);
    particles.update(dt);
    texts.update(dt);
    laserFlash = Math.max(0, laserFlash - dt * 6.5);

    const diffState = difficulty.update(dt, bottlesBroken, phase === 'playing', score);
    diffFactor = diffState.factor;
    overdrive = diffState.overdrive;
    if (diffState.leveledUp) {
      arcadeAudio.playPhaseUp(diffState.tier);
      particles.burst(getCrosshairX(), getRailY() - 30, getEscalatedAccent(ACCENT, diffState.tier, combo), 1, 'ring', 130);
    }

    if (phase !== 'playing') return;
    if (hitStop.consume(dt)) return;

    // Turbo wave bursts at tier >= 1
    if (difficulty.tier >= 1) {
      if (turboTimer > 0) {
        turboTimer = Math.max(0, turboTimer - dt);
      } else {
        turboCooldown -= dt;
        if (turboCooldown <= 0) {
          turboTimer = 2.6;
          turboCooldown = Math.max(6.5, 9.5 - difficulty.tier * 0.75);
          texts.spawn(getCrosshairX(), getRailY() - 122, getCanvasStrings().turboWave, '#f59e0b', 1.15);
          arcadeAudio.playWarningTick(0.8);
        }
      }
    }

    baseSpeed = getAheadSpan() / getTravelTimeSec(); // identical screen-crossing time across devices
    const burstMult = turboTimer > 0 ? 1.18 + Math.min(0.1, difficulty.tier * 0.02 + overdrive * 0.02) : 1;
    const targetSpeed = baseSpeed * burstMult;
    scrollSpeed += (targetSpeed - scrollSpeed) * Math.min(1, dt * 4.5);

    const cx = getCrosshairX();
    // Time-consistent miss cutoff across Mobile & PC
    const missCutoff = cx - Math.max(Math.round(40 * getTargetScale()), Math.round(scrollSpeed * 0.145));

    for (const t of targets) {
      t.x -= scrollSpeed * dt;
      if (t.destroyed) {
        t.destroyProgress = Math.min(1, t.destroyProgress + dt * 6);
      } else if (t.kind !== 'bomb' && t.x < missCutoff) {
        if (isReplayProtected()) {
          t.destroyed = true;
          t.destroyProgress = 1;
          continue;
        }
        failKind = 'miss';
        arcadeAudio.playMissCrack();
        texts.spawn(t.x, getRailY() - 88, getCanvasStrings().missedBottle, '#f43f5e', 1.22);
        endGame(getCanvasStrings().missedBottleReason);
        return;
      }
    }

    // Maintain span-normalized buffer of targets so PRNG advances on identical ticks across devices
    spawnCursor -= scrollSpeed * dt;
    const spawnHorizon = getCrosshairX() + getAheadSpan() * 1.45;
    while (spawnCursor < spawnHorizon) {
      pushNextTarget(spawnCursor);
    }

    targets = targets.filter((t) => t.x > -120 && !(t.destroyed && t.destroyProgress >= 1));
  }

  function drawBottle(t: TargetItem, ry: number): void {
    const tScale = getTargetScale();
    ctx.save();
    ctx.translate(t.x, ry);
    ctx.scale(tScale, tScale);

    if (t.kind === 'bomb') {
      const pulse = 1 + 0.08 * Math.sin(time * 12);
      ctx.scale(pulse, pulse);
      // Danger halo
      ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
      ctx.beginPath();
      ctx.arc(0, -24, 28, 0, Math.PI * 2);
      ctx.fill();

      // Bomb body (radius 18 matches hitbox)
      ctx.fillStyle = '#1f2937';
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, -22, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Fuse spark
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(4, -39);
      ctx.quadraticCurveTo(10, -49, 16, -45);
      ctx.stroke();

      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(17, -45, 3.5 + Math.sin(time * 24) * 1.5, 0, Math.PI * 2);
      ctx.fill();

      // X symbol
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-6, -28);
      ctx.lineTo(6, -16);
      ctx.moveTo(6, -28);
      ctx.lineTo(-6, -16);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Shadow on rail
    const dark = isDarkTheme();
    ctx.fillStyle = dark ? 'rgba(0,0,0,0.48)' : 'rgba(24,24,27,0.18)';
    ctx.beginPath();
    ctx.ellipse(0, 2, 14, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Bottle silhouette (half-width 12 matches hitbox)
    const bodyGrad = ctx.createLinearGradient(-12, 0, 12, 0);
    bodyGrad.addColorStop(0, hexToRgba(t.hue, 0.45));
    bodyGrad.addColorStop(0.35, hexToRgba(t.hue, 0.95));
    bodyGrad.addColorStop(0.75, hexToRgba(t.hue, 0.65));
    bodyGrad.addColorStop(1, hexToRgba(t.hue, 0.35));

    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = hexToRgba(t.hue, 1);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-12, 0);
    ctx.lineTo(-12, -32);
    ctx.quadraticCurveTo(-12, -43, -5, -48);
    ctx.lineTo(-5, -62);
    ctx.lineTo(5, -62);
    ctx.lineTo(5, -48);
    ctx.quadraticCurveTo(12, -43, 12, -32);
    ctx.lineTo(12, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Specular highlight
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.fillRect(-7, -30, 3, 24);

    // Label band
    ctx.fillStyle = 'rgba(11, 13, 18, 0.5)';
    ctx.fillRect(-11, -24, 22, 11);

    // Gold crown glow
    if (t.kind === 'gold') {
      ctx.fillStyle = 'rgba(250, 204, 21, 0.25)';
      ctx.beginPath();
      ctx.arc(0, -28, 28, 0, Math.PI * 2);
      ctx.fill();
    }

    // Center bullseye marker for razor readability
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(0, -18.5, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function render(): void {
    const cx = getCrosshairX();
    const ry = getRailY();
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

    // Endless counter + live speed multiplier pill (bar cycles every 10-bottle wave)
    const speedMult = getSpeedMultiplier();
    const progressText = `${getCanvasStrings().bottlesProgress(bottlesBroken)}  •  ${speedMult.toFixed(1)}x`;
    ctx.save();
    const pillY = height < 420 ? 28 : 38;
    const barW = Math.max(160, Math.min(250, width - 120));
    ctx.fillStyle = dark ? 'rgba(19, 22, 31, 0.88)' : 'rgba(255, 255, 255, 0.92)';
    ctx.strokeStyle =
      turboTimer > 0
        ? 'rgba(245, 158, 11, 0.55)'
        : dark
          ? 'rgba(255, 255, 255, 0.14)'
          : 'rgba(24, 24, 27, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(cx - barW / 2, pillY - 12, barW, 24, 999);
    ctx.fill();
    ctx.stroke();

    const waveProgress = bottlesBroken === 0 ? 0 : ((bottlesBroken - 1) % 10 + 1) / 10;
    ctx.fillStyle = turboTimer > 0 ? '#f59e0b' : liveAccent;
    ctx.beginPath();
    ctx.roundRect(cx - barW / 2 + 2, pillY - 10, Math.max(0, (barW - 4) * waveProgress), 20, 999);
    ctx.fill();

    ctx.font = '700 11px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = waveProgress > 0.55 ? '#0b0d12' : dark ? '#f8fafc' : '#18181b';
    ctx.fillText(progressText, cx, pillY + 0.5);
    ctx.restore();

    // Conveyor rail (tactile layered surface in both themes)
    const railGrad = ctx.createLinearGradient(0, ry, 0, ry + 26);
    if (dark) {
      railGrad.addColorStop(0, '#1e2433');
      railGrad.addColorStop(1, '#0e1118');
    } else {
      railGrad.addColorStop(0, '#e4e4e7');
      railGrad.addColorStop(1, '#d4d4d8');
    }
    ctx.fillStyle = railGrad;
    ctx.fillRect(0, ry, width, 24);
    ctx.strokeStyle =
      turboTimer > 0
        ? 'rgba(245, 158, 11, 0.78)'
        : dark
          ? 'rgba(255, 255, 255, 0.18)'
          : 'rgba(24, 24, 27, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, ry);
    ctx.lineTo(width, ry);
    ctx.stroke();

    // Moving belt chevrons
    ctx.save();
    ctx.strokeStyle =
      turboTimer > 0 ? 'rgba(245, 158, 11, 0.45)' : hexToRgba(liveAccent, 0.2);
    ctx.lineWidth = 2;
    const spacing = 48;
    const shift = phase === 'playing' ? (time * scrollSpeed) % spacing : 0;
    for (let x = width + spacing; x > -spacing; x -= spacing) {
      const bx = x - shift;
      ctx.beginPath();
      ctx.moveTo(bx, ry + 6);
      ctx.lineTo(bx - 6, ry + 12);
      ctx.lineTo(bx, ry + 18);
      ctx.stroke();
    }
    ctx.restore();

    // Missed cutoff zone aligned exactly to missCutoff
    const cutX = Math.max(0, cx - Math.max(Math.round(40 * getTargetScale()), Math.round(scrollSpeed * 0.145)));
    ctx.save();
    const cutGrad = ctx.createLinearGradient(0, 0, cutX, 0);
    cutGrad.addColorStop(0, 'rgba(244, 63, 94, 0.2)');
    cutGrad.addColorStop(1, 'rgba(244, 63, 94, 0.02)');
    ctx.fillStyle = cutGrad;
    ctx.fillRect(0, ry - 90, cutX, 90);
    ctx.restore();

    // Sweet-spot crosshair zone (matches time-consistent hitRadius)
    const hitR = Math.max(Math.round(26 * getTargetScale()), Math.round(scrollSpeed * 0.095));
    const glowGrad = ctx.createLinearGradient(cx - hitR, 0, cx + hitR, 0);
    glowGrad.addColorStop(0, 'rgba(16, 185, 129, 0)');
    glowGrad.addColorStop(0.5, hexToRgba(laserColor, 0.18 + laserFlash * 0.35));
    glowGrad.addColorStop(1, 'rgba(16, 185, 129, 0)');
    ctx.fillStyle = glowGrad;
    ctx.fillRect(cx - hitR, 72, hitR * 2, ry - 72);

    // Laser beam vertical line
    ctx.save();
    ctx.strokeStyle = hexToRgba(laserColor, 0.55 + laserFlash * 0.45);
    ctx.lineWidth = 2 + laserFlash * 5;
    ctx.shadowColor = laserColor;
    ctx.shadowBlur = 12 + laserFlash * 20;
    ctx.beginPath();
    ctx.moveTo(cx, 68);
    ctx.lineTo(cx, ry + 4);
    ctx.stroke();
    ctx.restore();

    // Targets
    for (const t of targets) {
      if (!t.destroyed) {
        drawBottle(t, ry);
      }
    }

    // Crisp reticle ring (scaled identically to bottle hitbox)
    const retR = Math.round(22 * getTargetScale());
    ctx.save();
    ctx.translate(cx, ry - 26 * getTargetScale());
    ctx.strokeStyle = laserColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, retR + laserFlash * 8, 0, Math.PI * 2);
    ctx.stroke();
    // Crack lines on empty-air miss
    if (phase === 'gameover' && failKind === 'miss') {
      ctx.strokeStyle = '#f43f5e';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-12, -12);
      ctx.lineTo(12, 12);
      ctx.moveTo(12, -12);
      ctx.lineTo(-12, 12);
      ctx.stroke();
    }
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
      drawStartPrompt(ctx, width, height, ACCENT, getCanvasStrings().bottleHint, time);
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
      const oldCx = getCrosshairX();
      const oldSpan = getAheadSpan();
      width = w;
      height = h;
      const newCx = getCrosshairX();
      const newSpan = getAheadSpan();
      const spanRatio = oldSpan > 0 ? newSpan / oldSpan : 1;
      baseSpeed *= spanRatio;
      scrollSpeed *= spanRatio;
      for (const t of targets) {
        t.x = newCx + (t.x - oldCx) * spanRatio;
      }
      spawnCursor = newCx + (spawnCursor - oldCx) * spanRatio;
      ctx = setupHiDPICanvas(canvas, width, height).ctx;
    },
    destroy() {
      gameCancelRaf(rafId);
    },
  };
}
