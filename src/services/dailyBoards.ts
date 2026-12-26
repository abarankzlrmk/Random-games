import { supabase } from '../lib/supabase';
import type { GameId, ScoreEntry } from '../types/arcade';
import {
  getDailyGauntletLocalRecord,
  getDailyLocalRecord,
  getTodayUtcDateKey,
  recordDailyGauntletLocalRun,
  type GauntletStageStat,
} from '../utils/dailyChallenge';
import type { LeaderboardSource } from './leaderboard';

export interface DailyGauntletEntry {
  id: string;
  userId?: string | null;
  nickname: string;
  totalScore: number;
  stages: GauntletStageStat[];
  timestamp: number;
}

const missingRpc = new Set<string>();

function isMissingError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? '';
  const msg = (err.message ?? '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    code === '42883' ||
    code === '42P01' ||
    msg.includes('could not find') ||
    msg.includes('does not exist')
  );
}

/**
 * Fetches the dedicated Daily Challenge leaderboard (strictly mode='daily' AND daily_date=today).
 * Completely separate from the all-time leaderboard for the same game!
 */
export async function fetchDailyChallengeLeaderboard(
  gameId: GameId,
  dateKey = getTodayUtcDateKey(),
  limit = 20
): Promise<{ entries: ScoreEntry[]; source: LeaderboardSource }> {
  const localRec = getDailyLocalRecord(dateKey);
  const localEntries: ScoreEntry[] =
    localRec && localRec.gameId === gameId && localRec.bestScore > 0
      ? [
          {
            id: `local-daily-${dateKey}`,
            nickname: 'Sen (Yerel)',
            score: localRec.bestScore,
            maxCombo: 0,
            timestamp: Date.now(),
            isSeeded: false,
          },
        ]
      : [];

  if (!supabase) {
    return { entries: localEntries, source: 'local' };
  }

  // Try dedicated RPC first
  if (!missingRpc.has('get_daily_challenge_leaderboard')) {
    try {
      const { data, error } = await supabase.rpc('get_daily_challenge_leaderboard', {
        p_game_id: gameId,
        p_daily_date: dateKey,
        p_limit: limit,
      });
      if (!error && Array.isArray(data)) {
        const mapped: ScoreEntry[] = (
          data as Array<{
            id: string;
            user_id: string | null;
            nickname: string;
            score: number;
            max_combo: number;
            created_at: string;
          }>
        ).map((r) => ({
          id: `daily-${r.id}`,
          userId: r.user_id,
          nickname: r.nickname,
          score: Number(r.score) || 0,
          maxCombo: Number(r.max_combo) || 0,
          timestamp: Date.parse(r.created_at) || Date.now(),
          isSeeded: false,
        }));
        return { entries: mapped, source: 'online' };
      }
      if (isMissingError(error)) {
        missingRpc.add('get_daily_challenge_leaderboard');
      }
    } catch {
      // fall through to direct table query
    }
  }

  // Direct query fallback (works right away even before running the new SQL RPC!)
  try {
    const { data, error } = await supabase
      .from('scores')
      .select('id, user_id, nickname, score, max_combo, created_at')
      .eq('game_id', gameId)
      .eq('mode', 'daily')
      .eq('daily_date', dateKey)
      .order('score', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(limit * 3);

    if (error) {
      return { entries: localEntries, source: 'local' };
    }

    const rawRows = (data ?? []) as Array<{
      id: string | number;
      user_id: string | null;
      nickname: string;
      score: number;
      max_combo: number | null;
      created_at: string;
    }>;
    const authedNicks = new Set(
      rawRows.filter((r) => Boolean(r.user_id)).map((r) => r.nickname.trim().toLowerCase())
    );
    const seen = new Set<string>();
    const deduped: ScoreEntry[] = [];
    for (const r of rawRows) {
      const nickKey = r.nickname.trim().toLowerCase();
      if (!r.user_id && authedNicks.has(nickKey)) continue;
      const key = r.user_id ? `uid:${r.user_id}` : `nick:${nickKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push({
        id: `daily-${r.id}`,
        userId: r.user_id,
        nickname: r.nickname,
        score: Number(r.score) || 0,
        maxCombo: Number(r.max_combo) || 0,
        timestamp: Date.parse(r.created_at) || Date.now(),
        isSeeded: false,
      });
      if (deduped.length >= limit) break;
    }

    return { entries: deduped, source: 'online' };
  } catch {
    return { entries: localEntries, source: 'local' };
  }
}

export async function submitDailyGauntletRun(
  userId: string | null | undefined,
  nickname: string,
  totalScore: number,
  stages: GauntletStageStat[],
  dateKey = getTodayUtcDateKey()
): Promise<{ synced: boolean; rank: number | null; needsSql?: boolean }> {
  const cleanScore = Math.max(0, Math.floor(totalScore));
  if (cleanScore > 0) {
    recordDailyGauntletLocalRun(cleanScore, stages);
  }
  if (!supabase || !userId || cleanScore <= 0) {
    return { synced: false, rank: null };
  }

  const cleanNick = nickname.trim().slice(0, 14) || 'Player';

  if (!missingRpc.has('submit_gauntlet_score')) {
    try {
      const { data, error } = await supabase.rpc('submit_gauntlet_score', {
        p_daily_date: dateKey,
        p_nickname: cleanNick,
        p_total_score: cleanScore,
        p_stages_json: stages,
      });
      if (!error && Array.isArray(data) && data.length > 0) {
        const row = data[0] as { accepted: boolean; online_rank: number | null };
        if (row.accepted && typeof window !== 'undefined') {
          window.dispatchEvent(new Event('reflexa-global-rank-dirty'));
        }
        return { synced: Boolean(row.accepted), rank: row.online_rank ?? null };
      }
      if (isMissingError(error)) {
        missingRpc.add('submit_gauntlet_score');
        return { synced: false, rank: null, needsSql: true };
      }
    } catch {
      return { synced: false, rank: null };
    }
  }

  return { synced: false, rank: null, needsSql: missingRpc.has('submit_gauntlet_score') };
}

export async function fetchDailyGauntletLeaderboard(
  dateKey = getTodayUtcDateKey(),
  limit = 20
): Promise<{ entries: DailyGauntletEntry[]; source: LeaderboardSource; needsSql?: boolean }> {
  const localRec = getDailyGauntletLocalRecord(dateKey);
  const localEntries: DailyGauntletEntry[] =
    localRec && localRec.bestScore > 0
      ? [
          {
            id: `local-g-${dateKey}`,
            nickname: 'Sen (Yerel)',
            totalScore: localRec.bestScore,
            stages: localRec.stages ?? [],
            timestamp: Date.now(),
          },
        ]
      : [];

  if (!supabase) {
    return { entries: localEntries, source: 'local' };
  }

  if (!missingRpc.has('get_daily_gauntlet_leaderboard')) {
    try {
      const { data, error } = await supabase.rpc('get_daily_gauntlet_leaderboard', {
        p_daily_date: dateKey,
        p_limit: limit,
      });
      if (!error && Array.isArray(data)) {
        const mapped: DailyGauntletEntry[] = (
          data as Array<{
            id: string;
            user_id: string | null;
            nickname: string;
            total_score: number;
            stages_json: GauntletStageStat[];
            created_at: string;
          }>
        ).map((r) => ({
          id: `g-${r.id}`,
          userId: r.user_id,
          nickname: r.nickname,
          totalScore: Number(r.total_score) || 0,
          stages: Array.isArray(r.stages_json) ? r.stages_json : [],
          timestamp: Date.parse(r.created_at) || Date.now(),
        }));
        return { entries: mapped, source: 'online' };
      }
      if (isMissingError(error)) {
        missingRpc.add('get_daily_gauntlet_leaderboard');
        return { entries: localEntries, source: 'local', needsSql: true };
      }
    } catch {
      return { entries: localEntries, source: 'local' };
    }
  }

  return { entries: localEntries, source: 'local', needsSql: true };
}
