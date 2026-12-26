import { supabase } from '../lib/supabase';
import type { GameId } from '../types/arcade';
import type { PartyRoomSettings } from '../services/partyRoom';

const LEGACY_DUEL_HISTORY_KEY = 'reflexa_duel_history_v1';
const STALE_PARTY_MATCH_MS = 12 * 60 * 1000; // 12 min — no custom room match stays live forever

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

function isPlayerFinished(p: DuelPlayerRecord): boolean {
  return Boolean(p.isBot || p.finishedMatch || p.afk || p.disconnected);
}

/**
 * Merges two snapshots of the same Private Room match so neither local Realtime updates
 * (e.g. from an anonymous guest rival) nor remote DB rows ever overwrite completed scores.
 */
function mergeMatchRecords(base: DuelMatchRecord, incoming: DuelMatchRecord): DuelMatchRecord {
  const byId = new Map<string, DuelPlayerRecord>();
  for (const p of base.players) {
    byId.set(p.id, { ...p, perGame: { ...p.perGame } });
  }
  for (const p of incoming.players) {
    const old = byId.get(p.id);
    if (!old) {
      byId.set(p.id, { ...p, perGame: { ...p.perGame } });
    } else {
      const mergedPerGame: Partial<Record<GameId, DuelPlayerGameStat>> = { ...old.perGame };
      for (const [gid, st] of Object.entries(p.perGame) as Array<[GameId, DuelPlayerGameStat | undefined]>) {
        if (!st) continue;
        const prevSt = mergedPerGame[gid];
        if (!prevSt || st.score >= prevSt.score) {
          mergedPerGame[gid] = st;
        }
      }
      const nextFinished = isPlayerFinished(old) || isPlayerFinished(p);
      byId.set(p.id, {
        ...old,
        ...p,
        name: p.name || old.name,
        totalScore:
          p.finishedMatch && !old.finishedMatch
            ? p.totalScore
            : old.finishedMatch && !p.finishedMatch
              ? old.totalScore
              : Math.max(old.totalScore, p.totalScore),
        finishedMatch: nextFinished,
        afk: Boolean(old.afk || p.afk),
        disconnected: Boolean(old.disconnected || p.disconnected),
        perGame: mergedPerGame,
      });
    }
  }

  const selfPlayerId = incoming.selfPlayerId ?? base.selfPlayerId;
  const evalRes = recomputeOutcomeAndRanks(Array.from(byId.values()), selfPlayerId);
  const allFinished = evalRes.players.every((p) => isPlayerFinished(p));

  return {
    ...base,
    ...incoming,
    id: incoming.matchId || base.matchId || incoming.id || base.id,
    matchId: incoming.matchId || base.matchId,
    playedAt: Math.min(base.playedAt || Date.now(), incoming.playedAt || Date.now()),
    mode: evalRes.players.length <= 2 ? '1v1' : 'party',
    outcome: evalRes.outcome,
    selfScore: evalRes.selfScore,
    selfPlayerId,
    games: incoming.games.length >= base.games.length ? incoming.games : base.games,
    players: evalRes.players,
    settings: incoming.settings ?? base.settings,
    isComplete: Boolean(base.isComplete || incoming.isComplete || allFinished),
    synced: Boolean(base.synced || incoming.synced),
  };
}

/**
 * Heals stale Private Room matches (>12m old) that were left as "In Progress" because a guest
 * rival closed their tab or finished after the host left the room.
 */
function finalizeIfStale(record: DuelMatchRecord): { record: DuelMatchRecord; healed: boolean } {
  const allFinished = record.players.every((p) => isPlayerFinished(p));
  if (record.isComplete !== false && allFinished) {
    return { record: { ...record, isComplete: true }, healed: false };
  }
  if (allFinished) {
    return { record: { ...record, isComplete: true }, healed: true };
  }
  const ageMs = Date.now() - (record.playedAt || 0);
  if (ageMs < STALE_PARTY_MATCH_MS) {
    return { record, healed: false };
  }
  const updatedPlayers = record.players.map((p) => {
    if (isPlayerFinished(p)) return p;
    const hadNoData = p.totalScore === 0 && Object.keys(p.perGame || {}).length === 0;
    return {
      ...p,
      finishedMatch: true,
      disconnected: Boolean(p.disconnected || (!p.afk && hadNoData)),
    };
  });
  const evalRes = recomputeOutcomeAndRanks(updatedPlayers, record.selfPlayerId);
  return {
    record: {
      ...record,
      outcome: evalRes.outcome,
      selfScore: evalRes.selfScore,
      players: evalRes.players,
      isComplete: true,
    },
    healed: true,
  };
}

