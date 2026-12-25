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
import { getCurrentLang } from '../../i18n/translations';
import { isDarkTheme } from '../../context/ThemeContext';

const ACCENT = '#ef4444';

type RoundState = 'arming' | 'holding' | 'go' | 'result';

export function createSignalSnapGame(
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
  let paused = false;

  let phase: 'ready' | 'playing' | 'gameover' = 'ready';
  let roundState: RoundState = 'arming';
  let score = 0;
  let combo = 0;
  let maxCombo = 0;
  let roundsCleared = 0;
  let diffFactor = 0;
  let overdrive = 0;

  let litCount = 0;
  let lightTimer = 0;
  let holdTimer = 0;
  let fakeFlashTimer = 0;
  let fakesUsed = 0;
  let goElapsed = 0;
  let resultPause = 0;
  let lastReactionMs: number | null = null;
  let reactionTimes: number[] = [];
  let deadlineSec = 0.68;

  const isEn = () => getCurrentLang() === 'en';

  function startRound(): void {
    roundState = 'arming';
    litCount = 0;
    lightTimer = Math.max(0.11, 0.28 - diffFactor * 0.13 - overdrive * 0.03);
    // Unpredictable hold duration: gets sharper & trickier (can snap quickly or drag out to bait false starts)
    const minHold = Math.max(0.26, 0.55 - diffFactor * 0.24 - overdrive * 0.04);
    const maxExtra = Math.max(0.75, 1.45 - diffFactor * 0.35 + (roundsCleared >= 8 ? 0.35 : 0));
    holdTimer = minHold + Math.random() * maxExtra;
    fakeFlashTimer = 0;
    fakesUsed = 0;
    goElapsed = 0;
    // Keeps tightening past Tier 4 down to a genuine pro-reflex 195ms ceiling!
    deadlineSec = Math.max(
      0.195,
      0.68 - Math.min(0.32, roundsCleared * 0.022) - diffFactor * 0.13 - overdrive * 0.055
    );
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    roundsCleared = 0;
    diffFactor = 0;
    overdrive = 0;
    lastReactionMs = null;
    reactionTimes = [];
    roundState = 'arming';
    litCount = 0;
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
    const avgMs =
      reactionTimes.length > 0
        ? Math.round(reactionTimes.reduce((a, b) => a + b, 0) / reactionTimes.length)
        : 0;
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat:
        avgMs > 0
          ? isEn()
            ? `Avg ${avgMs} ms`
            : `Ort. ${avgMs} ms`
          : isEn()
            ? `${roundsCleared} Starts`
            : `${roundsCleared} Çıkış`,
    });
  }

  function triggerAction(): void {
    if (paused || phase === 'gameover') return;
    arcadeAudio.unlock();

    if (phase === 'ready') {
      phase = 'playing';
      callbacks.onStarted?.();
      startRound();
      return;
    }

    if (roundState === 'result') return;

    if (roundState === 'arming' || roundState === 'holding') {
      texts.spawn(
        width / 2,
        height * 0.44,
        isEn() ? 'FALSE START!' : 'ERKEN ÇIKIŞ!',
        '#f43f5e',
        1.25
      );
      particles.burst(width / 2, height * 0.48, '#f43f5e', 24, 'spark', 280);
      endGame(isEn() ? 'Jumped the start before green!' : 'Yeşil yanmadan önce bastın!');
      return;
    }

    if (roundState === 'go') {
      const ms = Math.max(85, Math.round(goElapsed * 1000));
      lastReactionMs = ms;
      reactionTimes.push(ms);
      roundsCleared += 1;
      combo += 1;
      if (combo > maxCombo) maxCombo = combo;
      const mult = getMultiplier(combo);

      const isLightning = ms <= 215;
      const isFast = ms <= 305;
      const basePts = isLightning ? 260 : isFast ? 170 : 100;
      const pts = basePts * mult;
      score += pts;

      if (isLightning) {
        arcadeAudio.playCritical();
        hitStop.trigger(0.04);
        shake.trigger(7);
        particles.burst(width / 2, height * 0.48, '#facc15', 24, 'confetti', 300);
        particles.burst(width / 2, height * 0.48, '#10b981', 1, 'ring', 130);
        texts.spawn(
          width / 2,
          height * 0.36,
          `${ms}ms • ${isEn() ? 'LIGHTNING' : 'ŞİMŞEK'} +${pts}`,
          '#facc15',
          1.22
        );
      } else if (isFast) {
        arcadeAudio.playComboChime(combo, difficulty.tier);
        shake.trigger(4);
        particles.burst(width / 2, height * 0.48, '#10b981', 16, 'spark', 230);
        texts.spawn(width / 2, height * 0.38, `${ms}ms +${pts}`, '#10b981', 1.1);
      } else {
        arcadeAudio.playComboChime(combo, difficulty.tier);
        particles.burst(width / 2, height * 0.48, '#38bdf8', 12, 'spark', 190);
        texts.spawn(width / 2, height * 0.38, `${ms}ms +${pts}`, '#38bdf8', 1.0);
      }

      callbacks.onScoreChange(score, combo, mult);
      roundState = 'result';
      resultPause = Math.max(0.22, 0.52 - diffFactor * 0.22 - overdrive * 0.05);
    }
  }

  function update(dt: number): void {
    if (paused) return;
    time += dt;
    particles.update(dt);
    texts.update(dt);
    shake.update(dt);

    if (hitStop.consume(dt)) return;

    const diff = difficulty.update(dt, roundsCleared * 2.2, phase === 'playing', score);
    diffFactor = diff.factor;
    overdrive = diff.overdrive;
    if (diff.leveledUp) {
      arcadeAudio.playPhaseUp(diff.tier);
    }

    if (phase !== 'playing') return;

    if (fakeFlashTimer > 0) {
      fakeFlashTimer = Math.max(0, fakeFlashTimer - dt);
    }

    if (roundState === 'arming') {
      lightTimer -= dt;
      if (lightTimer <= 0) {
        litCount += 1;
        arcadeAudio.playTick();
        if (litCount >= 5) {
          roundState = 'holding';
        } else {
          lightTimer = Math.max(0.11, 0.34 - diffFactor * 0.18 - overdrive * 0.04);
        }
      }
    } else if (roundState === 'holding') {
      holdTimer -= dt;
      // Amber feints escalate with tier/rounds (up to 2 feints per hold at high difficulty!)
      const maxFakes = difficulty.tier >= 3 || roundsCleared >= 12 ? 2 : 1;
      const feintRate = 1.6 + diffFactor * 1.4 + overdrive * 0.6;
      if (
        fakesUsed < maxFakes &&
        fakeFlashTimer <= 0 &&
        (difficulty.tier >= 1 || roundsCleared >= 3) &&
        holdTimer > 0.28 &&
        holdTimer < 1.15 &&
        Math.random() < dt * feintRate
      ) {
        fakesUsed += 1;
        fakeFlashTimer = Math.max(0.14, 0.22 - diffFactor * 0.06);
        arcadeAudio.playWarningTick(0.5);
      }
      if (holdTimer <= 0) {
        roundState = 'go';
        goElapsed = 0;
        arcadeAudio.playShot(difficulty.tier);
      }
    } else if (roundState === 'go') {
      goElapsed += dt;
      if (goElapsed >= deadlineSec) {
        texts.spawn(
          width / 2,
          height * 0.44,
          isEn() ? 'TOO SLOW!' : 'GEÇ KALDIN!',
          '#f43f5e',
          1.2
        );
        endGame(
          isEn()
            ? `Exceeded ${Math.round(deadlineSec * 1000)}ms reaction window`
            : `${Math.round(deadlineSec * 1000)}ms tepki süresini aştın`
        );
      }
    } else if (roundState === 'result') {
      resultPause -= dt;
      if (resultPause <= 0) {
        startRound();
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
    const cy = height * 0.47;
    const liveAccent = getEscalatedAccent(ACCENT, difficulty.tier, combo);

    // Light gantry housing
    const lightCount = 5;
    const spacing = Math.min(82, Math.max(46, (width - 64) / 5.4));
    const radius = Math.min(26, spacing * 0.34);
    const gantryW = spacing * (lightCount - 1) + radius * 3.4;
    const gantryH = radius * 3.8;

    ctx.save();
    ctx.fillStyle = dark ? '#12151e' : '#e4e4e7';
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.1)' : 'rgba(24,24,27,0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(cx - gantryW / 2, cy - gantryH / 2, gantryW, gantryH, 18);
    ctx.fill();
    ctx.stroke();

    const isGo = phase === 'playing' && roundState === 'go';
    const isFeint = phase === 'playing' && fakeFlashTimer > 0;

    for (let i = 0; i < lightCount; i++) {
      const lx = cx + (i - 2) * spacing;
      const isLitRed =
        (phase === 'ready' && i < Math.floor((time * 2.2) % 6)) ||
        (phase === 'playing' && (roundState === 'arming' || roundState === 'holding') && i < litCount);

      let fill = dark ? '#1f2430' : '#d4d4d8';
      let glow: string | null = null;

      if (isGo) {
        fill = '#10b981';
        glow = '#10b981';
      } else if (isFeint) {
        fill = '#f59e0b';
        glow = '#f59e0b';
      } else if (isLitRed) {
        fill = '#ef4444';
        glow = '#ef4444';
      }

      if (glow) {
        ctx.shadowColor = glow;
        ctx.shadowBlur = dark ? 24 : 14;
      } else {
        ctx.shadowBlur = 0;
      }

      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(lx, cy, radius, 0, Math.PI * 2);
      ctx.fill();

      // Inner specular highlight
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.arc(lx - radius * 0.26, cy - radius * 0.26, radius * 0.26, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Reaction deadline progress bar when GO!
    if (isGo) {
      const pct = Math.max(0, 1 - goElapsed / deadlineSec);
      const barW = Math.min(300, width - 64);
      const barY = cy + gantryH / 2 + 28;
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.1)' : 'rgba(24,24,27,0.12)';
      ctx.beginPath();
      ctx.roundRect(cx - barW / 2, barY, barW, 8, 999);
      ctx.fill();

      ctx.fillStyle = pct < 0.3 ? '#f43f5e' : '#10b981';
      ctx.beginPath();
      ctx.roundRect(cx - barW / 2, barY, barW * pct, 8, 999);
      ctx.fill();

      ctx.font = '800 30px "Space Grotesk", "Inter", sans-serif';
      ctx.fillStyle = '#10b981';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isEn() ? 'GO! TAP NOW!' : 'ÇIK! HEMEN BAS!', cx, barY + 42);
    } else if (phase === 'playing') {
      const statusY = cy + gantryH / 2 + 44;
      ctx.font = '700 14px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (isFeint) {
        ctx.fillStyle = '#f59e0b';
        ctx.fillText(isEn() ? 'HOLD! NOT GREEN!' : 'BEKLE! YEŞİL DEĞİL!', cx, statusY);
      } else if (roundState === 'result' && lastReactionMs !== null) {
        ctx.fillStyle = dark ? '#34d399' : '#059669';
        ctx.fillText(`${lastReactionMs} ms`, cx, statusY);
      } else {
        ctx.fillStyle = dark ? 'rgba(255,255,255,0.55)' : 'rgba(24,24,27,0.55)';
        ctx.fillText(isEn() ? 'WAIT FOR GREEN...' : 'YEŞİLİ BEKLE...', cx, statusY);
      }
    }

    // Live reaction window & average ms HUD pill top-left
    if (phase === 'playing') {
      const avg =
        reactionTimes.length > 0
          ? Math.round(reactionTimes.reduce((a, b) => a + b, 0) / reactionTimes.length)
          : null;
      const limitMs = Math.round(deadlineSec * 1000);
      const pillText = avg
        ? isEn()
          ? `LIMIT ${limitMs}MS · AVG ${avg}MS`
          : `LİMİT ${limitMs}MS · ORT ${avg}MS`
        : isEn()
          ? `LIMIT ${limitMs}MS`
          : `LİMİT ${limitMs}MS`;
      ctx.save();
      ctx.font = '700 11px "JetBrains Mono", monospace';
      const tw = ctx.measureText(pillText).width + 20;
      ctx.fillStyle = dark ? 'rgba(17,17,22,0.85)' : 'rgba(255,255,255,0.92)';
      ctx.strokeStyle = hexToRgba(liveAccent, 0.5);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(16, 14, tw, 24, 999);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = dark ? '#fafafa' : '#18181b';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pillText, 16 + tw / 2, 26.5);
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
        isEn() ? 'TAP ONLY ON GREEN' : 'SADECE YEŞİLDE BAS',
        time
      );
    }

    ctx.restore();
  }

  function loop(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    update(dt);
    draw();
    rafId = requestAnimationFrame(loop);
  }

  reset();
  rafId = requestAnimationFrame(loop);

  return {
    triggerAction,
    restart: reset,
    setPaused: (p: boolean) => {
      paused = p;
      lastTime = performance.now();
    },
    resize(w: number, h: number) {
      width = w;
      height = h;
      ctx = setupHiDPICanvas(canvas, w, h).ctx;
    },
    destroy() {
      cancelAnimationFrame(rafId);
    },
  };
}
