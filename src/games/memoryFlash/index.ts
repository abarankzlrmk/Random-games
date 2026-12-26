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

const ACCENT = '#0ea5e9';

export function createMemoryFlashGame(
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

  let phase: 'ready' | 'showing' | 'input' | 'gameover' = 'ready';
  let score = 0;
  let combo = 0;
  let maxCombo = 0;
  let round = 0;
  let showTimer = 0;
  let inputTimer = 0;
  let inputMaxTime = 6;

  let pattern = new Set<number>();
  let picked = new Set<number>();
  let wrongCell = -1;

  const isEn = () => getCurrentLang() === 'en';

  function getGridGeom() {
    const size = Math.min(320, Math.max(220, Math.min(width - 48, height - 190)));
    const gap = 10;
    const cellSize = (size - gap * 3) / 4;
    const left = (width - size) / 2;
    const top = Math.max(72, (height - size) / 2 + 8);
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

  function startRound(): void {
    round += 1;
    const count = Math.min(10, 3 + Math.floor((round - 1) / 2));
    pattern = new Set<number>();
    picked = new Set<number>();
    wrongCell = -1;
    while (pattern.size < count) {
      pattern.add(Math.floor(Math.random() * 16));
    }
    showTimer = Math.max(0.5, 1.35 - round * 0.045);
    const minTapTime = 2.6 + Math.max(0, count - 5) * 0.28;
    inputMaxTime = Math.max(minTapTime, 6.2 - round * 0.14);
    inputTimer = inputMaxTime;
    phase = 'showing';
    arcadeAudio.playTick();
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    round = 0;
    pattern = new Set([5, 6, 9, 10]);
    picked = new Set();
    wrongCell = -1;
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
    shake.trigger(14);
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat: isEn() ? `Round ${round}` : `Tur ${round}`,
    });
  }

  function handleCellTap(idx: number): void {
    if (paused || phase !== 'input' || picked.has(idx)) return;
    const center = getCellCenter(idx);
    if (pattern.has(idx)) {
      picked.add(idx);
      combo += 1;
      if (combo > maxCombo) maxCombo = combo;
      const mult = getMultiplier(combo);
      const pts = 45 * mult;
      score += pts;
      arcadeAudio.playComboChime(combo, difficulty.tier);
      particles.burst(center.x, center.y, '#38bdf8', 14, 'spark', 200);
      texts.spawn(center.x, center.y - 10, `+${pts}`, '#38bdf8', 1.0);
      callbacks.onScoreChange(score, combo, mult);

      if (picked.size === pattern.size) {
        const bonus = Math.round(inputTimer * 45) + 120 * Math.min(4, mult);
        score += bonus;
        arcadeAudio.playCritical();
        hitStop.trigger(0.03);
        shake.trigger(5);
        particles.burst(width / 2, height / 2, '#facc15', 22, 'confetti', 260);
        texts.spawn(width / 2, getGridGeom().top - 18, `+${bonus}`, '#facc15', 1.2);
        callbacks.onScoreChange(score, combo, mult);
        startRound();
      }
    } else {
      if (isReplayProtected()) return;
      wrongCell = idx;
      particles.burst(center.x, center.y, '#f43f5e', 20, 'spark', 240);
      endGame(isEn() ? 'Wrong cell!' : 'Yanlış hücre!');
    }
  }

  function onPointerDown(e: PointerEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (paused || phase === 'gameover') return;
    arcadeAudio.unlock();

    if (phase === 'ready') {
      callbacks.onStarted?.();
      startRound();
      return;
    }
    if (phase !== 'input') return;

    const { x, y } = getCanvasPointerPos(canvas, e, width, height);
    const { gap, cellSize, left, top } = getGridGeom();

    for (let i = 0; i < 16; i++) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const cx = left + col * (cellSize + gap);
      const cy = top + row * (cellSize + gap);
      if (x >= cx - 4 && x <= cx + cellSize + 4 && y >= cy - 4 && y <= cy + cellSize + 4) {
        handleCellTap(i);
        break;
      }
    }
  }

  function triggerAction(): void {
    if (paused || phase === 'gameover') return;
    arcadeAudio.unlock();
    if (phase === 'ready') {
      callbacks.onStarted?.();
      startRound();
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown);

  function update(dt: number): void {
    if (paused) return;
    time += dt;
    particles.update(dt);
    texts.update(dt);
    shake.update(dt);
    if (hitStop.consume(dt)) return;

    if (phase === 'showing') {
      showTimer -= dt;
      if (showTimer <= 0) {
        phase = 'input';
      }
    } else if (phase === 'input') {
      difficulty.update(dt, round * 2, true, score);
      inputTimer -= dt;
      if (inputTimer <= 0) {
        if (isReplayProtected()) {
          startRound();
          return;
        }
        endGame(isEn() ? 'Time ran out!' : 'Süre doldu!');
      }
    }
  }

  function render(): void {
    const dark = isDarkTheme();
    const accent = getEscalatedAccent(ACCENT, difficulty.tier, combo);
    const { x: sx, y: sy } = shake.getOffset();

    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.translate(sx, sy);
    drawFeverBackground(ctx, width, height, ACCENT, combo, time, difficulty.tier, difficulty.phaseFlash);

    const { size, gap, cellSize, left, top } = getGridGeom();

    // Status pill above grid
    if (phase === 'showing' || phase === 'input') {
      const barW = size;
      const barH = 6;
      const barY = top - 22;
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
      ctx.beginPath();
      ctx.roundRect(left, barY, barW, barH, 3);
      ctx.fill();

      const ratio = phase === 'showing' ? 1 : Math.max(0, inputTimer / inputMaxTime);
      ctx.fillStyle = phase === 'showing' ? '#f59e0b' : ratio < 0.3 ? '#f43f5e' : accent;
      ctx.beginPath();
      ctx.roundRect(left, barY, barW * ratio, barH, 3);
      ctx.fill();

      ctx.font = '700 11px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = dark ? '#e4e4e7' : '#27272a';
      ctx.fillText(
        phase === 'showing'
          ? isEn()
            ? 'MEMORIZE PATTERN…'
            : 'DESENİ EZBERLE…'
          : isEn()
            ? `TAP ${pattern.size - picked.size} LEFT`
            : `${pattern.size - picked.size} HÜCRE KALDI`,
        width / 2,
        barY - 8
      );
    }

    // 4x4 Grid
    for (let i = 0; i < 16; i++) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const x = left + col * (cellSize + gap);
      const y = top + row * (cellSize + gap);

      const isLit =
        (phase === 'showing' && pattern.has(i)) ||
        (phase === 'ready' && pattern.has(i)) ||
        (phase === 'gameover' && pattern.has(i));
      const isPicked = picked.has(i);
      const isWrong = wrongCell === i;

      ctx.beginPath();
      ctx.roundRect(x, y, cellSize, cellSize, 12);

      if (isWrong) {
        ctx.fillStyle = '#f43f5e';
      } else if (isPicked) {
        ctx.fillStyle = '#10b981';
      } else if (isLit) {
        ctx.fillStyle = phase === 'gameover' ? hexToRgba(accent, 0.45) : accent;
      } else {
        ctx.fillStyle = dark ? '#18181b' : '#EAEDF1';
      }
      ctx.fill();

      ctx.lineWidth = isLit || isPicked || isWrong ? 2 : 1;
      ctx.strokeStyle = isWrong
        ? '#fda4af'
        : isPicked
          ? '#6ee7b7'
          : isLit
            ? '#7dd3fc'
            : dark
              ? 'rgba(255,255,255,0.08)'
              : 'rgba(24,24,27,0.12)';
      ctx.stroke();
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
        isEn() ? 'MEMORIZE & TAP THE LIT CELLS' : 'YANAN HÜCRELERİ EZBERLE VE DOKUN',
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
