import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { GameId } from '../types/arcade';
import type { SpectateFramePayload } from '../utils/spectatorStream';

export type RankedMode = 'marathon' | 'single' | 'sprint';

export interface PlayerEloProfile {
  user_id: string;
  nickname: string;
  elo_marathon: number;
  elo_single: number;
  elo_sprint: number;
  wins_marathon: number;
  losses_marathon: number;
  draws_marathon: number;
  wins_single: number;
  losses_single: number;
  draws_single: number;
  wins_sprint: number;
  losses_sprint: number;
  draws_sprint: number;
}

export interface DuelMatchRow {
  id: string;
  mode: RankedMode;
  seed: string;
  games_json: GameId[];
  player1_id: string;
  player1_name: string;
  player1_elo_before: number;
  player1_score: number | null;
  player1_stats_json: Record<string, unknown> | null;
  player1_finished: boolean;
  player1_elo_delta: number | null;
  player2_id: string;
  player2_name: string;
  player2_elo_before: number;
  player2_score: number | null;
  player2_stats_json: Record<string, unknown> | null;
  player2_finished: boolean;
  player2_elo_delta: number | null;
  winner_id: string | null;
  status: 'active' | 'completed' | 'abandoned';
  end_reason?: 'normal' | 'forfeit' | 'abandoned';
  player1_last_seen_at?: string | null;
  player2_last_seen_at?: string | null;
  player1_finished_at?: string | null;
  player2_finished_at?: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface EloLeaderboardEntry {
  userId: string;
  nickname: string;
  elo: number;
  wins: number;
  losses: number;
  draws: number;
  updatedAt: number;
}

export function getModeElo(profile: PlayerEloProfile | null, mode: RankedMode): number {
  if (!profile) return 1000;
  if (mode === 'marathon') return profile.elo_marathon;
  if (mode === 'single') return profile.elo_single;
  return profile.elo_sprint;
}

export function getModeRecord(
  profile: PlayerEloProfile | null,
  mode: RankedMode
): { wins: number; losses: number; draws: number } {
  if (!profile) return { wins: 0, losses: 0, draws: 0 };
  if (mode === 'marathon') {
    return {
      wins: profile.wins_marathon,
      losses: profile.losses_marathon,
      draws: profile.draws_marathon,
    };
  }
  if (mode === 'single') {
    return {
      wins: profile.wins_single,
      losses: profile.losses_single,
      draws: profile.draws_single,
    };
  }
  return {
    wins: profile.wins_sprint,
    losses: profile.losses_sprint,
    draws: profile.draws_sprint,
  };
}

export async function fetchMyEloProfile(nickname?: string | null): Promise<PlayerEloProfile | null> {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase.rpc('get_my_elo_profile', {
      p_nickname: nickname ?? null,
    });
    if (!error && data && typeof data === 'object') {
      return data as PlayerEloProfile;
    }
  } catch {
    // RPC not installed yet
  }
  return null;
}

export async function joinMatchmakingQueue(
  mode: RankedMode,
  nickname: string,
  maxDiff: number
): Promise<{
  status: 'matched' | 'searching' | 'auth_required' | 'error';
  matchId?: string | null;
  myElo?: number;
  error?: string;
}> {
  if (!supabase) return { status: 'error', error: 'Supabase not configured' };
  try {
    const { data, error } = await supabase.rpc('join_matchmaking_queue', {
      p_mode: mode,
      p_nickname: nickname,
      p_max_diff: maxDiff,
    });
    if (error) {
      return { status: 'error', error: error.message };
    }
    const res = data as { status?: string; matchId?: string | null; myElo?: number };
    if (res.status === 'matched' && res.matchId) {
      return { status: 'matched', matchId: res.matchId, myElo: res.myElo };
    }
    if (res.status === 'searching') {
      return { status: 'searching', matchId: null, myElo: res.myElo };
    }
    if (res.status === 'auth_required') {
      return { status: 'auth_required' };
    }
    return { status: 'error', error: res.status || 'Unknown queue response' };
  } catch (err) {
    return { status: 'error', error: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function leaveMatchmakingQueue(): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.rpc('leave_matchmaking_queue');
  } catch {
    // ignore
  }
}

export async function fetchDuelMatch(
  matchId: string
): Promise<{ match: DuelMatchRow | null; error?: string }> {
  if (!supabase) return { match: null, error: 'Supabase not configured' };

  let lastError: string | undefined;

  for (let attempt = 0; attempt < 3; attempt++) {
    // 1. Prefer SECURITY DEFINER RPC (works even if table GRANTs are restrictive)
    try {
      const { data, error } = await supabase.rpc('get_duel_match', {
        p_match_id: matchId,
      });
      if (!error && data && typeof data === 'object' && 'id' in data) {
        return { match: data as DuelMatchRow };
      }
      if (error && error.code !== 'PGRST202') {
        lastError = error.message;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'RPC error';
    }

    // 2. Fallback to direct table select
    try {
      const { data, error } = await supabase
        .from('duel_matches')
        .select('*')
        .eq('id', matchId)
        .maybeSingle();
      if (!error && data) {
        return { match: data as DuelMatchRow };
      }
      if (error) {
        lastError = error.message;
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error';
    }

    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
    }
  }

  return { match: null, error: lastError };
}

export async function submitDuelResult(
  matchId: string,
  score: number,
  stats: Record<string, unknown>
): Promise<DuelMatchRow | null> {
  if (!supabase) return null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const { data, error } = await supabase.rpc('submit_duel_result', {
        p_match_id: matchId,
        p_score: Math.max(0, Math.floor(score)),
        p_stats_json: stats,
      });
      if (!error && data && typeof data === 'object' && !('error' in data)) {
        return data as DuelMatchRow;
      }
    } catch {
      // retry on transient network error
    }
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
    }
  }
  return null;
}

