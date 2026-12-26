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

const ACCENT = '#f97316';

interface ComparisonPair {
  leftText: string;
  rightText: string;
  higher: 'left' | 'right';
}

function generatePair(level: number): ComparisonPair {
  const makeExpr = (tier: number): { text: string; val: number } => {
    const modeCount = tier < 6 ? 2 : tier < 22 ? 3 : 4;
    const mode = Math.floor(Math.random() * modeCount);
    if (mode === 0) {
      const a = 12 + Math.floor(Math.random() * (32 + tier * 5));
      const b = 5 + Math.floor(Math.random() * (22 + tier * 3));
      return { text: `${a} + ${b}`, val: a + b };
    }
    if (mode === 1) {
      const a = 42 + Math.floor(Math.random() * (50 + tier * 4));
      const b = 8 + Math.floor(Math.random() * (28 + Math.min(36, tier * 1.5)));
      return { text: `${a} - ${b}`, val: a - b };
    }
    if (mode === 2) {
      const a = 4 + Math.floor(Math.random() * Math.min(10, 5 + Math.floor(tier / 5)));
      const b = 4 + Math.floor(Math.random() * Math.min(9, 6 + Math.floor(tier / 6)));
      return { text: `${a} × ${b}`, val: a * b };
    }
    // Deep-run expression: a × b - c with crisp readable numbers
    const a = 3 + Math.floor(Math.random() * 6);
    const b = 3 + Math.floor(Math.random() * 5);
    const c = 3 + Math.floor(Math.random() * 10);
    return { text: `${a}×${b} - ${c}`, val: a * b - c };
  };

  let L = makeExpr(level);
  let R = makeExpr(level);
  // Narrow the value difference gradually so comparisons get closer without unfair jumps
  const maxSpread = Math.max(4, 20 - Math.floor(level * 0.45));
  let guard = 0;
  while ((L.val === R.val || Math.abs(L.val - R.val) > maxSpread) && guard < 28) {
    R = makeExpr(level);
    guard += 1;
  }
  if (L.val === R.val) {
    R = { text: `${R.val + 2}`, val: R.val + 2 };
  }
  return {
    leftText: L.text,
    rightText: R.text,
    higher: L.val > R.val ? 'left' : 'right',
  };
}

