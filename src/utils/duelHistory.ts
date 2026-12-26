import { supabase } from '../lib/supabase';
import type { GameId } from '../types/arcade';
import type { PartyRoomSettings } from '../services/partyRoom';

const LEGACY_DUEL_HISTORY_KEY = 'reflexa_duel_history_v1';

function getDuelHistoryStorageKey(userId?: string | null): string {
  return userId ? `${LEGACY_DUEL_HISTORY_KEY}_${userId}` : `${LEGACY_DUEL_HISTORY_KEY}_guest`;
}

export function clearLegacyDuelHistory(): void {
  try {
    localStorage.removeItem(LEGACY_DUEL_HISTORY_KEY);
  } catch {
    // ignore storage errors
  }
}

export function clearGuestDuelHistory(): void {
  try {
    localStorage.removeItem(`${LEGACY_DUEL_HISTORY_KEY}_guest`);
  } catch {
    // ignore storage errors
  }
}

export interface DuelPlayerGameStat {
  score: number;
  maxCombo: number;
  durationMs: number;
}

export interface DuelPlayerRecord {
  id: string;
  name: string;
  isBot?: boolean;
  isSelf?: boolean;
  totalScore: number;
  rank: number;
  finishedMatch?: boolean;
  afk?: boolean;
  disconnected?: boolean;
  perGame: Partial<Record<GameId, DuelPlayerGameStat>>;
}

export interface DuelMatchRecord {
  id: string;
  matchId?: string;
  roomCode: string;
  playedAt: number;
  mode: '1v1' | 'party';
  outcome: 'win' | 'loss' | 'draw';
  selfScore: number;
  selfPlayerId?: string;
  games: GameId[];
  players: DuelPlayerRecord[];
  settings?: PartyRoomSettings;
  isComplete?: boolean;
  synced?: boolean;
}

function recomputeOutcomeAndRanks(
  players: DuelPlayerRecord[],
  selfPlayerId?: string
): { players: DuelPlayerRecord[]; outcome: 'win' | 'loss' | 'draw'; selfScore: number } {
  const cloned = players.map((p) => ({
    ...p,
    isSelf: selfPlayerId ? p.id === selfPlayerId : p.isSelf,
  }));
  cloned.sort((a, b) => b.totalScore - a.totalScore);
  cloned.forEach((p, idx) => {
    p.rank = idx + 1;
  });

  const selfRec = cloned.find((p) => p.isSelf) ?? cloned[0];
  const topScore = cloned[0]?.totalScore ?? 0;
  const selfScore = selfRec?.totalScore ?? 0;
  const tiedTop = cloned.filter((p) => p.totalScore === topScore).length;
  const outcome: 'win' | 'loss' | 'draw' =
    cloned.length <= 1
      ? 'win'
      : selfScore === topScore
        ? tiedTop > 1
          ? 'draw'
          : 'win'
        : 'loss';

  return { players: cloned, outcome, selfScore };
}

