import { GAMES } from '../games/gamesRegistry';
import type { GameDefinition, GameId } from '../types/arcade';
import { createSeededRng } from './prng';

const DAILY_STORAGE_KEY = 'reflexa_daily_v1';
const DAILY_GAUNTLET_STORAGE_KEY = 'reflexa_daily_gauntlet_v1';

export interface DailyChallengeInfo {
  dateKey: string; // YYYY-MM-DD (UTC)
  seed: string;
  game: GameDefinition;
  targets: { bronze: number; silver: number; gold: number };
}

export interface DailyGauntletInfo {
  dateKey: string;
  seed: string;
  stages: GameDefinition[];
}

export interface DailyLocalRecord {
  dateKey: string;
  gameId: GameId;
  bestScore: number;
  attempts: number;
}

export interface GauntletStageStat {
  gameId: GameId;
  score: number;
  maxCombo: number;
  durationMs: number;
}

export interface DailyGauntletLocalRecord {
  dateKey: string;
  bestScore: number;
  attempts: number;
  stages: GauntletStageStat[];
}

export function getTodayUtcDateKey(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getUtcDayIndex(date = new Date()): number {
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86400000);
}

/**
 * Deterministic daily rotation ensuring consecutive days always feature a different game.
 */
export function getTodayDailyChallenge(date = new Date()): DailyChallengeInfo {
  const dateKey = getTodayUtcDateKey(date);
  const seed = `reflexa-daily-${dateKey}`;
  const dayIndex = getUtcDayIndex(date);
  const cycleIndex = Math.floor(dayIndex / GAMES.length);
  const posInCycle = ((dayIndex % GAMES.length) + GAMES.length) % GAMES.length;

  // Deterministic Fisher-Yates shuffle per cycle
  const order = GAMES.map((_, idx) => idx);
  const rng = createSeededRng(`reflexa-daily-cycle-${cycleIndex}`);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const game = GAMES[order[posInCycle]];

  return {
    dateKey,
    seed,
    game,
    targets: {
      bronze: 1000,
      silver: 2500,
      gold: 4500,
    },
  };
}

/**
 * Deterministic daily 4-game Reflex Gauntlet lineup (same 4 games for everyone today,
 * rotating every UTC day!).
 */
export function getTodayDailyGauntlet(date = new Date()): DailyGauntletInfo {
  const dateKey = getTodayUtcDateKey(date);
  const seed = `reflexa-gauntlet-${dateKey}`;
  const rng = createSeededRng(seed);
  const pool = [...GAMES];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return {
    dateKey,
    seed,
    stages: pool.slice(0, 4),
  };
}

export function getMsUntilNextUtcMidnight(): number {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(0, next - now.getTime());
}

export function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function getDailyLocalRecord(dateKey = getTodayUtcDateKey()): DailyLocalRecord | null {
  try {
    const raw = localStorage.getItem(DAILY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DailyLocalRecord;
    if (parsed.dateKey !== dateKey) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function recordDailyChallengeRun(gameId: GameId, score: number): DailyLocalRecord {
  const dateKey = getTodayUtcDateKey();
  const prev = getDailyLocalRecord(dateKey);
  const next: DailyLocalRecord = {
    dateKey,
    gameId,
    bestScore: Math.max(prev?.bestScore ?? 0, Math.max(0, Math.floor(score))),
    attempts: (prev?.attempts ?? 0) + 1,
  };
  try {
    localStorage.setItem(DAILY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function getDailyGauntletLocalRecord(
  dateKey = getTodayUtcDateKey()
): DailyGauntletLocalRecord | null {
  try {
    const raw = localStorage.getItem(DAILY_GAUNTLET_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DailyGauntletLocalRecord;
    if (parsed.dateKey !== dateKey) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function recordDailyGauntletLocalRun(
  totalScore: number,
  stages: GauntletStageStat[]
): DailyGauntletLocalRecord {
  const dateKey = getTodayUtcDateKey();
  const prev = getDailyGauntletLocalRecord(dateKey);
  const isBest = totalScore >= (prev?.bestScore ?? 0);
  const next: DailyGauntletLocalRecord = {
    dateKey,
    bestScore: Math.max(prev?.bestScore ?? 0, Math.max(0, Math.floor(totalScore))),
    attempts: (prev?.attempts ?? 0) + 1,
    stages: isBest ? stages : prev?.stages ?? stages,
  };
  try {
    localStorage.setItem(DAILY_GAUNTLET_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}
