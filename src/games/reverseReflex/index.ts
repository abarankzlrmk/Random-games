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
import { DifficultyTracker, getEscalatedAccent } from '../../utils/difficulty';
import { getCurrentLang } from '../../i18n/translations';
import { isDarkTheme } from '../../context/ThemeContext';

const ACCENT = '#10b981';

type Dir = 'up' | 'down' | 'left' | 'right';
const DIRS: Dir[] = ['up', 'down', 'left', 'right'];
const OPPOSITE: Record<Dir, Dir> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

interface BtnRect {
  dir: Dir;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function createReverseReflexGame(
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
  let streak = 0;
  let arrowDir: Dir = 'right';
  let isReverse = false;
  let timer = 2.3;
  let maxTimer = 2.3;
  let arrowPop = 1;
  let promptShownAt = 0;
  let totalRt = 0;
  let swipeStart: { x: number; y: number } | null = null;
  let pressedDir: Dir | null = null;
  let pressedFlash = 0;

  const isEn = () => getCurrentLang() === 'en';

  function getButtons(): BtnRect[] {
    const bw = Math.min(76, Math.max(54, width * 0.16));
    const bh = Math.min(54, Math.max(44, height * 0.1));
    const gap = 8;
    const cx = width / 2;
    const bottomY = height - bh - 18;
    return [
      { dir: 'up', x: cx - bw / 2, y: bottomY - bh - gap, w: bw, h: bh },
      { dir: 'left', x: cx - bw * 1.5 - gap, y: bottomY, w: bw, h: bh },
      { dir: 'down', x: cx - bw / 2, y: bottomY, w: bw, h: bh },
      { dir: 'right', x: cx + bw * 0.5 + gap, y: bottomY, w: bw, h: bh },
    ];
  }

  function nextArrow(): void {
    const prevDir = arrowDir;
    let next = DIRS[Math.floor(Math.random() * DIRS.length)];
    if (next === prevDir && Math.random() < 0.5) {
      next = DIRS[Math.floor(Math.random() * DIRS.length)];
    }
    arrowDir = next;
    // Slight ramp in reverse probability from 42% -> 55%
    const revChance = Math.min(0.56, 0.42 + Math.min(1, streak / 30) * 0.14);
    isReverse = Math.random() < revChance;

    const f = Math.min(1, streak / 44);
    const od = streak > 40 ? 1 - Math.exp(-(streak - 40) * 0.045) : 0;
    maxTimer = Math.max(0.58, 2.35 - f * 1.38 - od * 0.36);
    timer = maxTimer;
    arrowPop = 0;
    promptShownAt = gameNow();
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    streak = 0;
    arrowDir = 'right';
    isReverse = false;
    timer = 2.35;
    maxTimer = 2.35;
    arrowPop = 1;
    totalRt = 0;
    pressedDir = null;
    pressedFlash = 0;
    particles.clear();
    texts.clear();
    hitStop.reset();
    difficulty.reset();
    callbacks.onScoreChange(0, 0, 1);
  }

  function startPlay(): void {
    if (phase !== 'ready') return;
    phase = 'playing';
    callbacks.onStarted?.();
    nextArrow();
  }

  function endGame(reason: string): void {
    if (phase === 'gameover') return;
    phase = 'gameover';
    arcadeAudio.playFail();
    shake.trigger(14);
    const avgMs = streak > 0 ? Math.round(totalRt / streak) : 0;
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat:
        streak > 0
          ? isEn()
            ? `${avgMs} ms avg · ${streak} ok`
            : `${avgMs} ms ort. · ${streak} doğru`
          : undefined,
    });
  }

  function submitDir(dir: Dir): void {
    if (paused || phase === 'gameover') return;
    if (phase === 'ready') {
      startPlay();
      return;
    }

    pressedDir = dir;
    pressedFlash = 0.22;

    const expected = isReverse ? OPPOSITE[arrowDir] : arrowDir;
    const centerX = width / 2;
    const centerY = Math.max(120, height * 0.38);

    if (dir === expected) {
      const rt = Math.max(80, Math.round(gameNow() - promptShownAt));
      totalRt += rt;
      streak += 1;
      combo += 1;
      if (combo > maxCombo) maxCombo = combo;
      const mult = getMultiplier(combo);
      const speedBonus = Math.round((timer / maxTimer) * 35);
      const pts = (isReverse ? 54 : 40) * mult + speedBonus;
      score += pts;

      arcadeAudio.playComboChime(combo, difficulty.tier);
      if (rt < 480) {
        hitStop.trigger(0.018);
        particles.burst(centerX, centerY, '#facc15', 14, 'spark', 220);
      } else {
        particles.burst(centerX, centerY, isReverse ? '#f43f5e' : '#10b981', 12, 'spark', 190);
      }
      texts.spawn(centerX, centerY - 68, `+${pts}`, rt < 480 ? '#facc15' : '#34d399', 1.05);
      texts.spawn(centerX, centerY + 66, `${rt}ms`, '#a1a1aa', 0.8);
      callbacks.onScoreChange(score, combo, mult);
      nextArrow();
    } else {
      if (isReplayProtected()) return;
      particles.burst(centerX, centerY, '#ef4444', 20, 'spark', 240);
      endGame(
        isReverse
          ? isEn()
            ? 'Red arrow = opposite!'
            : 'Kırmızı ok = ters yön!'
          : isEn()
            ? 'Wrong direction!'
            : 'Yanlış yön!'
      );
    }
  }

  function onPointerDown(e: PointerEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (paused || phase === 'gameover') return;
    arcadeAudio.unlock();

    const { x, y } = getCanvasPointerPos(canvas, e, width, height);

    if (phase === 'ready') {
      startPlay();
      return;
    }

    // Check D-pad buttons first
    for (const b of getButtons()) {
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
        submitDir(b.dir);
        return;
      }
    }

    // Otherwise track swipe
    swipeStart = { x, y };
  }

  function onPointerUp(e: PointerEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (!swipeStart || paused || phase !== 'playing') {
      swipeStart = null;
      return;
    }
    const { x, y } = getCanvasPointerPos(canvas, e, width, height);
    const dx = x - swipeStart.x;
    const dy = y - swipeStart.y;
    swipeStart = null;
    if (Math.hypot(dx, dy) < 28) return;
    if (Math.abs(dx) > Math.abs(dy)) {
      submitDir(dx > 0 ? 'right' : 'left');
    } else {
      submitDir(dy > 0 ? 'down' : 'up');
    }
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (paused || phase === 'gameover') return;
    let dir: Dir | null = null;
    if (e.code === 'ArrowUp' || e.code === 'KeyW') dir = 'up';
    else if (e.code === 'ArrowDown' || e.code === 'KeyS') dir = 'down';
    else if (e.code === 'ArrowLeft' || e.code === 'KeyA') dir = 'left';
    else if (e.code === 'ArrowRight' || e.code === 'KeyD') dir = 'right';
    if (!dir) return;
    if (e.repeat) return;
    e.preventDefault();
    arcadeAudio.unlock();
    submitDir(dir);
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('keydown', onKeyDown);

  function triggerAction(): void {
    if (phase === 'ready') {
      startPlay();
    }
  }

  function update(dt: number): void {
    if (paused) return;
    time += dt;
    arrowPop = Math.min(1, arrowPop + dt * 7.5);
    pressedFlash = Math.max(0, pressedFlash - dt);

    if (hitStop.consume(dt)) {
      shake.update(dt);
      return;
    }

    const diff = difficulty.update(dt, streak, phase === 'playing', score);
    if (diff.leveledUp) {
      arcadeAudio.playPhaseUp(diff.tier);
      shake.trigger(6);
    }

    particles.update(dt);
    texts.update(dt);
    shake.update(dt);

    if (phase !== 'playing') return;

    timer -= dt;
    if (timer <= 0) {
      if (isReplayProtected()) {
        nextArrow();
        return;
      }
      timer = 0;
      endGame(isEn() ? "Time's up!" : 'Süre doldu!');
    }
  }

  function drawArrowGlyph(x: number, y: number, dir: Dir, size: number, color: string): void {
    ctx.save();
    ctx.translate(x, y);
    const angle =
      dir === 'right' ? 0 : dir === 'down' ? Math.PI / 2 : dir === 'left' ? Math.PI : -Math.PI / 2;
    ctx.rotate(angle);

    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = Math.max(3, size * 0.16);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Shaft
    ctx.beginPath();
    ctx.moveTo(-size * 0.55, 0);
    ctx.lineTo(size * 0.48, 0);
    ctx.stroke();

    // Head
    ctx.beginPath();
    ctx.moveTo(size * 0.08, -size * 0.4);
    ctx.lineTo(size * 0.52, 0);
    ctx.lineTo(size * 0.08, size * 0.4);
    ctx.stroke();

    ctx.restore();
  }

  function render(): void {
    const dark = isDarkTheme();
    const { x: ox, y: oy } = shake.getOffset();
    const mainColor = phase === 'playing' && isReverse ? '#ef4444' : '#10b981';
    const liveAccent = getEscalatedAccent(mainColor, difficulty.tier, combo);

    ctx.save();
    ctx.translate(ox, oy);

    drawFeverBackground(ctx, width, height, liveAccent, combo, time, difficulty.tier, difficulty.phaseFlash);

    const cx = width / 2;
    const cy = Math.max(132, Math.min(height * 0.37, height - 180));
    const badgeR = Math.min(78, Math.max(58, Math.min(width, height) * 0.15));
    const scale = phase === 'playing' ? 0.78 + 0.22 * arrowPop : 1;
    const ratio = maxTimer > 0 ? Math.max(0, timer / maxTimer) : 0;

    // Mode pill above circle
    ctx.save();
    const modeText =
      phase === 'playing'
        ? isReverse
          ? isEn()
            ? 'OPPOSITE'
            : 'TERS YÖN'
          : isEn()
            ? 'SAME'
            : 'AYNI YÖN'
        : isEn()
          ? 'GREEN = SAME · RED = OPPOSITE'
          : 'YEŞİL = AYNI · KIRMIZI = TERS';
    ctx.font = '800 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const mw = ctx.measureText(modeText).width + 26;
    const my = cy - badgeR - 26;
    ctx.fillStyle = hexToRgba(mainColor, dark ? 0.2 : 0.14);
    ctx.strokeStyle = hexToRgba(mainColor, 0.7);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(cx - mw / 2, my - 12, mw, 24, 999);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = mainColor;
    ctx.fillText(modeText, cx, my + 0.5);
    ctx.restore();

    // Central arrow badge
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    // Timer ring
    ctx.beginPath();
    ctx.arc(0, 0, badgeR + 10, 0, Math.PI * 2);
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.1)';
    ctx.lineWidth = 6;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, badgeR + 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    ctx.strokeStyle = ratio < 0.28 ? '#facc15' : mainColor;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Inner disk
    ctx.beginPath();
    ctx.arc(0, 0, badgeR, 0, Math.PI * 2);
    ctx.fillStyle = dark ? '#18181b' : '#ffffff';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = mainColor;
    ctx.stroke();

    drawArrowGlyph(0, 0, arrowDir, badgeR * 0.85, mainColor);
    ctx.restore();

    // On-screen D-pad buttons (great on mobile + clickable on desktop)
    const buttons = getButtons();
    for (const b of buttons) {
      const active = pressedDir === b.dir && pressedFlash > 0;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(b.x, b.y, b.w, b.h, 12);
      ctx.fillStyle = active
        ? hexToRgba(liveAccent, 0.35)
        : dark
          ? 'rgba(24, 24, 27, 0.9)'
          : 'rgba(255, 255, 255, 0.94)';
      ctx.fill();
      ctx.lineWidth = active ? 2 : 1.3;
      ctx.strokeStyle = active
        ? liveAccent
        : dark
          ? 'rgba(255,255,255,0.14)'
          : 'rgba(24,24,27,0.16)';
      ctx.stroke();

      drawArrowGlyph(
        b.x + b.w / 2,
        b.y + b.h / 2,
        b.dir,
        Math.min(b.w, b.h) * 0.42,
        dark ? '#f4f4f5' : '#18181b'
      );
      ctx.restore();
    }

    drawTierHud(ctx, width, height, difficulty.tier, ACCENT, difficulty.bannerText, difficulty.getBannerAlpha());
    particles.draw(ctx);
    texts.draw(ctx);

    if (phase === 'ready') {
      drawStartPrompt(
        ctx,
        width,
        height,
        ACCENT,
        isEn() ? 'TAP TO START · ARROWS / WASD' : 'BAŞLAMAK İÇİN DOKUN · OK / WASD',
        time,
        true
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
    triggerAction,
    restart: () => {
      reset();
    },
    resize: (w, h) => {
      width = Math.max(200, w);
      height = Math.max(200, h);
      ctx = setupHiDPICanvas(canvas, width, height).ctx;
    },
    destroy: () => {
      gameCancelRaf(rafId);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
    },
    setPaused: (p) => {
      paused = p;
      lastTime = gameNow();
    },
  };
}
