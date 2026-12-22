import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { GameId } from '../types/arcade';

export interface PartyPlayer {
  id: string;
  name: string;
  isHost: boolean;
  isBot?: boolean;
  totalScore: number;
  roundScore: number;
  finishedRound: boolean;
}

export interface PartyMatchConfig {
  roomCode: string;
  seed: string;
  games: GameId[];
  roundSeconds: number;
}

export type PartyEvent =
  | { type: 'players'; players: PartyPlayer[] }
  | { type: 'start'; config: PartyMatchConfig }
  | { type: 'score'; playerId: string; roundIndex: number; roundScore: number; totalScore: number; finished: boolean };

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode(): string {
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  }
  return out;
}

export class PartyRoomClient {
  private channel: RealtimeChannel | null = null;
  private roomCode: string;
  private selfId: string;
  private selfName: string;
  private isHost: boolean;
  private playersMap = new Map<string, PartyPlayer>();
  private onEvent: (ev: PartyEvent) => void;

  constructor(
    roomCode: string,
    selfId: string,
    selfName: string,
    isHost: boolean,
    onEvent: (ev: PartyEvent) => void
  ) {
    this.roomCode = roomCode.toUpperCase();
    this.selfId = selfId;
    this.selfName = selfName.slice(0, 14) || 'Player';
    this.isHost = isHost;
    this.onEvent = onEvent;

    this.playersMap.set(selfId, {
      id: selfId,
      name: this.selfName,
      isHost,
      totalScore: 0,
      roundScore: 0,
      finishedRound: false,
    });
  }

  public async connect(): Promise<{ online: boolean }> {
    this.emitPlayers();
    if (!supabase) {
      return { online: false };
    }

    const channel = supabase.channel(`reflexa-party-${this.roomCode}`, {
      config: {
        presence: { key: this.selfId },
        broadcast: { self: false },
      },
    });

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<{
          id: string;
          name: string;
          isHost: boolean;
        }>();
        const nextMap = new Map<string, PartyPlayer>();
        for (const [key, metas] of Object.entries(state)) {
          const meta = metas[0];
          if (!meta) continue;
          const prev = this.playersMap.get(key);
          nextMap.set(key, {
            id: key,
            name: meta.name || 'Player',
            isHost: Boolean(meta.isHost),
            totalScore: prev?.totalScore ?? 0,
            roundScore: prev?.roundScore ?? 0,
            finishedRound: prev?.finishedRound ?? false,
          });
        }
        // Preserve any local bot players
        for (const [k, v] of this.playersMap.entries()) {
          if (v.isBot) nextMap.set(k, v);
        }
        if (!nextMap.has(this.selfId)) {
          nextMap.set(
            this.selfId,
            this.playersMap.get(this.selfId) ?? {
              id: this.selfId,
              name: this.selfName,
              isHost: this.isHost,
              totalScore: 0,
              roundScore: 0,
              finishedRound: false,
            }
          );
        }
        this.playersMap = nextMap;
        this.emitPlayers();
      })
      .on('broadcast', { event: 'party_start' }, ({ payload }) => {
        if (payload && payload.config) {
          this.onEvent({ type: 'start', config: payload.config as PartyMatchConfig });
        }
      })
      .on('broadcast', { event: 'party_score' }, ({ payload }) => {
        if (!payload || !payload.playerId) return;
        const p = this.playersMap.get(payload.playerId);
        if (p) {
          p.roundScore = Number(payload.roundScore) || 0;
          p.totalScore = Number(payload.totalScore) || 0;
          p.finishedRound = Boolean(payload.finished);
          this.emitPlayers();
        }
        this.onEvent({
          type: 'score',
          playerId: payload.playerId,
          roundIndex: Number(payload.roundIndex) || 0,
          roundScore: Number(payload.roundScore) || 0,
          totalScore: Number(payload.totalScore) || 0,
          finished: Boolean(payload.finished),
        });
      });

    await new Promise<void>((resolve) => {
      channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.track({
            id: this.selfId,
            name: this.selfName,
            isHost: this.isHost,
          });
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          resolve();
        }
      });
    });

    this.channel = channel;
    return { online: true };
  }

  public addBotPlayer(name = 'ReflexBot'): void {
    const id = `bot-${Math.random().toString(36).slice(2, 6)}`;
    this.playersMap.set(id, {
      id,
      name,
      isHost: false,
      isBot: true,
      totalScore: 0,
      roundScore: 0,
      finishedRound: false,
    });
    this.emitPlayers();
  }

  public updateLocalPlayerScore(
    playerId: string,
    roundIndex: number,
    roundScore: number,
    totalScore: number,
    finished: boolean
  ): void {
    const p = this.playersMap.get(playerId);
    if (p) {
      p.roundScore = roundScore;
      p.totalScore = totalScore;
      p.finishedRound = finished;
      this.emitPlayers();
    }
    if (playerId === this.selfId && this.channel) {
      void this.channel.send({
        type: 'broadcast',
        event: 'party_score',
        payload: { playerId, roundIndex, roundScore, totalScore, finished },
      });
    }
  }

  public broadcastStart(config: PartyMatchConfig): void {
    for (const p of this.playersMap.values()) {
      p.totalScore = 0;
      p.roundScore = 0;
      p.finishedRound = false;
    }
    this.emitPlayers();
    if (this.channel) {
      void this.channel.send({
        type: 'broadcast',
        event: 'party_start',
        payload: { config },
      });
    }
    this.onEvent({ type: 'start', config });
  }

  public getPlayers(): PartyPlayer[] {
    return Array.from(this.playersMap.values()).sort((a, b) => b.totalScore - a.totalScore);
  }

  private emitPlayers(): void {
    this.onEvent({ type: 'players', players: this.getPlayers() });
  }

  public disconnect(): void {
    if (this.channel && supabase) {
      void supabase.removeChannel(this.channel);
      this.channel = null;
    }
  }
}
