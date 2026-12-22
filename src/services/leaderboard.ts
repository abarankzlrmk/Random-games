import { isLocalTestMode, supabase } from '../lib/supabase';
import type { GameId, ScoreEntry } from '../types/arcade';
import { getLeaderboard, getTopScore } from '../utils/storage';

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
  'bottle-streak',
  'razor-gap',
  'perfect-stack',
  'pulse-lock',
  'blade-orbit',
  'overcharge-gauge',
]);

const MAX_SCORE_LIMIT = 500000;
const MAX_COMBO_LIMIT = 500;
const DUPLICATE_WINDOW_MS = 3000;
const GAME_COOLDOWN_MS = 1200;

interface ScoreRow {
  id: string | number;
  game_id: string;
  nickname: string;
  score: number;
  max_combo: number | null;
  created_at: string;
}

const lastGameSubmitAt = new Map<GameId, number>();
let lastSubmitFingerprint = { key: '', at: 0 };

function sanitizeNickname(raw: string): string {
  // Strip control characters and collapse whitespace
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  return cleaned;
}

function mapRowToEntry(row: ScoreRow): ScoreEntry {
  const ts = Date.parse(row.created_at);
  return {
    id: `sb-${row.id}`,
    nickname: row.nickname,
    score: Number(row.score) || 0,
    maxCombo: Number(row.max_combo) || 0,
    timestamp: Number.isFinite(ts) ? ts : Date.now(),
    isSeeded: false,
  };
}

function dedupeBestPerPlayer(entries: ScoreEntry[], limit: number): ScoreEntry[] {
  const seen = new Set<string>();
  const result: ScoreEntry[] = [];
  for (const entry of entries) {
    const key = entry.nickname.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(entry);
    if (result.length >= limit) break;
  }
  return result;
}

export async function fetchLeaderboard(
  gameId: GameId,
  limit = 15
): Promise<LeaderboardFetchResult> {
  if (isLocalTestMode || !supabase || !VALID_GAME_IDS.has(gameId)) {
    return { entries: getLeaderboard(gameId), source: 'local' };
  }

  try {
    const { data, error } = await supabase
      .from('scores')
      .select('id, game_id, nickname, score, max_combo, created_at')
      .eq('game_id', gameId)
      .order('score', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(Math.max(limit * 4, 60));

    if (error) {
      return {
        entries: getLeaderboard(gameId),
        source: 'local',
        error: error.message,
      };
    }

    const mapped = ((data ?? []) as ScoreRow[]).map(mapRowToEntry);
    const deduped = dedupeBestPerPlayer(mapped, limit);
    return { entries: deduped, source: 'online' };
  } catch (err) {
    return {
      entries: getLeaderboard(gameId),
      source: 'local',
      error: err instanceof Error ? err.message : 'Ağ hatası',
    };
  }
}

export async function submitScoreOnline(
  gameId: GameId,
  nickname: string,
  score: number,
  maxCombo: number
): Promise<SubmitScoreOnlineResult> {
  if (isLocalTestMode || !supabase) {
    return {
      synced: false,
      source: 'local',
      onlineRank: null,
      onlineTopScore: null,
    };
  }

  // Sanity checks
  if (!VALID_GAME_IDS.has(gameId)) {
    return {
      synced: false,
      source: 'local',
      onlineRank: null,
      onlineTopScore: null,
      error: 'Geçersiz oyun kimliği',
    };
  }

  const cleanNick = sanitizeNickname(nickname);
  if (cleanNick.length < 2) {
    return {
      synced: false,
      source: 'local',
      onlineRank: null,
      onlineTopScore: null,
      error: 'Geçersiz takma ad',
    };
  }

  const cleanScore = Math.floor(score);
  if (!Number.isFinite(cleanScore) || cleanScore <= 0 || cleanScore > MAX_SCORE_LIMIT) {
    return {
      synced: false,
      source: 'local',
      onlineRank: null,
      onlineTopScore: null,
      error: 'Geçersiz skor',
    };
  }

  const cleanCombo = Math.max(0, Math.min(MAX_COMBO_LIMIT, Math.floor(maxCombo || 0)));

  // Anti-spam duplicate burst guard
  const now = Date.now();
  const fingerprint = `${gameId}:${cleanNick.toLowerCase()}:${cleanScore}`;
  if (
    lastSubmitFingerprint.key === fingerprint &&
    now - lastSubmitFingerprint.at < DUPLICATE_WINDOW_MS
  ) {
    return {
      synced: false,
      source: 'online',
      onlineRank: null,
      onlineTopScore: null,
      error: 'Yinelenen skor engellendi',
    };
  }

  const prevGameAt = lastGameSubmitAt.get(gameId) ?? 0;
  if (now - prevGameAt < GAME_COOLDOWN_MS) {
    return {
      synced: false,
      source: 'online',
      onlineRank: null,
      onlineTopScore: null,
      error: 'Çok hızlı gönderim',
    };
  }

  lastSubmitFingerprint = { key: fingerprint, at: now };
  lastGameSubmitAt.set(gameId, now);

  try {
    const { error } = await supabase.from('scores').insert({
      game_id: gameId,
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
      (e) => e.nickname.trim().toLowerCase() === cleanNick.toLowerCase()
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
      error: err instanceof Error ? err.message : 'Ağ hatası',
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

  if (isLocalTestMode || !supabase) {
    return { topByGame: localMap, source: 'local' };
  }

  try {
    const results = await Promise.all(
      gameIds.map(async (id) => {
        const { data, error } = await supabase!
          .from('scores')
          .select('id, game_id, nickname, score, max_combo, created_at')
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
