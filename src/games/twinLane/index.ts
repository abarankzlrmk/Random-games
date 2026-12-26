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

const ACCENT = '#14b8a6';

interface LaneObstacle {
  id: number;
  lane: 0 | 1;
  y: number;
  kind: 'barrier' | 'orb';
  passed: boolean;
}

export function createTwinLaneGame(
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
  let dodged = 0;
  let diffFactor = 0;
  let overdrive = 0;

  let lane: 0 | 1 = 0;
  let visualLane = 0; // smooth 0..1 interpolation
  let lastSwitchAt = -10;
  let obstacles: LaneObstacle[] = [];
  let nextId = 1;
  let spawnTimer = 0.6;
  let lastBarrierLane: 0 | 1 = 1;
  let trail: Array<{ x: number; y: number; life: number }> = [];

  const isEn = () => getCurrentLang() === 'en';
  const getLaneWidth = () => Math.min(116, Math.max(76, width * 0.22));
  const getLaneCenterX = (ln: number) => {
    const lw = getLaneWidth();
    return width / 2 + (ln - 0.5) * lw;
  };
  const getPlayerY = () => height * 0.76;
  const getScrollSpeed = () => height * (0.56 + diffFactor * 0.64 + overdrive * 0.32);

  function spawnNext(): void {
    const flipChance = Math.min(0.8, 0.6 + diffFactor * 0.15 + overdrive * 0.05);
    const targetLane: 0 | 1 =
      Math.random() < flipChance ? (lastBarrierLane === 0 ? 1 : 0) : lastBarrierLane;
    lastBarrierLane = targetLane;

    const spawnY = -height * 0.06;
    obstacles.push({
      id: nextId++,
      lane: targetLane,
      y: spawnY,
      kind: 'barrier',
      passed: false,
    });

    // Occasionally place a golden bonus orb in the safe lane
    if (Math.random() < 0.34) {
      obstacles.push({
        id: nextId++,
        lane: targetLane === 0 ? 1 : 0,
        y: spawnY,
        kind: 'orb',
        passed: false,
      });
    }

    const baseInterval = Math.max(0.26, 0.74 - diffFactor * 0.36 - overdrive * 0.12);
    spawnTimer = baseInterval * (0.86 + Math.random() * 0.28);
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    dodged = 0;
    diffFactor = 0;
    overdrive = 0;
    lane = 0;
    visualLane = 0;
    lastSwitchAt = -10;
    obstacles = [];
    trail = [];
    spawnTimer = 0.45;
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
    shake.trigger(15);
    particles.burst(getLaneCenterX(visualLane), getPlayerY(), '#f43f5e', 28, 'shard', 300);
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat: isEn() ? `${dodged} Dodges` : `${dodged} Kaçış`,
    });
  }

  function triggerAction(): void {
    if (paused || phase === 'gameover') return;
    arcadeAudio.unlock();

    if (phase === 'ready') {
      phase = 'playing';
      callbacks.onStarted?.();
      spawnNext();
    }

    lane = lane === 0 ? 1 : 0;
    lastSwitchAt = time;
    arcadeAudio.playShot(difficulty.tier);
    particles.burst(getLaneCenterX(visualLane), getPlayerY(), ACCENT, 8, 'spark', 150);
  }

  function update(dt: number): void {
    if (paused) return;
    time += dt;
    particles.update(dt);
    texts.update(dt);
    shake.update(dt);

    if (hitStop.consume(dt)) return;

    const diff = difficulty.update(dt, dodged * 0.9, phase === 'playing', score);
    diffFactor = diff.factor;
    overdrive = diff.overdrive;
    if (diff.leveledUp) {
      arcadeAudio.playPhaseUp(diff.tier);
    }

    // Crisp spring lane interpolation snaps tighter at high speeds
    visualLane += (lane - visualLane) * Math.min(1, dt * (24 + diffFactor * 10 + overdrive * 6));

    const px = getLaneCenterX(visualLane);
    const py = getPlayerY();
    trail.push({ x: px, y: py, life: 0.24 });
    for (let i = trail.length - 1; i >= 0; i--) {
      trail[i].life -= dt;
      trail[i].y += getScrollSpeed() * 0.45 * dt;
      if (trail[i].life <= 0) trail.splice(i, 1);
    }

    if (phase !== 'playing') return;

    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnNext();
    }

    const speed = getScrollSpeed();
    const hitYRange = height * 0.036;

    for (let i = obstacles.length - 1; i >= 0; i--) {
      const ob = obstacles[i];
      ob.y += speed * dt;

      if (!ob.passed && Math.abs(ob.y - py) < hitYRange) {
        const sameLane = Math.abs(visualLane - ob.lane) < 0.42;
        if (ob.kind === 'orb' && sameLane) {
          ob.passed = true;
          combo += 1;
          if (combo > maxCombo) maxCombo = combo;
          const mult = getMultiplier(combo);
          const pts = 70 * mult;
          score += pts;
          arcadeAudio.playCritical();
          particles.burst(getLaneCenterX(ob.lane), ob.y, '#facc15', 16, 'confetti', 240);
          texts.spawn(getLaneCenterX(ob.lane), ob.y - 20, `+${pts}`, '#facc15', 1.12);
          callbacks.onScoreChange(score, combo, mult);
          obstacles.splice(i, 1);
          continue;
        }
        if (ob.kind === 'barrier' && sameLane && !isReplayProtected()) {
          texts.spawn(px, py - 24, isEn() ? 'CRASH!' : 'ÇARPTIN!', '#f43f5e', 1.25);
          endGame(isEn() ? 'Slammed into a laser barrier' : 'Lazer bariyere çarptın');
          return;
        }
      }

      if (!ob.passed && ob.kind === 'barrier' && ob.y > py + hitYRange) {
        ob.passed = true;
        dodged += 1;
        combo += 1;
        if (combo > maxCombo) maxCombo = combo;
        const mult = getMultiplier(combo);
        const isCloseCall = time - lastSwitchAt < 0.24;
        const pts = (isCloseCall ? 55 : 34) * mult;
        score += pts;

        if (isCloseCall) {
          arcadeAudio.playCloseCall();
          shake.trigger(4);
          texts.spawn(
            px,
            py - 32,
            `${isEn() ? 'CLUTCH!' : 'KIL PAYI!'} +${pts}`,
            '#facc15',
            1.08
          );
        } else {
          arcadeAudio.playComboChime(combo, difficulty.tier);
        }
        callbacks.onScoreChange(score, combo, mult);
      }

      if (ob.y > height + 60) {
        obstacles.splice(i, 1);
      }
    }
  }

  function draw(): void {
    const dark = isDarkTheme();
    const { x: sx, y: sy } = shake.getOffset();
    ctx.save();
    ctx.translate(sx, sy);

    drawFeverBackground(ctx, width, height, ACCENT, combo, time, difficulty.tier, difficulty.phaseFlash);

    const lw = getLaneWidth();
    const roadX = width / 2 - lw;
    const roadW = lw * 2;
    const liveAccent = getEscalatedAccent(ACCENT, difficulty.tier, combo);

    // Highway surface
    ctx.fillStyle = dark ? 'rgba(15, 19, 28, 0.85)' : 'rgba(255, 255, 255, 0.78)';
    ctx.fillRect(roadX, 0, roadW, height);

    // Side rails
    ctx.strokeStyle = hexToRgba(liveAccent, dark ? 0.55 : 0.45);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(roadX, 0);
    ctx.lineTo(roadX, height);
    ctx.moveTo(roadX + roadW, 0);
    ctx.lineTo(roadX + roadW, height);
    ctx.stroke();

    // Dashed center divider scrolling
    ctx.save();
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.16)' : 'rgba(24,24,27,0.16)';
    ctx.lineWidth = 2;
    ctx.setLineDash([18, 18]);
    ctx.lineDashOffset = -(time * (phase === 'playing' ? getScrollSpeed() : 160)) % 36;
    ctx.beginPath();
    ctx.moveTo(width / 2, 0);
    ctx.lineTo(width / 2, height);
    ctx.stroke();
    ctx.restore();

    // Obstacles & Bonus Orbs
    for (const ob of obstacles) {
      const ox = getLaneCenterX(ob.lane);
      if (ob.kind === 'barrier') {
        const bw = lw * 0.74;
        const bh = 20;
        ctx.save();
        ctx.shadowColor = '#ef4444';
        ctx.shadowBlur = dark ? 16 : 6;
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.roundRect(ox - bw / 2, ob.y - bh / 2, bw, bh, 7);
        ctx.fill();
        ctx.fillStyle = '#fca5a5';
        ctx.fillRect(ox - bw / 2 + 6, ob.y - 2, bw - 12, 4);
        ctx.restore();
      } else {
        ctx.save();
        ctx.shadowColor = '#facc15';
        ctx.shadowBlur = dark ? 16 : 6;
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(ox, ob.y, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#fef9c3';
        ctx.beginPath();
        ctx.arc(ox - 3, ob.y - 3, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Runner trail
    for (const tr of trail) {
      const a = Math.max(0, tr.life / 0.24);
      ctx.fillStyle = hexToRgba(liveAccent, a * 0.35);
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, 12 * a, 0, Math.PI * 2);
      ctx.fill();
    }

    // Runner ship/orb
    const px = getLaneCenterX(visualLane);
    const py = getPlayerY();
    ctx.save();
    ctx.shadowColor = liveAccent;
    ctx.shadowBlur = dark ? 18 : 8;
    ctx.fillStyle = liveAccent;
    ctx.beginPath();
    ctx.moveTo(px, py - 18);
    ctx.lineTo(px + 14, py + 12);
    ctx.lineTo(px, py + 6);
    ctx.lineTo(px - 14, py + 12);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(px, py - 2, 4.5, 0, Math.PI * 2);
    ctx.fill();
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
        isEn() ? 'TAP TO SWITCH LANES' : 'ŞERİT DEĞİŞTİRMEK İÇİN BAS',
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
      const oldH = height;
      width = w;
      height = h;
      const hRatio = oldH > 0 ? height / oldH : 1;
      for (const ob of obstacles) ob.y *= hRatio;
      ctx = setupHiDPICanvas(canvas, w, h).ctx;
    },
    destroy() {
      gameCancelRaf(rafId);
    },
  };
}
