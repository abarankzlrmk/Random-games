import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { GameId } from '../types/arcade';
import type { DuelPlayerGameStat } from '../utils/duelHistory';
import { createSeededRng } from '../utils/prng';

export type PartyFormat = 'single' | 'marathon' | 'sprint';
export type PartyOrderMode = 'ordered' | 'shuffled';
export type PartyLifeRule = 'one-life' | 'endless-retry';
export type PartySprintScoring = 'best' | 'cumulative';
export type PartySeriesMode = 1 | 3 | 5;
export type PartySprintDuration = 15 | 30 | 45 | 60;
export type PartyPresetId =
  | 'quick-duel'
  | 'classic-marathon'
  | 'grand-marathon'
  | 'sprint-30'
  | 'custom';

export interface PartyRoomSettings {
  format: PartyFormat;
  roundCount: number; // 1..10
  selectedGames: GameId[];
  orderMode: PartyOrderMode;
  lifeRule: PartyLifeRule;
  sprintDurationSec: PartySprintDuration;
  sprintScoring: PartySprintScoring;
  seriesBestOf: PartySeriesMode;
  presetId?: PartyPresetId;
}

export const ALL_PARTY_GAME_IDS: GameId[] = [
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
];

export const DEFAULT_PARTY_SETTINGS: PartyRoomSettings = {
  format: 'marathon',
  roundCount: 3,
  selectedGames: ['razor-gap', 'twin-lane', 'signal-snap'],
  orderMode: 'shuffled',
  lifeRule: 'one-life',
  sprintDurationSec: 30,
  sprintScoring: 'best',
  seriesBestOf: 1,
  presetId: 'classic-marathon',
};

export function createPresetSettings(preset: Exclude<PartyPresetId, 'custom'>): PartyRoomSettings {
  if (preset === 'quick-duel') {
    return {
      format: 'single',
      roundCount: 1,
      selectedGames: ['razor-gap'],
      orderMode: 'ordered',
      lifeRule: 'one-life',
      sprintDurationSec: 30,
      sprintScoring: 'best',
      seriesBestOf: 1,
      presetId: 'quick-duel',
    };
  }
  if (preset === 'grand-marathon') {
    return {
      format: 'marathon',
      roundCount: ALL_PARTY_GAME_IDS.length,
      selectedGames: [...ALL_PARTY_GAME_IDS],
      orderMode: 'ordered',
      lifeRule: 'one-life',
      sprintDurationSec: 30,
      sprintScoring: 'best',
      seriesBestOf: 1,
      presetId: 'grand-marathon',
    };
  }
  if (preset === 'sprint-30') {
    return {
      format: 'sprint',
      roundCount: 1,
      selectedGames: ['twin-lane'],
      orderMode: 'ordered',
      lifeRule: 'endless-retry',
      sprintDurationSec: 30,
      sprintScoring: 'best',
      seriesBestOf: 1,
      presetId: 'sprint-30',
    };
  }
  return {
    ...DEFAULT_PARTY_SETTINGS,
    selectedGames: [...ALL_PARTY_GAME_IDS],
    orderMode: 'shuffled',
    roundCount: 3,
    presetId: 'classic-marathon',
  };
}

export function resolveMatchGames(settings: PartyRoomSettings, seed: string): GameId[] {
  const pool =
    settings.selectedGames.length > 0
      ? [...settings.selectedGames]
      : (['razor-gap', 'twin-lane', 'signal-snap'] as GameId[]);
  const rng = createSeededRng(`${seed}-seq`);

  const shuffle = (arr: GameId[]): GameId[] => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };

  if (settings.format === 'single') {
    const chosen =
      pool.length === 1
        ? pool[0]
        : settings.orderMode === 'shuffled'
          ? pool[Math.floor(rng() * pool.length)]
          : pool[0];
    const count = settings.seriesBestOf === 5 ? 5 : settings.seriesBestOf === 3 ? 3 : 1;
    return Array.from({ length: count }, () => chosen);
  }

  if (settings.format === 'sprint') {
    return settings.orderMode === 'shuffled' ? shuffle(pool) : [...pool];
  }

  // Marathon / Multi-Game Playlist (1..10 rounds)
  const targetCount = Math.max(1, Math.min(10, Math.round(settings.roundCount || 3)));
  const base = settings.orderMode === 'shuffled' ? shuffle(pool) : pool;
  const out: GameId[] = [];
  for (let i = 0; i < targetCount; i++) {
    out.push(base[i % base.length]);
  }
  return out;
}

export function formatSeriesLabel(series: PartySeriesMode, lang: 'tr' | 'en'): string {
  if (lang === 'en') {
    return `Bo${series}`;
  }
  return series === 1 ? 'Tek Maç' : `${series} Maç`;
}

