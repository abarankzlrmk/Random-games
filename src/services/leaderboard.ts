import { supabase } from '../lib/supabase';
import type { GameId, LeaderboardPeriod, RunTelemetry, ScoreEntry } from '../types/arcade';
import {
  clearGuestScores,
  getAllEntries,
  getGuestBestScores,
  getLeaderboard,
  getTopScore,
} from '../utils/storage';
import {
  computeGameMasteryGp,
  getDailyChallengeGp,
  getDailyGauntletGp,
  getGameMinDailyScore,
  getLiveArenaSlotGp,
  getStandingBonusGp,
  getWeeklyCupGp,
  MODE_GP_REWARDS,
  type GlobalPointsBreakdown,
} from '../utils/scoringSystem';
import { getCurrentHourlyRushSlot, getCurrentKothSession } from './liveArena';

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
  totalScore: number; // Unified Global Points (GP)
  gamesPlayed: number;
  totalGames: number;
  timestamp: number;
  rank?: number;
  isSeeded?: boolean;
  top3Crowns?: number;
  breakdown?: GlobalPointsBreakdown;
}

export interface GlobalLeaderboardFetchResult {
  entries: GlobalScoreEntry[];
  allEntries: GlobalScoreEntry[];
  source: LeaderboardSource;
  error?: string;
}

interface RawScoreForGlobal {
  id: string;
  gameId: GameId;
  userId?: string | null;
  nickname: string;
  score: number;
  timestamp: number;
  mode?: string | null;
  dailyDate?: string | null;
  isSeeded?: boolean;
}

interface RawGauntletForGlobal {
  userId?: string | null;
  nickname: string;
  dailyDate: string;
  totalScore: number;
  timestamp: number;
}

interface RawCupForGlobal {
  userId: string;
  nickname: string;
  cupKey: string;
  totalScore: number;
  timestamp: number;
}

interface RawArenaForGlobal {
  mode: 'rush' | 'koth';
  slotKey: string;
  gameId: string;
  userId: string | null;
  nickname: string;
  primaryScore: number;
  timestamp: number;
}

interface RawWeeklyChampForGlobal {
  userId?: string | null;
  nickname: string;
  timestamp: number;
}

function makePlayerKey(userId?: string | null, nickname?: string): string {
  if (userId) return `uid:${userId}`;
  return `nick:${(nickname ?? '').trim().toLowerCase()}`;
}

