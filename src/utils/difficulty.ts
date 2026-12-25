import { getCurrentLang, TRANSLATIONS } from '../i18n/translations';

export const PHASE_THRESHOLDS = [
  { progress: 6, score: 600, elapsed: 10 },
  { progress: 13, score: 1800, elapsed: 22 },
  { progress: 22, score: 3800, elapsed: 38 },
  { progress: 34, score: 6500, elapsed: 56 },
] as const;

/**
 * Returns a lively 0..1 difficulty escalation factor combining player progress,
 * score, and survival time — with crisp step bumps at milestone thresholds.
 */
export function getDifficultyFactor(
  progress: number,
  timeElapsed: number,
  score = 0
): number {
  const progPart = Math.min(1, progress / 36);
  const scorePart = Math.min(1, score / 7500);
  const timePart = Math.min(1, timeElapsed / 60);

  const peak = Math.max(progPart, scorePart, timePart * 0.85);
  const avg = (progPart + scorePart + timePart) / 3;
  const base = Math.pow(peak * 0.76 + avg * 0.24, 0.88);

  let bumps = 0;
  for (const t of PHASE_THRESHOLDS) {
    if (progress >= t.progress || score >= t.score || timeElapsed >= t.elapsed) {
      bumps += 0.05;
    }
  }

  return Math.min(1, Math.max(0, base + bumps));
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function blendHexColor(hexA: string, hexB: string, t: number): string {
  const clamped = Math.max(0, Math.min(1, t));
  const [r1, g1, b1] = parseHex(hexA);
  const [r2, g2, b2] = parseHex(hexB);
  const r = Math.round(r1 + (r2 - r1) * clamped);
  const g = Math.round(g1 + (g2 - g1) * clamped);
  const b = Math.round(b1 + (b2 - b1) * clamped);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/**
 * Shifts the ambient accent color subtly toward warm amber at Tier 3
 * and electric crimson at Tier 4 / high combo fever.
 */
export function getEscalatedAccent(baseHex: string, tier: number, combo: number): string {
  if (tier >= 4 || combo >= 12) {
    return blendHexColor(baseHex, '#f43f5e', Math.min(0.68, tier >= 4 ? 0.58 : 0.4));
  }
  if (tier >= 3 || combo >= 8) {
    return blendHexColor(baseHex, '#f59e0b', 0.42);
  }
  if (tier >= 2) {
    return blendHexColor(baseHex, '#facc15', 0.16);
  }
  return baseHex;
}

/**
 * Returns continuous post-Tier-4 overdrive escalation (0 up to Tier 4,
 * then smoothly rises 0..2.0 with score, progress, and survival time)
 * so high-score runs keep getting genuinely harder instead of plateauing.
 */
export function getOverdriveFactor(
  progress: number,
  timeElapsed: number,
  score = 0
): number {
  const progOver = Math.max(0, (progress - 30) / 40);
  const scoreOver = Math.max(0, (score - 5500) / 9000);
  const timeOver = Math.max(0, (timeElapsed - 50) / 70);
  const raw = Math.max(progOver, scoreOver, timeOver * 0.85);
  return Math.min(2.0, Math.pow(raw, 0.88));
}

export interface DifficultyUpdateResult {
  factor: number;
  overdrive: number;
  tier: number;
  leveledUp: boolean;
  label: string | null;
}

export class DifficultyTracker {
  public elapsed = 0;
  public tier = 0;
  public phaseFlash = 0;
  public bannerText = '';
  public bannerTimer = 0;

  public reset(): void {
    this.elapsed = 0;
    this.tier = 0;
    this.phaseFlash = 0;
    this.bannerText = '';
    this.bannerTimer = 0;
  }

  public update(
    dt: number,
    progress: number,
    isPlaying: boolean,
    score = 0
  ): DifficultyUpdateResult {
    this.phaseFlash = Math.max(0, this.phaseFlash - dt * 1.85);
    this.bannerTimer = Math.max(0, this.bannerTimer - dt);

    if (isPlaying) {
      this.elapsed += dt;
    }

    let nextTier = 0;
    for (let i = 0; i < PHASE_THRESHOLDS.length; i++) {
      const th = PHASE_THRESHOLDS[i];
      if (progress >= th.progress || score >= th.score || this.elapsed >= th.elapsed) {
        nextTier = i + 1;
      }
    }

    let leveledUp = false;
    let label: string | null = null;
    if (isPlaying && nextTier > this.tier) {
      this.tier = nextTier;
      this.phaseFlash = 1;
      const labels = TRANSLATIONS[getCurrentLang()].phaseLabels;
      this.bannerText = labels[Math.min(nextTier, labels.length - 1)];
      this.bannerTimer = 1.45;
      leveledUp = true;
      label = this.bannerText;
    }

    return {
      factor: getDifficultyFactor(progress, this.elapsed, score),
      overdrive: getOverdriveFactor(progress, this.elapsed, score),
      tier: this.tier,
      leveledUp,
      label,
    };
  }

  public getBannerAlpha(): number {
    if (this.bannerTimer <= 0) return 0;
    if (this.bannerTimer > 1.2) {
      return (1.45 - this.bannerTimer) / 0.25;
    }
    return Math.min(1, this.bannerTimer / 0.45);
  }
}