export async function sendDuelHeartbeat(matchId: string): Promise<{
  ok: boolean;
  player1_last_seen_at?: string;
  player2_last_seen_at?: string;
}> {
  if (!supabase) return { ok: false };
  try {
    const { data, error } = await supabase.rpc('duel_heartbeat', {
      p_match_id: matchId,
    });
    if (!error && data && typeof data === 'object') {
      return data as {
        ok: boolean;
        player1_last_seen_at?: string;
        player2_last_seen_at?: string;
      };
    }
  } catch {
    // RPC may not exist yet before migration
  }
  return { ok: false };
}

export async function claimDuelForfeit(
  matchId: string
): Promise<{ match: DuelMatchRow | null; error?: string }> {
  if (!supabase) return { match: null, error: 'offline' };
  try {
    const { data, error } = await supabase.rpc('claim_duel_forfeit', {
      p_match_id: matchId,
    });
    if (error) return { match: null, error: error.message };
    if (data && typeof data === 'object') {
      if ('error' in data) {
        return { match: null, error: String((data as { error: unknown }).error) };
      }
      return { match: data as DuelMatchRow };
    }
  } catch (err) {
    return { match: null, error: err instanceof Error ? err.message : 'network_error' };
  }
  return { match: null, error: 'unknown' };
}

export async function fetchMyRankedMatches(
  userId: string,
  limit = 30
): Promise<DuelMatchRow[]> {
  if (!supabase || !userId) return [];
  try {
    const { data, error } = await supabase
      .from('duel_matches')
      .select('*')
      .or(`player1_id.eq.${userId},player2_id.eq.${userId}`)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (!error && Array.isArray(data)) {
      return data as DuelMatchRow[];
    }
  } catch {
    // ignore
  }
  return [];
}

export async function fetchEloLeaderboard(
  mode: RankedMode,
  limit = 20
): Promise<{ entries: EloLeaderboardEntry[]; needsSql?: boolean }> {
  if (!supabase) return { entries: [] };
  try {
    const { data, error } = await supabase.rpc('get_elo_leaderboard', {
      p_mode: mode,
      p_limit: limit,
    });
    if (error) {
      const msg = (error.message ?? '').toLowerCase();
      return {
        entries: [],
        needsSql: error.code === 'PGRST202' || msg.includes('could not find'),
      };
    }
    const rows = (data ?? []) as Array<{
      user_id: string;
      nickname: string;
      elo: number;
      wins: number;
      losses: number;
      draws: number;
      updated_at: string;
    }>;
    return {
      entries: rows.map((r) => ({
        userId: r.user_id,
        nickname: r.nickname,
        elo: Number(r.elo) || 1000,
        wins: Number(r.wins) || 0,
        losses: Number(r.losses) || 0,
        draws: Number(r.draws) || 0,
        updatedAt: Date.parse(r.updated_at) || Date.now(),
      })),
    };
  } catch {
    return { entries: [] };
  }
}

export function subscribeToQueueMatched(
  userId: string,
  onMatched: (matchId: string) => void
): () => void {
  if (!supabase) return () => {};
  const ch: RealtimeChannel = supabase
    .channel(`mm-queue-${userId}-${Date.now()}`)
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'matchmaking_queue',
        filter: `user_id=eq.${userId}`,
      },
      (payload) => {
        const next = payload.new as { status?: string; match_id?: string | null };
        if (next.status === 'matched' && next.match_id) {
          onMatched(next.match_id);
        }
      }
    )
    .subscribe();

  return () => {
    void supabase?.removeChannel(ch);
  };
}

