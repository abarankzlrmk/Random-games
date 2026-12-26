import { supabase } from '../lib/supabase';
import type { GameId } from '../types/arcade';
import { getAllEntries } from '../utils/storage';
import { computeGameMasteryGp, type GlobalPointsBreakdown } from '../utils/scoringSystem';
import { fetchGlobalRankSnapshot, getCachedGlobalEntry } from './leaderboard';
import { GAMES } from '../games/gamesRegistry';

export interface GameRunStats {
  avgScore: number;
  totalPlayers: number;
  totalRuns: number;
  percentile: number;
  source: 'online' | 'local';
}

export interface PlayerGameMetric {
  gameId: GameId;
  bestScore: number;
  avg10: number;
  runsCount: number;
}

export interface WeeklyChampionBadge {
  weekLabel: string; // e.g. 'W1'
  weekStart: string;
  weekEnd: string;
  totalScore: number;
  gamesPlayed?: number;
  nickname?: string;
  userId?: string | null;
}

export function formatWeekDateRange(
  weekStartIso: string,
  weekEndIso: string,
  lang: 'tr' | 'en'
): string {
  const startMs = Date.parse(weekStartIso);
  const endMs = Date.parse(weekEndIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return '';
  const start = new Date(startMs);
  // weekEnd is next Monday 00:00 UTC, so display Sunday (endMs - 1 day)
  const end = new Date(Math.max(startMs, endMs - 24 * 3600 * 1000));
  const locale = lang === 'en' ? 'en-US' : 'tr-TR';
  const fmt = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return `${fmt.format(start)} – ${fmt.format(end)}`;
}

export interface PublicPlayerProfileData {
  userId?: string | null;
  nickname: string;
  totalRating: number;
  globalRank?: number | null;
  breakdown?: GlobalPointsBreakdown | null;
  games: PlayerGameMetric[];
  weeklyBadges: WeeklyChampionBadge[];
  source: 'online' | 'local';
}

/**
 * Returns the exact Monday 00:00 UTC start of the current week.
 */
export function getCurrentUtcWeekStartMs(nowDate = new Date()): number {
  const day = nowDate.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const diffFromMonday = (day + 6) % 7;
  return Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate() - diffFromMonday
  );
}

export function getMsUntilNextUtcMonday(): number {
  const start = getCurrentUtcWeekStartMs();
  const next = start + 7 * 24 * 3600 * 1000;
  return Math.max(0, next - Date.now());
}

/**
 * Computes global average and percentile for a finished run on a specific game.
 */
export async function fetchGameRunStats(
  gameId: GameId,
  score: number
): Promise<GameRunStats> {
  const cleanScore = Math.max(0, Math.floor(score));

  const computeLocalFallback = (): GameRunStats => {
    const entries = getAllEntries(gameId);
    const byNick = new Map<string, number>();
    for (const e of entries) {
      const k = e.nickname.trim().toLowerCase();
      if (e.score > (byNick.get(k) ?? 0)) byNick.set(k, e.score);
    }
    const bests = Array.from(byNick.values());
    if (bests.length === 0) {
      return { avgScore: 0, totalPlayers: 0, totalRuns: 0, percentile: cleanScore > 0 ? 50 : 0, source: 'local' };
    }
    const avg = Math.round(bests.reduce((a, b) => a + b, 0) / bests.length);
    const below = bests.filter((v) => v < cleanScore).length;
    const pct = Math.max(0, Math.min(99, Math.round((below / bests.length) * 100)));
    return {
      avgScore: avg,
      totalPlayers: bests.length,
      totalRuns: entries.length,
      percentile: pct,
      source: 'local',
    };
  };

  if (!supabase) return computeLocalFallback();

  // Try dedicated RPC first
  try {
    const { data, error } = await supabase.rpc('get_game_run_stats', {
      p_game_id: gameId,
      p_score: cleanScore,
    });
    if (!error && Array.isArray(data) && data.length > 0) {
      const row = data[0] as {
        avg_score: number;
        total_players: number;
        total_runs: number;
        percentile: number;
      };
      return {
        avgScore: Number(row.avg_score) || 0,
        totalPlayers: Number(row.total_players) || 0,
        totalRuns: Number(row.total_runs) || 0,
        percentile: Math.max(0, Math.min(99, Number(row.percentile) || 0)),
        source: 'online',
      };
    }
  } catch {
    // fall through to direct query
  }

  // Direct query fallback (works right away even before running the SQL migration!)
  try {
    const { data, error } = await supabase
      .from('scores')
      .select('user_id, nickname, score')
      .eq('game_id', gameId)
      .gt('score', 0)
      .limit(2000);

    if (error || !data || data.length === 0) return computeLocalFallback();

    const byPlayer = new Map<string, number>();
    for (const r of data as Array<{ user_id: string | null; nickname: string; score: number }>) {
      const key = r.user_id ? `uid:${r.user_id}` : `nick:${r.nickname.trim().toLowerCase()}`;
      const sc = Number(r.score) || 0;
      if (sc > (byPlayer.get(key) ?? 0)) byPlayer.set(key, sc);
    }
    const bests = Array.from(byPlayer.values());
    const avg = Math.round(bests.reduce((a, b) => a + b, 0) / bests.length);
    const below = bests.filter((v) => v < cleanScore).length;
    const pct = Math.max(0, Math.min(99, Math.round((below / bests.length) * 100)));

    return {
      avgScore: avg,
      totalPlayers: bests.length,
      totalRuns: data.length,
      percentile: pct,
      source: 'online',
    };
  } catch {
    return computeLocalFallback();
  }
}

