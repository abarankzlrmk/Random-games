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
import { getCurrentLang } from '../../i18n/translations';
import { isDarkTheme } from '../../context/ThemeContext';

const ACCENT = '#ef4444';

type RoundState = 'arming' | 'holding' | 'go' | 'result';
type FakeKind = 'amber' | 'blackout';

interface ScheduledFake {
  triggerAt: number; // elapsed time inside 'holding' state
  duration: number;
  kind: FakeKind;
}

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
  let lastTime = gameNow();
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
  let holdElapsed = 0;
  let fakeFlashTimer = 0;
  let activeFakeKind: FakeKind = 'amber';
  let scheduledFakes: ScheduledFake[] = [];
  let goElapsed = 0;
  let resultPause = 0;
  let lastReactionMs: number | null = null;
  let reactionTimes: number[] = [];
  let deadlineSec = 0.74;

  const isEn = () => getCurrentLang() === 'en';

  function startRound(): void {
    roundState = 'arming';
    litCount = 0;
    lightTimer = Math.max(0.15, 0.34 - diffFactor * 0.14 - overdrive * 0.05);
    holdElapsed = 0;
    fakeFlashTimer = 0;
    activeFakeKind = 'amber';
    scheduledFakes = [];
    goElapsed = 0;

    // Schedule authentic F1 starting-grid mind games:
    // mix of quick drops, long suspense red holds, multi-amber fakes (2-3x), and fake blackouts!
    const roll = Math.random();
    let totalHold: number;
    let fakeCount = 0;

    if (roundsCleared < 2) {
      // First 2 rounds: clean warm-up with zero fakes
      totalHold = 0.7 + Math.random() * 0.9;
    } else {
      const suspenseChance = Math.min(0.56, 0.28 + roundsCleared * 0.025 + diffFactor * 0.15);
      const quickChance = 0.22;

      if (roll < quickChance) {
        // Sudden fast green right after 5 red lights — punishes relaxing!
        totalHold = 0.36 + Math.random() * 0.28;
        fakeCount = 0;
      } else if (roll < quickChance + suspenseChance) {
        // Long suspense red hold with 1, 2, or (at high rounds) 3 fakes!
        const maxPossible = roundsCleared >= 10 ? 3 : roundsCleared >= 5 ? 2 : 1;
        fakeCount =
          maxPossible === 1
            ? 1
            : maxPossible === 2
              ? Math.random() < 0.58
                ? 2
                : 1
              : Math.random() < 0.38
                ? 3
                : Math.random() < 0.78
                  ? 2
                  : 1;
        totalHold = 0.95 + fakeCount * (0.58 + Math.random() * 0.32) + Math.random() * 0.55;
      } else {
        // Classic deceptive wait (may hold long with 0 or 1 fake)
        totalHold = 0.95 + Math.random() * 1.45;
        fakeCount = Math.random() < 0.45 ? 1 : 0;
      }
    }

    // Place scheduled fakes cleanly inside the hold window with safe gaps before green
    if (fakeCount > 0) {
      let cursor = 0.38 + Math.random() * 0.28;
      const safeEnd = totalHold - 0.42;
      for (let i = 0; i < fakeCount; i++) {
        const dur = Math.max(0.16, 0.23 - diffFactor * 0.04);
        if (cursor + dur > safeEnd) break;
        const allowBlackout = roundsCleared >= 3;
        const kind: FakeKind =
          allowBlackout && Math.random() < 0.36 ? 'blackout' : 'amber';
        scheduledFakes.push({ triggerAt: cursor, duration: dur, kind });
        cursor += dur + 0.34 + Math.random() * 0.38;
      }
      // Guarantee enough red pause after the last fake so green never overlaps it
      const lastFake = scheduledFakes[scheduledFakes.length - 1];
      if (lastFake) {
        totalHold = Math.max(totalHold, lastFake.triggerAt + lastFake.duration + 0.36 + Math.random() * 0.42);
      }
    }

    holdTimer = totalHold;
    // Smooth ramp from 740ms down to a fair, high-skill 235ms master ceiling
    deadlineSec = Math.max(
      0.235,
      0.74 - Math.min(0.28, roundsCleared * 0.015) - diffFactor * 0.15 - overdrive * 0.08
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
    holdElapsed = 0;
    fakeFlashTimer = 0;
    scheduledFakes = [];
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
      if (isReplayProtected()) return;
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
      const basePts = isLightning ? 380 : isFast ? 255 : 155;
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
      resultPause = Math.max(0.28, 0.54 - diffFactor * 0.2 - overdrive * 0.06);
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
          lightTimer = Math.max(0.15, 0.36 - diffFactor * 0.16 - overdrive * 0.05);
        }
      }
    } else if (roundState === 'holding') {
      holdTimer -= dt;
      holdElapsed += dt;

      if (scheduledFakes.length > 0 && holdElapsed >= scheduledFakes[0].triggerAt) {
        const fake = scheduledFakes.shift()!;
        activeFakeKind = fake.kind;
        fakeFlashTimer = fake.duration;
        if (fake.kind === 'blackout') {
          arcadeAudio.playTick();
        } else {
          arcadeAudio.playWarningTick(0.55);
        }
      }

      if (holdTimer <= 0) {
        fakeFlashTimer = 0;
        roundState = 'go';
        goElapsed = 0;
        arcadeAudio.playShot(difficulty.tier);
      }
    } else if (roundState === 'go') {
      goElapsed += dt;
      if (goElapsed >= deadlineSec) {
        if (isReplayProtected()) {
          startRound();
          return;
        }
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
      } else if (isFeint && activeFakeKind === 'amber') {
        fill = '#f59e0b';
        glow = '#f59e0b';
      } else if (isFeint && activeFakeKind === 'blackout') {
        // Fake lights-out blink! All 5 lights go dark momentarily before snapping back to red
        fill = dark ? '#1f2430' : '#d4d4d8';
        glow = null;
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
        ctx.fillStyle = activeFakeKind === 'blackout' ? '#f43f5e' : '#f59e0b';
        ctx.fillText(
          activeFakeKind === 'blackout'
            ? isEn()
              ? 'FAKE BLACKOUT! WAIT FOR GREEN!'
              : 'SAHTE SÖNME! YEŞİLİ BEKLE!'
            : isEn()
              ? 'HOLD! NOT GREEN!'
              : 'BEKLE! YEŞİL DEĞİL!',
          cx,
          statusY
        );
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
