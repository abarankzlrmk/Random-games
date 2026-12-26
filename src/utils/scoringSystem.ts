import type { GameId } from '../types/arcade';

export interface GameScoreCalibration {
  parScore: number; // Score that yields 500 / 1,000 Mastery GP
  maxSanityCap: number;
  minDailyThreshold: number;
}

/**
 * Calibrated per-game score profiles.
 * Because games differ in pace, lives/shields, and survival ceiling, each game maps
 * its raw score onto a unified 0..1,000 Mastery GP scale via a concave diminishing-returns
 * curve: GP = round(1000 * score / (score + parScore)).
 *
 * This guarantees:
 *  - Every game contributes equally (max 1,000 GP each across 17 games = 17,000 GP max).
 *  - A legacy or outlier 100,000 score in one game can NEVER hijack the global board.
 *  - Improving weaker games always yields higher GP than grinding an already-maxed game.
 */
export const GAME_SCORE_PROFILES: Record<GameId, GameScoreCalibration> = {
  'signal-snap': { parScore: 5500, maxSanityCap: 90000, minDailyThreshold: 1200 },
  'perfect-stack': { parScore: 5500, maxSanityCap: 100000, minDailyThreshold: 1200 },
  'color-clash': { parScore: 6000, maxSanityCap: 100000, minDailyThreshold: 1350 },
  'power-leap': { parScore: 6000, maxSanityCap: 100000, minDailyThreshold: 1350 },
  'echo-grid': { parScore: 6000, maxSanityCap: 100000, minDailyThreshold: 1350 },
  'split-mind': { parScore: 6000, maxSanityCap: 120000, minDailyThreshold: 1350 },
  'bottle-streak': { parScore: 6500, maxSanityCap: 120000, minDailyThreshold: 1500 },
  'razor-gap': { parScore: 6500, maxSanityCap: 120000, minDailyThreshold: 1500 },
  'blade-orbit': { parScore: 6500, maxSanityCap: 120000, minDailyThreshold: 1500 },
  'pulse-lock': { parScore: 6500, maxSanityCap: 120000, minDailyThreshold: 1500 },
  'overcharge-gauge': { parScore: 7000, maxSanityCap: 120000, minDailyThreshold: 1600 },
  'twin-lane': { parScore: 7000, maxSanityCap: 130000, minDailyThreshold: 1600 },
  'reverse-reflex': { parScore: 7000, maxSanityCap: 130000, minDailyThreshold: 1600 },
  'quick-split': { parScore: 7500, maxSanityCap: 140000, minDailyThreshold: 1700 },
  'memory-flash': { parScore: 7500, maxSanityCap: 140000, minDailyThreshold: 1700 },
  'aim-trainer': { parScore: 8000, maxSanityCap: 150000, minDailyThreshold: 1800 },
  'number-rush': { parScore: 8500, maxSanityCap: 150000, minDailyThreshold: 1900 },
};

export const MAX_MASTERY_GP_PER_GAME = 1000;

export const MODE_GP_REWARDS = {
  /** Live standing on any of the 17 individual game boards */
  gameStanding: {
    rank1: 250,
    rank2: 175,
    rank3: 125,
    top5: 75,
    top10: 40,
  },
  /** Daily Challenge (1 seeded game / day) */
  dailyChallenge: {
    rank1: 300,
    rank2: 200,
    rank3: 130,
    top5: 80,
    top10: 45,
    participation: 25,
  },
  /** Daily Marathon / Gauntlet (4 games / day) */
  dailyGauntlet: {
    rank1: 400,
    rank2: 270,
    rank3: 180,
    top5: 110,
    top10: 60,
    participation: 35,
    minScore: 1500,
  },
  /** Weekly Cup (5 games, max 3 tries / week) */
  weeklyCup: {
    rank1: 850,
    rank2: 600,
    rank3: 420,
    top5: 260,
    top10: 150,
    participation: 80,
    minScore: 2000,
  },
  /** Hourly Score Rush (daily capped at 300 GP/day, requires >=2 players for podium) */
  hourlyRush: {
    rank1: 110,
    rank2: 70,
    rank3: 45,
    top5: 25,
    soloCredit: 15,
    dailyCap: 300,
  },
  /** Hourly King of the Hill (daily capped at 300 GP/day, requires >=2 players for podium) */
  hourlyKoth: {
    rank1: 120,
    rank2: 75,
    rank3: 50,
    top5: 25,
    soloCredit: 15,
    dailyCap: 300,
  },
  /** Weekly League #1 Champion Trophy */
  weeklyChampion: 600,
} as const;

export interface GlobalPointsBreakdown {
  totalGp: number;
  masteryGp: number;
  standingGp: number;
  dailyGp: number;
  gauntletGp: number;
  cupGp: number;
  arenaGp: number;
  weeklyChampGp: number;
  top3Crowns: number;
}

