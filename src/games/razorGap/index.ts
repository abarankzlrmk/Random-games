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

type GateSpeedKind = 'slow' | 'normal' | 'fast';

interface Gate {
  x: number;
  phase: number;
  speed: number;
  speedKind: GateSpeedKind;
  gapMin: number;
  gapMax: number;
  offsetAmp: number;
  offsetSpeed: number;
  offsetPhase: number;
  passed: boolean;
}

const ACCENT = '#06b6d4';

export function createRazorGapGame(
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
  let gatesCleared = 0;
  let diffFactor = 0;
  let overdrive = 0;

  let orbX = width * 0.2;
  let orbTrail: { x: number; y: number; color: string; alpha: number }[] = [];
  let dashTimer = 0;
  let dashCooldown = 0;
  let scrollSpeed = 220;
  let lastGatePhase = 0;
  let lastSpeedKind: GateSpeedKind = 'normal';
  let gates: Gate[] = [];
  let speedLines: { x: number; y: number; len: number; speed: number }[] = [];

  const getCenterY = () => (height < 420 ? height * 0.49 : height * 0.54);
  const getOrbX = () => width * 0.2;
  const getAheadSpan = () => Math.max(200, width - getOrbX());
  const getGateWidth = () => (width < 520 ? 18 : 24);
  const getOrbVisualRadius = () => (width < 520 ? 11 : 13);
  const getOrbHitRadius = () => (width < 520 ? 8.5 : 10); // Proportionally forgiving hitbox
  const getBaseGateSpacing = () => {
    // Purely span-proportional spacing (~3 upcoming gates ahead) so Mobile & PC share bit-identical gate arrival ticks
    return getAheadSpan() * (0.315 - diffFactor * 0.055);
  };
  const getMinReachableSpacing = () => getAheadSpan() * 0.195;
  const getGateIntervalSec = () => Math.max(0.45, 1.05 - diffFactor * 0.45 - overdrive * 0.15);

  // Isolated visual-only PRNG for decorative background speed lines so they NEVER disturb the shared gameplay seed
  let visSeed = 0x51f15e5d;
  const visRandom = (): number => {
    let x = visSeed | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    visSeed = x;
    return (x >>> 0) / 4294967296;
  };

  function pickSpeedKind(): GateSpeedKind {
    const r = Math.random();
    // Early warm-up: mostly normal & occasional slow/fast so player reads the cue easily
    if (gatesCleared < 5 && score < 500) {
      if (r < 0.22) return 'slow';
      if (r < 0.40) return 'fast';
      return 'normal';
    }
    // Mid run: balanced lively mix
    if (gatesCleared < 14 && score < 1800) {
      if (lastSpeedKind === 'fast' && r < 0.45) return 'slow'; // snappy -> bait rhythm
      if (r < 0.28) return 'slow';
      if (r < 0.62) return 'fast';
      return 'normal';
    }
    // High score: strong unpredictable rhythm with frequent fast -> slow bait transitions
    if (lastSpeedKind === 'fast' && r < 0.55) return 'slow';
    if (lastSpeedKind === 'slow' && r < 0.52) return 'fast';
    if (r < 0.34) return 'slow';
    if (r < 0.72) return 'fast';
    return 'normal';
  }

  function pickDistinctPhase(preferred?: number): number {
    if (preferred !== undefined) {
      lastGatePhase = preferred;
      return preferred;
    }
    let next = Math.random() * Math.PI * 2;
    for (let i = 0; i < 10; i++) {
      const cand = Math.random() * Math.PI * 2;
      let diff = Math.abs((cand - lastGatePhase) % (Math.PI * 2));
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff >= 1.1) {
        next = cand;
        break;
      }
    }
    lastGatePhase = next;
    return next;
  }

  function pickVariableSpacing(base: number): number {
    const minSafe = getMinReachableSpacing();
    const roll = Math.random();
    let mult = 1;
    // Early: readable medium + occasional breather
    if (gatesCleared < 5 && score < 500) {
      if (roll < 0.22) mult = 1.28 + Math.random() * 0.16; // breather
      else if (roll < 0.40) mult = 0.84 + Math.random() * 0.12; // mild tighten
      else mult = 0.96 + Math.random() * 0.22; // medium
    } else if (gatesCleared < 14 && score < 1800) {
      // Mid: tight cluster / medium / wide breather
      if (roll < 0.30) mult = 0.68 + Math.random() * 0.13;
      else if (roll < 0.52) mult = 1.28 + Math.random() * 0.24;
      else mult = 0.92 + Math.random() * 0.24;
    } else {
      // High score: brisk tight clusters punctuated by deceptive wide breathers
      if (roll < 0.42) mult = 0.64 + Math.random() * 0.13;
      else if (roll < 0.64) mult = 1.26 + Math.random() * 0.32;
      else mult = 0.86 + Math.random() * 0.24;
    }
    return Math.max(minSafe, base * mult);
  }

  function initSpeedLines(): void {
    speedLines = Array.from({ length: 22 }, () => ({
      x: visRandom() * width,
      y: visRandom() * height,
      len: 30 + visRandom() * 68,
      speed: 360 + visRandom() * 480,
    }));
  }

  function currentGapSize(g: Gate): number {
    const wave = 0.5 + 0.5 * Math.sin(g.phase);
    const shaped = Math.pow(wave, 0.85);
    return g.gapMin + (g.gapMax - g.gapMin) * shaped;
  }

  function currentGapOffset(g: Gate): number {
    if (g.offsetAmp <= 0) return 0;
    return Math.sin(g.offsetPhase) * g.offsetAmp;
  }

  function makeGate(
    atX: number,
    phaseVal: number,
    isPairMember = false,
    forcedSpeedKind?: GateSpeedKind
  ): Gate {
    // Proportional passable floor so Mobile & PC share exact gap-to-orb ratio
    const hitD = getOrbHitRadius() * 2;
    const minPassableGap = hitD * 2.35;
    const maxGap = Math.max(minPassableGap, hitD * (5.3 - diffFactor * 2.15 - overdrive * 0.65));
    const speedKind = forcedSpeedKind ?? pickSpeedKind();
    lastSpeedKind = speedKind;

    const baseJawSpeed = 2.4 + diffFactor * 2.45 + overdrive * 1.05;
    const speedMult = speedKind === 'slow' ? 0.64 : speedKind === 'fast' ? 1.38 : 1.0;

    // Readable vertical drift starts mid-game and stays strictly proportional to hitD across all screens
    const oscAmp =
      !isPairMember && difficulty.tier >= 1
        ? Math.min(hitD * (speedKind === 'fast' ? 0.72 : 1.05), (maxGap - hitD * 1.75) * 0.36)
        : 0;

    return {
      x: atX,
      phase: phaseVal,
      speed: baseJawSpeed * speedMult + (Math.random() - 0.5) * 0.18,
      speedKind,
      gapMin: hitD * 0.32,
      gapMax: maxGap,
      offsetAmp: Math.max(0, oscAmp),
      offsetSpeed: (1.85 + diffFactor * 1.2) * (speedKind === 'slow' ? 0.78 : 1.0),
      offsetPhase: Math.random() * Math.PI * 2,
      passed: false,
    };
  }

  function spawnNextGates(lastX: number): void {
    const baseSpacing = getBaseGateSpacing();
    const minSafe = getMinReachableSpacing();
    const firstSpacing = pickVariableSpacing(baseSpacing);
    const firstX = Math.max(getOrbX() + getAheadSpan() * 1.08, lastX + firstSpacing);

    // Mid/high score: tight two-gate rhythm clusters (including fast -> slow bait pairs!)
    const clusterChance =
      gatesCleared < 5 ? 0 : difficulty.tier >= 3 ? 0.44 : difficulty.tier >= 2 ? 0.34 : 0.2;

    if (Math.random() < clusterChance) {
      const p0 = pickDistinctPhase();
      const clusterGap = Math.max(minSafe, baseSpacing * (0.68 + Math.random() * 0.14));
      const useBaitPair = Math.random() < 0.55;
      const g1 = makeGate(firstX, p0, true, useBaitPair ? 'fast' : undefined);
      const p1 = pickDistinctPhase(useBaitPair ? p0 + Math.PI * 0.85 : p0 + Math.PI * 0.48);
      const g2 = makeGate(firstX + clusterGap, p1, true, useBaitPair ? 'slow' : g1.speedKind);
      gates.push(g1, g2);
    } else {
      gates.push(makeGate(firstX, pickDistinctPhase(), false));
    }
  }

  function reset(): void {
    phase = 'ready';
    score = 0;
    combo = 0;
    maxCombo = 0;
    gatesCleared = 0;
    diffFactor = 0;
    overdrive = 0;
    lastGatePhase = Math.random() * Math.PI * 2;
    lastSpeedKind = 'normal';
    orbX = getOrbX();
    orbTrail = [];
    dashTimer = 0;
    dashCooldown = 0;
    scrollSpeed = getBaseGateSpacing() / getGateIntervalSec();
    gates = [];
    particles.clear();
    texts.clear();
    hitStop.reset();
    difficulty.reset();
    initSpeedLines();

    const base = getBaseGateSpacing();
    let gx = orbX + base * 1.15;
    // Seed 4 varied gates right from the start so non-uniform rhythm & speed cues are immediately visible
    const seedKinds: GateSpeedKind[] = ['normal', 'slow', 'fast', 'normal'];
    for (let i = 0; i < 4; i++) {
      gates.push(makeGate(gx, pickDistinctPhase(), false, seedKinds[i]));
      gx += i === 0 ? base * 1.05 : i === 1 ? base * 0.78 : base * 1.24;
    }
    callbacks.onScoreChange(0, 0, 1);
  }

  function endGame(reason: string): void {
    if (phase === 'gameover') return;
    phase = 'gameover';
    arcadeAudio.playFail();
    shake.trigger(18);
    particles.burst(orbX, getCenterY(), '#ef4444', 28, 'shard', 300);
    particles.burst(orbX, getCenterY(), '#f97316', 18, 'spark', 220);
    callbacks.onGameOver({
      score,
      maxCombo,
      reason,
      extraStat: getCanvasStrings().gapStat(gatesCleared),
    });
  }

  function triggerAction(): void {
    if (phase === 'gameover') return;
    arcadeAudio.unlock();

    if (phase === 'ready') {
      phase = 'playing';
      callbacks.onStarted?.();
      return;
    }

    if (dashCooldown > 0) return;

    dashTimer = 0.16;
    dashCooldown = Math.max(0.16, 0.21 - diffFactor * 0.035 - overdrive * 0.015);
    arcadeAudio.playShot(difficulty.tier);
    particles.burst(orbX - 10, getCenterY(), getEscalatedAccent(ACCENT, difficulty.tier, combo), 10, 'spark', 170);
  }

  function evaluateGatePass(g: Gate): void {
    g.passed = true;
    const gap = currentGapSize(g);
    const offsetY = currentGapOffset(g);
    const cy = getCenterY();

    const topJawY = cy + offsetY - gap / 2;
    const botJawY = cy + offsetY + gap / 2;
    const topClearance = cy - topJawY;
    const botClearance = botJawY - cy;
    const minClearance = Math.min(topClearance, botClearance);

    const orbHitR = getOrbHitRadius();
    const hitR = dashTimer > 0 ? orbHitR * 0.9 : orbHitR;

    if (minClearance < hitR && !isReplayProtected()) {
      texts.spawn(g.x, cy - 64, getCanvasStrings().crushed, '#ef4444', 1.3);
      endGame(getCanvasStrings().crushedReason);
      return;
    }

    gatesCleared += 1;
    const isCloseCall = minClearance <= hitR * 2.0;
    const isCenterPeak = gap >= g.gapMax * 0.88 && Math.abs(offsetY) < hitR;

    if (isCloseCall) {
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      hitStop.trigger(0.042);
      shake.trigger(9.5);
      const mult = getMultiplier(combo);
      const pts = 105 * mult;
      score += pts;
      arcadeAudio.playCloseCall();
      arcadeAudio.playComboChime(combo, difficulty.tier);
      // Sparks from both jaw rims!
      particles.burst(g.x, topJawY + 4, '#facc15', 14, 'spark', 280);
      particles.burst(g.x, botJawY - 4, '#facc15', 14, 'spark', 280);
      particles.burst(g.x, cy, '#f97316', 10, 'shard', 220);
      particles.burst(g.x, cy, '#facc15', 1, 'ring', 76);
      texts.spawn(g.x, cy - 72, `${getCanvasStrings().closeCall} +${pts}`, '#facc15', 1.25);
    } else if (isCenterPeak) {
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      shake.trigger(5);
      const mult = getMultiplier(combo);
      const pts = 80 * mult;
      score += pts;
      arcadeAudio.playComboChime(combo, difficulty.tier);
      particles.burst(g.x, cy, '#22d3ee', 18, 'spark', 240);
      particles.burst(g.x, cy, '#facc15', 1, 'ring', 60);
      texts.spawn(g.x, cy - 68, `${getCanvasStrings().perfect} +${pts}`, '#34d399', 1.1);
    } else {
      combo += 1;
      maxCombo = Math.max(maxCombo, combo);
      const mult = getMultiplier(combo);
      const pts = 50 * mult;
      score += pts;
      arcadeAudio.playComboChime(Math.max(1, combo - 1), difficulty.tier);
      particles.burst(g.x, cy, ACCENT, 12, 'spark', 180);
      texts.spawn(g.x, cy - 62, `${getCanvasStrings().good} +${pts}`, '#7dd3fc', 0.96);
    }

    callbacks.onScoreChange(score, combo, getMultiplier(combo));
  }

  function update(dt: number): void {
    time += dt;
    shake.update(dt);
    particles.update(dt);
    texts.update(dt);

    const diffState = difficulty.update(dt, gatesCleared, phase === 'playing', score);
    diffFactor = diffState.factor;
    overdrive = diffState.overdrive;
    if (diffState.leveledUp) {
      arcadeAudio.playPhaseUp(diffState.tier);
      particles.burst(orbX, getCenterY(), getEscalatedAccent(ACCENT, diffState.tier, combo), 1, 'ring', 120);
    }

    // Speed lines accelerate with difficulty & dash
    const lineFactor = (dashTimer > 0 ? 2.5 : 1) * (1 + diffFactor * 0.85);
    for (const l of speedLines) {
      l.x -= l.speed * lineFactor * dt;
      if (l.x + l.len < 0) {
        l.x = width + visRandom() * 80;
        l.y = visRandom() * height;
      }
    }

    for (const g of gates) {
      g.phase += g.speed * dt;
      if (g.offsetAmp > 0) {
        g.offsetPhase += g.offsetSpeed * dt;
      }
    }

    if (phase !== 'playing') return;
    if (hitStop.consume(dt)) return;

    dashTimer = Math.max(0, dashTimer - dt);
    dashCooldown = Math.max(0, dashCooldown - dt);

    const targetScroll = getBaseGateSpacing() / getGateIntervalSec();
    scrollSpeed += (targetScroll - scrollSpeed) * Math.min(1, dt * 5.2);
    const effectiveSpeed = dashTimer > 0 ? scrollSpeed * 3.1 : scrollSpeed;

    orbX = getOrbX() + (dashTimer > 0 ? getAheadSpan() * 0.024 : 0);
    orbTrail.push({
      x: orbX,
      y: getCenterY(),
      color: dashTimer > 0 ? '#facc15' : getEscalatedAccent(ACCENT, difficulty.tier, combo),
      alpha: 0.85,
    });
    for (let i = orbTrail.length - 1; i >= 0; i--) {
      orbTrail[i].x -= effectiveSpeed * dt * 0.9;
      orbTrail[i].alpha -= dt * 4.2;
      if (orbTrail[i].alpha <= 0) orbTrail.splice(i, 1);
    }

    for (const g of gates) {
      const prevX = g.x;
      g.x -= effectiveSpeed * dt;

      if (!g.passed && prevX >= orbX && g.x <= orbX) {
        evaluateGatePass(g);
        if (phase !== 'playing') return;
      }
    }

    const despawnX = getOrbX() - getAheadSpan() * 0.36;
    gates = gates.filter((g) => g.x > despawnX);
    while (gates.length < 4) {
      const lastX =
        gates.length > 0 ? gates[gates.length - 1].x : getOrbX() + getAheadSpan() * 0.65;
      spawnNextGates(lastX);
    }
  }

  function render(): void {
    const cy = getCenterY();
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

    // Speed lines
    ctx.strokeStyle = hexToRgba(liveAccent, 0.14 + diffFactor * 0.1);
    ctx.lineWidth = 1.5;
    for (const l of speedLines) {
      ctx.beginPath();
      ctx.moveTo(l.x, l.y);
      ctx.lineTo(l.x + l.len, l.y);
      ctx.stroke();
    }

    // Center laser track
    ctx.strokeStyle = hexToRgba(liveAccent, 0.28);
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 10]);
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(width, cy);
    ctx.stroke();
    ctx.setLineDash([]);

    // Next gate visual cue: highlight passable opening
    const nextGate = gates.find((g) => !g.passed);
    if (nextGate) {
      const dist = nextGate.x - orbX;
      const gap = currentGapSize(nextGate);
      const offY = currentGapOffset(nextGate);
      const topJaw = cy + offY - gap / 2;
      const botJaw = cy + offY + gap / 2;
      const clear = Math.min(cy - topJaw, botJaw - cy) >= getOrbHitRadius();
      if (dist > 0 && dist < 240 && clear) {
        ctx.save();
        ctx.fillStyle = 'rgba(16, 185, 129, 0.12)';
        ctx.beginPath();
        ctx.roundRect(nextGate.x - 16, topJaw, 32, gap, 8);
        ctx.fill();
        ctx.restore();
      }
    }

    // Draw gates
    for (const g of gates) {
      const gap = currentGapSize(g);
      const offY = currentGapOffset(g);
      const topJawY = Math.max(0, cy + offY - gap / 2);
      const botJawY = cy + offY + gap / 2;
      const isDanger = Math.min(cy - topJawY, botJawY - cy) < getOrbHitRadius();
      // Distinct readable rim color cue for gate speed archetype (slow = sky blue, normal = accent, fast = warm amber)
      const speedAccent =
        g.speedKind === 'fast'
          ? '#f59e0b'
          : g.speedKind === 'slow'
            ? '#60a5fa'
            : liveAccent;
      const jawColor = g.passed ? '#34d399' : isDanger ? '#f43f5e' : speedAccent;
      const gateW = getGateWidth();

      const topGrad = ctx.createLinearGradient(g.x - gateW / 2, 0, g.x + gateW / 2, 0);
      if (dark) {
        topGrad.addColorStop(0, '#0f141e');
        topGrad.addColorStop(0.5, '#1e2636');
        topGrad.addColorStop(1, '#0f141e');
      } else {
        topGrad.addColorStop(0, '#d4d4d8');
        topGrad.addColorStop(0.5, '#e4e4e7');
        topGrad.addColorStop(1, '#d4d4d8');
      }

      // Upper jaw
      ctx.fillStyle = topGrad;
      ctx.fillRect(g.x - gateW / 2, 0, gateW, topJawY);
      ctx.strokeStyle = hexToRgba(jawColor, 0.85);
      ctx.lineWidth = 2;
      ctx.strokeRect(g.x - gateW / 2, 0, gateW, topJawY);

      ctx.fillStyle = jawColor;
      ctx.shadowColor = jawColor;
      ctx.shadowBlur = 14;
      ctx.fillRect(g.x - gateW / 2 - 3, topJawY - 6, gateW + 6, 6);
      ctx.shadowBlur = 0;

      // Lower jaw
      const botH = Math.max(0, height - botJawY);
      ctx.fillStyle = topGrad;
      ctx.fillRect(g.x - gateW / 2, botJawY, gateW, botH);
      ctx.strokeStyle = hexToRgba(jawColor, 0.85);
      ctx.lineWidth = 2;
      ctx.strokeRect(g.x - gateW / 2, botJawY, gateW, botH);

      ctx.fillStyle = jawColor;
      ctx.shadowColor = jawColor;
      ctx.shadowBlur = g.speedKind === 'fast' && !g.passed ? 18 : 14;
      ctx.fillRect(g.x - gateW / 2 - 3, botJawY, gateW + 6, 6);
      ctx.shadowBlur = 0;

      // Subtle motion-speed chevron cue on unpassed gates so skilled players read fast vs slow ahead of time
      if (!g.passed && g.speedKind !== 'normal') {
        ctx.save();
        ctx.strokeStyle = hexToRgba(speedAccent, 0.85);
        ctx.lineWidth = 1.6;
        const chevCount = g.speedKind === 'fast' ? 2 : 1;
        const pulseOff = Math.sin(time * (g.speedKind === 'fast' ? 12 : 4)) * 2;
        for (let c = 0; c < chevCount; c++) {
          const yTop = Math.max(8, topJawY - 14 - c * 7 + pulseOff);
          ctx.beginPath();
          ctx.moveTo(g.x - 4, yTop + 3);
          ctx.lineTo(g.x, yTop - 1);
          ctx.lineTo(g.x + 4, yTop + 3);
          ctx.stroke();

          const yBot = Math.min(height - 8, botJawY + 14 + c * 7 - pulseOff);
          ctx.beginPath();
          ctx.moveTo(g.x - 4, yBot - 3);
          ctx.lineTo(g.x, yBot + 1);
          ctx.lineTo(g.x + 4, yBot - 3);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // Orb trail
    for (const tr of orbTrail) {
      ctx.save();
      ctx.globalAlpha = tr.alpha * 0.55;
      ctx.fillStyle = tr.color;
      ctx.beginPath();
      ctx.arc(tr.x, tr.y, getOrbVisualRadius() * tr.alpha * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Player orb
    if (phase !== 'gameover') {
      ctx.save();
      ctx.translate(orbX, cy);
      if (dashTimer > 0) {
        ctx.scale(1.45, 0.72);
      }
      ctx.shadowColor = dashTimer > 0 ? '#facc15' : liveAccent;
      ctx.shadowBlur = dashTimer > 0 ? 28 : 18;
      const orbVisR = getOrbVisualRadius();
      const orbGrad = ctx.createRadialGradient(-3, -3, 2, 0, 0, orbVisR);
      orbGrad.addColorStop(0, '#f8fafc');
      orbGrad.addColorStop(0.5, dashTimer > 0 ? '#facc15' : '#22d3ee');
      orbGrad.addColorStop(1, dashTimer > 0 ? '#f97316' : '#0284c7');
      ctx.fillStyle = orbGrad;
      ctx.beginPath();
      ctx.arc(0, 0, orbVisR, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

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
      drawStartPrompt(ctx, width, height, ACCENT, getCanvasStrings().gapHint, time);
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
      const oldBaseOrbX = getOrbX();
      const oldSpan = getAheadSpan();
      const oldHitD = getOrbHitRadius() * 2;
      width = w;
      height = h;
      const newBaseOrbX = getOrbX();
      const newSpan = getAheadSpan();
      const newHitD = getOrbHitRadius() * 2;
      const spanRatio = oldSpan > 0 ? newSpan / oldSpan : 1;
      const hitRatio = oldHitD > 0 ? newHitD / oldHitD : 1;
      orbX = newBaseOrbX + (dashTimer > 0 ? newSpan * 0.024 : 0);
      scrollSpeed *= spanRatio;
      for (const g of gates) {
        g.x = newBaseOrbX + (g.x - oldBaseOrbX) * spanRatio;
        g.gapMin *= hitRatio;
        g.gapMax *= hitRatio;
        g.offsetAmp *= hitRatio;
      }
      for (const tr of orbTrail) {
        tr.x = newBaseOrbX + (tr.x - oldBaseOrbX) * spanRatio;
      }
      ctx = setupHiDPICanvas(canvas, width, height).ctx;
    },
    destroy() {
      gameCancelRaf(rafId);
    },
  };
}