function aggregateGlobalEntries(
  rows: RawScoreForGlobal[],
  gameIds: GameId[],
  options?: {
    period?: LeaderboardPeriod;
    gauntlets?: RawGauntletForGlobal[];
    cups?: RawCupForGlobal[];
    arenas?: RawArenaForGlobal[];
    weeklyChamps?: RawWeeklyChampForGlobal[];
  }
): GlobalScoreEntry[] {
  const period = options?.period ?? 'all';
  const validSet = new Set<GameId>(gameIds);
  const cleanedRows = dropShadowedAnonymous(rows);

  interface PlayerAcc {
    key: string;
    userId: string | null;
    nickname: string;
    latestTs: number;
    isSeeded: boolean;
    bestByGame: Partial<Record<GameId, { score: number; ts: number }>>;
    masteryGp: number;
    standingGp: number;
    dailyGp: number;
    gauntletGp: number;
    cupGp: number;
    arenaGp: number;
    weeklyChampGp: number;
    top3Crowns: number;
  }

  const byPlayer = new Map<string, PlayerAcc>();
  const ensurePlayer = (
    userId: string | null | undefined,
    nickname: string,
    ts: number,
    isSeeded = false
  ): PlayerAcc | null => {
    const key = makePlayerKey(userId, nickname);
    if (!key || key === 'nick:') return null;
    let acc = byPlayer.get(key);
    if (!acc) {
      acc = {
        key,
        userId: userId ?? null,
        nickname,
        latestTs: ts,
        isSeeded,
        bestByGame: {},
        masteryGp: 0,
        standingGp: 0,
        dailyGp: 0,
        gauntletGp: 0,
        cupGp: 0,
        arenaGp: 0,
        weeklyChampGp: 0,
        top3Crowns: 0,
      };
      byPlayer.set(key, acc);
    } else {
      if (ts >= acc.latestTs && nickname) {
        acc.latestTs = ts;
        acc.nickname = nickname;
      }
      if (!isSeeded) acc.isSeeded = false;
      if (userId && !acc.userId) acc.userId = userId;
    }
    return acc;
  };

  // 1) Per-game PBs + Daily Challenge buckets
  const dailyBuckets = new Map<string, Map<string, { score: number; firstTs: number; acc: PlayerAcc }>>();
  for (const row of cleanedRows) {
    if (!validSet.has(row.gameId)) continue;
    const sc = Number(row.score) || 0;
    if (sc <= 0) continue;
    const acc = ensurePlayer(row.userId, row.nickname, row.timestamp, Boolean(row.isSeeded));
    if (!acc) continue;

    const prev = acc.bestByGame[row.gameId];
    if (!prev || sc > prev.score) {
      acc.bestByGame[row.gameId] = { score: sc, ts: row.timestamp };
    }

    if (row.mode === 'daily' && row.dailyDate && sc >= getGameMinDailyScore(row.gameId)) {
      const bKey = `${row.dailyDate}::${row.gameId}`;
      let bucket = dailyBuckets.get(bKey);
      if (!bucket) {
        bucket = new Map();
        dailyBuckets.set(bKey, bucket);
      }
      const cur = bucket.get(acc.key);
      if (!cur || sc > cur.score) {
        bucket.set(acc.key, {
          score: sc,
          firstTs: cur ? Math.min(cur.firstTs, row.timestamp) : row.timestamp,
          acc,
        });
      }
    }
  }

  // Compute Mastery GP + Per-game Top-10 Standing GP
  const byGameStandings = new Map<GameId, Array<{ acc: PlayerAcc; score: number; ts: number }>>();
  for (const acc of byPlayer.values()) {
    for (const gid of gameIds) {
      const best = acc.bestByGame[gid];
      if (!best || best.score <= 0) continue;
      acc.masteryGp += computeGameMasteryGp(gid, best.score);
      if (period === 'all' || period === 'weekly') {
        let arr = byGameStandings.get(gid);
        if (!arr) {
          arr = [];
          byGameStandings.set(gid, arr);
        }
        arr.push({ acc, score: best.score, ts: best.ts });
      }
    }
  }

  for (const arr of byGameStandings.values()) {
    arr.sort((a, b) => b.score - a.score || a.ts - b.ts);
    const participants = arr.length;
    arr.slice(0, 10).forEach((item, idx) => {
      const rank = idx + 1;
      item.acc.standingGp += getStandingBonusGp(rank, participants);
      if (rank <= 3 && participants >= 2) {
        item.acc.top3Crowns += 1;
      }
    });
  }

  // 2) Daily Challenge GP
  for (const bucket of dailyBuckets.values()) {
    const ranked = Array.from(bucket.values()).sort(
      (a, b) => b.score - a.score || a.firstTs - b.firstTs
    );
    const participants = ranked.length;
    ranked.forEach((item, idx) => {
      const rank = idx + 1;
      item.acc.dailyGp += getDailyChallengeGp(rank, participants);
      if (rank <= 3 && participants >= 2) item.acc.top3Crowns += 1;
    });
  }

  // 3) Daily Marathon / Gauntlet GP
  if (options?.gauntlets && options.gauntlets.length > 0) {
    const byDay = new Map<string, Map<string, { score: number; firstTs: number; acc: PlayerAcc }>>();
    for (const g of options.gauntlets) {
      if (g.totalScore < MODE_GP_REWARDS.dailyGauntlet.minScore) continue;
      const acc = ensurePlayer(g.userId, g.nickname, g.timestamp, false);
      if (!acc) continue;
      let dayMap = byDay.get(g.dailyDate);
      if (!dayMap) {
        dayMap = new Map();
        byDay.set(g.dailyDate, dayMap);
      }
      const cur = dayMap.get(acc.key);
      if (!cur || g.totalScore > cur.score) {
        dayMap.set(acc.key, {
          score: g.totalScore,
          firstTs: cur ? Math.min(cur.firstTs, g.timestamp) : g.timestamp,
          acc,
        });
      }
    }
    for (const dayMap of byDay.values()) {
      const ranked = Array.from(dayMap.values()).sort(
        (a, b) => b.score - a.score || a.firstTs - b.firstTs
      );
      const participants = ranked.length;
      ranked.forEach((item, idx) => {
        const rank = idx + 1;
        item.acc.gauntletGp += getDailyGauntletGp(rank, participants);
        if (rank <= 3 && participants >= 2) item.acc.top3Crowns += 1;
      });
    }
  }

  // 4) Weekly Cup GP
  if (options?.cups && options.cups.length > 0) {
    const byCup = new Map<string, Map<string, { score: number; firstTs: number; acc: PlayerAcc }>>();
    for (const c of options.cups) {
      if (c.totalScore < MODE_GP_REWARDS.weeklyCup.minScore) continue;
      const acc = ensurePlayer(c.userId, c.nickname, c.timestamp, false);
      if (!acc) continue;
      let cupMap = byCup.get(c.cupKey);
      if (!cupMap) {
        cupMap = new Map();
        byCup.set(c.cupKey, cupMap);
      }
      const cur = cupMap.get(acc.key);
      if (!cur || c.totalScore > cur.score) {
        cupMap.set(acc.key, {
          score: c.totalScore,
          firstTs: cur ? Math.min(cur.firstTs, c.timestamp) : c.timestamp,
          acc,
        });
      }
    }
    for (const cupMap of byCup.values()) {
      const ranked = Array.from(cupMap.values()).sort(
        (a, b) => b.score - a.score || a.firstTs - b.firstTs
      );
      const participants = ranked.length;
      ranked.forEach((item, idx) => {
        const rank = idx + 1;
        item.acc.cupGp += getWeeklyCupGp(rank, participants);
        if (rank <= 3 && participants >= 2) item.acc.top3Crowns += 1;
      });
    }
  }

  // 5) Hourly Live Arenas (Rush & KotH) — completed hours only, capped 300 GP/day/mode
  if (options?.arenas && options.arenas.length > 0) {
    const curRushSlot = getCurrentHourlyRushSlot().slotKey;
    const curKothSlot = getCurrentKothSession().slotKey;
    const curHourStartMs = Math.floor(Date.now() / 3_600_000) * 3_600_000;

    const bySlot = new Map<
      string,
      { mode: 'rush' | 'koth'; items: Array<{ acc: PlayerAcc; score: number; ts: number }> }
    >();
    for (const a of options.arenas) {
      if (!a.userId || a.primaryScore <= 0) continue;
      if (a.mode === 'rush' && (a.slotKey === curRushSlot || a.timestamp >= curHourStartMs)) continue;
      if (a.mode === 'koth' && a.slotKey === curKothSlot) continue;
      const acc = ensurePlayer(a.userId, a.nickname, a.timestamp, false);
      if (!acc) continue;
      const sKey = `${a.mode}::${a.slotKey}::${a.gameId}`;
      let slot = bySlot.get(sKey);
      if (!slot) {
        slot = { mode: a.mode, items: [] };
        bySlot.set(sKey, slot);
      }
      slot.items.push({ acc, score: a.primaryScore, ts: a.timestamp });
    }

    const dailyArenaCapTracker = new Map<string, number>();
    for (const slot of bySlot.values()) {
      slot.items.sort((a, b) => b.score - a.score || a.ts - b.ts);
      const participants = slot.items.length;
      const cap =
        slot.mode === 'koth'
          ? MODE_GP_REWARDS.hourlyKoth.dailyCap
          : MODE_GP_REWARDS.hourlyRush.dailyCap;
      slot.items.forEach((item, idx) => {
        const rank = idx + 1;
        const rawGp = getLiveArenaSlotGp(slot.mode, rank, participants);
        if (rawGp > 0) {
          const d = new Date(item.ts);
          const dayStr = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
          const capKey = `${item.acc.key}::${slot.mode}::${dayStr}`;
          const used = dailyArenaCapTracker.get(capKey) ?? 0;
          const allowed = Math.max(0, Math.min(rawGp, cap - used));
          if (allowed > 0) {
            item.acc.arenaGp += allowed;
            dailyArenaCapTracker.set(capKey, used + allowed);
          }
        }
        if (rank === 1 && participants >= 2) {
          item.acc.top3Crowns += 1;
        }
      });
    }
  }

  // 6) Weekly Champions GP (all period only)
  if (period === 'all' && options?.weeklyChamps && options.weeklyChamps.length > 0) {
    for (const wc of options.weeklyChamps) {
      const acc = ensurePlayer(wc.userId, wc.nickname, wc.timestamp, false);
      if (!acc) continue;
      acc.weeklyChampGp += MODE_GP_REWARDS.weeklyChampion;
      acc.top3Crowns += 1;
    }
  }

  const totalGames = gameIds.length;
  const list: GlobalScoreEntry[] = [];
  for (const acc of byPlayer.values()) {
    const gamesPlayed = Object.keys(acc.bestByGame).length;
    const totalGp =
      acc.masteryGp +
      acc.standingGp +
      acc.dailyGp +
      acc.gauntletGp +
      acc.cupGp +
      acc.arenaGp +
      acc.weeklyChampGp;
    if (totalGp > 0) {
      list.push({
        id: `global-${acc.key}`,
        userId: acc.userId,
        nickname: acc.nickname,
        totalScore: totalGp,
        gamesPlayed,
        totalGames,
        timestamp: acc.latestTs,
        isSeeded: acc.isSeeded,
        top3Crowns: acc.top3Crowns,
        breakdown: {
          totalGp,
          masteryGp: acc.masteryGp,
          standingGp: acc.standingGp,
          dailyGp: acc.dailyGp,
          gauntletGp: acc.gauntletGp,
          cupGp: acc.cupGp,
          arenaGp: acc.arenaGp,
          weeklyChampGp: acc.weeklyChampGp,
          top3Crowns: acc.top3Crowns,
        },
      });
    }
  }

  list.sort(
    (a, b) =>
      b.totalScore - a.totalScore ||
      (b.top3Crowns ?? 0) - (a.top3Crowns ?? 0) ||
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
  const flat: RawScoreForGlobal[] = [];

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
  return aggregateGlobalEntries(flat, gameIds, { period });
}

// ============================================================================
// Lightweight Global Rank Index Cache (for instant #N badges across all screens)
// ============================================================================
export interface GlobalRankSnapshot {
  entries: GlobalScoreEntry[];
  byUserId: Map<string, GlobalScoreEntry>;
  byNick: Map<string, GlobalScoreEntry>;
  fetchedAt: number;
}

let cachedRankSnapshot: GlobalRankSnapshot | null = null;
let inflightRankPromise: Promise<GlobalRankSnapshot> | null = null;
const RANK_CACHE_TTL_MS = 20_000;

export function invalidateGlobalRankCache(): void {
  cachedRankSnapshot = null;
}

function buildSnapshot(entries: GlobalScoreEntry[]): GlobalRankSnapshot {
  const byUserId = new Map<string, GlobalScoreEntry>();
  const byNick = new Map<string, GlobalScoreEntry>();
  for (const e of entries) {
    if (e.userId) byUserId.set(e.userId, e);
    const nk = e.nickname.trim().toLowerCase();
    if (nk && !byNick.has(nk)) byNick.set(nk, e);
  }
  return { entries, byUserId, byNick, fetchedAt: Date.now() };
}

export function getCachedGlobalRank(
  userId?: string | null,
  nickname?: string | null
): number | null {
  if (!cachedRankSnapshot) return null;
  if (userId) {
    const found = cachedRankSnapshot.byUserId.get(userId);
    if (found?.rank) return found.rank;
  }
  if (nickname) {
    const found = cachedRankSnapshot.byNick.get(nickname.trim().toLowerCase());
    if (found?.rank) return found.rank;
  }
  return null;
}

export function getCachedGlobalEntry(
  userId?: string | null,
  nickname?: string | null
): GlobalScoreEntry | null {
  if (!cachedRankSnapshot) return null;
  if (userId) {
    const found = cachedRankSnapshot.byUserId.get(userId);
    if (found) return found;
  }
  if (nickname) {
    const found = cachedRankSnapshot.byNick.get(nickname.trim().toLowerCase());
    if (found) return found;
  }
  return null;
}

export async function fetchGlobalRankSnapshot(
  gameIds: GameId[],
  currentUserId?: string | null,
  force = false
): Promise<GlobalRankSnapshot> {
  if (
    !force &&
    cachedRankSnapshot &&
    Date.now() - cachedRankSnapshot.fetchedAt < RANK_CACHE_TTL_MS
  ) {
    return cachedRankSnapshot;
  }
  if (!force && inflightRankPromise) return inflightRankPromise;

  inflightRankPromise = fetchGlobalLeaderboard(gameIds, 100, 'all', currentUserId)
    .then((res) => {
      const snap = buildSnapshot(res.allEntries.length > 0 ? res.allEntries : res.entries);
      cachedRankSnapshot = snap;
      return snap;
    })
    .finally(() => {
      inflightRankPromise = null;
    });

  return inflightRankPromise;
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

  // 1) Try unified server-side v3 RPC first (Mastery + Standings + Daily + Marathon + Cup + Live Arenas + Weekly Champs!)
  if (!rpcMissing.has('get_global_leaderboard_v3')) {
    try {
      const { data, error } = await supabase.rpc('get_global_leaderboard_v3', {
        p_period: period,
        p_limit: Math.max(limit, 50),
        p_user_id: currentUserId ?? null,
      });

      if (!error && Array.isArray(data)) {
        const mapped: GlobalScoreEntry[] = (
          data as Array<{
            rank_num: number;
            user_id: string | null;
            nickname: string;
            total_gp: number;
            mastery_gp: number;
            standing_gp: number;
            daily_gp: number;
            gauntlet_gp: number;
            cup_gp: number;
            arena_gp: number;
            weekly_champ_gp: number;
            games_played: number;
            top3_crowns: number;
            latest_at: string;
          }>
        ).map((r) => {
          const totalGp = Number(r.total_gp) || 0;
          const top3Crowns = Number(r.top3_crowns) || 0;
          return {
            id: `global-${r.user_id ?? r.nickname}`,
            userId: r.user_id,
            nickname: r.nickname,
            totalScore: totalGp,
            gamesPlayed: Number(r.games_played) || 0,
            totalGames: gameIds.length,
            timestamp: Date.parse(r.latest_at) || Date.now(),
            rank: Number(r.rank_num) || undefined,
            isSeeded: false,
            top3Crowns,
            breakdown: {
              totalGp,
              masteryGp: Number(r.mastery_gp) || 0,
              standingGp: Number(r.standing_gp) || 0,
              dailyGp: Number(r.daily_gp) || 0,
              gauntletGp: Number(r.gauntlet_gp) || 0,
              cupGp: Number(r.cup_gp) || 0,
              arenaGp: Number(r.arena_gp) || 0,
              weeklyChampGp: Number(r.weekly_champ_gp) || 0,
              top3Crowns,
            },
          };
        });
        const filtered = dropShadowedAnonymous(mapped);
        const reranked =
          filtered.length < mapped.length
            ? filtered.map((item, idx) => ({ ...item, rank: idx + 1 }))
            : filtered;
        if (period === 'all') {
          cachedRankSnapshot = buildSnapshot(reranked);
        }
        const topEntries = reranked.filter((m) => (m.rank ?? 999) <= limit).slice(0, limit);
        return {
          entries: topEntries,
          allEntries: reranked,
          source: 'online',
        };
      }
      if (isRpcNotFoundError(error)) {
        rpcMissing.add('get_global_leaderboard_v3');
      }
    } catch {
      // fall through to full client-side multi-mode GP aggregation
    }
  }

  // 2) Full client-side multi-mode GP aggregation (works immediately even before v7 SQL migration is run!)
  try {
    const PAGE_SIZE = 1000;
    const MAX_PAGES = 6;
    const cutoff = getPeriodCutoffMs(period);
    const cutoffIso = cutoff !== null ? new Date(cutoff).toISOString() : null;

    type ScoreWithModeRow = ScoreRow & { mode?: string | null; daily_date?: string | null };
    const allScoreRows: ScoreWithModeRow[] = [];

    for (let page = 0; page < MAX_PAGES; page++) {
      const from = page * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      let query = supabase
        .from('scores')
        .select('id, game_id, user_id, nickname, score, mode, daily_date, created_at');
      if (cutoffIso) {
        query = query.gte('created_at', cutoffIso);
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

      const chunk = (data ?? []) as ScoreWithModeRow[];
      allScoreRows.push(...chunk);
      if (chunk.length < PAGE_SIZE) break;
    }

    // Fetch mode tables in parallel (silently skip if a table doesn't exist yet)
    const [gauntletRes, cupRes, arenaRes, weeklyChampRes] = await Promise.all([
      (async () => {
        try {
          let q = supabase
            .from('gauntlet_runs')
            .select('user_id, nickname, daily_date, total_score, created_at')
            .gte('total_score', MODE_GP_REWARDS.dailyGauntlet.minScore)
            .limit(2000);
          if (cutoffIso) q = q.gte('created_at', cutoffIso);
          const { data, error } = await q;
          if (error || !data) return [] as RawGauntletForGlobal[];
          return (
            data as Array<{
              user_id: string | null;
              nickname: string;
              daily_date: string;
              total_score: number;
              created_at: string;
            }>
          ).map((r) => ({
            userId: r.user_id,
            nickname: r.nickname,
            dailyDate: r.daily_date,
            totalScore: Number(r.total_score) || 0,
            timestamp: Date.parse(r.created_at) || Date.now(),
          }));
        } catch {
          return [] as RawGauntletForGlobal[];
        }
      })(),
      (async () => {
        try {
          let q = supabase
            .from('weekend_cup_runs')
            .select('user_id, nickname, cup_key, total_score, created_at')
            .gte('total_score', MODE_GP_REWARDS.weeklyCup.minScore)
            .limit(2000);
          if (cutoffIso) q = q.gte('created_at', cutoffIso);
          const { data, error } = await q;
          if (error || !data) return [] as RawCupForGlobal[];
          return (
            data as Array<{
              user_id: string;
              nickname: string;
              cup_key: string;
              total_score: number;
              created_at: string;
            }>
          ).map((r) => ({
            userId: r.user_id,
            nickname: r.nickname,
            cupKey: r.cup_key,
            totalScore: Number(r.total_score) || 0,
            timestamp: Date.parse(r.created_at) || Date.now(),
          }));
        } catch {
          return [] as RawCupForGlobal[];
        }
      })(),
      (async () => {
        try {
          let q = supabase
            .from('live_arena_scores')
            .select('mode, slot_key, game_id, user_id, nickname, primary_score, updated_at')
            .gt('primary_score', 0)
            .limit(3000);
          if (cutoffIso) q = q.gte('updated_at', cutoffIso);
          const { data, error } = await q;
          if (error || !data) return [] as RawArenaForGlobal[];
          return (
            data as Array<{
              mode: 'rush' | 'koth';
              slot_key: string;
              game_id: string;
              user_id: string | null;
              nickname: string;
              primary_score: number;
              updated_at: string;
            }>
          ).map((r) => ({
            mode: r.mode,
            slotKey: r.slot_key,
            gameId: r.game_id,
            userId: r.user_id,
            nickname: r.nickname,
            primaryScore: Number(r.primary_score) || 0,
            timestamp: Date.parse(r.updated_at) || Date.now(),
          }));
        } catch {
          return [] as RawArenaForGlobal[];
        }
      })(),
      (async () => {
        if (period !== 'all') return [] as RawWeeklyChampForGlobal[];
        try {
          const { data, error } = await supabase
            .from('weekly_champions')
            .select('user_id, nickname, awarded_at')
            .limit(200);
          if (error || !data) return [] as RawWeeklyChampForGlobal[];
          return (
            data as Array<{
              user_id: string | null;
              nickname: string;
              awarded_at: string;
            }>
          ).map((r) => ({
            userId: r.user_id,
            nickname: r.nickname,
            timestamp: Date.parse(r.awarded_at) || Date.now(),
          }));
        } catch {
          return [] as RawWeeklyChampForGlobal[];
        }
      })(),
    ]);

    const mappedScores: RawScoreForGlobal[] = allScoreRows.map((row) => {
      const ts = Date.parse(row.created_at);
      return {
        id: `sb-${row.id}`,
        gameId: row.game_id as GameId,
        userId: row.user_id ?? null,
        nickname: row.nickname,
        score: Number(row.score) || 0,
        timestamp: Number.isFinite(ts) ? ts : Date.now(),
        mode: row.mode ?? 'normal',
        dailyDate: row.daily_date ?? null,
        isSeeded: false,
      };
    });

    const allEntries = aggregateGlobalEntries(mappedScores, gameIds, {
      period,
      gauntlets: gauntletRes,
      cups: cupRes,
      arenas: arenaRes,
      weeklyChamps: weeklyChampRes,
    });

    if (period === 'all') {
      cachedRankSnapshot = buildSnapshot(allEntries);
    }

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
