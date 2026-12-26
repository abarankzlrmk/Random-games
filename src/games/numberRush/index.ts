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

const ACCENT = '#06b6d4';
const MAX_LIVES = 3;

export function createNumberRushGame(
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
  let round = 0;
  let clearedCount = 0;
  let lives = MAX_LIVES;
  let nextNum = 1;
  let timer = 22;
  let maxTimer = 22;
  let cells: number[] = [];
  let cleared = new Set<number>();
  let wrongCell = -1;
  let wrongFlash = 0;

  const isEn = () => getCurrentLang() === 'en';

  function getGridGeom() {
    const size = Math.min(340, Math.max(232, Math.min(width - 42, height - 188)));
    const gap = 10;
    const cellSize = (size - gap * 3) / 4;
    const left = (width - size) / 2;
    const top = Math.max(88, (height - size) / 2 + 16);
    return { size, gap, cellSize, left, top };
  }

  function getCellCenter(idx: number) {
    const { gap, cellSize, left, top } = getGridGeom();
    const col = idx % 4;
    const row = Math.floor(idx / 4);
    return {
      x: left + col * (cellSize + gap) + cellSize / 2,
      y: top + row * (cellSize + gap) + cellSize / 2,
    };
  }

  function shuffleNumbers(): number[] {
    const arr = Array.from({ length: 16 }, (_, i) => i + 1);
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function startRound(): void {
    round += 1;
    nextNum = 1;
    cleared.clear();
    wrongCell = -1;
    wrongFlash = 0;
    cells = shuffleNumbers();
    const f = Math.min(1, (round - 1) / 8);
    const od = round > 8 ? 1 - Math.exp(-(round - 8) * 0.25) : 0;
    maxTimer = Math.max(8.2, 22 - f * 10.5 - od * 3.2);
    timer = maxTimer;
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    round = 0;
    clearedCount = 0;
    lives = MAX_LIVES;
    nextNum = 1;
    cleared.clear();
    wrongCell = -1;
    wrongFlash = 0;
    cells = shuffleNumbers();
    timer = 22;
    maxTimer = 22;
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
    startRound();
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
      extraStat: isEn() ? `Board ${round} · ${clearedCount} hits` : `Tahta ${round} · ${clearedCount} sayı`,
    });
  }

  function handleCellTap(idx: number): void {
    if (paused || phase !== 'playing') return;
    const val = cells[idx];
    if (cleared.has(idx)) return;
    const center = getCellCenter(idx);

    if (val === nextNum) {
      cleared.add(idx);
      nextNum += 1;
      clearedCount += 1;
      combo += 1;
      if (combo > maxCombo) maxCombo = combo;
      const mult = getMultiplier(combo);
      const pts = 22 * mult;
      score += pts;

      arcadeAudio.playComboChime(combo, difficulty.tier);
      particles.burst(center.x, center.y, '#10b981', 10, 'spark', 170);
      texts.spawn(center.x, center.y - 8, `+${pts}`, '#34d399', 0.92);
      callbacks.onScoreChange(score, combo, mult);

      if (nextNum > 16) {
        const bonus = Math.round(timer * 32) + 180;
        score += bonus;
        arcadeAudio.playCritical();
        hitStop.trigger(0.032);
        shake.trigger(6);
        particles.burst(width / 2, height / 2, '#facc15', 26, 'confetti', 270);
        texts.spawn(width / 2, getGridGeom().top - 24, `+${bonus}`, '#facc15', 1.25);
        callbacks.onScoreChange(score, combo, mult);
        startRound();
      }
    } else {
      wrongCell = idx;
      wrongFlash = 0.55;
      combo = 0;
      lives -= 1;
      timer = Math.max(0, timer - 1.2);
      arcadeAudio.playMissCrack();
      shake.trigger(9);
      particles.burst(center.x, center.y, '#ef4444', 14, 'spark', 200);
      texts.spawn(center.x, center.y - 8, '-1.2s', '#f43f5e', 1.0);
      callbacks.onScoreChange(score, combo, 1);

      if (lives <= 0) {
        if (isReplayProtected()) {
          lives = 1;
          timer = Math.max(1, timer);
          return;
        }
        endGame(isEn() ? '3 wrong taps!' : '3 hatalı dokunuş!');
      } else if (timer <= 0) {
        if (isReplayProtected()) {
          startRound();
          return;
        }
        endGame(isEn() ? "Time's up!" : 'Süre doldu!');
      }
    }
  }

  function onPointerDown(e: PointerEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (paused || phase === 'gameover') return;
    arcadeAudio.unlock();

    if (phase === 'ready') {
      startPlay();
      return;
    }

    const { x, y } = getCanvasPointerPos(canvas, e, width, height);
    const { gap, cellSize, left, top } = getGridGeom();

    for (let i = 0; i < 16; i++) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const cx = left + col * (cellSize + gap);
      const cy = top + row * (cellSize + gap);
      if (x >= cx && x <= cx + cellSize && y >= cy && y <= cy + cellSize) {
        handleCellTap(i);
        return;
      }
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown);

  function triggerAction(): void {
    if (phase === 'ready') {
      startPlay();
    }
  }

  function update(dt: number): void {
    if (paused) return;
    time += dt;
    wrongFlash = Math.max(0, wrongFlash - dt * 1.8);
    if (wrongFlash <= 0) wrongCell = -1;

    if (hitStop.consume(dt)) {
      shake.update(dt);
      return;
    }

    const diff = difficulty.update(dt, clearedCount, phase === 'playing', score);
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
        startRound();
        return;
      }
      timer = 0;
      endGame(isEn() ? "Time's up!" : 'Süre doldu!');
    }
  }

  function render(): void {
    const dark = isDarkTheme();
    const { x: ox, y: oy } = shake.getOffset();
    const liveAccent = getEscalatedAccent(ACCENT, difficulty.tier, combo);
    const { size, gap, cellSize, left, top } = getGridGeom();

    ctx.save();
    ctx.translate(ox, oy);

    drawFeverBackground(ctx, width, height, liveAccent, combo, time, difficulty.tier, difficulty.phaseFlash);

    // Lives HUD (top left)
    if (phase !== 'ready') {
      ctx.save();
      for (let i = 0; i < MAX_LIVES; i++) {
        const alive = i < lives;
        ctx.beginPath();
        ctx.arc(20 + i * 20, 26, 6, 0, Math.PI * 2);
        ctx.fillStyle = alive ? '#f43f5e' : dark ? 'rgba(255,255,255,0.14)' : 'rgba(24,24,27,0.14)';
        ctx.fill();
      }
      ctx.restore();
    }

    // Header indicator above grid (Target # + Timer bar)
    const barY = top - 20;
    const ratio = maxTimer > 0 ? Math.max(0, timer / maxTimer) : 0;

    ctx.save();
    ctx.font = '800 14px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = dark ? '#fafafa' : '#18181b';
    const label =
      phase === 'playing'
        ? isEn()
          ? `NEXT: ${nextNum}   ·   ${timer.toFixed(1)}s`
          : `SIRADAKİ: ${nextNum}   ·   ${timer.toFixed(1)}sn`
        : isEn()
          ? '1 → 16 ASCENDING'
          : '1 → 16 SIRAYLA';
    ctx.fillText(label, width / 2, barY - 8);

    // Timer bar
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.1)' : 'rgba(24,24,27,0.12)';
    ctx.beginPath();
    ctx.roundRect(left, barY, size, 6, 999);
    ctx.fill();

    ctx.fillStyle = ratio < 0.25 ? '#ef4444' : liveAccent;
    ctx.beginPath();
    ctx.roundRect(left, barY, size * ratio, 6, 999);
    ctx.fill();
    ctx.restore();

    // 4x4 Grid
    for (let i = 0; i < 16; i++) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const x = left + col * (cellSize + gap);
      const y = top + row * (cellSize + gap);
      const val = cells[i];
      const isCleared = cleared.has(i);
      const isWrong = wrongCell === i && wrongFlash > 0.05;
      const isNextHint = phase === 'ready' && val === 1;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, cellSize, cellSize, 12);

      if (isWrong) {
        ctx.fillStyle = '#ef4444';
      } else if (isCleared) {
        ctx.fillStyle = dark ? 'rgba(16, 185, 129, 0.16)' : 'rgba(16, 185, 129, 0.18)';
      } else if (isNextHint) {
        ctx.fillStyle = hexToRgba(liveAccent, 0.24);
      } else {
        ctx.fillStyle = dark ? '#18181b' : '#FFFFFF';
      }
      ctx.fill();

      ctx.lineWidth = isWrong || isNextHint ? 2.2 : 1.2;
      ctx.strokeStyle = isWrong
        ? '#fda4af'
        : isCleared
          ? 'rgba(16, 185, 129, 0.35)'
          : isNextHint
            ? liveAccent
            : dark
              ? 'rgba(255,255,255,0.1)'
              : 'rgba(24,24,27,0.14)';
      ctx.stroke();

      // Number label
      ctx.font = `800 ${Math.round(cellSize * 0.38)}px "Space Grotesk", "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isWrong
        ? '#ffffff'
        : isCleared
          ? dark
            ? 'rgba(52, 211, 153, 0.45)'
            : 'rgba(5, 150, 105, 0.45)'
          : dark
            ? '#fafafa'
            : '#18181b';
      ctx.fillText(String(val), x + cellSize / 2, y + cellSize / 2 + 1);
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
        isEn() ? 'TAP NUMBERS 1 TO 16 IN ORDER' : '1 DEN 16 YA SIRAYLA DOKUN',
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
    },
    setPaused: (p) => {
      paused = p;
      lastTime = gameNow();
    },
  };
}
