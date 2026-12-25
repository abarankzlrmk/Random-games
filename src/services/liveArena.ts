import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { GAMES } from '../games/gamesRegistry';
import type { GameDefinition, GameId } from '../types/arcade';
import { createSeededRng } from '../utils/prng';

export interface LiveSessionPlayer {
  id: string;
  name: string;
  primaryScore: number; // Cumulative total (Hourly Rush) OR Best run (KotH)
  currentScore: number; // Active mid-run score
  combo: number;
  isPlaying: boolean;
  runs: number;
  joinedAt: number;
  isOfflineSaved?: boolean;
}

export interface PersistentArenaRow {
  user_id: string | null;
  player_key: string;
  nickname: string;
  primary_score: number;
  runs: number;
  updated_at: string;
}

const arenaRpcMissing = new Set<string>();

function isMissingFnError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code || '';
  const msg = (err.message || '').toLowerCase();
  return code === 'PGRST202' || code === '42883' || code === '42P01' || msg.includes('does not exist') || msg.includes('could not find');
}

export async function submitLiveArenaScore(params: {
  mode: 'rush' | 'koth';
  slotKey: string;
  gameId: GameId;
  playerKey: string;
  userId?: string | null;
  nickname: string;
  score: number;
  runs: number;
}): Promise<boolean> {
  if (!supabase || arenaRpcMissing.has('submit_live_arena_score')) return false;
  const safeScore = Math.max(0, Math.floor(params.score));
  if (safeScore <= 0) return false;
  try {
    const { error } = await supabase.rpc('submit_live_arena_score', {
      p_mode: params.mode,
      p_slot_key: params.slotKey,
      p_game_id: params.gameId,
      p_player_key: params.playerKey,
      p_nickname: (params.nickname || 'Player').slice(0, 14),
      p_score: safeScore,
      p_runs: Math.max(1, Math.floor(params.runs)),
    });
    if (error) {
      if (isMissingFnError(error)) {
        arenaRpcMissing.add('submit_live_arena_score');
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function fetchLiveArenaLeaderboard(
  mode: 'rush' | 'koth',
  slotKey: string,
  gameId: GameId
): Promise<PersistentArenaRow[]> {
  if (!supabase || arenaRpcMissing.has('get_live_arena_leaderboard')) return [];
  try {
    const { data, error } = await supabase.rpc('get_live_arena_leaderboard', {
      p_mode: mode,
      p_slot_key: slotKey,
      p_game_id: gameId,
      p_limit: 50,
    });
    if (error) {
      if (isMissingFnError(error)) {
        arenaRpcMissing.add('get_live_arena_leaderboard');
      }
      return [];
    }
    return (Array.isArray(data) ? data : []) as PersistentArenaRow[];
  } catch {
    return [];
  }
}

export async function fetchHourlyCrownCounts(userId: string): Promise<{
  rushCrowns: number;
  kothCrowns: number;
}> {
  if (!supabase || !userId || arenaRpcMissing.has('get_hourly_crown_counts')) {
    return { rushCrowns: 0, kothCrowns: 0 };
  }
  try {
    const { data, error } = await supabase.rpc('get_hourly_crown_counts', {
      p_user_id: userId,
    });
    if (error) {
      if (isMissingFnError(error)) {
        arenaRpcMissing.add('get_hourly_crown_counts');
      }
      return { rushCrowns: 0, kothCrowns: 0 };
    }
    const row = Array.isArray(data) ? data[0] : data;
    return {
      rushCrowns: Math.max(0, Number(row?.rush_crowns) || 0),
      kothCrowns: Math.max(0, Number(row?.koth_crowns) || 0),
    };
  } catch {
    return { rushCrowns: 0, kothCrowns: 0 };
  }
}

/**
 * Merges DB-persisted scores (players who played and left) with live Realtime
 * Presence players (who are actively playing right now) without duplicates.
 */
export function mergePersistentAndLivePlayers(
  dbRows: PersistentArenaRow[],
  livePlayers: LiveSessionPlayer[],
  selfId: string,
  selfPrimary: number,
  selfCurrent: number,
  selfIsPlaying: boolean,
  selfName: string,
  selfRuns: number
): LiveSessionPlayer[] {
  const byKey = new Map<string, LiveSessionPlayer>();

  // 1) Seed with persistent DB rows (players stay pinned even after leaving)
  for (const row of dbRows) {
    const key = row.player_key || (row.user_id ? `u-${row.user_id}` : `n-${row.nickname.toLowerCase()}`);
    byKey.set(key, {
      id: key,
      name: (row.nickname || 'Player').slice(0, 14),
      primaryScore: Math.max(0, Math.floor(Number(row.primary_score) || 0)),
      currentScore: 0,
      combo: 0,
      isPlaying: false,
      runs: Math.max(0, Math.floor(Number(row.runs) || 0)),
      joinedAt: Date.parse(row.updated_at) || 0,
      isOfflineSaved: true,
    });
  }

  // 2) Overlay live Presence players (keeping the higher persisted score)
  for (const p of livePlayers) {
    const prev = byKey.get(p.id);
    byKey.set(p.id, {
      ...p,
      primaryScore: Math.max(prev?.primaryScore ?? 0, p.primaryScore),
      runs: Math.max(prev?.runs ?? 0, p.runs),
      isOfflineSaved: false,
    });
  }

  // 3) Ensure self reflects instant local score
  const existingSelf = byKey.get(selfId);
  byKey.set(selfId, {
    id: selfId,
    name: selfName,
    primaryScore: Math.max(existingSelf?.primaryScore ?? 0, selfPrimary),
    currentScore: selfCurrent,
    combo: existingSelf?.combo ?? 0,
    isPlaying: selfIsPlaying,
    runs: Math.max(existingSelf?.runs ?? 0, selfRuns),
    joinedAt: existingSelf?.joinedAt ?? Date.now(),
    isOfflineSaved: false,
  });

  return Array.from(byKey.values()).sort(
    (a, b) =>
      b.primaryScore - a.primaryScore ||
      b.currentScore - a.currentScore ||
      a.joinedAt - b.joinedAt
  );
}

/**
 * Deterministic 1-Hour UTC game rotation for Hourly Score Rush.
 */
export function getCurrentHourlyRushSlot(nowMs = Date.now()): {
  slotKey: string;
  game: GameDefinition;
  msRemaining: number;
} {
  const hourIndex = Math.floor(nowMs / 3_600_000);
  const nextHourMs = (hourIndex + 1) * 3_600_000;
  const d = new Date(hourIndex * 3_600_000);
  const slotKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
    d.getUTCDate()
  ).padStart(2, '0')}-h${String(d.getUTCHours()).padStart(2, '0')}`;

  const rng = createSeededRng(`reflexa-hourly-rush-${slotKey}`);
  const game = GAMES[Math.floor(rng() * GAMES.length)];

  return {
    slotKey,
    game,
    msRemaining: Math.max(0, nextHourMs - nowMs),
  };
}

/**
 * Synchronized 1-Hour UTC session for King of the Hill (Tepenin Kralı).
 * Last 10 seconds of each 3600s hour is the Champion Intermission!
 */
export const KOTH_PLAY_SEC = 3590;
export const KOTH_INTERMISSION_SEC = 10;
export const KOTH_CYCLE_SEC = KOTH_PLAY_SEC + KOTH_INTERMISSION_SEC;

export function getCurrentKothSession(nowMs = Date.now()): {
  sessionId: number;
  slotKey: string;
  game: GameDefinition;
  phase: 'playing' | 'intermission';
  secRemaining: number;
} {
  const totalSec = Math.floor(nowMs / 1000);
  const sessionId = Math.floor(totalSec / KOTH_CYCLE_SEC);
  const elapsedInCycle = totalSec % KOTH_CYCLE_SEC;
  const isIntermission = elapsedInCycle >= KOTH_PLAY_SEC;
  const secRemaining = isIntermission
    ? KOTH_CYCLE_SEC - elapsedInCycle
    : KOTH_PLAY_SEC - elapsedInCycle;

  const slotKey = `koth-h-${sessionId}`;
  const rng = createSeededRng(`reflexa-koth-hourly-${sessionId}`);
  const rushGame = getCurrentHourlyRushSlot(nowMs).game;
  let idx = Math.floor(rng() * GAMES.length);
  if (GAMES[idx].id === rushGame.id) {
    idx = (idx + 1) % GAMES.length;
  }
  const game = GAMES[idx];

  return {
    sessionId,
    slotKey,
    game,
    phase: isIntermission ? 'intermission' : 'playing',
    secRemaining: Math.max(1, secRemaining),
  };
}

export class LiveSessionClient {
  private channel: RealtimeChannel | null = null;
  private topic: string;
  private selfId: string;
  private selfName: string;
  private lastTrackAt = 0;
  private joinedAt = Date.now();
  private state = {
    primaryScore: 0,
    currentScore: 0,
    combo: 0,
    isPlaying: false,
    runs: 0,
  };
  private onUpdate: (players: LiveSessionPlayer[]) => void;

  constructor(
    channelPrefix: string,
    slotKey: string,
    gameId: GameId,
    selfId: string,
    selfName: string,
    onUpdate: (players: LiveSessionPlayer[]) => void
  ) {
    this.topic = `${channelPrefix}-${slotKey}-${gameId}`;
    this.selfId = selfId;
    this.selfName = (selfName || 'Player').slice(0, 14);
    this.onUpdate = onUpdate;
  }

  public connect(initialPrimaryScore = 0, initialRuns = 0): void {
    this.state.primaryScore = Math.max(0, Math.floor(initialPrimaryScore));
    this.state.runs = Math.max(0, Math.floor(initialRuns));

    if (!supabase) {
      this.emitLocalOnly();
      return;
    }

    const stale = supabase
      .getChannels()
      .filter((c) => c.topic === `realtime:${this.topic}` || c.topic === this.topic);
    for (const ch of stale) {
      void supabase.removeChannel(ch);
    }

    const channel = supabase.channel(this.topic, {
      config: { presence: { key: this.selfId } },
    });

    const syncState = () => {
      const pres = channel.presenceState<{
        name?: string;
        primaryScore?: number;
        currentScore?: number;
        combo?: number;
        isPlaying?: boolean;
        runs?: number;
        joinedAt?: number;
      }>();

      const list: LiveSessionPlayer[] = [];
      for (const [key, metas] of Object.entries(pres)) {
        const m = metas[0];
        if (!m) continue;
        list.push({
          id: key,
          name: (m.name || 'Player').slice(0, 14),
          primaryScore: Math.max(0, Math.floor(Number(m.primaryScore) || 0)),
          currentScore: Math.max(0, Math.floor(Number(m.currentScore) || 0)),
          combo: Math.max(0, Math.floor(Number(m.combo) || 0)),
          isPlaying: Boolean(m.isPlaying),
          runs: Math.max(0, Math.floor(Number(m.runs) || 0)),
          joinedAt: Number(m.joinedAt) || Date.now(),
        });
      }

      if (!list.some((p) => p.id === this.selfId)) {
        list.push({
          id: this.selfId,
          name: this.selfName,
          ...this.state,
          joinedAt: this.joinedAt,
        });
      }

      list.sort(
        (a, b) =>
          b.primaryScore - a.primaryScore ||
          b.currentScore - a.currentScore ||
          a.joinedAt - b.joinedAt
      );
      this.onUpdate(list);
    };

    channel.on('presence', { event: 'sync' }, syncState).subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel.track({
          name: this.selfName,
          ...this.state,
          joinedAt: this.joinedAt,
        });
      }
    });

    this.channel = channel;
  }

  private emitLocalOnly(): void {
    this.onUpdate([
      {
        id: this.selfId,
        name: this.selfName,
        ...this.state,
        joinedAt: this.joinedAt,
      },
    ]);
  }

  public update(
    next: {
      primaryScore: number;
      currentScore: number;
      combo: number;
      isPlaying: boolean;
      runs: number;
    },
    force = false
  ): void {
    const stateChanged = next.isPlaying !== this.state.isPlaying;
    this.state = {
      primaryScore: Math.max(0, Math.floor(next.primaryScore)),
      currentScore: Math.max(0, Math.floor(next.currentScore)),
      combo: Math.max(0, Math.floor(next.combo)),
      isPlaying: next.isPlaying,
      runs: Math.max(0, Math.floor(next.runs)),
    };

    if (!supabase || !this.channel) {
      this.emitLocalOnly();
      return;
    }

    const now = performance.now();
    if (!force && !stateChanged && now - this.lastTrackAt < 280) {
      return;
    }
    this.lastTrackAt = now;

    void this.channel.track({
      name: this.selfName,
      ...this.state,
      joinedAt: this.joinedAt,
    });
  }

  public disconnect(): void {
    if (this.channel && supabase) {
      void this.channel.untrack();
      void supabase.removeChannel(this.channel);
      this.channel = null;
    }
  }
}
