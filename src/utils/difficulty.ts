import { getCurrentLang, TRANSLATIONS } from '../i18n/translations';
import { getActiveChaosModifiers } from './chaos';
import { arcadeAudio } from './audio';

export const PHASE_THRESHOLDS = [
  { progress: 10, score: 1200, elapsed: 18 },
  { progress: 22, score: 3800, elapsed: 38 },
  { progress: 36, score: 8000, elapsed: 62 },
  { progress: 52, score: 14000, elapsed: 90 },
] as const;

/**
 * Smooth, steady 0..1 difficulty escalation over ~90-100s of active play.
 * Progress and survival time lead the ramp so high combo multipliers
 * don't cause sudden, unfair speed spikes early in a run.
 */
export function getDifficultyFactor(
  progress: number,
  timeElapsed: number,
  score = 0
): number {
  const progPart = Math.min(1, progress / 55);
  const timePart = Math.min(1, timeElapsed / 95);
  const scorePart = Math.min(1, score / 16000);

  const combined = progPart * 0.5 + timePart * 0.35 + scorePart * 0.15;
  return Math.min(1, Math.max(0, Math.pow(combined, 1.12)));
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
 * Smooth asymptotic post-Tier-4 overdrive escalation (0 -> ~0.95) for long,
 * high-score runs. Keeps ramping gradually past 90s without ever jumping
 * into physically impossible speeds.
 */
export function getOverdriveFactor(
  progress: number,
  timeElapsed: number,
  score = 0
): number {
  const progOver = Math.max(0, (progress - 45) / 85);
  const timeOver = Math.max(0, (timeElapsed - 80) / 130);
  const scoreOver = Math.max(0, (score - 14000) / 35000);
  const raw = progOver * 0.5 + timeOver * 0.35 + scoreOver * 0.15;
  return raw <= 0 ? 0 : 1 - Math.exp(-raw * 1.35);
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

    const chaos = getActiveChaosModifiers();
    if (isPlaying) {
      this.elapsed += dt;
    }

    const effectiveElapsed = chaos.turboStart ? this.elapsed + 36 : this.elapsed;
    const effectiveProgress = chaos.turboStart ? progress + 18 : progress;

    let nextTier = chaos.turboStart ? 2 : 0;
    for (let i = 0; i < PHASE_THRESHOLDS.length; i++) {
      const th = PHASE_THRESHOLDS[i];
      if (effectiveProgress >= th.progress || score >= th.score || effectiveElapsed >= th.elapsed) {
        nextTier = Math.max(nextTier, i + 1);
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

    if (isPlaying && this.tier >= 2) {
      arcadeAudio.pulseHeartbeat(this.tier);
    }

    return {
      factor: getDifficultyFactor(effectiveProgress, effectiveElapsed, score),
      overdrive: getOverdriveFactor(effectiveProgress, effectiveElapsed, score),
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