export function getLocalDuelHistory(userId?: string | null): DuelMatchRecord[] {
  try {
    const raw = localStorage.getItem(getDuelHistoryStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DuelMatchRecord[];
    if (!Array.isArray(parsed)) return [];
    let anyHealed = false;
    const cleaned = parsed.map((m) => {
      const res = finalizeIfStale(m);
      if (res.healed) anyHealed = true;
      return res.record;
    });
    if (anyHealed) {
      try {
        localStorage.setItem(getDuelHistoryStorageKey(userId), JSON.stringify(cleaned));
      } catch {
        // ignore storage errors
      }
    }
    return cleaned;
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

  const merged = prev ? mergeMatchRecords(prev, record) : record;
  const nextRecord = finalizeIfStale(merged).record;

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

/**
 * Patches an already-saved Private Room match when a rival finishes after you left the podium
 * (e.g. while you already clicked Rematch Lobby or opened Match History).
 */
export async function patchDuelMatchPlayerFinish(
  matchId: string,
  playerUpdate: {
    id: string;
    name: string;
    totalScore: number;
    finishedMatch: boolean;
    afk?: boolean;
    disconnected?: boolean;
    perGame?: Partial<Record<GameId, DuelPlayerGameStat>>;
  },
  userId?: string | null
): Promise<boolean> {
  if (!matchId) return false;
  const existing = getLocalDuelHistory(userId);
  const target = existing.find((m) => (m.matchId || m.id) === matchId);
  if (!target) return false;

  const patched = mergeMatchRecords(target, {
    ...target,
    players: [
      {
        id: playerUpdate.id,
        name: playerUpdate.name,
        totalScore: playerUpdate.totalScore,
        rank: 1,
        finishedMatch: playerUpdate.finishedMatch,
        afk: playerUpdate.afk,
        disconnected: playerUpdate.disconnected,
        perGame: playerUpdate.perGame ?? {},
      },
    ],
  });
  await saveDuelMatch(patched, userId);
  return true;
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
  const afterLocal = saveDuelMatchLocal(record, userId);
  const canonical =
    afterLocal.find((m) => (m.matchId || m.id) === (record.matchId || record.id)) ?? record;
  if (!supabase || !userId) return;

  const isComplete =
    canonical.isComplete ?? canonical.players.every((p) => isPlayerFinished(p));

  // Prefer v3.1 async upsert RPC (with optional settings_json), falling back cleanly if older RPC is installed
  try {
    const rpcPayload: Record<string, unknown> = {
      p_match_id: canonical.matchId || canonical.id,
      p_room_code: canonical.roomCode,
      p_mode: canonical.mode,
      p_outcome: canonical.outcome,
      p_self_score: Math.max(0, Math.floor(canonical.selfScore)),
      p_games_json: canonical.games,
      p_players_json: canonical.players,
      p_is_complete: isComplete,
      p_player_key: canonical.selfPlayerId ?? null,
    };
    if (canonical.settings) {
      rpcPayload.p_settings_json = canonical.settings;
    }
    const { data, error } = await supabase.rpc('record_party_player_finish', rpcPayload);
    if (!error && data === true) {
      saveDuelMatchLocal({ ...canonical, synced: true, isComplete }, userId);
      return;
    }
    // Retry without p_settings_json in case the v3.1 migration hasn't been run yet
    if (error && canonical.settings) {
      delete rpcPayload.p_settings_json;
      const retry = await supabase.rpc('record_party_player_finish', rpcPayload);
      if (!retry.error && retry.data === true) {
        saveDuelMatchLocal({ ...canonical, synced: true, isComplete }, userId);
        return;
      }
    }
  } catch {
    // fall through to direct insert if RPC not yet installed
  }

  try {
    const { error } = await supabase.from('party_matches').insert({
      user_id: userId,
      room_code: canonical.roomCode,
      mode: canonical.mode,
      outcome: canonical.outcome,
      self_score: Math.max(0, Math.floor(canonical.selfScore)),
      games_json: canonical.games,
      players_json: canonical.players,
      played_at: new Date(canonical.playedAt).toISOString(),
    });
    if (!error) {
      saveDuelMatchLocal({ ...canonical, synced: true, isComplete }, userId);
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

  const mergeRemoteAndLocal = (remote: DuelMatchRecord[]): DuelMatchRecord[] => {
    const byKey = new Map<string, { rec: DuelMatchRecord; remoteWasIncomplete: boolean }>();
    const toSyncBack: DuelMatchRecord[] = [];

    for (const r of remote) {
      const k = r.matchId || `${r.roomCode}:${Math.floor(r.playedAt / 60000)}`;
      byKey.set(k, { rec: r, remoteWasIncomplete: r.isComplete === false });
    }
    for (const loc of local) {
      const k = loc.matchId || `${loc.roomCode}:${Math.floor(loc.playedAt / 60000)}`;
      const hit = byKey.get(k);
      if (hit) {
        hit.rec = mergeMatchRecords(hit.rec, loc);
      } else {
        byKey.set(k, { rec: loc, remoteWasIncomplete: false });
      }
    }

    const out: DuelMatchRecord[] = [];
    for (const entry of byKey.values()) {
      const { record: finalRec, healed } = finalizeIfStale(entry.rec);
      out.push(finalRec);
      if (entry.remoteWasIncomplete && (finalRec.isComplete || healed)) {
        toSyncBack.push(finalRec);
      }
    }

    // Push healed/completed records back to Supabase so stale "DEVAM EDİYOR" rows finalize permanently
    for (const rec of toSyncBack.slice(0, 5)) {
      void saveDuelMatch(rec, userId);
    }

    out.sort((a, b) => b.playedAt - a.playedAt);
    return out.slice(0, 50);
  };

  // Try merged async RPC first so early leavers see rivals' final completed scores!
  try {
    const { data, error } = await supabase.rpc('get_my_party_matches', { p_limit: 40 });
    if (!error && Array.isArray(data)) {
      return mergeRemoteAndLocal(mapRows(data));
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
    return mergeRemoteAndLocal(mapRows(data));
  } catch {
    return local;
  }
}