/**
 * Fetches a public player profile including PB, rolling last-10 average (AVG 10) per game,
 * total rating, and persistent weekly champion badges.
 */
export async function fetchPublicPlayerProfile(target: {
  userId?: string | null;
  nickname: string;
}): Promise<PublicPlayerProfileData> {
  const cleanNick = target.nickname.trim();

  if (supabase) {
    const allGameIds = GAMES.map((g) => g.id);
    // Ensure global rank snapshot is hydrated so we always know the player's true Global Rank & GP breakdown
    let boardEntry = getCachedGlobalEntry(target.userId, cleanNick);
    if (!boardEntry) {
      try {
        const snap = await fetchGlobalRankSnapshot(allGameIds, target.userId ?? null);
        boardEntry =
          (target.userId ? snap.byUserId.get(target.userId) : null) ??
          snap.byNick.get(cleanNick.toLowerCase()) ??
          null;
      } catch {
        // ignore
      }
    }

    // Try RPC first (includes weekly_champions badges & v7 globalRank/breakdown!)
    try {
      const { data, error } = await supabase.rpc('get_public_player_profile', {
        p_user_id: target.userId ?? null,
        p_nickname: cleanNick,
      });
      if (!error && data && typeof data === 'object') {
        const d = data as {
          userId?: string | null;
          nickname?: string;
          totalRating?: number;
          globalRank?: number | null;
          breakdown?: GlobalPointsBreakdown | null;
          games?: PlayerGameMetric[];
          weeklyBadges?: WeeklyChampionBadge[];
        };
        const gamesList = Array.isArray(d.games) ? d.games : [];
        const masteryFallback = gamesList.reduce(
          (sum, g) => sum + computeGameMasteryGp(g.gameId, g.bestScore),
          0
        );
        const resolvedBreakdown = d.breakdown ?? boardEntry?.breakdown ?? null;
        const resolvedTotal =
          resolvedBreakdown?.totalGp ?? boardEntry?.totalScore ?? masteryFallback;
        return {
          userId: d.userId ?? target.userId ?? null,
          nickname: d.nickname || cleanNick,
          totalRating: resolvedTotal,
          globalRank: d.globalRank ?? boardEntry?.rank ?? null,
          breakdown: resolvedBreakdown,
          games: gamesList,
          weeklyBadges: Array.isArray(d.weeklyBadges) ? d.weeklyBadges : [],
          source: 'online',
        };
      }
    } catch {
      // fall through to direct table aggregation
    }

    // Direct query fallback (calculates PB, AVG 10 & normalized GP cleanly from scores right away!)
    try {
      let query = supabase
        .from('scores')
        .select('game_id, score, created_at')
        .gt('score', 0)
        .order('created_at', { ascending: false })
        .limit(1000);

      if (target.userId) {
        query = query.eq('user_id', target.userId);
      } else {
        query = query.ilike('nickname', cleanNick);
      }

      const { data, error } = await query;
      if (!error && Array.isArray(data)) {
        const byGame = new Map<GameId, number[]>();
        for (const row of data as Array<{ game_id: string; score: number }>) {
          const gid = row.game_id as GameId;
          const sc = Number(row.score) || 0;
          if (!byGame.has(gid)) byGame.set(gid, []);
          byGame.get(gid)!.push(sc);
        }
        const games: PlayerGameMetric[] = [];
        let masteryTotal = 0;
        for (const [gid, scores] of byGame.entries()) {
          const best = Math.max(...scores);
          const last10 = scores.slice(0, 10);
          const avg10 = Math.round(last10.reduce((a, b) => a + b, 0) / last10.length);
          masteryTotal += computeGameMasteryGp(gid, best);
          games.push({ gameId: gid, bestScore: best, avg10, runsCount: scores.length });
        }
        games.sort((a, b) => b.bestScore - a.bestScore);
        return {
          userId: target.userId ?? null,
          nickname: cleanNick,
          totalRating: boardEntry?.totalScore ?? masteryTotal,
          globalRank: boardEntry?.rank ?? null,
          breakdown: boardEntry?.breakdown ?? null,
          games,
          weeklyBadges: [],
          source: 'online',
        };
      }
    } catch {
      // fall through
    }
  }

  return {
    userId: target.userId ?? null,
    nickname: cleanNick,
    totalRating: 0,
    globalRank: null,
    breakdown: null,
    games: [],
    weeklyBadges: [],
    source: 'local',
  };
}

export async function fetchWeeklyChampions(): Promise<WeeklyChampionBadge[]> {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('get_weekly_champions');
    if (!error && Array.isArray(data)) {
      return (
        data as Array<{
          week_label: string;
          week_start: string;
          week_end: string;
          user_id: string | null;
          nickname: string;
          total_score: number;
          games_played?: number;
        }>
      ).map((r) => ({
        weekLabel: r.week_label,
        weekStart: r.week_start,
        weekEnd: r.week_end,
        userId: r.user_id,
        nickname: r.nickname,
        totalScore: Number(r.total_score) || 0,
        gamesPlayed: Number(r.games_played) || undefined,
      }));
    }
  } catch {
    // RPC may not exist yet before migration
  }
  return [];
}
