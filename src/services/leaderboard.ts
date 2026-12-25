import { supabase } from '../lib/supabase';
import type { GameId, LeaderboardPeriod, RunTelemetry, ScoreEntry } from '../types/arcade';
import {
  clearGuestScores,
  getAllEntries,
  getGuestBestScores,
  getLeaderboard,
  getTopScore,
} from '../utils/storage';

export type LeaderboardSource = 'online' | 'local';

export interface LeaderboardFetchResult {
  entries: ScoreEntry[];
  source: LeaderboardSource;
  error?: string;
}

export interface SubmitScoreOnlineResult {
  synced: boolean;
  source: LeaderboardSource;
  onlineRank: number | null;
  onlineTopScore: number | null;
  error?: string;
}

const VALID_GAME_IDS = new Set<GameId>([
  'aim-trainer',
  'number-rush',
  'reverse-reflex',
  'bottle-streak',
  'razor-gap',
  'perfect-stack',
  'pulse-lock',
  'blade-orbit',
  'overcharge-gauge',
  'signal-snap',
  'color-clash',
  'twin-lane',
  'echo-grid',
  'memory-flash',
  'quick-split',
  'split-mind',
  'power-leap',
]);

const MAX_SCORE_LIMIT = 250000;
const MAX_COMBO_LIMIT = 500;
const DUPLICATE_WINDOW_MS = 2500;
const GAME_COOLDOWN_MS = 500;

// Cached RPC availability flags so we never spam missing RPCs before SQL migration is run
const rpcMissing = new Set<string>();

interface ScoreRow {
  id: string | number;
  game_id: string;
  user_id?: string | null;
  nickname: string;
  score: number;
  max_combo: number | null;
  created_at: string;
}

const lastGameSubmitAt = new Map<GameId, number>();
let lastSubmitFingerprint = { key: '', at: 0 };

function sanitizeNickname(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 14);
}

import { getCurrentUtcWeekStartMs } from './playerStats';

function getPeriodCutoffMs(period: LeaderboardPeriod): number | null {
  if (period === 'all') return null;
  if (period === 'weekly') return getCurrentUtcWeekStartMs();
  // Daily: UTC midnight
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function isRpcNotFoundError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code ?? '';
  const msg = (err.message ?? '').toLowerCase();
  return (
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('could not find the function') ||
    msg.includes('function public.')
  );
}

function mapRowToEntry(row: ScoreRow): ScoreEntry {
  const ts = Date.parse(row.created_at);
  return {
    id: `sb-${row.id}`,
    userId: row.user_id ?? null,
    nickname: row.nickname,
    score: Number(row.score) || 0,
    maxCombo: Number(row.max_combo) || 0,
    timestamp: Number.isFinite(ts) ? ts : Date.now(),
    isSeeded: false,
  };
}

function dropShadowedAnonymous<T extends { userId?: string | null; nickname: string }>(
  items: T[]
): T[] {
  const authedNicks = new Set<string>();
  for (const item of items) {
    if (item.userId) {
      const k = item.nickname.trim().toLowerCase();
      if (k) authedNicks.add(k);
    }
  }
  if (authedNicks.size === 0) return items;
  return items.filter((item) => {
    if (item.userId) return true;
    const k = item.nickname.trim().toLowerCase();
    return !authedNicks.has(k);
  });
}

