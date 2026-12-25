import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { GameId } from '../types/arcade';

export interface LiveArenaPlayer {
  id: string;
  name: string;
  score: number;
  combo: number;
  alive: boolean;
  startedAt: number;
}

export class LiveArenaClient {
  private channel: RealtimeChannel | null = null;
  private topic: string;
  private selfId: string;
  private selfName: string;
  private lastTrackAt = 0;
  private currentAlive = false;
  private currentScore = 0;
  private currentCombo = 0;
  private currentStartedAt = 0;
  private onUpdate: (alivePlayers: LiveArenaPlayer[], totalConnected: number) => void;

  constructor(
    dateKey: string,
    gameId: GameId,
    selfId: string,
    selfName: string,
    onUpdate: (alivePlayers: LiveArenaPlayer[], totalConnected: number) => void
  ) {
    this.topic = `reflexa-live-arena-${dateKey}-${gameId}`;
    this.selfId = selfId;
    this.selfName = (selfName || 'Player').slice(0, 14);
    this.onUpdate = onUpdate;
  }

  public connect(): void {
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
      config: {
        presence: { key: this.selfId },
      },
    });

    const syncState = () => {
      const state = channel.presenceState<{
        id?: string;
        name?: string;
        score?: number;
        combo?: number;
        alive?: boolean;
        startedAt?: number;
      }>();

      const aliveList: LiveArenaPlayer[] = [];
      let totalConnected = 0;

      for (const [key, metas] of Object.entries(state)) {
        const meta = metas[0];
        if (!meta) continue;
        totalConnected += 1;
        if (meta.alive) {
          aliveList.push({
            id: key,
            name: (meta.name || 'Player').slice(0, 14),
            score: Math.max(0, Math.floor(Number(meta.score) || 0)),
            combo: Math.max(0, Math.floor(Number(meta.combo) || 0)),
            alive: true,
            startedAt: Number(meta.startedAt) || Date.now(),
          });
        }
      }

      // Make sure self is reflected immediately if alive
      if (this.currentAlive && !aliveList.some((p) => p.id === this.selfId)) {
        aliveList.push({
          id: this.selfId,
          name: this.selfName,
          score: this.currentScore,
          combo: this.currentCombo,
          alive: true,
          startedAt: this.currentStartedAt || Date.now(),
        });
      }

      aliveList.sort((a, b) => b.score - a.score || a.startedAt - b.startedAt);
      this.onUpdate(aliveList, Math.max(totalConnected, aliveList.length));
    };

    channel.on('presence', { event: 'sync' }, syncState).subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel.track({
          id: this.selfId,
          name: this.selfName,
          score: this.currentScore,
          combo: this.currentCombo,
          alive: this.currentAlive,
          startedAt: this.currentStartedAt,
        });
      }
    });

    this.channel = channel;
  }

  private emitLocalOnly(): void {
    if (this.currentAlive) {
      this.onUpdate(
        [
          {
            id: this.selfId,
            name: this.selfName,
            score: this.currentScore,
            combo: this.currentCombo,
            alive: true,
            startedAt: this.currentStartedAt || Date.now(),
          },
        ],
        1
      );
    } else {
      this.onUpdate([], 1);
    }
  }

  public updateRun(score: number, combo: number, alive: boolean, force = false): void {
    const cleanScore = Math.max(0, Math.floor(score));
    const cleanCombo = Math.max(0, Math.floor(combo));
    const stateChanged = alive !== this.currentAlive;

    if (alive && !this.currentAlive) {
      this.currentStartedAt = Date.now();
    }
    this.currentAlive = alive;
    this.currentScore = alive ? cleanScore : 0;
    this.currentCombo = alive ? cleanCombo : 0;

    if (!supabase || !this.channel) {
      this.emitLocalOnly();
      return;
    }

    const now = performance.now();
    // Always push immediately on start/death/force; throttle mid-run score updates to ~280ms
    if (!force && !stateChanged && now - this.lastTrackAt < 280) {
      return;
    }
    this.lastTrackAt = now;

    void this.channel.track({
      id: this.selfId,
      name: this.selfName,
      score: this.currentScore,
      combo: this.currentCombo,
      alive: this.currentAlive,
      startedAt: this.currentStartedAt,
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
