import type { GameCallbacks, MiniGameInstance } from '../../types/arcade';
import { arcadeAudio } from '../../utils/audio';
import {
  gameCancelRaf,
  gameNow,
  gameRaf,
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

const ACCENT = '#eab308';

interface Platform {
  x: number;
  baseX: number;
  w: number;
  moveAmp: number;
  moveSpeed: number;
  movePhase: number;
}

export function createPowerLeapGame(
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

  let phase: 'ready' | 'idle' | 'charging' | 'jumping' | 'gameover' = 'ready';
  let score = 0;
  let combo = 0;
  let maxCombo = 0;
  let leaps = 0;
  let diffFactor = 0;
  let overdrive = 0;
  let restartedAt = 0;

  let curPlat: Platform = { x: 80, baseX: 80, w: 92, moveAmp: 0, moveSpeed: 0, movePhase: 0 };
  let nextPlat: Platform = { x: 260, baseX: 260, w: 84, moveAmp: 0, moveSpeed: 0, movePhase: 0 };
  let playerX = 126;
  let playerY = 0;
  let charge = 0; // 0..1
  let jumpStartX = 0;
  let jumpTargetX = 0;
  let jumpProgress = 0;

  const isEn = () => getCurrentLang() === 'en';
  const getGroundY = () => height * 0.68;

  function spawnNextPlatform(): void {
    // Platform narrows smoothly over 30+ leaps down to a fair, high-skill 36px floor
    const baseW = Math.max(36, 88 - leaps * 1.65 - overdrive * 10);
    const maxSpan = Math.min(width - 140, 320);
    const minGap = 58;
    const maxGap = Math.max(minGap + 50, maxSpan - baseW);
    const gap = minGap + Math.random() * (maxGap - minGap);
    const curX = Math.max(44, width * 0.16);
    curPlat = {
      x: curX,
      baseX: curX,
      w: Math.max(48, curPlat.w),
      moveAmp: 0,
      moveSpeed: 0,
      movePhase: 0,
    };

    // Gently moving platforms begin from leap 10 onward
    const canMove = leaps >= 10 && Math.random() < Math.min(0.65, 0.25 + (leaps - 10) * 0.03);
    const rawNextX = curPlat.x + curPlat.w + gap;
    const maxLeftRoom = Math.max(0, gap - 38);
    const maxRightRoom = Math.max(0, width - 24 - (rawNextX + baseW));
    const moveAmp = canMove ? Math.min(26, maxLeftRoom, maxRightRoom, 12 + (leaps - 10) * 0.7) : 0;
    const moveSpeed = canMove ? Math.min(2.4, 1.1 + (leaps - 10) * 0.055 + overdrive * 0.45) : 0;

    nextPlat = {
      x: rawNextX,
      baseX: rawNextX,
      w: baseW,
      moveAmp,
      moveSpeed,
      movePhase: Math.random() * Math.PI * 2,
    };
    playerX = curPlat.x + curPlat.w * 0.5;
    playerY = getGroundY() - 14;
    charge = 0;
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    leaps = 0;
    diffFactor = 0;
    overdrive = 0;
    restartedAt = gameNow();
    const curX = Math.max(44, width * 0.16);
    curPlat = { x: curX, baseX: curX, w: 92, moveAmp: 0, moveSpeed: 0, movePhase: 0 };
    spawnNextPlatform();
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
      extraStat: isEn() ? `${leaps} Leaps` : `${leaps} Sıçrayış`,
    });
  }

  function beginCharge(): void {
    if (paused || phase === 'gameover') return;
    // Ignore accidental trigger from the same click/key that just restarted the run
    if (gameNow() - restartedAt < 120) return;
    arcadeAudio.unlock();
    if (phase === 'ready') {
      phase = 'charging';
      charge = 0;
      callbacks.onStarted?.();
      return;
    }
    if (phase === 'idle') {
      phase = 'charging';
      charge = 0;
    }
  }

  function releaseCharge(): void {
    if (paused || phase !== 'charging') return;
    const maxReach = Math.min(width - 90, 360);
    const dist = 40 + charge * maxReach;
    jumpStartX = playerX;
    jumpTargetX = playerX + dist;
    jumpProgress = 0;
    phase = 'jumping';
    arcadeAudio.playTick();
  }

  function onPointerDown(e: PointerEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    beginCharge();
  }

  function onPointerUp(e: PointerEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    releaseCharge();
  }

  function onKeyDown(e: KeyboardEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      if (e.repeat) return;
      e.preventDefault();
      beginCharge();
    }
  }

  function onKeyUp(e: KeyboardEvent): void {
    if (shouldIgnoreInputEvent(e)) return;
    if (e.code === 'Space' || e.code === 'ArrowUp') {
      e.preventDefault();
      releaseCharge();
    }
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  function update(dt: number): void {
    if (paused) return;
    time += dt;
    particles.update(dt);
    texts.update(dt);
    shake.update(dt);
    if (hitStop.consume(dt)) return;

    if (nextPlat.moveAmp > 0 && phase !== 'gameover') {
      nextPlat.movePhase += nextPlat.moveSpeed * dt;
      nextPlat.x = nextPlat.baseX + Math.sin(nextPlat.movePhase) * nextPlat.moveAmp;
    }

    if (phase === 'charging') {
      const diff = difficulty.update(dt, leaps * 1.5, true, score);
      diffFactor = diff.factor;
      overdrive = diff.overdrive;
      // Smooth charge acceleration (0.85 -> ~1.45 -> 1.80 master ceiling)
      const rate = 0.85 + Math.min(0.65, leaps * 0.02 + diffFactor * 0.35) + overdrive * 0.3;
      charge = Math.min(1, charge + dt * rate);
      if (charge >= 1) {
        releaseCharge();
      }
    } else if (phase === 'jumping') {
      const diff = difficulty.update(dt, leaps * 1.5, true, score);
      diffFactor = diff.factor;
      overdrive = diff.overdrive;
      jumpProgress = Math.min(1, jumpProgress + dt * 2.8);
      const t = jumpProgress;
      playerX = jumpStartX + (jumpTargetX - jumpStartX) * t;
      const arcHeight = Math.min(140, Math.abs(jumpTargetX - jumpStartX) * 0.42 + 30);
      playerY = getGroundY() - 14 - Math.sin(t * Math.PI) * arcHeight;

      if (jumpProgress >= 1) {
        let landed =
          playerX >= nextPlat.x - 6 && playerX <= nextPlat.x + nextPlat.w + 6;
        if (!landed && isReplayProtected()) {
          playerX = Math.max(nextPlat.x + 8, Math.min(nextPlat.x + nextPlat.w - 8, playerX));
          landed = true;
        }
        if (landed) {
          leaps += 1;
          const center = nextPlat.x + nextPlat.w / 2;
          const isBullseye = Math.abs(playerX - center) <= Math.max(10, nextPlat.w * 0.18);
          combo += 1;
          if (combo > maxCombo) maxCombo = combo;
          const mult = getMultiplier(combo);
          const pts = (isBullseye ? 210 : 120) * mult;
          score += pts;

          if (isBullseye) {
            arcadeAudio.playCritical();
            hitStop.trigger(0.035);
            shake.trigger(6);
            particles.burst(playerX, getGroundY() - 10, '#facc15', 22, 'confetti', 260);
            texts.spawn(
              playerX,
              getGroundY() - 36,
              `${isEn() ? 'PERFECT' : 'MÜKEMMEL'} +${pts}`,
              '#facc15',
              1.2
            );
          } else {
            arcadeAudio.playComboChime(combo, difficulty.tier);
            shake.trigger(3);
            particles.burst(playerX, getGroundY() - 10, '#38bdf8', 12, 'spark', 180);
            texts.spawn(playerX, getGroundY() - 32, `+${pts}`, '#fde047', 1.0);
          }
          callbacks.onScoreChange(score, combo, mult);
          curPlat = {
            x: curPlat.x,
            baseX: curPlat.x,
            w: nextPlat.w,
            moveAmp: 0,
            moveSpeed: 0,
            movePhase: 0,
          };
          spawnNextPlatform();
          phase = 'idle';
        } else {
          particles.burst(playerX, getGroundY(), '#f43f5e', 24, 'spark', 260);
          endGame(isEn() ? 'Missed the platform!' : 'Platformu kaçırdın!');
        }
      }
    }
  }

  function render(): void {
    const dark = isDarkTheme();
    const accent = getEscalatedAccent(ACCENT, difficulty.tier, combo);
    const groundY = getGroundY();
    const { x: sx, y: sy } = shake.getOffset();

    ctx.save();
    ctx.clearRect(0, 0, width, height);
    ctx.translate(sx, sy);
    drawFeverBackground(ctx, width, height, ACCENT, combo, time, difficulty.tier, difficulty.phaseFlash);

    // Platforms
    const drawPlat = (p: Platform, highlightCenter: boolean) => {
      ctx.fillStyle = dark ? '#1f2330' : '#3f3f46';
      ctx.beginPath();
      ctx.roundRect(p.x, groundY, p.w, height - groundY, [10, 10, 0, 0]);
      ctx.fill();

      ctx.fillStyle = dark ? '#3f3f46' : '#71717a';
      ctx.fillRect(p.x + 2, groundY, p.w - 4, 4);

      if (highlightCenter) {
        const cw = Math.max(12, p.w * 0.24);
        ctx.fillStyle = p.moveAmp > 0 ? '#f59e0b' : '#facc15';
        ctx.fillRect(p.x + (p.w - cw) / 2, groundY, cw, 5);
        // Subtle motion rail indicator when target platform moves
        if (p.moveAmp > 0) {
          ctx.strokeStyle = hexToRgba('#f59e0b', 0.35);
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(p.baseX - p.moveAmp, groundY + 14);
          ctx.lineTo(p.baseX + p.w + p.moveAmp, groundY + 14);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    };

    drawPlat(curPlat, false);
    drawPlat(nextPlat, true);

    // Charge gauge above player
    if (phase === 'charging') {
      const gw = 110;
      const gx = width / 2 - gw / 2;
      const gy = groundY - 120;
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)';
      ctx.beginPath();
      ctx.roundRect(gx, gy, gw, 10, 5);
      ctx.fill();
      ctx.fillStyle = charge > 0.8 ? '#f43f5e' : accent;
      ctx.beginPath();
      ctx.roundRect(gx, gy, gw * charge, 10, 5);
      ctx.fill();
    }

    // Player Orb (squashes slightly while charging)
    const squash = phase === 'charging' ? 1 - charge * 0.28 : 1;
    ctx.save();
    ctx.translate(playerX, playerY);
    ctx.scale(1 + (1 - squash) * 0.5, squash);
    ctx.fillStyle = accent;
    ctx.shadowColor = hexToRgba(accent, 0.65);
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    drawTierHud(ctx, width, height, difficulty.tier, ACCENT, difficulty.bannerText, difficulty.getBannerAlpha());
    particles.draw(ctx);
    texts.draw(ctx);

    if (phase === 'ready' || (phase === 'idle' && leaps === 0)) {
      drawStartPrompt(
        ctx,
        width,
        height,
        ACCENT,
        isEn() ? 'HOLD TO CHARGE · RELEASE TO LEAP' : 'BASILI TUT · BIRAK VE ZIPLA',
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
    // Power Leap strictly charges on genuine hold (pointerdown/keydown) + releases on pointerup/keyup.
    // Never auto-charge on programmatic triggerAction() calls (e.g. after Restart).
    triggerAction: () => {
      arcadeAudio.unlock();
    },
    restart: () => {
      reset();
    },
    resize: (w, h) => {
      width = Math.max(200, w);
      height = Math.max(200, h);
      ctx = setupHiDPICanvas(canvas, width, height).ctx;
      playerY = getGroundY() - 14;
    },
    destroy: () => {
      gameCancelRaf(rafId);
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    },
    setPaused: (p) => {
      paused = p;
      lastTime = gameNow();
    },
  };
}