function dedupeBestPerPlayer(entries: ScoreEntry[], limit: number): ScoreEntry[] {
  const cleaned = dropShadowedAnonymous(entries);
  const seen = new Set<string>();
  const result: ScoreEntry[] = [];
  for (const entry of cleaned) {
    const key = entry.userId
      ? `uid:${entry.userId}`
      : `nick:${entry.nickname.trim().toLowerCase()}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(entry);
    if (result.length >= limit) break;
  }
  return result;
}

function filterLocalByPeriod(entries: ScoreEntry[], period: LeaderboardPeriod): ScoreEntry[] {
  const cutoff = getPeriodCutoffMs(period);
  if (cutoff === null) return entries;
  return entries.filter((e) => e.timestamp >= cutoff);
}

export async function fetchLeaderboard(
  gameId: GameId,
  limit = 15,
  period: LeaderboardPeriod = 'all'
): Promise<LeaderboardFetchResult> {
  const localFallback = filterLocalByPeriod(getLeaderboard(gameId), period);
  if (!supabase || !VALID_GAME_IDS.has(gameId)) {
    return { entries: localFallback, source: 'local' };
  }

  // Try scalable v2 RPC first
  if (!rpcMissing.has('get_game_leaderboard_v2')) {
    try {
      const { data, error } = await supabase.rpc('get_game_leaderboard_v2', {
        p_game_id: gameId,
        p_period: period,
        p_limit: limit,
      });
      if (!error && Array.isArray(data)) {
        const mapped = (data as ScoreRow[]).map((row) =>
          mapRowToEntry({ ...row, game_id: gameId })
        );
        return { entries: dedupeBestPerPlayer(mapped, limit), source: 'online' };
      }
      if (isRpcNotFoundError(error)) {
        rpcMissing.add('get_game_leaderboard_v2');
      }
    } catch {
      // fall through to direct table query
    }
  }

  try {
    let query = supabase
      .from('scores')
      .select('id, game_id, user_id, nickname, score, max_combo, created_at')
      .eq('game_id', gameId);

    const cutoff = getPeriodCutoffMs(period);
    if (cutoff !== null) {
      query = query.gte('created_at', new Date(cutoff).toISOString());
    }

    const { data, error } = await query
      .order('score', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(Math.max(limit * 4, 60));

    if (error) {
      return {
        entries: localFallback,
        source: 'local',
        error: error.message,
      };
    }

    const mapped = ((data ?? []) as ScoreRow[]).map(mapRowToEntry);
    const deduped = dedupeBestPerPlayer(mapped, limit);
    return { entries: deduped, source: 'online' };
  } catch (err) {
    return {
      entries: localFallback,
      source: 'local',
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export async function submitScoreOnline(
  gameId: GameId,
  userId: string | null | undefined,
  nickname: string,
  score: number,
  maxCombo: number,
  telemetry?: RunTelemetry
): Promise<SubmitScoreOnlineResult> {
  if (!supabase || !userId || telemetry?.mode === 'practice') {
    return {
      synced: false,
      source: 'local',
      onlineRank: null,
      onlineTopScore: null,
    };
  }

  if (!VALID_GAME_IDS.has(gameId)) {
    return {
      synced: false,
      source: 'local',
      onlineRank: null,
      onlineTopScore: null,
      error: 'Invalid game ID',
    };
  }

  const cleanNick = sanitizeNickname(nickname);
  if (cleanNick.length < 2) {
    return {
      synced: false,
      source: 'local',
      onlineRank: null,
      onlineTopScore: null,
      error: 'Invalid nickname',
    };
  }

  const cleanScore = Math.floor(score);
  if (!Number.isFinite(cleanScore) || cleanScore <= 0 || cleanScore > MAX_SCORE_LIMIT) {
    return {
      synced: false,
      source: 'local',
      onlineRank: null,
      onlineTopScore: null,
      error: 'Invalid score',
    };
  }

  const cleanCombo = Math.max(0, Math.min(MAX_COMBO_LIMIT, Math.floor(maxCombo || 0)));

  // Anti-spam duplicate burst guard
  const now = Date.now();
  const fingerprint = `${gameId}:${userId}:${cleanScore}`;
  if (
    lastSubmitFingerprint.key === fingerprint &&
    now - lastSubmitFingerprint.at < DUPLICATE_WINDOW_MS
  ) {
    return {
      synced: false,
      source: 'online',
      onlineRank: null,
      onlineTopScore: null,
      error: 'Duplicate score blocked',
    };
  }

  const prevGameAt = lastGameSubmitAt.get(gameId) ?? 0;
  if (now - prevGameAt < GAME_COOLDOWN_MS) {
    return {
      synced: false,
      source: 'online',
      onlineRank: null,
      onlineTopScore: null,
      error: 'Too many requests',
    };
  }

  lastSubmitFingerprint = { key: fingerprint, at: now };
  lastGameSubmitAt.set(gameId, now);

  // Try verified anti-cheat RPC first
  if (!rpcMissing.has('submit_verified_score')) {
    try {
      const { data, error } = await supabase.rpc('submit_verified_score', {
        p_game_id: gameId,
        p_nickname: cleanNick,
        p_score: cleanScore,
        p_max_combo: cleanCombo,
        p_duration_ms: telemetry ? Math.max(0, Math.floor(telemetry.durationMs)) : null,
        p_actions_count: telemetry ? Math.max(0, Math.floor(telemetry.actionsCount)) : null,
        p_mode: telemetry?.mode ?? 'normal',
        p_daily_date: telemetry?.dailyDate ?? null,
      });

      if (!error && Array.isArray(data) && data.length > 0) {
        const row = data[0] as {
          accepted: boolean;
          reason: string;
          online_rank: number | null;
          online_top_score: number | null;
        };
        if (!row.accepted) {
          console.warn('[REFLEXA] Score rejected by submit_verified_score:', row.reason, {
            gameId,
            score: cleanScore,
            mode: telemetry?.mode ?? 'normal',
            durationMs: telemetry?.durationMs,
          });
        }
        return {
          synced: Boolean(row.accepted),
          source: 'online',
          onlineRank: row.online_rank ?? null,
          onlineTopScore: row.online_top_score ?? cleanScore,
          error: row.accepted ? undefined : row.reason,
        };
      }
      if (error && !isRpcNotFoundError(error)) {
        console.error('[REFLEXA] submit_verified_score RPC error:', error.code, error.message);
        return {
          synced: false,
          source: 'local',
          onlineRank: null,
          onlineTopScore: null,
          error: error.message,
        };
      }
      if (isRpcNotFoundError(error)) {
        rpcMissing.add('submit_verified_score');
      }
    } catch (err) {
      console.error('[REFLEXA] submit_verified_score exception:', err);
      return {
        synced: false,
        source: 'local',
        onlineRank: null,
        onlineTopScore: null,
        error: err instanceof Error ? err.message : 'Network error',
      };
    }
  }

  try {
    const { error } = await supabase.from('scores').insert({
      game_id: gameId,
      user_id: userId,
      nickname: cleanNick,
      score: cleanScore,
      max_combo: cleanCombo,
    });

    if (error) {
      return {
        synced: false,
        source: 'local',
        onlineRank: null,
        onlineTopScore: null,
        error: error.message,
      };
    }

    const board = await fetchLeaderboard(gameId, 15);
    const rankIdx = board.entries.findIndex(
      (e) =>
        (e.userId && e.userId === userId) ||
        (!e.userId && e.nickname.trim().toLowerCase() === cleanNick.toLowerCase())
    );
    const onlineTopScore = board.entries.length > 0 ? board.entries[0].score : cleanScore;

    return {
      synced: true,
      source: board.source,
      onlineRank: rankIdx >= 0 ? rankIdx + 1 : null,
      onlineTopScore,
    };
  } catch (err) {
    return {
      synced: false,
      source: 'local',
      onlineRank: null,
      onlineTopScore: null,
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export async function fetchUserBestScores(
  userId: string
): Promise<Partial<Record<GameId, number>>> {
  if (!supabase || !userId) return {};

  try {
    const { data, error } = await supabase
      .from('scores')
      .select('game_id, score')
      .eq('user_id', userId);

    if (error || !data) return {};

    const bests: Partial<Record<GameId, number>> = {};
    for (const row of data as Array<{ game_id: string; score: number }>) {
      const id = row.game_id as GameId;
      if (!VALID_GAME_IDS.has(id)) continue;
      const sc = Number(row.score) || 0;
      if (sc > (bests[id] ?? 0)) {
        bests[id] = sc;
      }
    }
    return bests;
  } catch {
    return {};
  }
}

export async function syncGuestScoresToAccount(
  userId: string,
  username: string,
  gameIds: GameId[]
): Promise<Partial<Record<GameId, number>>> {
  if (!supabase || !userId) return {};

  const cleanNick = sanitizeNickname(username);
  const existing = await fetchUserBestScores(userId);
  if (cleanNick.length < 2) return existing;

  const guestBests = getGuestBestScores(gameIds);
  const inserts: Array<{
    game_id: GameId;
    user_id: string;
    nickname: string;
    score: number;
    max_combo: number;
  }> = [];

  for (const id of gameIds) {
    const entry = guestBests[id];
    if (!entry) continue;
    const cleanScore = Math.floor(entry.score);
    if (!Number.isFinite(cleanScore) || cleanScore <= 0 || cleanScore > MAX_SCORE_LIMIT) continue;
    const prevOnline = existing[id] ?? 0;
    if (cleanScore > prevOnline) {
      inserts.push({
        game_id: id,
        user_id: userId,
        nickname: cleanNick,
        score: cleanScore,
        max_combo: Math.max(0, Math.min(MAX_COMBO_LIMIT, Math.floor(entry.maxCombo || 0))),
      });
    }
  }

  if (inserts.length > 0) {
    try {
      const { error } = await supabase.from('scores').insert(inserts);
      if (!error) {
        for (const item of inserts) {
          existing[item.game_id] = item.score;
        }
        clearGuestScores();
      }
    } catch {
      // Keep guest scores if offline so they can sync later
    }
  } else {
    clearGuestScores();
  }

  return existing;
}

export interface GlobalScoreEntry {
  id: string;
  userId?: string | null;
  nickname: string;
  totalScore: number;
  gamesPlayed: number;
  totalGames: number;
  timestamp: number;
  rank?: number;
  isSeeded?: boolean;
}

export interface GlobalLeaderboardFetchResult {
  entries: GlobalScoreEntry[];
  allEntries: GlobalScoreEntry[];
  source: LeaderboardSource;
  error?: string;
}

function aggregateGlobalEntries(
  rows: Array<{
    id: string;
    gameId: GameId;
    userId?: string | null;
    nickname: string;
    score: number;
    timestamp: number;
    isSeeded?: boolean;
  }>,
  gameIds: GameId[]
): GlobalScoreEntry[] {
  const validSet = new Set<GameId>(gameIds);
  const cleanedRows = dropShadowedAnonymous(rows);
  const byPlayer = new Map<
    string,
    {
      id: string;
      userId: string | null;
      nickname: string;
      latestTs: number;
      bestByGame: Partial<Record<GameId, number>>;
      isSeeded: boolean;
    }
  >();

  for (const row of cleanedRows) {
    if (!validSet.has(row.gameId)) continue;
    const sc = Number(row.score) || 0;
    if (sc <= 0) continue;
    const key = row.userId
      ? `uid:${row.userId}`
      : `nick:${row.nickname.trim().toLowerCase()}`;
    if (!key) continue;

    let agg = byPlayer.get(key);
    if (!agg) {
      agg = {
        id: `global-${key}`,
        userId: row.userId ?? null,
        nickname: row.nickname,
        latestTs: row.timestamp,
        bestByGame: {},
        isSeeded: Boolean(row.isSeeded),
      };
      byPlayer.set(key, agg);
    }

    if (row.timestamp >= agg.latestTs) {
      agg.latestTs = row.timestamp;
      agg.nickname = row.nickname;
    }
    if (!row.isSeeded) {
      agg.isSeeded = false;
    }
    const prev = agg.bestByGame[row.gameId] ?? 0;
    if (sc > prev) {
      agg.bestByGame[row.gameId] = sc;
    }
  }

  const totalGames = gameIds.length;
  const list: GlobalScoreEntry[] = [];
  for (const agg of byPlayer.values()) {
    let totalScore = 0;
    let gamesPlayed = 0;
    for (const id of gameIds) {
      const val = agg.bestByGame[id] ?? 0;
      if (val > 0) {
        totalScore += val;
        gamesPlayed += 1;
      }
    }
    if (totalScore > 0) {
      list.push({
        id: agg.id,
        userId: agg.userId,
        nickname: agg.nickname,
        totalScore,
        gamesPlayed,
        totalGames,
        timestamp: agg.latestTs,
        isSeeded: agg.isSeeded,
      });
    }
  }

  list.sort(
    (a, b) =>
      b.totalScore - a.totalScore ||
      b.gamesPlayed - a.gamesPlayed ||
      a.timestamp - b.timestamp
  );
  return list.map((item, idx) => ({ ...item, rank: idx + 1 }));
}

export function getLocalGlobalLeaderboard(
  gameIds: GameId[],
  period: LeaderboardPeriod = 'all'
): GlobalScoreEntry[] {
  const cutoff = getPeriodCutoffMs(period);
  const flat: Array<{
    id: string;
    gameId: GameId;
    userId?: string | null;
    nickname: string;
    score: number;
    timestamp: number;
    isSeeded?: boolean;
  }> = [];

  for (const id of gameIds) {
    for (const e of getAllEntries(id)) {
      if (cutoff !== null && e.timestamp < cutoff) continue;
      flat.push({
        id: e.id,
        gameId: id,
        userId: e.userId ?? null,
        nickname: e.nickname,
        score: e.score,
        timestamp: e.timestamp,
        isSeeded: e.isSeeded,
      });
    }
  }
  return aggregateGlobalEntries(flat, gameIds);
}

export async function fetchGlobalLeaderboard(
  gameIds: GameId[],
  limit = 20,
  period: LeaderboardPeriod = 'all',
  currentUserId?: string | null
): Promise<GlobalLeaderboardFetchResult> {
  const localAll = getLocalGlobalLeaderboard(gameIds, period);
  if (!supabase) {
    return {
      entries: localAll.slice(0, 10),
      allEntries: localAll,
      source: 'local',
    };
  }

  // Try scalable server-side Postgres RPC first
  if (!rpcMissing.has('get_global_leaderboard_v2')) {
    try {
      const { data, error } = await supabase.rpc('get_global_leaderboard_v2', {
        p_period: period,
        p_limit: limit,
        p_user_id: currentUserId ?? null,
      });

      if (!error && Array.isArray(data)) {
        const rawMapped: GlobalScoreEntry[] = (
          data as Array<{
            rank_num: number;
            user_id: string | null;
            nickname: string;
            total_score: number;
            games_played: number;
            latest_at: string;
          }>
        ).map((r) => ({
          id: `global-${r.user_id ?? r.nickname}`,
          userId: r.user_id,
          nickname: r.nickname,
          totalScore: Number(r.total_score) || 0,
          gamesPlayed: Number(r.games_played) || 0,
          totalGames: gameIds.length,
          timestamp: Date.parse(r.latest_at) || Date.now(),
          rank: Number(r.rank_num) || undefined,
          isSeeded: false,
        }));
        const filtered = dropShadowedAnonymous(rawMapped);
        const reranked =
          filtered.length < rawMapped.length
            ? filtered.map((item, idx) => ({ ...item, rank: idx + 1 }))
            : filtered;
        const topEntries = reranked.filter((m) => (m.rank ?? 999) <= limit).slice(0, limit);
        return {
          entries: topEntries,
          allEntries: reranked,
          source: 'online',
        };
      }
      if (isRpcNotFoundError(error)) {
        rpcMissing.add('get_global_leaderboard_v2');
      }
    } catch {
      // fall through to paginated query
    }
  }

  try {
    const PAGE_SIZE = 1000;
    const MAX_PAGES = 10;
    const allRows: ScoreRow[] = [];
    const cutoff = getPeriodCutoffMs(period);

    for (let page = 0; page < MAX_PAGES; page++) {
      const from = page * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      let query = supabase
        .from('scores')
        .select('id, game_id, user_id, nickname, score, created_at');
      if (cutoff !== null) {
        query = query.gte('created_at', new Date(cutoff).toISOString());
      }
      const { data, error } = await query
        .order('score', { ascending: false })
        .range(from, to);

      if (error) {
        if (page === 0) {
          return {
            entries: localAll.slice(0, 10),
            allEntries: localAll,
            source: 'local',
            error: error.message,
          };
        }
        break;
      }

      const chunk = (data ?? []) as ScoreRow[];
      allRows.push(...chunk);
      if (chunk.length < PAGE_SIZE) break;
    }

    const mapped = allRows.map((row) => {
      const ts = Date.parse(row.created_at);
      return {
        id: `sb-${row.id}`,
        gameId: row.game_id as GameId,
        userId: row.user_id ?? null,
        nickname: row.nickname,
        score: Number(row.score) || 0,
        timestamp: Number.isFinite(ts) ? ts : Date.now(),
        isSeeded: false,
      };
    });

    const allEntries = aggregateGlobalEntries(mapped, gameIds);
    return {
      entries: allEntries.slice(0, limit),
      allEntries,
      source: 'online',
    };
  } catch (err) {
    return {
      entries: localAll.slice(0, 10),
      allEntries: localAll,
      source: 'local',
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}

export async function fetchAllTopScores(
  gameIds: GameId[]
): Promise<{ topByGame: Partial<Record<GameId, ScoreEntry | null>>; source: LeaderboardSource }> {
  const localMap: Partial<Record<GameId, ScoreEntry | null>> = {};
  for (const id of gameIds) {
    localMap[id] = getTopScore(id);
  }

  if (!supabase) {
    return { topByGame: localMap, source: 'local' };
  }

  // Try single-query v2 RPC first
  if (!rpcMissing.has('get_all_top_scores_v2')) {
    try {
      const { data, error } = await supabase.rpc('get_all_top_scores_v2');
      if (!error && Array.isArray(data)) {
        const topByGame: Partial<Record<GameId, ScoreEntry | null>> = {};
        for (const id of gameIds) topByGame[id] = null;
        for (const row of data as ScoreRow[]) {
          const gid = row.game_id as GameId;
          if (VALID_GAME_IDS.has(gid)) {
            topByGame[gid] = mapRowToEntry(row);
          }
        }
        return { topByGame, source: 'online' };
      }
      if (isRpcNotFoundError(error)) {
        rpcMissing.add('get_all_top_scores_v2');
      }
    } catch {
      // fall through
    }
  }

  try {
    const results = await Promise.all(
      gameIds.map(async (id) => {
        const { data, error } = await supabase!
          .from('scores')
          .select('id, game_id, user_id, nickname, score, max_combo, created_at')
          .eq('game_id', id)
          .order('score', { ascending: false })
          .order('created_at', { ascending: true })
          .limit(1);

        if (error) {
          return { id, entry: localMap[id] ?? null, ok: false };
        }
        const rows = (data ?? []) as ScoreRow[];
        return {
          id,
          entry: rows.length > 0 ? mapRowToEntry(rows[0]) : null,
          ok: true,
        };
      })
    );

    const anyOk = results.some((r) => r.ok);
    const topByGame: Partial<Record<GameId, ScoreEntry | null>> = {};
    for (const r of results) {
      topByGame[r.id] = r.entry;
    }

    return {
      topByGame,
      source: anyOk ? 'online' : 'local',
    };
  } catch {
    return { topByGame: localMap, source: 'local' };
  }
}