export function getGameParScore(gameId: GameId): number {
  return GAME_SCORE_PROFILES[gameId]?.parScore ?? 6500;
}

export function getGameMinDailyScore(gameId: GameId): number {
  return GAME_SCORE_PROFILES[gameId]?.minDailyThreshold ?? 1500;
}

/**
 * Concave, anti-inflation Mastery GP converter (0..1,000 GP per game).
 */
export function computeGameMasteryGp(gameId: GameId, rawScore: number): number {
  const s = Math.max(0, Math.floor(Number(rawScore) || 0));
  if (s <= 0) return 0;
  const par = getGameParScore(gameId);
  return Math.min(MAX_MASTERY_GP_PER_GAME, Math.round((MAX_MASTERY_GP_PER_GAME * s) / (s + par)));
}

export function computeTotalMasteryGp(
  scoresByGame: Partial<Record<GameId, number>>,
  gameIds: GameId[]
): number {
  let total = 0;
  for (const id of gameIds) {
    const sc = scoresByGame[id] ?? 0;
    if (sc > 0) {
      total += computeGameMasteryGp(id, sc);
    }
  }
  return total;
}

export type PerformanceGrade = 'S+' | 'S' | 'A' | 'B' | 'C' | 'D';

export interface PerformanceGradeInfo {
  grade: PerformanceGrade;
  gp: number;
  badgeClass: string;
}

export function getGamePerformanceGrade(gameId: GameId, rawScore: number): PerformanceGradeInfo {
  const gp = computeGameMasteryGp(gameId, rawScore);
  if (gp >= 750) {
    return {
      grade: 'S+',
      gp,
      badgeClass:
        'border-amber-400/60 bg-amber-500/18 text-amber-800 dark:text-amber-300',
    };
  }
  if (gp >= 600) {
    return {
      grade: 'S',
      gp,
      badgeClass:
        'border-violet-500/50 bg-violet-500/15 text-violet-800 dark:text-violet-300',
    };
  }
  if (gp >= 450) {
    return {
      grade: 'A',
      gp,
      badgeClass:
        'border-emerald-500/50 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
    };
  }
  if (gp >= 300) {
    return {
      grade: 'B',
      gp,
      badgeClass: 'border-sky-500/45 bg-sky-500/12 text-sky-800 dark:text-sky-300',
    };
  }
  if (gp >= 150) {
    return {
      grade: 'C',
      gp,
      badgeClass: 'border-zinc-400/50 bg-zinc-500/12 text-zinc-700 dark:text-zinc-300',
    };
  }
  return {
    grade: 'D',
    gp,
    badgeClass: 'border-zinc-300/60 bg-zinc-200/60 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-400',
  };
}

/**
 * Participant scaling prevents empty-lobby / empty-day farming.
 */
export function getParticipantScale(participants: number, kind: 'event' | 'arena' | 'game'): number {
  if (kind === 'game') {
    return participants >= 2 ? 1 : 0.5;
  }
  if (kind === 'arena') {
    if (participants >= 3) return 1;
    if (participants === 2) return 0.6;
    return 0; // Solo hourly arena never gives podium bonus (only flat soloCredit)
  }
  if (participants >= 3) return 1;
  if (participants === 2) return 0.7;
  return 0.4;
}

export function getStandingBonusGp(rank: number, participants: number): number {
  const r = MODE_GP_REWARDS.gameStanding;
  let base = 0;
  if (rank === 1) base = r.rank1;
  else if (rank === 2) base = r.rank2;
  else if (rank === 3) base = r.rank3;
  else if (rank <= 5) base = r.top5;
  else if (rank <= 10) base = r.top10;
  if (base === 0) return 0;
  return Math.round(base * getParticipantScale(participants, 'game'));
}

export function getDailyChallengeGp(rank: number, participants: number): number {
  const r = MODE_GP_REWARDS.dailyChallenge;
  const scale = getParticipantScale(participants, 'event');
  let base: number = r.participation;
  if (rank === 1) base = r.rank1;
  else if (rank === 2) base = r.rank2;
  else if (rank === 3) base = r.rank3;
  else if (rank <= 5) base = r.top5;
  else if (rank <= 10) base = r.top10;
  return Math.round(base * scale);
}

export function getDailyGauntletGp(rank: number, participants: number): number {
  const r = MODE_GP_REWARDS.dailyGauntlet;
  const scale = getParticipantScale(participants, 'event');
  let base: number = r.participation;
  if (rank === 1) base = r.rank1;
  else if (rank === 2) base = r.rank2;
  else if (rank === 3) base = r.rank3;
  else if (rank <= 5) base = r.top5;
  else if (rank <= 10) base = r.top10;
  return Math.round(base * scale);
}

export function getWeeklyCupGp(rank: number, participants: number): number {
  const r = MODE_GP_REWARDS.weeklyCup;
  const scale = getParticipantScale(participants, 'event');
  let base: number = r.participation;
  if (rank === 1) base = r.rank1;
  else if (rank === 2) base = r.rank2;
  else if (rank === 3) base = r.rank3;
  else if (rank <= 5) base = r.top5;
  else if (rank <= 10) base = r.top10;
  return Math.round(base * scale);
}

