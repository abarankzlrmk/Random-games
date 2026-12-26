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
import { DifficultyTracker } from '../../utils/difficulty';
import { getCurrentLang } from '../../i18n/translations';
import { isDarkTheme } from '../../context/ThemeContext';

const ACCENT = '#ec4899';

interface ColorOption {
  id: string;
  tr: string;
  en: string;
  hex: string;
}

const COLORS: ColorOption[] = [
  { id: 'red', tr: 'KIRMIZI', en: 'RED', hex: '#ef4444' },
  { id: 'blue', tr: 'MAVİ', en: 'BLUE', hex: '#3b82f6' },
  { id: 'green', tr: 'YEŞİL', en: 'GREEN', hex: '#10b981' },
  { id: 'yellow', tr: 'SARI', en: 'YELLOW', hex: '#eab308' },
  { id: 'purple', tr: 'MOR', en: 'PURPLE', hex: '#a855f7' },
];

export function createColorClashGame(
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
  let cardsCleared = 0;
  let diffFactor = 0;
  let overdrive = 0;

  let wordColor: ColorOption = COLORS[2];
  let inkColor: ColorOption = COLORS[2];
  let isMatch = true;
  let cardTimer = 1.65;
  let cardDuration = 1.65;
  let cardPop = 1;
  let consecutiveMismatches = 0;

  const isEn = () => getCurrentLang() === 'en';

  let firstCard = true;

  function spawnCard(): void {
    const wordIdx = Math.floor(Math.random() * COLORS.length);
    // Keep match rate sharp (~52% early -> ~44% late for more traps, never >2 traps in a row)
    const forceMatch = consecutiveMismatches >= 2;
    const matchChance = Math.max(0.43, 0.52 - diffFactor * 0.07 - overdrive * 0.02);
    const match = forceMatch || Math.random() < matchChance;
    let inkIdx = wordIdx;
    if (!match) {
      inkIdx = (wordIdx + 1 + Math.floor(Math.random() * (COLORS.length - 1))) % COLORS.length;
      consecutiveMismatches += 1;
    } else {
      consecutiveMismatches = 0;
    }
    wordColor = COLORS[wordIdx];
    inkColor = COLORS[inkIdx];
    isMatch = match;
    // Smooth ramp from 2.15s down to ~1.0s (Tier 4) and 660ms master Stroop ceiling
    const baseDur = Math.max(0.66, 2.15 - diffFactor * 1.15 - overdrive * 0.34);
    cardDuration = firstCard ? Math.max(2.5, baseDur) : baseDur;
    firstCard = false;
    cardTimer = cardDuration;
    cardPop = 1;
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    cardsCleared = 0;
    diffFactor = 0;
    overdrive = 0;
    consecutiveMismatches = 0;
    wordColor = COLORS[2];
    inkColor = COLORS[2];
    isMatch = true;
    firstCard = true;
    cardDuration = 2.6;
    cardTimer = 2.6;
    cardPop = 0;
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
      extraStat: isEn() ? `${cardsCleared} Cards` : `${cardsCleared} Kart`,
    });
  }

  function triggerAction(): void {
    if (paused || phase === 'gameover') return;
    arcadeAudio.unlock();

    if (phase === 'ready') {
      phase = 'playing';
      callbacks.onStarted?.();
      spawnCard();
      return;
    }

    if (isMatch) {
      cardsCleared += 1;
      combo += 1;
      if (combo > maxCombo) maxCombo = combo;
      const mult = getMultiplier(combo);
      const speedRatio = cardTimer / cardDuration;
      const fastBonus = speedRatio > 0.55 ? 70 : 0;
      const pts = (150 + fastBonus) * mult;
      score += pts;

      if (fastBonus > 0) {
        arcadeAudio.playCritical();
        hitStop.trigger(0.03);
        shake.trigger(6);
        particles.burst(width / 2, height * 0.48, inkColor.hex, 20, 'confetti', 260);
        texts.spawn(
          width / 2,
          height * 0.34,
          `${isEn() ? 'SNAP MATCH!' : 'ANINDA!'} +${pts}`,
          inkColor.hex,
          1.18
        );
      } else {
        arcadeAudio.playComboChime(combo, difficulty.tier);
        shake.trigger(3);
        particles.burst(width / 2, height * 0.48, inkColor.hex, 14, 'spark', 220);
        texts.spawn(
          width / 2,
          height * 0.36,
          `${isEn() ? 'MATCH!' : 'EŞLEŞTİ!'} +${pts}`,
          inkColor.hex,
          1.05
        );
      }

      callbacks.onScoreChange(score, combo, mult);
      spawnCard();
    } else {
      if (isReplayProtected()) return;
      particles.burst(width / 2, height * 0.48, '#f43f5e', 24, 'spark', 280);
      texts.spawn(width / 2, height * 0.38, isEn() ? 'TRAP!' : 'TUZAK!', '#f43f5e', 1.25);
      endGame(
        isEn()
          ? 'Tapped on a mismatched color trap!'
          : 'Uyumsuz renk tuzağına bastın!'
      );
    }
  }

  function update(dt: number): void {
    if (paused) return;
    time += dt;
    particles.update(dt);
    texts.update(dt);
    shake.update(dt);
    cardPop = Math.max(0, cardPop - dt * 5.5);

    if (hitStop.consume(dt)) return;

    const diff = difficulty.update(dt, cardsCleared * 1.4, phase === 'playing', score);
    diffFactor = diff.factor;
    overdrive = diff.overdrive;
    if (diff.leveledUp) {
      arcadeAudio.playPhaseUp(diff.tier);
    }

    if (phase !== 'playing') return;

    cardTimer -= dt;
    if (cardTimer <= 0) {
      if (isMatch) {
        if (isReplayProtected()) {
          spawnCard();
          return;
        }
        texts.spawn(width / 2, height * 0.38, isEn() ? 'MISSED!' : 'KAÇIRDIN!', '#f43f5e', 1.2);
        endGame(
          isEn()
            ? 'Missed a matching color card!'
            : 'Eşleşen renk kartını kaçırdın!'
        );
      } else {
        // Successfully resisted the trap!
        cardsCleared += 1;
        combo += 1;
        if (combo > maxCombo) maxCombo = combo;
        const mult = getMultiplier(combo);
        const pts = 70 * mult;
        score += pts;
        arcadeAudio.playTick();
        particles.burst(width / 2, height * 0.48, '#10b981', 1, 'ring', 110);
        texts.spawn(
          width / 2,
          height * 0.36,
          `${isEn() ? 'DODGED' : 'ATLATILDI'} +${pts}`,
          '#10b981',
          0.95
        );
        callbacks.onScoreChange(score, combo, mult);
        spawnCard();
      }
    }
  }

  function draw(): void {
    const dark = isDarkTheme();
    const { x: sx, y: sy } = shake.getOffset();
    ctx.save();
    ctx.translate(sx, sy);

    drawFeverBackground(ctx, width, height, ACCENT, combo, time, difficulty.tier, difficulty.phaseFlash);

    const cx = width / 2;
    const cy = height * 0.49;
    const ringR = Math.min(132, Math.max(88, Math.min(width, height) * 0.25));
    const pct = phase === 'playing' ? Math.max(0, cardTimer / cardDuration) : 1;

    // Outer timer ring
    ctx.save();
    ctx.lineWidth = 10;
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(24,24,27,0.1)';
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = pct < 0.28 ? '#f43f5e' : inkColor.hex;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct);
    ctx.stroke();

    // Inner card disc
    const popScale = 1 + cardPop * 0.07;
    ctx.translate(cx, cy);
    ctx.scale(popScale, popScale);

    ctx.fillStyle = dark ? '#11141c' : '#ffffff';
    ctx.strokeStyle = hexToRgba(inkColor.hex, 0.35);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, ringR - 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Color Word rendered in inkColor
    const label = isEn() ? wordColor.en : wordColor.tr;
    const fontSize = Math.min(34, Math.max(22, Math.round(ringR * 0.27)));
    ctx.font = `800 ${fontSize}px "Space Grotesk", "Inter", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = inkColor.hex;
    ctx.shadowColor = dark ? inkColor.hex : 'transparent';
    ctx.shadowBlur = dark ? 14 : 0;
    ctx.fillText(label, 0, 2);
    ctx.restore();

    // Compact rule helper below ring
    ctx.save();
    ctx.font = '700 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.55)' : 'rgba(24,24,27,0.6)';
    ctx.fillText(
      isEn()
        ? 'WORD = COLOR → TAP  •  MISMATCH → WAIT'
        : 'KELİME = RENK → BAS  •  FARKLIYSA → BEKLE',
      cx,
      cy + ringR + 34
    );
    ctx.restore();

    drawTierHud(ctx, width, height, difficulty.tier, ACCENT, difficulty.bannerText, difficulty.getBannerAlpha());
    particles.draw(ctx);
    texts.draw(ctx);

    if (phase === 'ready') {
      drawStartPrompt(
        ctx,
        width,
        height,
        ACCENT,
        isEn() ? 'TAP ON TRUE MATCH ONLY' : 'SADECE EŞLEŞİNCE BAS',
        time
      );
    }

    ctx.restore();
  }

  function loop(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    update(dt);
    if (!isGameFastForwarding()) draw();
    rafId = gameRaf(loop);
  }

  reset();
  rafId = gameRaf(loop);

  return {
    triggerAction,
    restart: reset,
    setPaused: (p: boolean) => {
      paused = p;
      lastTime = gameNow();
    },
    resize(w: number, h: number) {
      width = w;
      height = h;
      ctx = setupHiDPICanvas(canvas, w, h).ctx;
    },
    destroy() {
      gameCancelRaf(rafId);
    },
  };
}
