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
  setupHiDPICanvas,
} from '../../utils/canvasEffects';
import { DifficultyTracker, getEscalatedAccent } from '../../utils/difficulty';
import { getCanvasStrings } from '../../i18n/translations';
import { isDarkTheme } from '../../context/ThemeContext';

interface StackBlock {
  x: number;
  width: number;
  y: number; // world y measured from bottom (0 = base top)
  color: string;
  shade: string;
}

interface FallingSlice {
  x: number;
  worldY: number; // tracked in world space so camera glide never disconnects it
  width: number;
  vx: number;
  vy: number; // positive = upward in worldY, negative = falling down
  rot: number;
  vRot: number;
  color: string;
  shade: string;
  alpha: number;
}

interface CutFlash {
  x: number;
  worldY: number;
  life: number;
}

const ACCENT = '#f59e0b';
const BLOCK_HEIGHT = 28;

const PALETTE = [
  ['#f59e0b', '#b45309'],
  ['#fb923c', '#c2410c'],
  ['#facc15', '#a16207'],
  ['#34d399', '#047857'],
  ['#22d3ee', '#0e7490'],
  ['#60a5fa', '#1d4ed8'],
  ['#a78bfa', '#6d28d9'],
  ['#f472b6', '#be185d'],
];

export function createPerfectStackGame(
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
  let perfectStreak = 0;
  let levels = 0;
  let diffFactor = 0;
  let overdrive = 0;

  let baseWidth = Math.min(220, width * 0.42);
  let stack: StackBlock[] = [];
  let active: StackBlock | null = null;
  let activeDir = 1;
  let activeSweepsPerSec = 0.78; // normalized full track sweeps per sec (identical duration on Mobile & PC!)
  let isRhythmLayer = false;
  let cameraY = 0;
  let targetCameraY = 0;
  let falling: FallingSlice[] = [];
  let cutFlashes: CutFlash[] = [];
  let perfectFlash = 0;

  const getColorPair = (index: number): [string, string] => {
    const p = PALETTE[index % PALETTE.length];
    return [p[0], p[1]];
  };

  function worldToScreenY(worldY: number): number {
    const bottomPad = height < 420 ? 58 : 96;
    return height - bottomPad - (worldY - cameraY);
  }

  function getMaxOffset(topWidth: number): number {
    // Strictly proportional to baseWidth so Mobile & PC sweep amplitude ratios are bit-identical
    return Math.min(baseWidth * 0.86, topWidth * 0.72 + baseWidth * 0.34);
  }

  function spawnMovingBlock(): void {
    const top = stack[stack.length - 1];
    const [color, shade] = getColorPair(stack.length);
    activeDir = stack.length % 2 === 0 ? 1 : -1;
    const travelMargin = getMaxOffset(top.width);
    active = {
      x: width / 2 - activeDir * travelMargin,
      width: top.width,
      y: top.y + BLOCK_HEIGHT,
      color,
      shade,
    };
    activeSweepsPerSec = Math.min(2.35, 0.76 + diffFactor * 1.02 + overdrive * 0.57); // smooth 0.76 -> 1.78 -> 2.35 ceiling
    // Alternating rhythm speed layers starting at tier >= 1
    isRhythmLayer =
      (difficulty.tier >= 3 && levels % 2 === 1) ||
      (difficulty.tier >= 1 && levels % 3 === 2);
  }

  function reset(): void {
    baseWidth = Math.min(220, Math.max(132, width * 0.36));
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    perfectStreak = 0;
    levels = 0;
    diffFactor = 0;
    overdrive = 0;
    cameraY = 0;
    targetCameraY = 0;
    falling = [];
    cutFlashes = [];
    perfectFlash = 0;
    isRhythmLayer = false;
    particles.clear();
    texts.clear();
    hitStop.reset();
    difficulty.reset();

    const [c0, s0] = getColorPair(0);
    stack = [
      {
        x: width / 2,
        width: baseWidth,
        y: 0,
        color: c0,
        shade: s0,
      },
    ];
    spawnMovingBlock();
    callbacks.onScoreChange(0, 0, 1);
  }

  function endGame(reason: string): void {
    if (phase === 'gameover') return;
    phase = 'gameover';
    arcadeAudio.playFail();
    shake.trigger(14);
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat: getCanvasStrings().stackStat(levels),
    });
  }

  function triggerAction(): void {
    if (phase === 'gameover' || !active) return;
    arcadeAudio.unlock();

    if (phase === 'ready') {
      phase = 'playing';
      callbacks.onStarted?.();
      return;
    }

    const top = stack[stack.length - 1];
    let diff = active.x - top.x;
    let absDiff = Math.abs(diff);
    const screenY = worldToScreenY(active.y);

    if (absDiff >= top.width) {
      if (isReplayProtected()) {
        const clampOff = Math.min(top.width * 0.45, Math.max(4, top.width - 8));
        active.x = top.x + (diff >= 0 ? clampOff : -clampOff);
        diff = active.x - top.x;
        absDiff = Math.abs(diff);
      } else {
        // Completely missed — believable drop with momentum
        falling.push({
          x: active.x,
          worldY: active.y,
          width: active.width,
          vx: activeDir * 150,
          vy: 50,
          rot: 0,
          vRot: activeDir * 4.2,
          color: active.color,
          shade: active.shade,
          alpha: 1,
        });
        active = null;
        texts.spawn(width / 2, screenY - 30, getCanvasStrings().miss, '#f43f5e', 1.25);
        endGame(getCanvasStrings().stackMissReason);
        return;
      }
    }

    levels += 1;

    const perfectTolerance = baseWidth * (0.036 - diffFactor * 0.006 - overdrive * 0.002);
    if (absDiff <= perfectTolerance) {
      // Exact alignment!
      combo += 1;
      perfectStreak += 1;
      maxCombo = Math.max(maxCombo, combo);
      hitStop.trigger(0.032);
      shake.trigger(4.5);
      perfectFlash = 1;

      let newWidth = top.width;
      let widened = false;
      if (perfectStreak >= 3 && newWidth < baseWidth) {
        newWidth = Math.min(baseWidth, newWidth + baseWidth * 0.08);
        widened = true;
      }

      const placed: StackBlock = {
        x: top.x,
        width: newWidth,
        y: active.y,
        color: active.color,
        shade: active.shade,
      };
      stack.push(placed);

      const mult = getMultiplier(combo);
      const pts = 135 * mult + (widened ? 80 : 0);
      score += pts;

      arcadeAudio.playWoodThud(combo, difficulty.tier);
      arcadeAudio.playComboChime(combo, difficulty.tier);
      if (widened) {
        arcadeAudio.playCritical();
        particles.burst(top.x, screenY, '#facc15', 24, 'confetti', 260);
        texts.spawn(top.x, screenY - 46, `${getCanvasStrings().widened} +${pts}`, '#facc15', 1.22);
      } else {
        particles.burst(top.x, screenY, '#f8fafc', 16, 'spark', 220);
        particles.burst(top.x, screenY, ACCENT, 1, 'ring', 60);
        texts.spawn(top.x, screenY - 42, `${getCanvasStrings().perfect} +${pts}`, '#facc15', 1.1);
      }
    } else {
      // Partial overlap: clean shear at the cut seam with tipping physics
      const overlap = top.width - absDiff;
      const newCenterX = top.x + diff / 2;
      const sliceWidth = absDiff;
      const sliceSide = diff > 0 ? 1 : -1;
      const seamX = top.x + sliceSide * (top.width / 2);
      const sliceX = newCenterX + sliceSide * (overlap / 2 + sliceWidth / 2);

      // Believable outward tipping angular speed proportional to overhang width
      const tipFactor = Math.min(2.2, 0.75 + sliceWidth / 34);
      falling.push({
        x: sliceX,
        worldY: active.y,
        width: sliceWidth,
        vx: sliceSide * (85 + tipFactor * 48),
        vy: 55, // slight upward pop as it shears off the ledge
        rot: 0,
        vRot: sliceSide * (2.2 + tipFactor * 1.9),
        color: active.color,
        shade: active.shade,
        alpha: 1,
      });

      cutFlashes.push({
        x: seamX,
        worldY: active.y,
        life: 0.24,
      });

      const placed: StackBlock = {
        x: newCenterX,
        width: overlap,
        y: active.y,
        color: active.color,
        shade: active.shade,
      };
      stack.push(placed);

      combo = 0;
      perfectStreak = 0;
      const pts = 85;
      score += pts;
      shake.trigger(2.5);
      arcadeAudio.playWoodThud(0, difficulty.tier);
      particles.burst(seamX, screenY + BLOCK_HEIGHT / 2, '#f8fafc', 8, 'spark', 150);
      particles.burst(sliceX, screenY + BLOCK_HEIGHT / 2, active.color, 10, 'dust', 120);
      texts.spawn(newCenterX, screenY - 38, `${getCanvasStrings().good} +${pts}`, '#e2e8f0', 0.94);
    }

    const visibleStackRows = height < 420 ? 3 : 5;
    targetCameraY = Math.max(0, (stack.length - visibleStackRows) * BLOCK_HEIGHT);
    callbacks.onScoreChange(score, combo, getMultiplier(combo));
    spawnMovingBlock();
  }

  function update(dt: number): void {
    time += dt;
    shake.update(dt);
    particles.update(dt);
    texts.update(dt);
    perfectFlash = Math.max(0, perfectFlash - dt * 4.5);

    const diffState = difficulty.update(dt, levels, phase === 'playing', score);
    diffFactor = diffState.factor;
    overdrive = diffState.overdrive;
    if (diffState.leveledUp) {
      arcadeAudio.playPhaseUp(diffState.tier);
      particles.burst(
        width / 2,
        height * 0.45,
        getEscalatedAccent(ACCENT, diffState.tier, combo),
        1,
        'ring',
        125
      );
    }

    // Smooth camera glide
    cameraY += (targetCameraY - cameraY) * Math.min(1, dt * 7);

    // Shear cut flashes
    for (let i = cutFlashes.length - 1; i >= 0; i--) {
      cutFlashes[i].life -= dt;
      if (cutFlashes[i].life <= 0) cutFlashes.splice(i, 1);
    }

    // Falling slices world-space gravity & tipping rotation
    for (let i = falling.length - 1; i >= 0; i--) {
      const f = falling[i];
      f.vy -= 1180 * dt; // gravity pulls downward in worldY
      f.x += f.vx * dt;
      f.worldY += f.vy * dt;
      f.rot += f.vRot * dt;
      const sy = worldToScreenY(f.worldY);
      if (sy > height + 180) {
        falling.splice(i, 1);
      }
    }

    if (hitStop.consume(dt)) return;

    if (active && phase !== 'gameover') {
      const top = stack[stack.length - 1];
      const maxOffset = getMaxOffset(top.width);

      let dynamicMult = 1;
      if (isRhythmLayer && phase === 'playing') {
        // Gentle sweep contrast that remains trackable at high speed
        const distNorm = Math.min(1, Math.abs(active.x - top.x) / Math.max(baseWidth * 0.4, maxOffset));
        dynamicMult = 0.8 + distNorm * (0.64 + diffFactor * 0.22);
      }

      const sweepDistance = Math.max(baseWidth * 0.44, maxOffset * 2);
      const speed = sweepDistance * activeSweepsPerSec * dynamicMult;
      active.x += activeDir * speed * dt;
      if (active.x > width / 2 + maxOffset) {
        active.x = width / 2 + maxOffset;
        activeDir = -1;
      } else if (active.x < width / 2 - maxOffset) {
        active.x = width / 2 - maxOffset;
        activeDir = 1;
      }
    }
  }

  function drawBlock(
    x: number,
    screenY: number,
    w: number,
    color: string,
    shade: string,
    highlight = false,
    speedGlow = false
  ): void {
    const left = x - w / 2;
    const h = BLOCK_HEIGHT;

    if (speedGlow) {
      ctx.save();
      ctx.shadowColor = '#f43f5e';
      ctx.shadowBlur = 18;
      ctx.fillStyle = shade;
      ctx.beginPath();
      ctx.roundRect(left, screenY + 3, w, h, 4);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = shade;
      ctx.beginPath();
      ctx.roundRect(left, screenY + 3, w, h, 4);
      ctx.fill();
    }

    const grad = ctx.createLinearGradient(left, screenY, left, screenY + h);
    grad.addColorStop(0, highlight ? '#fef08a' : color);
    grad.addColorStop(1, shade);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(left, screenY, w, h - 3, 4);
    ctx.fill();

    // Top specular edge
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(left + 3, screenY + 1.5, Math.max(0, w - 6), 3);
  }

  function render(): void {
    const offset = shake.getOffset();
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

    // Vertical alignment guide for tower center
    const top = stack[stack.length - 1];
    if (top) {
      ctx.save();
      ctx.strokeStyle =
        perfectStreak >= 2 ? 'rgba(250, 204, 21, 0.35)' : 'rgba(245, 158, 11, 0.14)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      ctx.moveTo(top.x, 20);
      ctx.lineTo(top.x, worldToScreenY(top.y));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Tower pedestal shadow
    const dark = isDarkTheme();
    const baseY = worldToScreenY(0) + BLOCK_HEIGHT;
    ctx.fillStyle = dark ? 'rgba(0,0,0,0.45)' : 'rgba(24,24,27,0.12)';
    ctx.fillRect(width / 2 - baseWidth / 2 - 14, baseY, baseWidth + 28, 12);

    // Placed stack blocks
    const visibleStart = Math.max(0, stack.length - 26);
    for (let i = visibleStart; i < stack.length; i++) {
      const b = stack[i];
      const sy = worldToScreenY(b.y);
      const isTopFlash = i === stack.length - 1 && perfectFlash > 0.2;
      drawBlock(b.x, sy, b.width, b.color, b.shade, isTopFlash);
    }

    // Active sliding block
    if (active) {
      const sy = worldToScreenY(active.y);
      drawBlock(active.x, sy, active.width, active.color, active.shade, false, isRhythmLayer);
    }

    // Shear cut flashes
    for (const cf of cutFlashes) {
      const sy = worldToScreenY(cf.worldY);
      const t = cf.life / 0.24;
      ctx.save();
      ctx.globalAlpha = t;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.5 * t;
      ctx.shadowColor = '#facc15';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(cf.x, sy - 6);
      ctx.lineTo(cf.x, sy + BLOCK_HEIGHT + 6);
      ctx.stroke();
      ctx.restore();
    }

    // Falling cut slices rendered with matching 2.5D beveled style
    for (const f of falling) {
      const sy = worldToScreenY(f.worldY);
      ctx.save();
      ctx.translate(f.x, sy + BLOCK_HEIGHT / 2);
      ctx.rotate(f.rot);
      ctx.globalAlpha = Math.max(0.25, f.alpha);
      drawBlock(0, -BLOCK_HEIGHT / 2, f.width, f.color, f.shade, false, false);
      ctx.restore();
    }

    // Height meter badge (positioned cleanly at top corners so it never touches the bottom pill on 360px phones)
    ctx.save();
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.fillStyle = dark ? 'rgba(248, 250, 252, 0.72)' : 'rgba(24, 24, 27, 0.72)';
    ctx.textAlign = 'left';
    ctx.fillText(getCanvasStrings().layerLabel(levels), 18, 28);
    if (perfectStreak > 0) {
      ctx.fillStyle = dark ? '#facc15' : '#ca8a04';
      ctx.textAlign = 'right';
      ctx.fillText(getCanvasStrings().exactStreak(perfectStreak), width - 18, 28);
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
      drawStartPrompt(ctx, width, height, ACCENT, getCanvasStrings().stackHint, time);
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
      const oldCenter = width / 2;
      const oldBase = baseWidth;
      width = w;
      height = h;
      const newCenter = width / 2;
      baseWidth = Math.min(220, Math.max(132, width * 0.36));
      const ratio = oldBase > 0 ? baseWidth / oldBase : 1;
      ctx = setupHiDPICanvas(canvas, width, height).ctx;
      for (const b of stack) {
        b.x = newCenter + (b.x - oldCenter) * ratio;
        b.width *= ratio;
      }
      for (const f of falling) {
        f.x = newCenter + (f.x - oldCenter) * ratio;
        f.width *= ratio;
      }
      if (active) {
        active.x = newCenter + (active.x - oldCenter) * ratio;
        active.width *= ratio;
        const top = stack[stack.length - 1];
        if (top) {
          const bound = getMaxOffset(top.width);
          active.x = Math.max(newCenter - bound, Math.min(newCenter + bound, active.x));
        }
      }
    },
    destroy() {
      gameCancelRaf(rafId);
    },
  };
}