export function getLiveArenaSlotGp(
  mode: 'rush' | 'koth',
  rank: number,
  participants: number
): number {
  const cfg = mode === 'koth' ? MODE_GP_REWARDS.hourlyKoth : MODE_GP_REWARDS.hourlyRush;
  if (participants <= 1) {
    return rank === 1 ? cfg.soloCredit : 0;
  }
  const scale = getParticipantScale(participants, 'arena');
  let base = 0;
  if (rank === 1) base = cfg.rank1;
  else if (rank === 2) base = cfg.rank2;
  else if (rank === 3) base = cfg.rank3;
  else if (rank <= 5) base = cfg.top5;
  return Math.round(base * scale);
}

export interface GpOpportunity {
  gameId: GameId;
  currentScore: number;
  currentGp: number;
  targetScore: number;
  projectedGain: number;
}

/**
 * Recommends the 3 games where one solid run yields the highest immediate Global GP increase.
 */
export function getQuickestGpOpportunities(
  scoresByGame: Partial<Record<GameId, number>>,
  gameIds: GameId[],
  limit = 3
): GpOpportunity[] {
  const list: GpOpportunity[] = [];
  for (const gameId of gameIds) {
    const currentScore = Math.max(0, Math.floor(scoresByGame[gameId] ?? 0));
    const currentGp = computeGameMasteryGp(gameId, currentScore);
    if (currentGp >= 850) continue;
    const par = getGameParScore(gameId);
    const targetScore = Math.max(Math.round(par * 0.85), Math.round(currentScore * 1.45));
    const targetGp = computeGameMasteryGp(gameId, targetScore);
    const projectedGain = Math.max(0, targetGp - currentGp);
    if (projectedGain >= 25) {
      list.push({
        gameId,
        currentScore,
        currentGp,
        targetScore,
        projectedGain,
      });
    }
  }
  list.sort((a, b) => b.projectedGain - a.projectedGain || a.currentGp - b.currentGp);
  return list.slice(0, limit);
}

export interface GlobalRankStyle {
  pillClass: string;
  textClass: string;
  barColor: string;
  isTop3: boolean;
}

export function getGlobalRankStyle(rank: number | null | undefined): GlobalRankStyle {
  if (!rank || rank <= 0) {
    return {
      pillClass:
        'bg-zinc-200/70 border-zinc-400/50 text-zinc-700 dark:bg-zinc-800/80 dark:border-zinc-700 dark:text-zinc-300',
      textClass: 'text-zinc-600 dark:text-zinc-400',
      barColor: '#71717a',
      isTop3: false,
    };
  }
  if (rank === 1) {
    return {
      pillClass:
        'bg-amber-500/18 border-amber-500/55 text-amber-800 dark:bg-amber-400/18 dark:border-amber-300/55 dark:text-amber-200',
      textClass: 'text-amber-700 dark:text-amber-300',
      barColor: '#eab308',
      isTop3: true,
    };
  }
  if (rank === 2) {
    return {
      pillClass:
        'bg-slate-200/90 border-slate-400/60 text-slate-800 dark:bg-slate-400/18 dark:border-slate-300/45 dark:text-slate-200',
      textClass: 'text-slate-700 dark:text-slate-300',
      barColor: '#94a3b8',
      isTop3: true,
    };
  }
  if (rank === 3) {
    return {
      pillClass:
        'bg-orange-500/16 border-orange-500/50 text-orange-800 dark:bg-orange-400/16 dark:border-orange-400/45 dark:text-orange-200',
      textClass: 'text-orange-700 dark:text-orange-300',
      barColor: '#f97316',
      isTop3: true,
    };
  }
  if (rank <= 10) {
    return {
      pillClass:
        'bg-emerald-500/14 border-emerald-500/40 text-emerald-800 dark:bg-emerald-500/15 dark:border-emerald-400/40 dark:text-emerald-300',
      textClass: 'text-emerald-700 dark:text-emerald-400',
      barColor: '#10b981',
      isTop3: false,
    };
  }
  if (rank <= 50) {
    return {
      pillClass:
        'bg-sky-500/12 border-sky-500/35 text-sky-800 dark:bg-sky-500/14 dark:border-sky-400/35 dark:text-sky-300',
      textClass: 'text-sky-700 dark:text-sky-400',
      barColor: '#0ea5e9',
      isTop3: false,
    };
  }
  return {
    pillClass:
      'bg-zinc-200/70 border-zinc-400/50 text-zinc-700 dark:bg-zinc-800/80 dark:border-zinc-700 dark:text-zinc-300',
    textClass: 'text-zinc-600 dark:text-zinc-400',
    barColor: '#6366f1',
    isTop3: false,
  };
}
