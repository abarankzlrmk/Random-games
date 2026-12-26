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

const ACCENT = '#f43f5e';
const MAX_LIVES = 3;

interface Target {
  id: number;
  x: number;
  y: number;
  r: number;
  life: number;
  maxLife: number;
  spawnedAt: number;
  isDecoy: boolean;
  hitAnim: number;
}

export function createAimTrainerGame(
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
  let hits = 0;
  let crits = 0;
  let lives = MAX_LIVES;
  let totalReactionMs = 0;
  let lastMsText = '';
  let spawnTimer = 0;
  let nextId = 1;
  let missFlash = 0;
  let targets: Target[] = [];
  let previewPulse = 0;

  const isEn = () => getCurrentLang() === 'en';

  function getPlayBounds() {
    const padX = Math.max(46, Math.min(72, width * 0.08));
    const top = Math.max(76, height * 0.16);
    const bottom = Math.max(58, height * 0.12);
    return {
      minX: padX,
      maxX: Math.max(padX + 40, width - padX),
      minY: top,
      maxY: Math.max(top + 40, height - bottom),
    };
  }

  function spawnTarget(isDecoy = false): void {
    const { factor, overdrive } = {
      factor: Math.min(1, hits / 42 + difficulty.elapsed / 95 * 0.35),
      overdrive: Math.max(0, (hits - 36) / 65),
    };
    const od = overdrive <= 0 ? 0 : 1 - Math.exp(-overdrive * 1.2);

    const baseR = width < 480 ? 34 : 38;
    const minR = width < 480 ? 23 : 24;
    const r = isDecoy
      ? Math.max(24, baseR - factor * 8)
      : Math.max(minR - od * 3, baseR - factor * 11);

    const life = isDecoy
      ? Math.max(1.3, 2.2 - factor * 0.65 - od * 0.25)
      : Math.max(0.62, 2.25 - factor * 1.18 - od * 0.45);

    const b = getPlayBounds();
    let x = width / 2;
    let y = height / 2;

    for (let attempt = 0; attempt < 24; attempt++) {
      const cx = b.minX + Math.random() * (b.maxX - b.minX);
      const cy = b.minY + Math.random() * (b.maxY - b.minY);
      const overlaps = targets.some((t) => {
        const dx = t.x - cx;
        const dy = t.y - cy;
        return Math.hypot(dx, dy) < t.r + r + 26;
      });
      if (!overlaps) {
        x = cx;
        y = cy;
        break;
      }
    }

    targets.push({
      id: nextId++,
      x,
      y,
      r,
      life,
      maxLife: life,
      spawnedAt: gameNow(),
      isDecoy,
      hitAnim: 0,
    });
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    hits = 0;
    crits = 0;
    lives = MAX_LIVES;
    totalReactionMs = 0;
    lastMsText = '';
    spawnTimer = 0;
    missFlash = 0;
    targets = [];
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
    spawnTarget(false);
    spawnTimer = 0.55;
  }

  function endGame(reason: string): void {
    if (phase === 'gameover') return;
    phase = 'gameover';
    arcadeAudio.playFail();
    shake.trigger(14);
    const avgMs = hits > 0 ? Math.round(totalReactionMs / hits) : 0;
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat:
        hits > 0
          ? isEn()
            ? `${avgMs} ms avg · ${crits} crit`
            : `${avgMs} ms ort. · ${crits} kritik`
          : undefined,
    });
  }

  function loseLife(x: number, y: number, reason: string, label: string): void {
    lives -= 1;
    combo = 0;
    missFlash = 0.9;
    arcadeAudio.playMissCrack();
    shake.trigger(9);
    particles.burst(x, y, '#ef4444', 16, 'spark', 210);
    texts.spawn(x, y - 10, label, '#ef4444', 1.05);
    callbacks.onScoreChange(score, combo, 1);
    if (lives <= 0) {
      if (isReplayProtected()) {
        lives = 1;
        return;
      }
      endGame(reason);
    }
  }

  function handleShot(x: number, y: number): void {
    if (paused || phase === 'gameover') return;

    // Check top-most (last) hit first with tiny generous padding
    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i];
      const dist = Math.hypot(x - t.x, y - t.y);
      const hitRadius = t.r + (t.isDecoy ? 2 : 7);
      if (dist <= hitRadius) {
        targets.splice(i, 1);

        if (t.isDecoy) {
          loseLife(
            t.x,
            t.y,
            isEn() ? 'Decoy hit!' : 'Sahte hedefe bastın!',
            isEn() ? 'DECOY!' : 'TUZAK!'
          );
          return;
        }

        const rtMs = Math.max(80, Math.round(gameNow() - t.spawnedAt));
        totalReactionMs += rtMs;
        lastMsText = `${rtMs} ms`;
        hits += 1;
        combo += 1;
        if (combo > maxCombo) maxCombo = combo;

        const isCrit = dist <= t.r * 0.42;
        if (isCrit) crits += 1;
        const speedBonus = Math.max(0, Math.round((t.life / t.maxLife) * 28));
        const mult = getMultiplier(combo);
        const pts = (isCrit ? 38 : 24) * mult + speedBonus;
        score += pts;

        if (isCrit) {
          arcadeAudio.playCritical();
          hitStop.trigger(0.022);
          shake.trigger(4.5);
          particles.burst(t.x, t.y, '#facc15', 18, 'confetti', 230);
          particles.burst(t.x, t.y, '#facc15', 1, 'ring', t.r * 1.9);
          texts.spawn(t.x, t.y - 16, `+${pts}`, '#facc15', 1.2);
          texts.spawn(t.x, t.y + 12, `${rtMs}ms`, '#fde68a', 0.85);
        } else {
          arcadeAudio.playComboChime(combo, difficulty.tier);
          particles.burst(t.x, t.y, '#10b981', 12, 'spark', 190);
          particles.burst(t.x, t.y, getEscalatedAccent(ACCENT, difficulty.tier, combo), 1, 'ring', t.r * 1.5);
          texts.spawn(t.x, t.y - 12, `+${pts}`, '#10b981', 1.0);
          texts.spawn(t.x, t.y + 12, `${rtMs}ms`, '#a7f3d0', 0.8);
        }

        callbacks.onScoreChange(score, combo, mult);

        // Keep momentum instant by spawning next target quickly if empty
        const realCount = targets.filter((item) => !item.isDecoy).length;
        if (realCount === 0) {
          spawnTarget(false);
          spawnTimer = Math.max(0.28, 0.72 - difficulty.tier * 0.08);
        }
        return;
      }
    }

    // Clicked empty background -> miss!
    loseLife(x, y, isEn() ? 'Too many misses!' : 'Çok fazla ıska!', isEn() ? 'MISS' : 'ISKA');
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
    handleShot(x, y);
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
    previewPulse += dt * 3;
    missFlash = Math.max(0, missFlash - dt * 2.4);

    if (hitStop.consume(dt)) {
      shake.update(dt);
      return;
    }

    const diff = difficulty.update(dt, hits, phase === 'playing', score);
    if (diff.leveledUp) {
      arcadeAudio.playPhaseUp(diff.tier);
      shake.trigger(6);
    }

    particles.update(dt);
    texts.update(dt);
    shake.update(dt);

    if (phase !== 'playing') return;

    // Update targets
    for (let i = targets.length - 1; i >= 0; i--) {
      const t = targets[i];
      t.life -= dt;
      t.hitAnim = Math.min(1, t.hitAnim + dt * 7);
      if (t.life <= 0) {
        targets.splice(i, 1);
        if (!t.isDecoy) {
          loseLife(
            t.x,
            t.y,
            isEn() ? 'Target escaped!' : 'Hedef kaçtı!',
            isEn() ? 'MISSED!' : 'KAÇTI!'
          );
          if (phase !== 'playing') return;
        }
      }
    }

    // Spawner logic
    spawnTimer -= dt;
    const realTargets = targets.filter((t) => !t.isDecoy).length;
    const maxConcurrent = diff.tier >= 3 || diff.overdrive > 0.2 ? 3 : diff.tier >= 1 ? 2 : 1;

    if (realTargets === 0) {
      spawnTarget(false);
      spawnTimer = Math.max(0.28, 0.8 - diff.factor * 0.35 - diff.overdrive * 0.14);
    } else if (spawnTimer <= 0 && realTargets < maxConcurrent) {
      spawnTarget(false);
      const decoyChance = diff.tier >= 1 ? Math.min(0.32, 0.12 + diff.factor * 0.16) : 0;
      if (Math.random() < decoyChance && targets.length < maxConcurrent + 1) {
        spawnTarget(true);
      }
      spawnTimer = Math.max(0.38, 1.05 - diff.factor * 0.45 - diff.overdrive * 0.18);
    }
  }

  function render(): void {
    const dark = isDarkTheme();
    const { x: ox, y: oy } = shake.getOffset();
    const liveAccent = getEscalatedAccent(ACCENT, difficulty.tier, combo);

    ctx.save();
    ctx.translate(ox, oy);

    drawFeverBackground(ctx, width, height, liveAccent, combo, time, difficulty.tier, difficulty.phaseFlash);

    if (missFlash > 0.02) {
      ctx.fillStyle = `rgba(239, 68, 68, ${missFlash * 0.16})`;
      ctx.fillRect(0, 0, width, height);
    }

    // Lives & Reaction HUD (top left)
    if (phase !== 'ready') {
      ctx.save();
      const startX = 18;
      const y = 26;
      for (let i = 0; i < MAX_LIVES; i++) {
        const alive = i < lives;
        ctx.beginPath();
        ctx.arc(startX + i * 20, y, 6.2, 0, Math.PI * 2);
        ctx.fillStyle = alive ? '#f43f5e' : dark ? 'rgba(255,255,255,0.14)' : 'rgba(24,24,27,0.14)';
        ctx.fill();
        if (alive) {
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#fda4af';
          ctx.stroke();
        }
      }
      if (lastMsText) {
        ctx.font = '700 11px "JetBrains Mono", monospace';
        ctx.fillStyle = dark ? '#e4e4e7' : '#3f3f46';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(lastMsText, startX + MAX_LIVES * 20 + 6, y + 0.5);
      }
      ctx.restore();
    }

    // Ready state preview target in center
    if (phase === 'ready') {
      const cx = width / 2;
      const cy = height / 2 + 8;
      const r = 44 + Math.sin(previewPulse) * 3;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r + 14, 0, Math.PI * 2);
      ctx.strokeStyle = hexToRgba(liveAccent, 0.35);
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(liveAccent, 0.16);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = liveAccent;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.58, 0, Math.PI * 2);
      ctx.fillStyle = dark ? '#18181b' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#10b981';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2);
      ctx.fillStyle = '#facc15';
      ctx.fill();
      ctx.restore();
    }

    // Active Targets
    for (const t of targets) {
      const lifeRatio = Math.max(0, t.life / t.maxLife);
      const pop = 0.6 + 0.4 * Math.min(1, t.hitAnim);
      const r = t.r * pop;

      ctx.save();
      ctx.translate(t.x, t.y);

      if (t.isDecoy) {
        // Red X Decoy — DO NOT TAP
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fillStyle = dark ? 'rgba(127, 29, 29, 0.72)' : 'rgba(254, 202, 202, 0.92)';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#ef4444';
        ctx.stroke();

        // Cross mark
        const d = r * 0.42;
        ctx.beginPath();
        ctx.moveTo(-d, -d);
        ctx.lineTo(d, d);
        ctx.moveTo(d, -d);
        ctx.lineTo(-d, d);
        ctx.lineWidth = 3.5;
        ctx.lineCap = 'round';
        ctx.strokeStyle = dark ? '#fecaca' : '#b91c1c';
        ctx.stroke();

        // Outer countdown arc
        ctx.beginPath();
        ctx.arc(0, 0, r + 6, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lifeRatio);
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.65)';
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        // Shrinking approach ring
        const approachR = r + lifeRatio * r * 0.75;
        ctx.beginPath();
        ctx.arc(0, 0, approachR, 0, Math.PI * 2);
        ctx.strokeStyle = hexToRgba(lifeRatio < 0.3 ? '#ef4444' : liveAccent, 0.48);
        ctx.lineWidth = 2;
        ctx.stroke();

        // Outer circle
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fillStyle = dark ? '#18181b' : '#ffffff';
        ctx.fill();
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = lifeRatio < 0.3 ? '#ef4444' : liveAccent;
        ctx.stroke();

        // Middle emerald ring
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.66, 0, Math.PI * 2);
        ctx.fillStyle = hexToRgba(lifeRatio < 0.3 ? '#f43f5e' : '#10b981', 0.22);
        ctx.fill();

        // Bullseye golden core
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.32, 0, Math.PI * 2);
        ctx.fillStyle = '#facc15';
        ctx.fill();

        // Timer arc
        ctx.beginPath();
        ctx.arc(0, 0, r + 5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lifeRatio);
        ctx.strokeStyle = lifeRatio < 0.3 ? '#ef4444' : '#34d399';
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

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
        isEn() ? 'CLICK TARGETS · AVOID RED X' : 'HEDEFLERİ VUR · KIRMIZI X TUZAK',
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
