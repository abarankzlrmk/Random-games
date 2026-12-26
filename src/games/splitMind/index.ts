import type { GameCallbacks, MiniGameInstance } from '../../types/arcade';
import { arcadeAudio } from '../../utils/audio';
import {
  gameCancelRaf,
  gameNow,
  gameRaf,
  getCanvasPointerPos,
  isGameFastForwarding,
  isReplayProtected,
  shouldIgnoreInputEvent,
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
import { DifficultyTracker } from '../../utils/difficulty';
import { getCurrentLang } from '../../i18n/translations';
import { isDarkTheme } from '../../context/ThemeContext';

const ACCENT = '#8b5cf6';

interface DualObstacle {
  side: 'left' | 'right';
  lane: 0 | 1;
  y: number;
  passed: boolean;
}

export function createSplitMindGame(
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
  let paused = false;

  let phase: 'ready' | 'playing' | 'gameover' = 'ready';
  let score = 0;
  let combo = 0;
  let maxCombo = 0;
  let dodges = 0;
  let diffFactor = 0;
  let overdrive = 0;

  let leftLane: 0 | 1 = 0;
  let rightLane: 0 | 1 = 1;
  let leftX = 0;
  let rightX = 0;
  let spawnTimer = 0.8;
  let obstacles: DualObstacle[] = [];

  const isEn = () => getCurrentLang() === 'en';

  function getLaneX(side: 'left' | 'right', lane: 0 | 1): number {
    const half = width / 2;
    const laneOffset = Math.min(54, half * 0.24);
    const center = side === 'left' ? half * 0.5 : half * 1.5;
    return lane === 0 ? center - laneOffset : center + laneOffset;
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    dodges = 0;
    diffFactor = 0;
    overdrive = 0;
    leftLane = 0;
    rightLane = 1;
    leftX = getLaneX('left', leftLane);
    rightX = getLaneX('right', rightLane);
    spawnTimer = 0.7;
    obstacles = [];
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
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat: isEn() ? `${dodges} Dodges` : `${dodges} Kaçış`,
    });
  }

  function flipSide(side: 'left' | 'right'): void {
    if (paused || phase === 'gameover') return;
    arcadeAudio.unlock();
    if (phase === 'ready') {
      phase = 'playing';
      callbacks.onStarted?.();
      return;
    }
    if (side === 'left') {
      leftLane = leftLane === 0 ? 1 : 0;
    } else {
      rightLane = rightLane === 0 ? 1 : 0;
    }
    arcadeAudio.playTick();
  }

  function onPointerDown(e: PointerEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const { x } = getCanvasPointerPos(canvas, e, width, height);
    flipSide(x < width / 2 ? 'left' : 'right');
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (paused || phase === 'gameover') return;
    if (e.repeat) return;
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      e.preventDefault();
      flipSide('left');
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      e.preventDefault();
      flipSide('right');
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('keydown', onKeyDown);

  function update(dt: number): void {
    if (paused) return;
    time += dt;
    particles.update(dt);
    texts.update(dt);
    shake.update(dt);
    if (hitStop.consume(dt)) return;

    const targetL = getLaneX('left', leftLane);
    const targetR = getLaneX('right', rightLane);
    leftX += (targetL - leftX) * Math.min(1, dt * 22);
    rightX += (targetR - rightX) * Math.min(1, dt * 22);

    if (phase !== 'playing') return;

    const diff = difficulty.update(dt, dodges * 1.2, true, score);
    diffFactor = diff.factor;
    overdrive = diff.overdrive;
    // Smooth height-normalized speed: 0.44h/s -> ~0.95h/s (Tier 4) -> 1.20h/s master ceiling
    const speed =
      height * (0.44 + Math.min(0.76, dodges * 0.0085 + diffFactor * 0.36 + overdrive * 0.28));
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      const side: 'left' | 'right' = Math.random() < 0.5 ? 'left' : 'right';
      const lane: 0 | 1 = Math.random() < 0.5 ? 0 : 1;
      const spawnY = -height * 0.04;
      obstacles.push({ side, lane, y: spawnY, passed: false });

      // Staggered dual-side spawns start gently after 18 dodges so both hands stay engaged without unfair walls
      const dualChance =
        dodges >= 18 ? Math.min(0.32, 0.12 + diffFactor * 0.12 + overdrive * 0.1) : 0;
      if (Math.random() < dualChance) {
        const otherSide: 'left' | 'right' = side === 'left' ? 'right' : 'left';
        const otherLane: 0 | 1 = Math.random() < 0.5 ? 0 : 1;
        obstacles.push({
          side: otherSide,
          lane: otherLane,
          y: spawnY - height * (0.095 + Math.random() * 0.03),
          passed: false,
        });
      }

      spawnTimer = Math.max(0.34, 1.04 - diffFactor * 0.46 - overdrive * 0.22);
    }

    const playerY = height * 0.78;
    const hitRadius = height * 0.036;
    const laneHitX = Math.min(54, (width / 2) * 0.24) * 0.52;

    for (let i = obstacles.length - 1; i >= 0; i--) {
      const ob = obstacles[i];
      ob.y += speed * dt;
      const ox = getLaneX(ob.side, ob.lane);
      const px = ob.side === 'left' ? leftX : rightX;

      if (Math.abs(ob.y - playerY) < hitRadius && Math.abs(ox - px) < laneHitX && !isReplayProtected()) {
        particles.burst(px, playerY, '#f43f5e', 24, 'spark', 260);
        endGame(
          ob.side === 'left'
            ? isEn()
              ? 'Left runner hit!'
              : 'Sol taraf çarptı!'
            : isEn()
              ? 'Right runner hit!'
              : 'Sağ taraf çarptı!'
        );
        return;
      }

      if (!ob.passed && ob.y > playerY + 24) {
        ob.passed = true;
        dodges += 1;
        combo += 1;
        if (combo > maxCombo) maxCombo = combo;
        const mult = getMultiplier(combo);
        const pts = 72 * mult;
        score += pts;
        arcadeAudio.playComboChime(combo, difficulty.tier);
        particles.burst(px, playerY, ob.side === 'left' ? '#38bdf8' : '#a855f7', 8, 'spark', 140);
        texts.spawn(px, playerY - 26, `+${pts}`, ob.side === 'left' ? '#38bdf8' : '#c084fc', 0.95);
        callbacks.onScoreChange(score, combo, mult);
      }

      if (ob.y > height + 40) {
        obstacles.splice(i, 1);
      }
    }
  }

  function render(): void {
    const dark = isDarkTheme();
    const { x: sx, y: sy } = shake.getOffset();

    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.translate(sx, sy);
    drawFeverBackground(ctx, width, height, ACCENT, combo, time, difficulty.tier, difficulty.phaseFlash);

    // Center split divider
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.12)' : 'rgba(24,24,27,0.14)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(width / 2, 0);
    ctx.lineTo(width / 2, height);
    ctx.stroke();
    ctx.setLineDash([]);

    // Lane tracks
    for (const side of ['left', 'right'] as const) {
      for (const lane of [0, 1] as const) {
        const lx = getLaneX(side, lane);
        ctx.strokeStyle = dark ? 'rgba(255,255,255,0.05)' : 'rgba(24,24,27,0.06)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(lx, 0);
        ctx.lineTo(lx, height);
        ctx.stroke();
      }
    }

    // Obstacles
    for (const ob of obstacles) {
      const ox = getLaneX(ob.side, ob.lane);
      ctx.fillStyle = '#f43f5e';
      ctx.beginPath();
      ctx.roundRect(ox - 20, ob.y - 11, 40, 22, 7);
      ctx.fill();
      ctx.strokeStyle = '#fda4af';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    const playerY = height * 0.78;
    // Left Runner (Cyan)
    ctx.fillStyle = '#38bdf8';
    ctx.shadowColor = hexToRgba('#38bdf8', 0.6);
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(leftX, playerY, 15, 0, Math.PI * 2);
    ctx.fill();

    // Right Runner (Purple)
    ctx.fillStyle = '#a855f7';
    ctx.shadowColor = hexToRgba('#a855f7', 0.6);
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(rightX, playerY, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;

    // Subtle control labels
    ctx.font = '700 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.35)' : 'rgba(24,24,27,0.4)';
    ctx.fillText(isEn() ? 'TAP LEFT (A / ←)' : 'SOLA DOKUN (A / ←)', width * 0.25, height - 22);
    ctx.fillText(isEn() ? 'TAP RIGHT (D / →)' : 'SAĞA DOKUN (D / →)', width * 0.75, height - 22);

    drawTierHud(ctx, width, height, difficulty.tier, ACCENT, difficulty.bannerText, difficulty.getBannerAlpha());
    particles.draw(ctx);
    texts.draw(ctx);

    if (phase === 'ready') {
      drawStartPrompt(
        ctx,
        width,
        height,
        ACCENT,
        isEn() ? 'CONTROL BOTH SIDES · TAP LEFT / RIGHT' : 'İKİ TARAFI YÖNET · SOL / SAĞA DOKUN',
        time
      );
    }

    ctx.restore();
  }

  function loop(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    update(dt);
    if (!isGameFastForwarding()) render();
    rafId = gameRaf(loop);
  }

  reset();
  rafId = gameRaf(loop);

  return {
    triggerAction: () => {
      if (phase === 'ready') flipSide('left');
    },
    restart: () => {
      reset();
    },
    resize: (w, h) => {
      const oldH = height;
      width = Math.max(200, w);
      height = Math.max(200, h);
      const hRatio = oldH > 0 ? height / oldH : 1;
      for (const ob of obstacles) ob.y *= hRatio;
      ctx = setupHiDPICanvas(canvas, width, height).ctx;
      leftX = getLaneX('left', leftLane);
      rightX = getLaneX('right', rightLane);
    },
    destroy: () => {
      gameCancelRaf(rafId);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    },
    setPaused: (p) => {
      paused = p;
      lastTime = gameNow();
    },
  };
}
