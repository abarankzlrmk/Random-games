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
import { getCanvasStrings } from '../../i18n/translations';
import { isDarkTheme } from '../../context/ThemeContext';

const ACCENT = '#3b82f6';
const START_ANGLE = Math.PI * 0.90; // lower-left (wide commanding sweep)
const END_ANGLE = Math.PI * 2.10;   // lower-right (216 deg sweep)
const TOTAL_SWEEP = END_ANGLE - START_ANGLE;
const RED_ZONE_START = 0.80; // clear, dangerous overload zone (0.80..1.00)

export function createOverchargeGaugeGame(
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

  let phase: 'ready' | 'playing' | 'gameover' = 'ready';
  let score = 0;
  let combo = 0;
  let maxCombo = 0;
  let hits = 0;
  let stability = 3;
  let diffFactor = 0;
  let overdrive = 0;

  let needlePos = 0.1; // 0..1
  let needleDir = 1;
  let needleSpeed = 0.6; // smooth readable starting sweeps per sec
  let sweetCenter = 0.52;
  let sweetWidth = 0.21;
  let driftDir = 1;
  let hitFlash = 0;

  // Logical core pressure / decay timer so player can't sit idle forever
  let pressure = 0; // 0..1 (reaches 1 -> core overheats & drains 1 stability shield)
  let armedRedWall = false; // only penalize red wall if player actually skipped the sweet spot on this rightward pass
  let redWallGrace = 0;
  let warnTickTimer = 0;

  const normToAngle = (n: number) => START_ANGLE + n * TOTAL_SWEEP;

  const getLayout = () => {
    const isShort = height < 430;
    const isMobile = width < 640;
    const strokeW = isShort ? 26 : isMobile ? 32 : 40;
    const horizPad = isMobile ? 28 : 76;
    const maxRByWidth = (width - horizPad * 2) / 2;
    const maxRByHeight = isShort ? height * 0.44 : height * 0.5;
    const r = Math.max(
      108,
      Math.min(isMobile ? 240 : 295, maxRByWidth, maxRByHeight)
    );
    const cy = isShort ? height * 0.64 : isMobile ? height * 0.59 : height * 0.64;
    const coreR = Math.round(Math.max(32, Math.min(60, r * 0.23)));
    const pressureR = coreR + (isShort ? 7 : 10);
    const pipY = Math.min(height - 34, cy + coreR + (isShort ? 28 : 44));
    return { cx: width / 2, cy, r, strokeW, coreR, pressureR, pipY, isShort, isMobile };
  };

  function relocateSweetSpot(preferAheadOfDir = false): void {
    sweetWidth = Math.max(0.095, 0.21 - Math.pow(diffFactor, 1.15) * 0.088 - overdrive * 0.027);
    let next = sweetCenter;
    for (let i = 0; i < 20; i++) {
      const cand = 0.13 + Math.random() * 0.58; // safely inside [0.13, 0.71]
      const farEnough = Math.abs(cand - sweetCenter) > 0.14 && Math.abs(cand - needlePos) > 0.24;
      const aheadOk = !preferAheadOfDir || (needleDir < 0 ? cand < needlePos : cand > needlePos);
      if (farEnough && aheadOk) {
        next = cand;
        break;
      }
    }
    if (next === sweetCenter) {
      for (let i = 0; i < 16; i++) {
        const cand = 0.13 + Math.random() * 0.58;
        if (Math.abs(cand - needlePos) > 0.22) {
          next = cand;
          break;
        }
      }
    }
    sweetCenter = next;
    driftDir = Math.random() > 0.5 ? 1 : -1;
    armedRedWall = false;
    redWallGrace = 0.35;
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    hits = 0;
    stability = 3;
    diffFactor = 0;
    overdrive = 0;
    needlePos = 0.08;
    needleDir = 1;
    needleSpeed = 0.6;
    sweetCenter = 0.52;
    sweetWidth = 0.21;
    driftDir = 1;
    hitFlash = 0;
    pressure = 0;
    armedRedWall = false;
    redWallGrace = 0;
    warnTickTimer = 0;
    particles.clear();
    texts.clear();
    hitStop.reset();
    difficulty.reset();
    callbacks.onScoreChange(0, 0, 1);
  }

  function endGame(reason: string, explode = false): void {
    if (phase === 'gameover') return;
    phase = 'gameover';
    arcadeAudio.playFail();
    shake.trigger(explode ? 24 : 15);
    const { cx, cy } = getLayout();
    particles.burst(cx, cy, '#ef4444', explode ? 38 : 24, 'shard', explode ? 380 : 260);
    particles.burst(cx, cy, '#f97316', 24, 'spark', 290);
    particles.burst(cx, cy, '#facc15', 1, 'ring', 150);
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat: getCanvasStrings().gaugeStat(hits),
    });
  }

  function drainShield(label: string, failReason: string, tipX: number, tipY: number): boolean {
    combo = 0;
    stability -= 1;
    shake.trigger(12);
    arcadeAudio.playMetalClink();
    particles.burst(tipX, tipY, '#f97316', 18, 'spark', 240);
    const { cx, cy, r } = getLayout();
    texts.spawn(cx, cy - r * 0.56, label, '#fb923c', 1.15);

    if (stability <= 0) {
      if (isReplayProtected()) {
        stability = 1;
        callbacks.onScoreChange(score, combo, getMultiplier(combo));
        return false;
      }
      endGame(failReason, true);
      return true;
    }
    callbacks.onScoreChange(score, combo, getMultiplier(combo));
    return false;
  }

  function triggerAction(): void {
    if (phase === 'gameover') return;
    arcadeAudio.unlock();

    if (phase === 'ready') {
      phase = 'playing';
      callbacks.onStarted?.();
      return;
    }

    const { cx, cy, r } = getLayout();
    const ang = normToAngle(needlePos);
    const tipX = cx + Math.cos(ang) * r;
    const tipY = cy + Math.sin(ang) * r;

    // 1. Red Overload Zone: instant core explosion!
    if (needlePos >= RED_ZONE_START) {
      if (isReplayProtected()) {
        pressure = 0;
        armedRedWall = false;
        needleDir = -1;
        relocateSweetSpot(true);
        callbacks.onScoreChange(score, combo, getMultiplier(combo));
        return;
      }
      texts.spawn(cx, cy - r * 0.65, getCanvasStrings().redBlast, '#ef4444', 1.32);
      endGame(getCanvasStrings().redBlastReason, true);
      return;
    }

    const dist = Math.abs(needlePos - sweetCenter);
    const halfSweet = sweetWidth / 2;
    const coreHalf = halfSweet * 0.36;

    // 2. Sweet Spot Core
    if (dist <= coreHalf) {
      hits += 1;
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      hitStop.trigger(0.04);
      shake.trigger(7.5);
      hitFlash = 1;
      pressure = 0; // vent core pressure completely!
      armedRedWall = false;
      // Bounce safely away from the red wall on every sweet-spot hit!
      needleDir = needlePos > 0.3 ? -1 : 1;
      const mult = getMultiplier(combo);
      const pts = 95 * mult;
      score += pts;
      arcadeAudio.playCritical();
      arcadeAudio.playComboChime(combo, difficulty.tier);
      particles.burst(tipX, tipY, '#facc15', 22, 'spark', 300);
      particles.burst(cx, cy, '#38bdf8', 1, 'ring', r * 0.85);
      texts.spawn(cx, cy - r * 0.58, `${getCanvasStrings().perfect} +${pts}`, '#facc15', 1.24);
      relocateSweetSpot(true);
    } else if (dist <= halfSweet) {
      // 3. Outer Sweet Spot
      hits += 1;
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      shake.trigger(3.5);
      hitFlash = 0.7;
      pressure = 0; // vent core pressure completely!
      armedRedWall = false;
      // Bounce safely away from the red wall on every sweet-spot hit!
      needleDir = needlePos > 0.3 ? -1 : 1;
      const mult = getMultiplier(combo);
      const pts = 58 * mult;
      score += pts;
      arcadeAudio.playComboChime(combo, difficulty.tier);
      particles.burst(tipX, tipY, '#34d399', 14, 'spark', 210);
      texts.spawn(cx, cy - r * 0.55, `${getCanvasStrings().good} +${pts}`, '#34d399', 1.04);
      relocateSweetSpot(true);
    } else {
      // 4. Safe / Weak Zone: resets streak, drains 1 shield, vents half pressure
      pressure = Math.max(0, pressure * 0.45);
      armedRedWall = false;
      const dead = drainShield(
        getCanvasStrings().streakLost,
        getCanvasStrings().shieldsLostReason,
        tipX,
        tipY
      );
      if (dead) return;
      relocateSweetSpot(false);
    }

    callbacks.onScoreChange(score, combo, getMultiplier(combo));
  }

  function update(dt: number): void {
    time += dt;
    shake.update(dt);
    particles.update(dt);
    texts.update(dt);
    hitFlash = Math.max(0, hitFlash - dt * 4.5);
    redWallGrace = Math.max(0, redWallGrace - dt);

    const diffState = difficulty.update(dt, hits, phase === 'playing', score);
    diffFactor = diffState.factor;
    overdrive = diffState.overdrive;
    if (diffState.leveledUp) {
      arcadeAudio.playPhaseUp(diffState.tier);
      particles.burst(
        width / 2,
        height * 0.62,
        getEscalatedAccent(ACCENT, diffState.tier, combo),
        1,
        'ring',
        150
      );
    }

    if (phase === 'gameover') return;
    if (hitStop.consume(dt)) return;

    // Smooth, trackable needle speed scaling: 0.58 -> 1.42 (Tier 4) -> 1.85 (master overdrive)
    needleSpeed = Math.min(1.85, 0.58 + Math.pow(diffFactor, 1.15) * 0.84 + overdrive * 0.43);
    needlePos += needleDir * needleSpeed * dt;

    // Only arm red-wall penalty once the needle actually sweeps rightward PAST the sweet spot
    if (phase === 'playing' && needleDir > 0 && needlePos > sweetCenter + sweetWidth / 2 + 0.03) {
      armedRedWall = true;
    }

    // Gentle sweet-spot drift starts at tier 2 and builds smoothly in late game
    if (phase === 'playing' && difficulty.tier >= 2) {
      const driftSpeed = 0.045 + (difficulty.tier - 2) * 0.032 + overdrive * 0.042;
      sweetCenter += driftDir * driftSpeed * dt;
      const minC = 0.12 + sweetWidth / 2;
      const maxC = RED_ZONE_START - 0.04 - sweetWidth / 2;
      if (sweetCenter > maxC) {
        sweetCenter = maxC;
        driftDir = -1;
      } else if (sweetCenter < minC) {
        sweetCenter = minC;
        driftDir = 1;
      }
    }

    // Core Pressure buildup during active play (steady escalation into overdrive)
    if (phase === 'playing') {
      const pressureRate = 0.13 + Math.pow(diffFactor, 1.15) * 0.22 + overdrive * 0.1;
      pressure = Math.min(1, pressure + pressureRate * dt);

      if (pressure >= 0.72) {
        warnTickTimer -= dt;
        if (warnTickTimer <= 0) {
          arcadeAudio.playWarningTick((pressure - 0.72) / 0.28);
          warnTickTimer = Math.max(0.16, 0.36 - (pressure - 0.72) * 0.6);
        }
      }

      if (pressure >= 1) {
        const { cx, cy } = getLayout();
        pressure = 0.25;
        const dead = drainShield(
          getCanvasStrings().overheat,
          getCanvasStrings().overheatReason,
          cx,
          cy
        );
        if (dead) return;
      }
    }

    // Red limit wall slam penalty (ONLY if player skipped the sweet spot on this rightward pass)
    if (needlePos >= 1) {
      needlePos = 1;
      needleDir = -1;
      if (phase === 'playing' && armedRedWall && redWallGrace <= 0) {
        armedRedWall = false;
        redWallGrace = 0.55;
        pressure = Math.min(0.95, pressure + 0.25);
        const { cx, cy, r } = getLayout();
        const ang = normToAngle(1);
        const tipX = cx + Math.cos(ang) * r;
        const tipY = cy + Math.sin(ang) * r;
        const dead = drainShield(
          getCanvasStrings().overpressure,
          getCanvasStrings().redWallReason,
          tipX,
          tipY
        );
        if (dead) return;
      }
      armedRedWall = false;
    } else if (needlePos <= 0) {
      needlePos = 0;
      needleDir = 1;
      armedRedWall = false;
    }
  }

  function render(): void {
    const { cx, cy, r, strokeW, coreR, pressureR, pipY, isShort } = getLayout();
    const offset = shake.getOffset();
    const dark = isDarkTheme();
    const liveAccent = getEscalatedAccent(ACCENT, difficulty.tier, combo);

    ctx.save();
    drawFeverBackground(
      ctx,
      width,
      height,
      ACCENT,
      combo,
      time,
      difficulty.tier,
      difficulty.phaseFlash
    );
    ctx.translate(offset.x, offset.y);

    // Base Safe/Weak arc track
    ctx.strokeStyle = dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(24, 24, 27, 0.13)';
    ctx.lineWidth = strokeW;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, r, START_ANGLE, END_ANGLE);
    ctx.stroke();

    // Red Overload danger zone (0.80 -> 1.00)
    ctx.save();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = strokeW;
    ctx.lineCap = 'butt';
    ctx.shadowColor = '#ef4444';
    ctx.shadowBlur = needlePos >= RED_ZONE_START ? 26 : 16;
    ctx.beginPath();
    ctx.arc(cx, cy, r, normToAngle(RED_ZONE_START), END_ANGLE);
    ctx.stroke();
    ctx.restore();

    // Sweet spot zone (emerald target)
    const swStart = normToAngle(Math.max(0, sweetCenter - sweetWidth / 2));
    const swEnd = normToAngle(Math.min(RED_ZONE_START, sweetCenter + sweetWidth / 2));
    ctx.save();
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = strokeW + 2;
    ctx.lineCap = 'butt';
    ctx.shadowColor = '#10b981';
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(cx, cy, r, swStart, swEnd);
    ctx.stroke();

    // Golden critical core inside sweet spot
    const cStart = normToAngle(sweetCenter - (sweetWidth * 0.36) / 2);
    const cEnd = normToAngle(sweetCenter + (sweetWidth * 0.36) / 2);
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = strokeW + 4;
    ctx.shadowColor = '#facc15';
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.arc(cx, cy, r, cStart, cEnd);
    ctx.stroke();
    ctx.restore();

    // Tick marks along outer rim
    ctx.strokeStyle = dark ? 'rgba(248, 250, 252, 0.25)' : 'rgba(24, 24, 27, 0.22)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 20; i++) {
      const a = normToAngle(i / 20);
      const inner = r + strokeW * 0.62;
      const outer = r + strokeW * 0.62 + (i % 5 === 0 ? 12 : 6);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
      ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
      ctx.stroke();
    }

    // Center core reactor + live Pressure Decay Ring
    const coreGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, coreR + 6);
    coreGrad.addColorStop(
      0,
      hitFlash > 0.2
        ? '#fef08a'
        : pressure > 0.75
          ? '#ef4444'
          : hexToRgba(liveAccent, 0.9)
    );
    coreGrad.addColorStop(1, dark ? '#0d0f14' : '#18181b');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    // Pressure ring background track
    ctx.strokeStyle = dark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(24, 24, 27, 0.15)';
    ctx.lineWidth = isShort ? 5 : 6;
    ctx.beginPath();
    ctx.arc(cx, cy, pressureR, 0, Math.PI * 2);
    ctx.stroke();

    // Active pressure fill ring
    if (pressure > 0.01) {
      const pColor = pressure > 0.75 ? '#ef4444' : pressure > 0.48 ? '#f59e0b' : '#38bdf8';
      ctx.save();
      ctx.strokeStyle = pColor;
      ctx.lineWidth = isShort ? 5 : 6;
      ctx.lineCap = 'round';
      ctx.shadowColor = pColor;
      ctx.shadowBlur = pressure > 0.75 ? 16 : 8;
      ctx.beginPath();
      ctx.arc(cx, cy, pressureR, -Math.PI / 2, -Math.PI / 2 + pressure * Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Pressure % text inside core
    ctx.save();
    ctx.font = `800 ${isShort ? 11 : 13}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pressure > 0.75 ? '#fecaca' : '#f8fafc';
    ctx.fillText(`${Math.round(pressure * 100)}%`, cx, cy + (isShort ? 16 : 24));
    ctx.restore();

    // Stability shield pips under core
    for (let i = 0; i < 3; i++) {
      const px = cx + (i - 1) * (isShort ? 26 : 32);
      const active = i < stability;
      ctx.fillStyle = active
        ? '#0ea5e9'
        : dark
          ? 'rgba(255, 255, 255, 0.16)'
          : 'rgba(24, 24, 27, 0.16)';
      ctx.shadowColor = active ? '#38bdf8' : 'transparent';
      ctx.shadowBlur = active ? 10 : 0;
      ctx.beginPath();
      ctx.roundRect(px - (isShort ? 9 : 11), pipY - 4.5, isShort ? 18 : 22, 9, 999);
      ctx.fill();
    }
    ctx.shadowBlur = 0;

    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = dark ? 'rgba(212, 212, 216, 0.78)' : 'rgba(82, 82, 91, 0.88)';
    ctx.fillText(getCanvasStrings().pressureShieldLabel, cx, pipY + 18);

    // Needle (scaled cleanly with gauge strokeW)
    const ang = normToAngle(needlePos);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    ctx.fillStyle = needlePos >= RED_ZONE_START ? '#ef4444' : dark ? '#fafafa' : '#18181b';
    ctx.shadowColor = needlePos >= RED_ZONE_START ? '#ef4444' : dark ? '#38bdf8' : 'rgba(24,24,27,0.3)';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(r + strokeW * 0.45, -2.5);
    ctx.lineTo(r + strokeW * 0.45, 2.5);
    ctx.lineTo(0, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Center cap
    ctx.fillStyle = dark ? '#fafafa' : '#18181b';
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(10, Math.round(coreR * 0.24)), 0, Math.PI * 2);
    ctx.fill();

    // Danger label (clamped cleanly so it never clips on narrow phones or wide desktop)
    ctx.save();
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.fillStyle = dark ? '#f87171' : '#dc2626';
    ctx.textAlign = 'center';
    const dAng = normToAngle(0.92);
    const labelDist = r + strokeW * 0.68 + (isShort ? 12 : 20);
    const labelX = Math.min(width - 42, Math.max(42, cx + Math.cos(dAng) * labelDist));
    const labelY = Math.min(height - (isShort ? 26 : 42), cy + Math.sin(dAng) * labelDist + 20);
    ctx.fillText(getCanvasStrings().dangerLabel, labelX, labelY);
    ctx.restore();

    particles.draw(ctx);
    texts.draw(ctx);

    drawTierHud(
      ctx,
      width,
      height,
      difficulty.tier,
      ACCENT,
      difficulty.bannerText,
      difficulty.getBannerAlpha()
    );

    if (phase === 'ready') {
      drawStartPrompt(ctx, width, height, ACCENT, getCanvasStrings().gaugeHint, time);
    }

    ctx.restore();
  }

  let paused = false;

  function loop(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    if (!paused) {
      update(dt);
    }
    if (!isGameFastForwarding()) render();
    rafId = gameRaf(loop);
  }

  reset();
  rafId = gameRaf(loop);

  return {
    triggerAction: () => {
      if (!paused) triggerAction();
    },
    restart: reset,
    setPaused: (p: boolean) => {
      paused = p;
      lastTime = gameNow();
    },
    resize(w: number, h: number) {
      width = w;
      height = h;
      ctx = setupHiDPICanvas(canvas, width, height).ctx;
    },
    destroy() {
      gameCancelRaf(rafId);
    },
  };
}
