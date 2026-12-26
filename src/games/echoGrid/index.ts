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

const ACCENT = '#6366f1';

// Perimeter-first 9-cell scan path (indices 0..8)
const SCAN_ORDER = [0, 1, 2, 5, 8, 7, 6, 3, 4];

interface ActiveCell {
  index: number;
  life: number;
  maxLife: number;
  isGold: boolean;
}

export function createEchoGridGame(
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
  let diffFactor = 0;
  let overdrive = 0;

  let scanPos = 0;
  let scanDir = 1;
  let scanStepTimer = 0;
  let targets: ActiveCell[] = [];

  const isEn = () => getCurrentLang() === 'en';
  // Comfortable, readable start (460ms) -> smooth ramp to 220ms (Tier 4) -> 150ms master overdrive
  const getStepDuration = () => Math.max(0.15, 0.46 - diffFactor * 0.24 - overdrive * 0.07);
  const getCurrentCellIndex = () => SCAN_ORDER[scanPos];
  // Subtle magnetic dwell on lit target cells so clicking feels fair and responsive
  const getStepDurationForCurrentCell = () => {
    const base = getStepDuration();
    const onTarget = targets.some((t) => t.index === getCurrentCellIndex());
    if (!onTarget) return base;
    const dwellBonus = Math.max(0.08, 0.28 - diffFactor * 0.14 - overdrive * 0.06);
    return base * (1 + dwellBonus);
  };

  function getGridGeom() {
    const size = Math.min(310, Math.max(210, Math.min(width - 56, height - 180)));
    const gap = 12;
    const cellSize = (size - gap * 2) / 3;
    const left = (width - size) / 2;
    const top = Math.max(66, (height - size) / 2);
    return { size, gap, cellSize, left, top };
  }

  function getCellCenter(idx: number) {
    const { gap, cellSize, left, top } = getGridGeom();
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    return {
      x: left + col * (cellSize + gap) + cellSize / 2,
      y: top + row * (cellSize + gap) + cellSize / 2,
    };
  }

  function spawnTarget(avoidCurrent = true): void {
    const current = getCurrentCellIndex();
    const nextPos = (scanPos + scanDir + SCAN_ORDER.length) % SCAN_ORDER.length;
    const nextCell = SCAN_ORDER[nextPos];
    const occupied = new Set(targets.map((t) => t.index));
    const candidates: number[] = [];
    for (let i = 0; i < 9; i++) {
      if (occupied.has(i)) continue;
      if (avoidCurrent && i === current) continue;
      // On early hits, don't spawn literally 1 step ahead of the scanner so player has time to read it
      if (hits < 6 && i === nextCell) continue;
      candidates.push(i);
    }
    if (candidates.length === 0) return;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    // Early levels guarantee 2 full passes (~21 steps), smoothly tightening toward ~11.5 steps in overdrive
    const stepsAllowed = Math.max(11.5, 21.0 - diffFactor * 7.5 - overdrive * 2.0);
    const maxLife = Math.max(2.0, getStepDuration() * stepsAllowed);
    targets.push({
      index: pick,
      life: maxLife,
      maxLife,
      isGold: Math.random() < 0.2,
    });
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    hits = 0;
    diffFactor = 0;
    overdrive = 0;
    scanPos = 0;
    scanDir = 1;
    scanStepTimer = getStepDuration();
    targets = [{ index: 4, life: 5, maxLife: 5, isGold: false }];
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
      extraStat: isEn() ? `${hits} Locks` : `${hits} Kilit`,
    });
  }

  function triggerAction(): void {
    if (paused || phase === 'gameover') return;
    arcadeAudio.unlock();

    if (phase === 'ready') {
      phase = 'playing';
      callbacks.onStarted?.();
      targets = [];
      spawnTarget(true);
      return;
    }

    const activeIdx = getCurrentCellIndex();
    const hitIndex = targets.findIndex((t) => t.index === activeIdx);
    const center = getCellCenter(activeIdx);

    if (hitIndex >= 0) {
      const target = targets[hitIndex];
      targets.splice(hitIndex, 1);
      hits += 1;
      combo += 1;
      if (combo > maxCombo) maxCombo = combo;
      const mult = getMultiplier(combo);
      const pts = (target.isGold ? 210 : 120) * mult;
      score += pts;

      if (target.isGold) {
        arcadeAudio.playCritical();
        hitStop.trigger(0.035);
        shake.trigger(6);
        particles.burst(center.x, center.y, '#facc15', 22, 'confetti', 260);
        texts.spawn(center.x, center.y - 16, `+${pts}`, '#facc15', 1.2);
      } else {
        arcadeAudio.playComboChime(combo, difficulty.tier);
        shake.trigger(3.5);
        particles.burst(center.x, center.y, '#818cf8', 16, 'spark', 220);
        texts.spawn(center.x, center.y - 14, `+${pts}`, '#818cf8', 1.06);
      }

      // Reverse scan direction periodically at higher tiers for spice
      const reverseEvery = difficulty.tier >= 4 ? 4 : 5;
      if (difficulty.tier >= 2 && hits % reverseEvery === 0) {
        scanDir *= -1;
        texts.spawn(width / 2, height * 0.2, isEn() ? 'REVERSE!' : 'TERS YÖN!', '#f59e0b', 1.05);
      }

      callbacks.onScoreChange(score, combo, mult);
      spawnTarget(true);
      const maxTargets = overdrive > 0.45 ? 3 : 2;
      if (difficulty.tier >= 2 && targets.length < maxTargets && Math.random() < 0.38 + overdrive * 0.14) {
        spawnTarget(true);
      }
    } else {
      if (isReplayProtected()) return;
      particles.burst(center.x, center.y, '#f43f5e', 20, 'spark', 240);
      texts.spawn(center.x, center.y - 12, isEn() ? 'EMPTY!' : 'BOŞ HÜCRE!', '#f43f5e', 1.2);
      endGame(
        isEn()
          ? 'Locked onto an empty matrix cell'
          : 'Boş matris hücresine bastın'
      );
    }
  }

  function update(dt: number): void {
    if (paused) return;
    time += dt;
    particles.update(dt);
    texts.update(dt);
    shake.update(dt);

    if (hitStop.consume(dt)) return;

    const diff = difficulty.update(dt, hits * 1.4, phase === 'playing', score);
    diffFactor = diff.factor;
    overdrive = diff.overdrive;
    if (diff.leveledUp) {
      arcadeAudio.playPhaseUp(diff.tier);
    }

    scanStepTimer -= dt;
    if (scanStepTimer <= 0) {
      scanPos = (scanPos + scanDir + SCAN_ORDER.length) % SCAN_ORDER.length;
      scanStepTimer = getStepDurationForCurrentCell();
    }

    if (phase !== 'playing') return;

    for (let i = targets.length - 1; i >= 0; i--) {
      const target = targets[i];
      target.life -= dt;
      if (target.life <= 0) {
        if (isReplayProtected()) {
          targets.splice(i, 1);
          spawnTarget(true);
          continue;
        }
        const c = getCellCenter(target.index);
        texts.spawn(c.x, c.y, isEn() ? 'EXPIRED!' : 'SÜRE DOLDU!', '#f43f5e', 1.2);
        endGame(
          isEn()
            ? 'A lit cell burned out before you locked it'
            : 'Aktif hücre süresi dolmadan kilitlenmedi'
        );
        return;
      }
    }
  }

  function draw(): void {
    const dark = isDarkTheme();
    const { x: sx, y: sy } = shake.getOffset();
    ctx.save();
    ctx.translate(sx, sy);

    drawFeverBackground(ctx, width, height, ACCENT, combo, time, difficulty.tier, difficulty.phaseFlash);

    const { gap, cellSize, left, top } = getGridGeom();
    const activeScan = getCurrentCellIndex();
    const liveAccent = getEscalatedAccent(ACCENT, difficulty.tier, combo);

    for (let i = 0; i < 9; i++) {
      const col = i % 3;
      const row = Math.floor(i / 3);
      const x = left + col * (cellSize + gap);
      const y = top + row * (cellSize + gap);
      const target = targets.find((t) => t.index === i);
      const isScanner = i === activeScan;

      ctx.save();
      if (target) {
        const colHex = target.isGold ? '#facc15' : liveAccent;
        ctx.fillStyle = hexToRgba(colHex, dark ? 0.28 : 0.2);
        ctx.strokeStyle = colHex;
        ctx.lineWidth = isScanner ? 3.5 : 2.2;
        if (dark) {
          ctx.shadowColor = colHex;
          ctx.shadowBlur = isScanner ? 20 : 12;
        }
      } else {
        ctx.fillStyle = dark ? 'rgba(20, 23, 32, 0.88)' : 'rgba(255, 255, 255, 0.85)';
        ctx.strokeStyle = isScanner
          ? dark
            ? '#fafafa'
            : '#18181b'
          : dark
            ? 'rgba(255,255,255,0.09)'
            : 'rgba(24,24,27,0.12)';
        ctx.lineWidth = isScanner ? 3 : 1.5;
      }

      ctx.beginPath();
      ctx.roundRect(x, y, cellSize, cellSize, 16);
      ctx.fill();
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Target decay bar inside cell
      if (target && phase === 'playing') {
        const pct = Math.max(0, target.life / target.maxLife);
        const bw = cellSize - 20;
        ctx.fillStyle = dark ? 'rgba(0,0,0,0.45)' : 'rgba(24,24,27,0.14)';
        ctx.beginPath();
        ctx.roundRect(x + 10, y + cellSize - 14, bw, 5, 999);
        ctx.fill();
        ctx.fillStyle = pct < 0.28 ? '#f43f5e' : target.isGold ? '#facc15' : liveAccent;
        ctx.beginPath();
        ctx.roundRect(x + 10, y + cellSize - 14, bw * pct, 5, 999);
        ctx.fill();
      }

      // Scanner reticle overlay
      if (isScanner) {
        ctx.strokeStyle = target ? '#ffffff' : dark ? '#fafafa' : '#18181b';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(x + cellSize / 2, y + cellSize / 2, cellSize * 0.24, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = target ? '#ffffff' : dark ? '#fafafa' : '#18181b';
        ctx.beginPath();
        ctx.arc(x + cellSize / 2, y + cellSize / 2, 4.5, 0, Math.PI * 2);
        ctx.fill();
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
        isEn() ? 'LOCK WHEN RETICLE HITS LIT CELL' : 'İMLEÇ YANAN KAREDEYKEN BAS',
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