export function subscribeToDuelMatch(
  matchId: string,
  selfId: string,
  callbacks: {
    onRowUpdate: (row: DuelMatchRow) => void;
    onLiveRivalScore: (score: number) => void;
    onSpectateRequest?: (spectatorId: string) => void;
    onSpectateStop?: (spectatorId: string) => void;
    onSpectateFrame?: (payload: SpectateFramePayload) => void;
  }
): {
  sendLiveScore: (score: number) => void;
  sendSpectateRequest: () => void;
  sendSpectateStop: () => void;
  sendSpectateFrame: (payload: SpectateFramePayload) => void;
  unsubscribe: () => void;
} {
  if (!supabase) {
    return {
      sendLiveScore: () => {},
      sendSpectateRequest: () => {},
      sendSpectateStop: () => {},
      sendSpectateFrame: () => {},
      unsubscribe: () => {},
    };
  }
  const topic = `ranked-duel-${matchId}`;
  const stale = supabase
    .getChannels()
    .filter((c) => c.topic === `realtime:${topic}` || c.topic === topic);
  for (const old of stale) {
    void supabase.removeChannel(old);
  }
  const ch: RealtimeChannel = supabase
    .channel(topic, {
      config: { broadcast: { self: false } },
    })
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'duel_matches',
        filter: `id=eq.${matchId}`,
      },
      (payload) => {
        if (payload.new) {
          callbacks.onRowUpdate(payload.new as DuelMatchRow);
        }
      }
    )
    .on('broadcast', { event: 'live_score' }, ({ payload }) => {
      if (payload && payload.userId !== selfId) {
        callbacks.onLiveRivalScore(Number(payload.score) || 0);
      }
    })
    .on('broadcast', { event: 'spectate_request' }, ({ payload }) => {
      if (payload?.spectatorId && payload.spectatorId !== selfId) {
        callbacks.onSpectateRequest?.(String(payload.spectatorId));
      }
    })
    .on('broadcast', { event: 'spectate_stop' }, ({ payload }) => {
      if (payload?.spectatorId && payload.spectatorId !== selfId) {
        callbacks.onSpectateStop?.(String(payload.spectatorId));
      }
    })
    .on('broadcast', { event: 'spectate_frame' }, ({ payload }) => {
      if (payload && payload.playerId && payload.frame && payload.playerId !== selfId) {
        callbacks.onSpectateFrame?.(payload as SpectateFramePayload);
      }
    })
    .subscribe();

  return {
    sendLiveScore: (score: number) => {
      void ch.send({
        type: 'broadcast',
        event: 'live_score',
        payload: { userId: selfId, score: Math.max(0, Math.floor(score)) },
      });
    },
    sendSpectateRequest: () => {
      void ch.send({
        type: 'broadcast',
        event: 'spectate_request',
        payload: { spectatorId: selfId },
      });
    },
    sendSpectateStop: () => {
      void ch.send({
        type: 'broadcast',
        event: 'spectate_stop',
        payload: { spectatorId: selfId },
      });
    },
    sendSpectateFrame: (payload: SpectateFramePayload) => {
      void ch.send({
        type: 'broadcast',
        event: 'spectate_frame',
        payload,
      });
    },
    unsubscribe: () => {
      void supabase?.removeChannel(ch);
    },
  };
}

export function subscribeToRankedPresence(
  selfKey: string,
  onCounts: (counts: { online: number; searching: number }) => void
): { setSearching: (searching: boolean) => void; unsubscribe: () => void } {
  if (!supabase) {
    return { setSearching: () => {}, unsubscribe: () => {} };
  }
  let currentSearching = false;
  const ch: RealtimeChannel = supabase.channel('reflexa-ranked-presence', {
    config: { presence: { key: selfKey } },
  });

  const emitCounts = () => {
    const state = ch.presenceState<{ searching?: boolean }>();
    const entries = Object.values(state);
    const online = entries.length;
    const searching = entries.filter((metas) => Boolean(metas[0]?.searching)).length;
    onCounts({ online, searching });
  };

  ch.on('presence', { event: 'sync' }, emitCounts).subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      void ch.track({ searching: currentSearching, at: Date.now() });
    }
  });

  return {
    setSearching: (searching: boolean) => {
      currentSearching = searching;
      void ch.track({ searching, at: Date.now() });
    },
    unsubscribe: () => {
      void supabase?.removeChannel(ch);
    },
  };
}
