import { GAMES } from '../games/gamesRegistry';
import type { GameDefinition, GameId } from '../types/arcade';
import { hashStringToSeed } from './prng';

const DAILY_STORAGE_KEY = 'reflexa_daily_v1';

export interface DailyChallengeInfo {
  dateKey: string; // YYYY-MM-DD (UTC)
  seed: string;
  game: GameDefinition;
  targets: { bronze: number; silver: number; gold: number };
}

export interface DailyLocalRecord {
  dateKey: string;
  gameId: GameId;
  bestScore: number;
  attempts: number;
}

export function getTodayUtcDateKey(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayDailyChallenge(): DailyChallengeInfo {
  const dateKey = getTodayUtcDateKey();
  const seed = `reflexa-daily-${dateKey}`;
  const hash = hashStringToSeed(seed);
  const game = GAMES[hash % GAMES.length];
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
