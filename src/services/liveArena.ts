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