export function formatRoomRuleSummary(settings: PartyRoomSettings, lang: 'tr' | 'en'): string {
  const lifeText =
    settings.lifeRule === 'endless-retry'
      ? lang === 'en'
        ? 'Endless Retry'
        : 'Sınırsız Deneme'
      : lang === 'en'
        ? 'Play Until Fail'
        : 'Yanana Kadar';

  if (settings.format === 'single') {
    const seriesLabel = formatSeriesLabel(settings.seriesBestOf, lang);
    const formatLabel = lang === 'en' ? 'Single Game' : 'Tek Oyun';
    return `${formatLabel} · ${seriesLabel} · ${lifeText}`;
  }

  if (settings.format === 'sprint') {
    const gameCount = Math.max(1, settings.selectedGames.length);
    const countPrefix =
      gameCount > 1
        ? lang === 'en'
          ? `${gameCount} Games · `
          : `${gameCount} Oyun · `
        : '';
    const secLabel =
      lang === 'en' ? `${settings.sprintDurationSec}s Sprint` : `${settings.sprintDurationSec}sn Sprint`;
    const scoreText =
      settings.lifeRule === 'endless-retry'
        ? settings.sprintScoring === 'cumulative'
          ? lang === 'en'
            ? 'Cumulative'
            : 'Toplam Skor'
          : lang === 'en'
            ? 'Best Run'
            : 'En İyi Skor'
        : '';
    return `${countPrefix}${secLabel} · ${lifeText}${scoreText ? ` · ${scoreText}` : ''}`;
  }

  const countLabel =
    lang === 'en'
      ? `${settings.roundCount} ${settings.roundCount === 1 ? 'Game' : 'Games'}`
      : `${settings.roundCount} Oyun`;
  const orderLabel =
    settings.orderMode === 'shuffled'
      ? lang === 'en'
        ? 'Shuffled'
        : 'Karışık'
      : lang === 'en'
        ? 'Ordered'
        : 'Sıralı';
  return settings.roundCount > 1
    ? `${countLabel} · ${orderLabel} · ${lifeText}`
    : `${countLabel} · ${lifeText}`;
}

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
  perRound?: Record<number, DuelPlayerGameStat>;
}

export interface PartyMatchConfig {
  matchId: string;
  roomCode: string;
  seed: string;
  games: GameId[];
  settings: PartyRoomSettings;
}

export type PartyEvent =
  | { type: 'players'; players: PartyPlayer[] }
  | { type: 'settings'; settings: PartyRoomSettings }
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
  private settings: PartyRoomSettings = { ...DEFAULT_PARTY_SETTINGS };
  private matchActive = false;
  private onEvent: (ev: PartyEvent) => void;

  constructor(
    roomCode: string,
    selfId: string,
    selfName: string,
    isHost: boolean,
    onEvent: (ev: PartyEvent) => void,
    initialSettings?: PartyRoomSettings
  ) {
    this.roomCode = roomCode.toUpperCase();
    this.selfId = selfId;
    this.selfName = selfName.slice(0, 14) || 'Player';
    this.isHost = isHost;
    this.onEvent = onEvent;
    if (initialSettings) {
      this.settings = { ...initialSettings };
    }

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
      perRound: {},
    });
  }

  public async connect(): Promise<{ online: boolean }> {
    this.emitPlayers();
    if (!supabase) {
      return { online: false };
    }

    const topic = `reflexa-party-${this.roomCode}`;
    const stale = supabase
      .getChannels()
      .filter((c) => c.topic === `realtime:${topic}` || c.topic === topic);
    for (const ch of stale) {
      await supabase.removeChannel(ch);
    }

    const channel = supabase.channel(topic, {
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
          settings?: PartyRoomSettings;
        }>();
        const nextMap = new Map<string, PartyPlayer>();
        let syncedHostSettings: PartyRoomSettings | null = null;

        for (const [key, metas] of Object.entries(state)) {
          const meta = metas[0];
          if (!meta) continue;
          if (meta.isHost && meta.settings) {
            syncedHostSettings = meta.settings;
          }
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
            perRound: prev?.perRound ?? {},
          });
        }
        // Preserve bots AND any player who already finished/started during an active match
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
              perRound: {},
            }
          );
        }
        this.playersMap = nextMap;
        this.emitPlayers();

        if (!this.isHost && syncedHostSettings) {
          this.settings = syncedHostSettings;
          this.onEvent({ type: 'settings', settings: syncedHostSettings });
        }
      })
      .on('broadcast', { event: 'party_settings' }, ({ payload }) => {
        if (!this.isHost && payload && payload.settings) {
          this.settings = payload.settings as PartyRoomSettings;
          this.onEvent({ type: 'settings', settings: this.settings });
        }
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
            const stat = { score: roundScore, maxCombo, durationMs };
            p.perGame = {
              ...p.perGame,
              [gameId]: stat,
            };
            p.perRound = {
              ...(p.perRound ?? {}),
              [roundIndex]: stat,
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
            ...(this.isHost ? { settings: this.settings } : {}),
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

  public broadcastSettings(nextSettings: PartyRoomSettings): void {
    if (!this.isHost) return;
    this.settings = { ...nextSettings };
    if (this.channel) {
      void this.channel.track({
        id: this.selfId,
        name: this.selfName,
        isHost: true,
        settings: this.settings,
      });
      void this.channel.send({
        type: 'broadcast',
        event: 'party_settings',
        payload: { settings: this.settings },
      });
    }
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
      perRound: {},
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
      p.perRound = {};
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
      const stat = {
        score: args.roundScore,
        maxCombo: args.maxCombo,
        durationMs: args.durationMs,
      };
      p.roundScore = args.roundScore;
      p.roundIndex = args.roundIndex;
      p.totalScore = args.totalScore;
      p.finishedRound = args.finishedRound;
      p.finishedMatch = args.finishedMatch;
      p.perGame = {
        ...p.perGame,
        [args.gameId]: stat,
      };
      p.perRound = {
        ...(p.perRound ?? {}),
        [args.roundIndex]: stat,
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
