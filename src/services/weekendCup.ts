import { supabase } from '../lib/supabase';
import { GAMES } from '../games/gamesRegistry';
import type { GameDefinition, GameId } from '../types/arcade';
import { createSeededRng } from '../utils/prng';
import { getCurrentUtcWeekStartMs } from './playerStats';

const LOCAL_CUP_KEY = 'reflexa_weekend_cup_v1';

export interface WeekendCupInfo {
  cupKey: string;
  seed: string;
  games: GameDefinition[];
  isWeekendLive: boolean;
}

export interface WeekendCupEntry {
  userId: string;
  nickname: string;
  bestScore: number;
  attemptsUsed: number;
  bestAt: number;
}

export function getCurrentWeekendCup(): WeekendCupInfo {
  const weekStart = new Date(getCurrentUtcWeekStartMs());
  const y = weekStart.getUTCFullYear();
  const m = String(weekStart.getUTCMonth() + 1).padStart(2, '0');
  const d = String(weekStart.getUTCDate()).padStart(2, '0');
  const cupKey = `cup-${y}-${m}-${d}`;
  const seed = `reflexa-${cupKey}-5games`;
  const rng = createSeededRng(seed);
  const pool = [...GAMES];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const day = new Date().getUTCDay(); // 5=Fri, 6=Sat, 0=Sun
  const isWeekendLive = day === 5 || day === 6 || day === 0;
  return {
    cupKey,
    seed,
    games: pool.slice(0, 5),
    isWeekendLive,
  };
}

export function getLocalCupAttempts(cupKey: string): { used: number; bestScore: number } {
  try {
    const raw = localStorage.getItem(LOCAL_CUP_KEY);
    if (!raw) return { used: 0, bestScore: 0 };
    const map = JSON.parse(raw) as Record<string, { used: number; bestScore: number }>;
    return map[cupKey] ?? { used: 0, bestScore: 0 };
  } catch {
    return { used: 0, bestScore: 0 };
  }
}

function saveLocalCupAttempt(cupKey: string, score: number): { used: number; bestScore: number } {
  try {
    const raw = localStorage.getItem(LOCAL_CUP_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, { used: number; bestScore: number }>) : {};
    const prev = map[cupKey] ?? { used: 0, bestScore: 0 };
    const next = {
      used: Math.min(3, prev.used + 1),
      bestScore: Math.max(prev.bestScore, Math.floor(score)),
    };
    map[cupKey] = next;
    localStorage.setItem(LOCAL_CUP_KEY, JSON.stringify(map));
    return next;
  } catch {
    return { used: 1, bestScore: Math.floor(score) };
  }
}

export async function submitWeekendCupRun(
  cupKey: string,
  userId: string | null | undefined,
  nickname: string,
  totalScore: number,
  stages: Array<{ gameId: GameId; score: number }>
): Promise<{ ok: boolean; attemptsUsed: number; remaining: number; error?: string }> {
  const local = saveLocalCupAttempt(cupKey, totalScore);
  if (!supabase || !userId) {
    return { ok: true, attemptsUsed: local.used, remaining: Math.max(0, 3 - local.used) };
  }
  try {
    const { data, error } = await supabase.rpc('submit_weekend_cup_run', {
      p_cup_key: cupKey,
      p_nickname: nickname,
      p_total_score: Math.max(0, Math.floor(totalScore)),
      p_stages_json: stages,
    });
    if (!error && data && typeof data === 'object') {
      const d = data as { ok?: boolean; attemptsUsed?: number; remaining?: number; error?: string };
      if (d.ok && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('reflexa-global-rank-dirty'));
      }
      return {
        ok: Boolean(d.ok),
        attemptsUsed: Number(d.attemptsUsed) || local.used,
        remaining: typeof d.remaining === 'number' ? d.remaining : Math.max(0, 3 - local.used),
        error: d.error,
      };
    }
  } catch {
    // fallback to local
  }
  return { ok: true, attemptsUsed: local.used, remaining: Math.max(0, 3 - local.used) };
}

export async function fetchWeekendCupLeaderboard(
  cupKey: string,
  limit = 25
): Promise<WeekendCupEntry[]> {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('get_weekend_cup_leaderboard', {
      p_cup_key: cupKey,
      p_limit: limit,
    });
    if (!error && Array.isArray(data)) {
      return (
        data as Array<{
          user_id: string;
          nickname: string;
          best_score: number;
          attempts_used: number;
          best_at: string;
        }>
      ).map((r) => ({
        userId: r.user_id,
        nickname: r.nickname,
        bestScore: Number(r.best_score) || 0,
        attemptsUsed: Number(r.attempts_used) || 1,
        bestAt: Date.parse(r.best_at) || Date.now(),
      }));
    }
  } catch {
    // ignore before migration
  }
  return [];
}
