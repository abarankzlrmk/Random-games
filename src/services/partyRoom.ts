import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { GameId } from '../types/arcade';
import type { DuelPlayerGameStat } from '../utils/duelHistory';

export interface PartyPlayer {
  id: string;
  name: string;
  isHost: boolean;
  isBot?: boolean;
  totalScore: number;
  roundScore: number;
  roundIndex: number;
  finishedRound: boolean;
  finishedMatch: boolean;
  perGame: Partial<Record<GameId, DuelPlayerGameStat>>;
}

export interface PartyMatchConfig {
  matchId: string;
  roomCode: string;
  seed: string;
  games: GameId[];
}

export type PartyEvent =
  | { type: 'players'; players: PartyPlayer[] }
  | { type: 'start'; config: PartyMatchConfig }
  | {
      type: 'score';
      playerId: string;
      roundIndex: number;
      gameId: GameId;
      roundScore: number;
      maxCombo: number;
      durationMs: number;
      totalScore: number;
      finishedRound: boolean;
      finishedMatch: boolean;
    };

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
  private matchActive = false;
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
      roundIndex: 0,
      finishedRound: false,
      finishedMatch: false,
      perGame: {},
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
            roundIndex: prev?.roundIndex ?? 0,
            finishedRound: prev?.finishedRound ?? false,
            finishedMatch: prev?.finishedMatch ?? false,
            perGame: prev?.perGame ?? {},
          });
        }
        // Preserve bots AND any player who already finished/started during an active match
        // (so if Player A finishes in 5s and leaves, Player B still keeps A's scores & stats!)
        for (const [k, v] of this.playersMap.entries()) {
          if (v.isBot || (this.matchActive && !nextMap.has(k))) {
            nextMap.set(k, v);
          }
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
              roundIndex: 0,
              finishedRound: false,
              finishedMatch: false,
              perGame: {},
            }
          );
        }
        this.playersMap = nextMap;
        this.emitPlayers();
      })
      .on('broadcast', { event: 'party_start' }, ({ payload }) => {
        if (payload && payload.config) {
          this.matchActive = true;
          this.resetPlayersForMatch();
          this.onEvent({ type: 'start', config: payload.config as PartyMatchConfig });
        }
      })
      .on('broadcast', { event: 'party_score' }, ({ payload }) => {
        if (!payload || !payload.playerId) return;
        const p = this.playersMap.get(payload.playerId);
        const gameId = payload.gameId as GameId;
        const roundScore = Number(payload.roundScore) || 0;
        const maxCombo = Number(payload.maxCombo) || 0;
        const durationMs = Number(payload.durationMs) || 0;
        const totalScore = Number(payload.totalScore) || 0;
        const roundIndex = Number(payload.roundIndex) || 0;
        const finishedRound = Boolean(payload.finishedRound);
        const finishedMatch = Boolean(payload.finishedMatch);

        if (p) {
          p.roundScore = roundScore;
          p.roundIndex = roundIndex;
          p.totalScore = totalScore;
          p.finishedRound = finishedRound;
          p.finishedMatch = finishedMatch;
          if (gameId) {
            p.perGame = {
              ...p.perGame,
              [gameId]: { score: roundScore, maxCombo, durationMs },
            };
          }
          this.emitPlayers();
        }
        this.onEvent({
          type: 'score',
          playerId: payload.playerId,
          roundIndex,
          gameId,
          roundScore,
          maxCombo,
          durationMs,
          totalScore,
          finishedRound,
          finishedMatch,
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
      roundIndex: 0,
      finishedRound: false,
      finishedMatch: false,
      perGame: {},
    });
    this.emitPlayers();
  }

  public resetPlayersForMatch(): void {
    for (const p of this.playersMap.values()) {
      p.totalScore = 0;
      p.roundScore = 0;
      p.roundIndex = 0;
      p.finishedRound = false;
      p.finishedMatch = false;
      p.perGame = {};
    }
    this.emitPlayers();
  }

  public updatePlayerProgress(args: {
    playerId: string;
    roundIndex: number;
    gameId: GameId;
    roundScore: number;
    maxCombo: number;
    durationMs: number;
    totalScore: number;
    finishedRound: boolean;
    finishedMatch: boolean;
  }): void {
    const p = this.playersMap.get(args.playerId);
    if (p) {
      p.roundScore = args.roundScore;
      p.roundIndex = args.roundIndex;
      p.totalScore = args.totalScore;
      p.finishedRound = args.finishedRound;
      p.finishedMatch = args.finishedMatch;
      p.perGame = {
        ...p.perGame,
        [args.gameId]: {
          score: args.roundScore,
          maxCombo: args.maxCombo,
          durationMs: args.durationMs,
        },
      };
      this.emitPlayers();
    }
    if (args.playerId === this.selfId && this.channel) {
      void this.channel.send({
        type: 'broadcast',
        event: 'party_score',
        payload: args,
      });
    }
  }

  public broadcastStart(config: PartyMatchConfig): void {
    this.matchActive = true;
    this.resetPlayersForMatch();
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