export function getLocalDuelHistory(userId?: string | null): DuelMatchRecord[] {
  try {
    const raw = localStorage.getItem(getDuelHistoryStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DuelMatchRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveDuelMatchLocal(
  record: DuelMatchRecord,
  userId?: string | null
): DuelMatchRecord[] {
  const existing = getLocalDuelHistory(userId);
  const matchKey = record.matchId || record.id;
  const prev = existing.find((m) => (m.matchId || m.id) === matchKey);

  // Merge players with any previous local snapshot of the same match so a rival never disappears
  let nextRecord = record;
  if (prev && prev.players.length > 0) {
    const byId = new Map<string, DuelPlayerRecord>();
    for (const p of prev.players) {
      byId.set(p.id, { ...p });
    }
    for (const p of record.players) {
      const old = byId.get(p.id);
      if (!old) {
        byId.set(p.id, { ...p });
      } else {
        byId.set(p.id, {
          ...old,
          ...p,
          totalScore:
            p.isSelf || p.finishedMatch
              ? p.totalScore
              : Math.max(old.totalScore, p.totalScore),
          finishedMatch: Boolean(old.finishedMatch || p.finishedMatch),
          afk: Boolean(old.afk || p.afk),
          disconnected: Boolean(old.disconnected || p.disconnected),
          perGame: { ...old.perGame, ...p.perGame },
        });
      }
    }
    const mergedPlayers = Array.from(byId.values());
    const evalRes = recomputeOutcomeAndRanks(
      mergedPlayers,
      record.selfPlayerId ?? prev.selfPlayerId
    );
    nextRecord = {
      ...record,
      mode: evalRes.players.length <= 2 ? '1v1' : 'party',
      outcome: evalRes.outcome,
      selfScore: evalRes.selfScore,
      players: evalRes.players,
      isComplete: evalRes.players.every((p) => p.isBot || p.finishedMatch !== false),
    };
  }

  const deduped = [
    nextRecord,
    ...existing.filter((m) => (m.matchId || m.id) !== matchKey),
  ].slice(0, 50);
  try {
    localStorage.setItem(getDuelHistoryStorageKey(userId), JSON.stringify(deduped));
  } catch {
    // ignore storage errors
  }
  return deduped;
}

export async function fetchPartyMatchState(matchId: string): Promise<{
  players: DuelPlayerRecord[];
  isComplete: boolean;
} | null> {
  if (!supabase || !matchId) return null;
  try {
    const { data, error } = await supabase.rpc('get_party_match_state', {
      p_match_id: matchId,
    });
    if (!error && data && typeof data === 'object' && 'players' in data) {
      const d = data as { players?: DuelPlayerRecord[]; isComplete?: boolean };
      if (Array.isArray(d.players)) {
        return {
          players: d.players,
          isComplete: Boolean(d.isComplete),
        };
      }
    }
  } catch {
    // RPC may not exist before migration
  }
  return null;
}

export async function saveDuelMatch(
  record: DuelMatchRecord,
  userId?: string | null
): Promise<void> {
  saveDuelMatchLocal(record, userId);
  if (!supabase || !userId) return;

  const isComplete = record.isComplete ?? record.players.every((p) => p.isBot || p.finishedMatch !== false);

  // Prefer v3.1 async upsert RPC (with optional settings_json), falling back cleanly if older RPC is installed
  try {
    const rpcPayload: Record<string, unknown> = {
      p_match_id: record.matchId || record.id,
      p_room_code: record.roomCode,
      p_mode: record.mode,
      p_outcome: record.outcome,
      p_self_score: Math.max(0, Math.floor(record.selfScore)),
      p_games_json: record.games,
      p_players_json: record.players,
      p_is_complete: isComplete,
      p_player_key: record.selfPlayerId ?? null,
    };
    if (record.settings) {
      rpcPayload.p_settings_json = record.settings;
    }
    const { data, error } = await supabase.rpc('record_party_player_finish', rpcPayload);
    if (!error && data === true) {
      saveDuelMatchLocal({ ...record, synced: true, isComplete }, userId);
      return;
    }
    // Retry without p_settings_json in case the v3.1 migration hasn't been run yet
    if (error && record.settings) {
      delete rpcPayload.p_settings_json;
      const retry = await supabase.rpc('record_party_player_finish', rpcPayload);
      if (!retry.error && retry.data === true) {
        saveDuelMatchLocal({ ...record, synced: true, isComplete }, userId);
        return;
      }
    }
  } catch {
    // fall through to direct insert if RPC not yet installed
  }

  try {
    const { error } = await supabase.from('party_matches').insert({
      user_id: userId,
      room_code: record.roomCode,
      mode: record.mode,
      outcome: record.outcome,
      self_score: Math.max(0, Math.floor(record.selfScore)),
      games_json: record.games,
      players_json: record.players,
      played_at: new Date(record.playedAt).toISOString(),
    });
    if (!error) {
      saveDuelMatchLocal({ ...record, synced: true, isComplete }, userId);
    }
  } catch {
    // Table may not exist yet before SQL migration — local history already saved!
  }
}

export async function fetchDuelHistory(userId?: string | null): Promise<DuelMatchRecord[]> {
  const local = getLocalDuelHistory(userId);
  if (!supabase || !userId) return local;

  const mapRows = (
    rows: Array<{
      id: string | number;
      match_id?: string | null;
      room_code: string;
      mode: '1v1' | 'party';
      outcome: 'win' | 'loss' | 'draw';
      self_score: number;
      games_json: GameId[];
      players_json: DuelPlayerRecord[];
      is_complete?: boolean | null;
      player_key?: string | null;
      settings_json?: PartyRoomSettings | null;
      played_at: string;
    }>
  ): DuelMatchRecord[] =>
    rows.map((r) => {
      const rawPlayers = Array.isArray(r.players_json) ? r.players_json : [];
      const evalRes = recomputeOutcomeAndRanks(rawPlayers, r.player_key ?? undefined);
      return {
        id: r.match_id || `pm-${r.id}`,
        matchId: r.match_id ?? undefined,
        roomCode: r.room_code,
        playedAt: Date.parse(r.played_at) || Date.now(),
        mode: r.mode === 'party' ? 'party' : '1v1',
        outcome: r.player_key ? evalRes.outcome : r.outcome,
        selfScore: r.player_key ? evalRes.selfScore : Number(r.self_score) || 0,
        selfPlayerId: r.player_key ?? undefined,
        games: Array.isArray(r.games_json) ? r.games_json : [],
        players: evalRes.players,
        settings: r.settings_json ?? undefined,
        isComplete: r.is_complete ?? true,
        synced: true,
      };
    });

  // Try merged async RPC first so early leavers see rivals' final completed scores!
  try {
    const { data, error } = await supabase.rpc('get_my_party_matches', { p_limit: 40 });
    if (!error && Array.isArray(data)) {
      const remote = mapRows(data);
      const keys = new Set(remote.map((m) => m.matchId || `${m.roomCode}:${Math.floor(m.playedAt / 60000)}`));
      const merged = [...remote];
      for (const loc of local) {
        const k = loc.matchId || `${loc.roomCode}:${Math.floor(loc.playedAt / 60000)}`;
        if (!keys.has(k)) merged.push(loc);
      }
      merged.sort((a, b) => b.playedAt - a.playedAt);
      return merged.slice(0, 50);
    }
  } catch {
    // fall through
  }

  try {
    const { data, error } = await supabase
      .from('party_matches')
      .select('id, room_code, mode, outcome, self_score, games_json, players_json, played_at')
      .eq('user_id', userId)
      .order('played_at', { ascending: false })
      .limit(40);

    if (error || !data) return local;

    const remote = mapRows(data);
    const keys = new Set(remote.map((m) => `${m.roomCode}:${Math.floor(m.playedAt / 60000)}`));
    const merged = [...remote];
    for (const loc of local) {
      const k = `${loc.roomCode}:${Math.floor(loc.playedAt / 60000)}`;
      if (!keys.has(k)) merged.push(loc);
    }
    merged.sort((a, b) => b.playedAt - a.playedAt);
    return merged.slice(0, 50);
  } catch {
    return local;
  }
}