export function createQuickSplitGame(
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
  let solved = 0;
  let overdrive = 0;
  let pair: ComparisonPair = generatePair(0);
  let timer = 3.2;
  let maxTimer = 3.2;
  let flashSide: 'left' | 'right' | null = null;
  let flashAlpha = 0;

  const isEn = () => getCurrentLang() === 'en';

  function nextPair(): void {
    pair = generatePair(solved);
    maxTimer = Math.max(1.05, 3.2 - solved * 0.048 - overdrive * 0.38);
    timer = maxTimer;
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    solved = 0;
    overdrive = 0;
    pair = { leftText: '14 + 9', rightText: '30 - 5', higher: 'right' };
    maxTimer = 3.1;
    timer = 3.1;
    flashSide = null;
    flashAlpha = 0;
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
      extraStat: isEn() ? `${solved} Solved` : `${solved} Doğru`,
    });
  }

  function choose(side: 'left' | 'right'): void {
    if (paused || phase === 'gameover') return;
    arcadeAudio.unlock();
    if (phase === 'ready') {
      phase = 'playing';
      callbacks.onStarted?.();
      nextPair();
      return;
    }

    const cx = side === 'left' ? width * 0.28 : width * 0.72;
    const cy = height * 0.52;

    if (side === pair.higher) {
      solved += 1;
      combo += 1;
      if (combo > maxCombo) maxCombo = combo;
      const mult = getMultiplier(combo);
      const speedBonus = Math.round((timer / maxTimer) * 25);
      const pts = (45 + speedBonus) * mult;
      score += pts;
      flashSide = side;
      flashAlpha = 0.7;

      if (combo % 5 === 0) {
        arcadeAudio.playCritical();
        hitStop.trigger(0.03);
        shake.trigger(5);
        particles.burst(cx, cy, '#facc15', 20, 'confetti', 240);
      } else {
        arcadeAudio.playComboChime(combo, difficulty.tier);
        shake.trigger(2.5);
        particles.burst(cx, cy, ACCENT, 14, 'spark', 210);
      }
      texts.spawn(cx, cy - 24, `+${pts}`, '#fb923c', 1.1);
      callbacks.onScoreChange(score, combo, mult);
      nextPair();
    } else {
      if (isReplayProtected()) {
        nextPair();
        return;
      }
      particles.burst(cx, cy, '#f43f5e', 22, 'spark', 240);
      endGame(isEn() ? 'Smaller side picked!' : 'Küçük tarafı seçtin!');
    }
  }

  function onPointerDown(e: PointerEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const { x } = getCanvasPointerPos(canvas, e, width, height);
    choose(x < width / 2 ? 'left' : 'right');
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (paused || phase === 'gameover') return;
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') {
      e.preventDefault();
      choose('left');
    } else if (e.code === 'ArrowRight' || e.code === 'KeyD') {
      e.preventDefault();
      choose('right');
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
    if (flashAlpha > 0) flashAlpha = Math.max(0, flashAlpha - dt * 2.5);
    if (hitStop.consume(dt)) return;

    if (phase === 'playing') {
      const diff = difficulty.update(dt, solved * 1.5, true, score);
      overdrive = diff.overdrive;
      timer -= dt;
      if (timer <= 0) {
        if (isReplayProtected()) {
          nextPair();
          return;
        }
        endGame(isEn() ? 'Too slow!' : 'Süre bitti!');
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

    const cardW = Math.min(220, (width - 52) / 2);
    const cardH = Math.min(210, height * 0.42);
    const gap = 16;
    const startX = (width - (cardW * 2 + gap)) / 2;
    const cardY = (height - cardH) / 2 + 12;

    // Timer bar
    if (phase === 'playing') {
      const totalW = cardW * 2 + gap;
      const ratio = Math.max(0, timer / maxTimer);
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
      ctx.beginPath();
      ctx.roundRect(startX, cardY - 26, totalW, 8, 4);
      ctx.fill();

      ctx.fillStyle = ratio < 0.3 ? '#f43f5e' : accent;
      ctx.beginPath();
      ctx.roundRect(startX, cardY - 26, totalW * ratio, 8, 4);
      ctx.fill();

      ctx.font = '700 12px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = dark ? '#a1a1aa' : '#52525b';
      ctx.fillText(
        isEn() ? 'TAP THE HIGHER VALUE (← / →)' : 'BÜYÜK OLAN TARAFA BAS (← / →)',
        width / 2,
        cardY - 38
      );
    }

    const drawCard = (side: 'left' | 'right', x: number, text: string) => {
      const isFlashing = flashSide === side && flashAlpha > 0;
      ctx.beginPath();
      ctx.roundRect(x, cardY, cardW, cardH, 18);
      ctx.fillStyle = isFlashing
        ? hexToRgba('#10b981', 0.25 * flashAlpha)
        : dark
          ? '#151821'
          : '#EAEDF1';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = isFlashing
        ? '#10b981'
        : dark
          ? 'rgba(255,255,255,0.1)'
          : 'rgba(24,24,27,0.14)';
      ctx.stroke();

      ctx.font = `800 ${Math.min(34, Math.max(22, Math.floor(cardW * 0.17)))}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = dark ? '#fafafa' : '#18181b';
      ctx.fillText(text, x + cardW / 2, cardY + cardH / 2);

      ctx.font = '700 10px Inter, system-ui, sans-serif';
      ctx.fillStyle = dark ? '#71717a' : '#71717a';
      ctx.fillText(
        side === 'left' ? (isEn() ? 'LEFT (A / ←)' : 'SOL (A / ←)') : isEn() ? 'RIGHT (D / →)' : 'SAĞ (D / →)',
        x + cardW / 2,
        cardY + cardH - 18
      );
    };

    drawCard('left', startX, pair.leftText);
    drawCard('right', startX + cardW + gap, pair.rightText);

    drawTierHud(ctx, width, height, difficulty.tier, ACCENT, difficulty.bannerText, difficulty.getBannerAlpha());
    particles.draw(ctx);
    texts.draw(ctx);

    if (phase === 'ready') {
      drawStartPrompt(
        ctx,
        width,
        height,
        ACCENT,
        isEn() ? 'TAP THE HIGHER VALUE (← / →)' : 'BÜYÜK OLAN TARAFA BAS (← / →)',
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
      if (phase === 'ready') choose('left');
    },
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
      window.removeEventListener('keydown', onKeyDown);
    },
    setPaused: (p) => {
      paused = p;
      lastTime = gameNow();
    },
  };
}
