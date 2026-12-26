import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { GameId } from '../types/arcade';
import type { DuelPlayerGameStat } from '../utils/duelHistory';
import type { SpectatePacket } from '../utils/spectatorStream';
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
  | 'battle-royale'
  | 'custom';

export interface PartyRoomSettings {
  format: PartyFormat;
  roundCount: number; // 1..17
  selectedGames: GameId[];
  orderMode: PartyOrderMode;
  lifeRule: PartyLifeRule;
  sprintDurationSec: PartySprintDuration;
  sprintScoring: PartySprintScoring;
  seriesBestOf: PartySeriesMode;
  eliminationMode?: boolean;
  chaosModifiers?: {
    blackout?: boolean;
    turboStart?: boolean;
  };
  presetId?: PartyPresetId;
}

export const ALL_PARTY_GAME_IDS: GameId[] = [
  'aim-trainer',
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
  'memory-flash',
  'quick-split',
  'split-mind',
  'power-leap',
  'number-rush',
  'reverse-reflex',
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
  if (preset === 'battle-royale') {
    return {
      format: 'marathon',
      roundCount: 5,
      selectedGames: [...ALL_PARTY_GAME_IDS],
      orderMode: 'shuffled',
      lifeRule: 'one-life',
      sprintDurationSec: 30,
      sprintScoring: 'best',
      seriesBestOf: 1,
      eliminationMode: true,
      presetId: 'battle-royale',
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

  // Marathon / Multi-Game Playlist (1..ALL_PARTY_GAME_IDS.length rounds)
  const targetCount = Math.max(
    1,
    Math.min(ALL_PARTY_GAME_IDS.length, Math.round(settings.roundCount || 3))
  );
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

  if (settings.eliminationMode || settings.presetId === 'battle-royale') {
    return lang === 'en'
      ? `Battle Royale · ${settings.roundCount} Rounds · Knockout`
      : `Battle Royale · ${settings.roundCount} Tur · Eleme`;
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
  inLobby?: boolean;
  roomState?: 'lobby' | 'playing' | 'podium';
  disconnected?: boolean;
  afk?: boolean;
  totalScore: number;
  roundScore: number;
  roundIndex: number;
  finishedRound: boolean;
  finishedMatch: boolean;
  eliminated?: boolean;
  eliminatedRound?: number;
  perGame: Partial<Record<GameId, DuelPlayerGameStat>>;
  perRound?: Record<number, DuelPlayerGameStat>;
}

export interface PartyMatchConfig {
  matchId: string;
  roomCode: string;
  seed: string;
  games: GameId[];
  settings: PartyRoomSettings;
  participants?: Array<{ id: string; name: string; isHost: boolean; isBot?: boolean }>;
}

export interface PartyScorePayload {
  matchId?: string;
  playerId: string;
  playerName?: string;
  roundIndex: number;
  gameId: GameId;
  roundScore: number;
  maxCombo: number;
  durationMs: number;
  totalScore: number;
  finishedRound: boolean;
  finishedMatch: boolean;
  afk?: boolean;
  perGame?: Partial<Record<GameId, DuelPlayerGameStat>>;
  perRound?: Record<number, DuelPlayerGameStat>;
}

export type PartyEvent =
  | { type: 'players'; players: PartyPlayer[] }
  | { type: 'settings'; settings: PartyRoomSettings }
  | { type: 'host'; isHost: boolean }
  | { type: 'start'; config: PartyMatchConfig }
  | { type: 'rematch_lobby'; fromId: string }
  | { type: 'spectate_request'; spectatorId: string; targetId: string }
  | { type: 'spectate_stop'; spectatorId: string; targetId: string }
  | { type: 'spectate_packet'; packet: SpectatePacket }
  | ({ type: 'score' } & PartyScorePayload);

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
  private originalHost: boolean;
  private connectedAt = Date.now();
  private hostGraceTimer: number | null = null;
  private playersMap = new Map<string, PartyPlayer>();
  private settings: PartyRoomSettings = { ...DEFAULT_PARTY_SETTINGS };
  private matchActive = false;
  private inLobby = true;
  private roomState: 'lobby' | 'playing' | 'podium' = 'lobby';
  private currentMatchId: string | null = null;
  private lastSelfScorePayload: PartyScorePayload | null = null;
  private finishRetryTimers: number[] = [];
  private startRetryTimer: number | null = null;
  private disconnectTimers = new Map<string, number>();
  private departedIds = new Set<string>();
  private disconnected = false;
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
    this.originalHost = isHost;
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
    if (!supabase || this.disconnected) {
      return { online: false };
    }

    const topic = `reflexa-party-${this.roomCode}`;
    const stale = supabase
      .getChannels()
      .filter((c) => c.topic === `realtime:${topic}` || c.topic === topic);
    for (const ch of stale) {
      await supabase.removeChannel(ch);
    }
    if (this.disconnected) {
      return { online: false };
    }

    const channel = supabase.channel(topic, {
      config: {
        presence: { key: this.selfId },
        broadcast: { self: false },
      },
    });
    this.channel = channel;

    channel
      .on('presence', { event: 'join' }, ({ key }) => {
        if (key) this.departedIds.delete(key);
      })
      .on('presence', { event: 'sync' }, () => {
        this.syncFromPresence(channel);
      })
      .on('broadcast', { event: 'party_leave' }, ({ payload }) => {
        const leftId = typeof payload?.playerId === 'string' ? payload.playerId : '';
        if (!leftId || leftId === this.selfId) return;
        this.departedIds.add(leftId);
        const pendingTimer = this.disconnectTimers.get(leftId);
        if (pendingTimer !== undefined) {
          window.clearTimeout(pendingTimer);
          this.disconnectTimers.delete(leftId);
        }
        if (this.matchActive) {
          const target = this.playersMap.get(leftId);
          if (target) {
            target.disconnected = true;
            target.finishedRound = true;
            target.finishedMatch = true;
            this.emitPlayers();
          }
        } else {
          this.playersMap.delete(leftId);
          if (this.channel) {
            this.syncFromPresence(this.channel);
          } else {
            this.emitPlayers();
          }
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
          const cfg = payload.config as PartyMatchConfig;
          if (this.matchActive && this.currentMatchId === cfg.matchId) {
            return;
          }
          this.departedIds.clear();
          this.beginMatchState(cfg);
          this.onEvent({ type: 'start', config: cfg });
        }
      })
      .on('broadcast', { event: 'party_rematch_lobby' }, ({ payload }) => {
        const fromId = typeof payload?.fromId === 'string' ? payload.fromId : '';
        if (fromId && fromId !== this.selfId) {
          this.onEvent({ type: 'rematch_lobby', fromId });
        }
      })
      .on('broadcast', { event: 'spectate_request' }, ({ payload }) => {
        if (payload?.spectatorId && payload?.targetId === this.selfId) {
          this.onEvent({
            type: 'spectate_request',
            spectatorId: String(payload.spectatorId),
            targetId: String(payload.targetId),
          });
        }
      })
      .on('broadcast', { event: 'spectate_stop' }, ({ payload }) => {
        if (payload?.spectatorId && payload?.targetId === this.selfId) {
          this.onEvent({
            type: 'spectate_stop',
            spectatorId: String(payload.spectatorId),
            targetId: String(payload.targetId),
          });
        }
      })
      .on('broadcast', { event: 'spectate_packet' }, ({ payload }) => {
        if (payload && payload.playerId && payload.kind && payload.playerId !== this.selfId) {
          this.onEvent({
            type: 'spectate_packet',
            packet: payload as SpectatePacket,
          });
        }
      })
      .on('broadcast', { event: 'party_sync_request' }, ({ payload }) => {
        if (
          this.channel &&
          this.lastSelfScorePayload &&
          (!payload?.matchId || !this.currentMatchId || payload.matchId === this.currentMatchId)
        ) {
          void this.channel.send({
            type: 'broadcast',
            event: 'party_score',
            payload: this.lastSelfScorePayload,
          });
        }
      })
      .on('broadcast', { event: 'party_score' }, ({ payload }) => {
        if (!payload || !payload.playerId) return;
        const incoming = payload as PartyScorePayload;
        const gameId = incoming.gameId as GameId;
        const roundScore = Number(incoming.roundScore) || 0;
        const maxCombo = Number(incoming.maxCombo) || 0;
        const durationMs = Number(incoming.durationMs) || 0;
        const totalScore = Number(incoming.totalScore) || 0;
        const roundIndex = Number(incoming.roundIndex) || 0;
        const finishedRound = Boolean(incoming.finishedRound);
        const finishedMatch = Boolean(incoming.finishedMatch);

        // If we already returned to lobby (currentMatchId === null) and a rival just finished the
        // previous match, still notify PartyShell so saved Duel History updates immediately!
        if (!this.currentMatchId && incoming.matchId) {
          if (finishedMatch) {
            this.onEvent({
              type: 'score',
              ...incoming,
              roundIndex,
              gameId,
              roundScore,
              maxCombo,
              durationMs,
              totalScore,
              finishedRound,
              finishedMatch,
            });
          }
          return;
        }
        if (incoming.matchId && this.currentMatchId && incoming.matchId !== this.currentMatchId) {
          return;
        }

        let p = this.playersMap.get(incoming.playerId);
        if (!p) {
          p = {
            id: incoming.playerId,
            name: (incoming.playerName || 'Player').slice(0, 14),
            isHost: false,
            totalScore: 0,
            roundScore: 0,
            roundIndex: 0,
            finishedRound: false,
            finishedMatch: false,
            perGame: {},
            perRound: {},
          };
          this.playersMap.set(incoming.playerId, p);
        }

        // Monotonic / final-state guard: never overwrite a finished match with an out-of-order in-flight update
        if (p.finishedMatch && !finishedMatch) {
          return;
        }
        if (p.finishedMatch && finishedMatch && totalScore < p.totalScore) {
          return;
        }
        if (!p.finishedMatch && !finishedMatch && roundIndex < p.roundIndex) {
          return;
        }

        if (incoming.playerName) {
          p.name = incoming.playerName.slice(0, 14);
        }
        p.disconnected = false;
        p.roundScore = roundScore;
        p.roundIndex = roundIndex;
        p.totalScore = finishedMatch ? totalScore : Math.max(p.totalScore, totalScore);
        p.finishedRound = finishedRound;
        p.finishedMatch = finishedMatch;
        if (incoming.afk) p.afk = true;
        if (incoming.perGame && typeof incoming.perGame === 'object') {
          p.perGame = { ...p.perGame, ...incoming.perGame };
        }
        if (incoming.perRound && typeof incoming.perRound === 'object') {
          p.perRound = { ...(p.perRound ?? {}), ...incoming.perRound };
        }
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
        this.onEvent({
          type: 'score',
          ...incoming,
          roundIndex,
          gameId,
          roundScore,
          maxCombo,
          durationMs,
          totalScore: p.totalScore,
          finishedRound,
          finishedMatch,
        });
      });

    await new Promise<void>((resolve) => {
      channel.subscribe(async (status) => {
        if (this.disconnected || this.channel !== channel) {
          void supabase?.removeChannel(channel);
          resolve();
          return;
        }
        if (status === 'SUBSCRIBED') {
          this.connectedAt = Date.now();
          await channel.track({
            id: this.selfId,
            name: this.selfName,
            isHost: this.isHost,
            originalHost: this.originalHost,
            inLobby: this.inLobby,
            roomState: this.roomState,
            ...(this.isHost ? { settings: this.settings } : {}),
          });
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          resolve();
        }
      });
    });

    if (this.disconnected || this.channel !== channel) {
      return { online: false };
    }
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
        originalHost: this.originalHost,
        inLobby: this.inLobby,
        roomState: this.roomState,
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

  public removeBotPlayer(botId: string): void {
    const p = this.playersMap.get(botId);
    if (!p || !p.isBot) return;
    this.playersMap.delete(botId);
    this.emitPlayers();
  }

  public resetPlayersForMatch(): void {
    for (const p of this.playersMap.values()) {
      p.totalScore = 0;
      p.roundScore = 0;
      p.roundIndex = 0;
      p.finishedRound = false;
      p.finishedMatch = false;
      p.afk = false;
      p.eliminated = false;
      p.eliminatedRound = undefined;
      p.perGame = {};
      p.perRound = {};
    }
    this.emitPlayers();
  }

  /**
   * Eliminates the lowest-scoring alive player after a Battle Royale round.
   * Returns whether selfId was eliminated.
   */
  public applyRoundElimination(roundIndex: number): {
    eliminatedNames: string[];
    selfEliminated: boolean;
    aliveCount: number;
  } {
    const alive = Array.from(this.playersMap.values()).filter((p) => !p.eliminated);
    if (alive.length <= 2) {
      return { eliminatedNames: [], selfEliminated: false, aliveCount: alive.length };
    }
    // Sort ascending by this round's score (tie-break by totalScore)
    alive.sort((a, b) => {
      const ra = a.perRound?.[roundIndex]?.score ?? a.roundScore;
      const rb = b.perRound?.[roundIndex]?.score ?? b.roundScore;
      return ra - rb || a.totalScore - b.totalScore;
    });
    // Eliminate 1 per round (or 2 only if 8+ players alive) so matches always last all 5 rounds
    const cutCount = alive.length >= 8 ? 2 : 1;
    const toCut = alive.slice(0, cutCount);
    const eliminatedNames: string[] = [];
    let selfEliminated = false;
    for (const victim of toCut) {
      victim.eliminated = true;
      victim.eliminatedRound = roundIndex + 1;
      victim.finishedMatch = true;
      eliminatedNames.push(victim.name);
      if (victim.id === this.selfId) selfEliminated = true;
    }
    this.emitPlayers();
    return {
      eliminatedNames,
      selfEliminated,
      aliveCount: alive.length - toCut.length,
    };
  }

  private clearFinishRetryTimers(): void {
    for (const tid of this.finishRetryTimers) {
      window.clearTimeout(tid);
    }
    this.finishRetryTimers = [];
  }

  private clearDisconnectTimers(): void {
    for (const tid of this.disconnectTimers.values()) {
      window.clearTimeout(tid);
    }
    this.disconnectTimers.clear();
  }

  private syncFromPresence(channel: RealtimeChannel): void {
    const state = channel.presenceState<{
      id: string;
      name: string;
      isHost: boolean;
      originalHost?: boolean;
      inLobby?: boolean;
      roomState?: 'lobby' | 'playing' | 'podium';
      settings?: PartyRoomSettings;
    }>();
    const nextMap = new Map<string, PartyPlayer>();
    let syncedHostSettings: PartyRoomSettings | null = null;
    const presentIds = new Set<string>();
    const originalHostIds = new Set<string>();

    for (const [key, metas] of Object.entries(state)) {
      if (!metas || metas.length === 0) continue;
      // Always read the LATEST presence meta (not metas[0], which can be stale during track updates)
      const meta = metas[metas.length - 1];
      if (!meta) continue;
      if (this.departedIds.has(key) && key !== this.selfId) continue;
      presentIds.add(key);
      const isOrigHost = metas.some((m) => Boolean(m?.originalHost));
      if (isOrigHost) originalHostIds.add(key);

      // Cancel any pending disconnect timer if player reconnected
      const pendingTimer = this.disconnectTimers.get(key);
      if (pendingTimer !== undefined) {
        window.clearTimeout(pendingTimer);
        this.disconnectTimers.delete(key);
      }

      if (meta.isHost && meta.settings) {
        syncedHostSettings = meta.settings;
      }
      const prev = this.playersMap.get(key);
      nextMap.set(key, {
        id: key,
        name: meta.name || 'Player',
        isHost: Boolean(meta.isHost || isOrigHost),
        inLobby: meta.inLobby ?? true,
        roomState: meta.roomState ?? (meta.inLobby === false ? 'playing' : 'lobby'),
        disconnected: false,
        totalScore: prev?.totalScore ?? 0,
        roundScore: prev?.roundScore ?? 0,
        roundIndex: prev?.roundIndex ?? 0,
        finishedRound: prev?.finishedRound ?? false,
        finishedMatch: prev?.finishedMatch ?? false,
        eliminated: prev?.eliminated,
        eliminatedRound: prev?.eliminatedRound,
        perGame: prev?.perGame ?? {},
        perRound: prev?.perRound ?? {},
      });
    }

    // Preserve bots always; preserve missing humans ONLY while a match is active (with 15s disconnect guard)
    for (const [k, v] of this.playersMap.entries()) {
      if (v.isBot) {
        nextMap.set(k, v);
      } else if (this.matchActive && !nextMap.has(k)) {
        nextMap.set(k, v);
        if (k !== this.selfId && !v.finishedMatch && !this.disconnectTimers.has(k)) {
          const tid = window.setTimeout(() => {
            this.disconnectTimers.delete(k);
            if (!this.matchActive) return;
            const target = this.playersMap.get(k);
            if (target && !target.finishedMatch) {
              target.disconnected = true;
              target.finishedRound = true;
              target.finishedMatch = true;
              this.emitPlayers();
            }
          }, 15_000);
          this.disconnectTimers.set(k, tid);
        }
      }
    }

    if (!nextMap.has(this.selfId)) {
      nextMap.set(
        this.selfId,
        this.playersMap.get(this.selfId) ?? {
          id: this.selfId,
          name: this.selfName,
          isHost: this.isHost,
          inLobby: this.inLobby,
          totalScore: 0,
          roundScore: 0,
          roundIndex: 0,
          finishedRound: false,
          finishedMatch: false,
          perGame: {},
          perRound: {},
        }
      );
      presentIds.add(this.selfId);
    }

    // Deterministic Host Ownership + Original-Host Reclamation + Migration:
    // 1) If an originalHost is present, they ALWAYS hold host (even if an invited guest connected first and auto-promoted).
    // 2) If >1 host exists, keep originalHost or lowest-ID.
    // 3) If 0 hosts exist after an 8s grace window (giving duel inviter plenty of time to connect), promote lowest-ID.
    if (!this.matchActive) {
      const presentHumans = Array.from(nextMap.values()).filter(
        (p) => !p.isBot && presentIds.has(p.id)
      );
      if (this.originalHost && !this.isHost) {
        this.isHost = true;
        this.onEvent({ type: 'host', isHost: true });
        void channel.track({
          id: this.selfId,
          name: this.selfName,
          isHost: true,
          originalHost: true,
          inLobby: this.inLobby,
          roomState: this.roomState,
          settings: this.settings,
        });
      }
      const hosts = presentHumans.filter((p) => p.isHost || originalHostIds.has(p.id));

      if (hosts.length > 1) {
        hosts.sort((a, b) => {
          const ao = originalHostIds.has(a.id) ? 0 : 1;
          const bo = originalHostIds.has(b.id) ? 0 : 1;
          return ao - bo || a.id.localeCompare(b.id);
        });
        const winnerHost = hosts[0];
        for (const h of hosts.slice(1)) {
          h.isHost = false;
          if (h.id === this.selfId && this.isHost) {
            this.isHost = false;
            this.onEvent({ type: 'host', isHost: false });
            void channel.track({
              id: this.selfId,
              name: this.selfName,
              isHost: false,
              originalHost: this.originalHost,
              inLobby: this.inLobby,
              roomState: this.roomState,
            });
          }
        }
        winnerHost.isHost = true;
      } else if (hosts.length === 0 && presentHumans.length > 0) {
        const elapsedSinceConnect = Date.now() - this.connectedAt;
        if (!this.originalHost && elapsedSinceConnect < 8000) {
          if (this.hostGraceTimer === null) {
            this.hostGraceTimer = window.setTimeout(() => {
              this.hostGraceTimer = null;
              if (this.channel && !this.matchActive) {
                this.syncFromPresence(this.channel);
              }
            }, 8100 - elapsedSinceConnect);
          }
        } else {
          presentHumans.sort((a, b) => a.id.localeCompare(b.id));
          const promoted = presentHumans[0];
          promoted.isHost = true;
          if (promoted.id === this.selfId && !this.isHost) {
            this.isHost = true;
            this.onEvent({ type: 'host', isHost: true });
            void channel.track({
              id: this.selfId,
              name: this.selfName,
              isHost: true,
              originalHost: this.originalHost,
              inLobby: this.inLobby,
              roomState: this.roomState,
              settings: this.settings,
            });
          }
        }
      }
    }

    this.playersMap = nextMap;
    this.emitPlayers();

    if (!this.isHost && syncedHostSettings) {
      this.settings = syncedHostSettings;
      this.onEvent({ type: 'settings', settings: syncedHostSettings });
    }
  }

  private beginMatchState(config: PartyMatchConfig): void {
    this.clearFinishRetryTimers();
    this.clearDisconnectTimers();
    this.matchActive = true;
    this.inLobby = false;
    this.roomState = 'playing';
    this.currentMatchId = config.matchId;
    this.lastSelfScorePayload = null;
    if (this.channel) {
      void this.channel.track({
        id: this.selfId,
        name: this.selfName,
        isHost: this.isHost,
        originalHost: this.originalHost,
        inLobby: false,
        roomState: 'playing',
        ...(this.isHost ? { settings: this.settings } : {}),
      });
    }
    if (Array.isArray(config.participants)) {
      for (const part of config.participants) {
        if (!this.playersMap.has(part.id)) {
          this.playersMap.set(part.id, {
            id: part.id,
            name: part.name || 'Player',
            isHost: Boolean(part.isHost),
            isBot: part.isBot,
            inLobby: false,
            totalScore: 0,
            roundScore: 0,
            roundIndex: 0,
            finishedRound: false,
            finishedMatch: false,
            perGame: {},
            perRound: {},
          });
        }
      }
    }
    this.resetPlayersForMatch();
  }

  public setRoomState(nextState: 'lobby' | 'playing' | 'podium'): void {
    this.roomState = nextState;
    this.inLobby = nextState === 'lobby';
    if (this.channel) {
      void this.channel.track({
        id: this.selfId,
        name: this.selfName,
        isHost: this.isHost,
        originalHost: this.originalHost,
        inLobby: this.inLobby,
        roomState: this.roomState,
        ...(this.isHost ? { settings: this.settings } : {}),
      });
    }
  }

  public returnToLobby(broadcastToPodium = false): void {
    this.clearFinishRetryTimers();
    this.clearDisconnectTimers();
    this.departedIds.clear();
    if (this.startRetryTimer !== null) {
      window.clearTimeout(this.startRetryTimer);
      this.startRetryTimer = null;
    }
    this.matchActive = false;
    this.inLobby = true;
    this.roomState = 'lobby';
    this.currentMatchId = null;
    this.lastSelfScorePayload = null;
    if (this.channel) {
      // Immediately prune players who left while we were on Podium & run host migration if needed
      this.syncFromPresence(this.channel);
      void this.channel.track({
        id: this.selfId,
        name: this.selfName,
        isHost: this.isHost,
        originalHost: this.originalHost,
        inLobby: true,
        roomState: 'lobby',
        ...(this.isHost ? { settings: this.settings } : {}),
      });
      if (broadcastToPodium && this.isHost) {
        void this.channel.send({
          type: 'broadcast',
          event: 'party_rematch_lobby',
          payload: { fromId: this.selfId },
        });
      }
    }
    for (const p of this.playersMap.values()) {
      p.disconnected = false;
    }
    this.resetPlayersForMatch();
  }

  public rebroadcastLastScore(): void {
    if (this.channel && this.lastSelfScorePayload) {
      void this.channel.send({
        type: 'broadcast',
        event: 'party_score',
        payload: this.lastSelfScorePayload,
      });
    }
  }

  public abandonMatch(args: {
    roundIndex: number;
    gameId: GameId;
    roundScore: number;
    maxCombo: number;
    durationMs: number;
    totalScore: number;
    afk?: boolean;
  }): void {
    this.updatePlayerProgress({
      playerId: this.selfId,
      roundIndex: args.roundIndex,
      gameId: args.gameId,
      roundScore: args.roundScore,
      maxCombo: args.maxCombo,
      durationMs: args.durationMs,
      totalScore: args.totalScore,
      finishedRound: true,
      finishedMatch: true,
      afk: args.afk,
    });
  }

  public requestScoreSync(): void {
    if (!this.channel) return;
    void this.channel.send({
      type: 'broadcast',
      event: 'party_sync_request',
      payload: { matchId: this.currentMatchId, from: this.selfId },
    });
  }

  public mergeExternalPlayers(
    records: Array<{
      id: string;
      name: string;
      isBot?: boolean;
      totalScore: number;
      finishedMatch?: boolean;
      afk?: boolean;
      disconnected?: boolean;
      perGame?: Partial<Record<GameId, DuelPlayerGameStat>>;
    }>
  ): void {
    let changed = false;
    for (const rec of records) {
      if (!rec.id) continue;
      let p = this.playersMap.get(rec.id);
      if (!p) {
        p = {
          id: rec.id,
          name: rec.name || 'Player',
          isHost: false,
          isBot: rec.isBot,
          totalScore: Number(rec.totalScore) || 0,
          roundScore: 0,
          roundIndex: 0,
          finishedRound: Boolean(rec.finishedMatch),
          finishedMatch: Boolean(rec.finishedMatch),
          perGame: rec.perGame ? { ...rec.perGame } : {},
          perRound: {},
        };
        this.playersMap.set(rec.id, p);
        changed = true;
        continue;
      }
      if (rec.id === this.selfId) continue;
      const incomingScore = Number(rec.totalScore) || 0;
      const incomingFinished = Boolean(rec.finishedMatch);
      if (
        (incomingFinished && !p.finishedMatch) ||
        (incomingFinished && incomingScore !== p.totalScore) ||
        (!p.finishedMatch && incomingScore > p.totalScore)
      ) {
        p.totalScore = incomingScore;
        p.finishedMatch = p.finishedMatch || incomingFinished;
        p.finishedRound = p.finishedRound || incomingFinished;
        if (rec.afk) p.afk = true;
        if (rec.disconnected) p.disconnected = true;
        if (rec.perGame) {
          p.perGame = { ...p.perGame, ...rec.perGame };
        }
        changed = true;
      }
    }
    if (changed) {
      this.emitPlayers();
    }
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
    afk?: boolean;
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
      if (args.afk) p.afk = true;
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
      const payload: PartyScorePayload = {
        ...args,
        matchId: this.currentMatchId ?? undefined,
        playerName: this.selfName,
        perGame: p ? { ...p.perGame } : undefined,
        perRound: p?.perRound ? { ...p.perRound } : undefined,
      };
      this.lastSelfScorePayload = payload;
      void this.channel.send({
        type: 'broadcast',
        event: 'party_score',
        payload,
      });

      // Re-broadcast final match snapshot twice to survive transient mobile WebSocket drops
      if (args.finishedMatch) {
        this.clearFinishRetryTimers();
        for (const delayMs of [1200, 3000]) {
          const tid = window.setTimeout(() => {
            if (this.channel && this.lastSelfScorePayload?.finishedMatch) {
              void this.channel.send({
                type: 'broadcast',
                event: 'party_score',
                payload: this.lastSelfScorePayload,
              });
            }
          }, delayMs);
          this.finishRetryTimers.push(tid);
        }
      }
    }
  }

  public broadcastStart(config: PartyMatchConfig): void {
    this.departedIds.clear();
    // Re-sync against live Presence before starting so departed players never enter the new match
    if (this.channel) {
      this.matchActive = false;
      this.syncFromPresence(this.channel);
    }
    const participants = Array.from(this.playersMap.values()).map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.isHost,
      isBot: p.isBot,
    }));
    const fullConfig: PartyMatchConfig = {
      ...config,
      participants,
    };
    this.beginMatchState(fullConfig);
    if (this.startRetryTimer !== null) {
      window.clearTimeout(this.startRetryTimer);
      this.startRetryTimer = null;
    }
    if (this.channel) {
      void this.channel.send({
        type: 'broadcast',
        event: 'party_start',
        payload: { config: fullConfig },
      });
      // Single idempotent retry in case a guest briefly hiccuped when Host clicked Start
      this.startRetryTimer = window.setTimeout(() => {
        this.startRetryTimer = null;
        if (
          !this.disconnected &&
          this.channel &&
          this.matchActive &&
          this.currentMatchId === fullConfig.matchId
        ) {
          void this.channel.send({
            type: 'broadcast',
            event: 'party_start',
            payload: { config: fullConfig },
          });
        }
      }, 450);
    }
    this.onEvent({ type: 'start', config: fullConfig });
  }

  public sendSpectateRequest(targetId: string): void {
    if (!this.channel || !targetId) return;
    void this.channel.send({
      type: 'broadcast',
      event: 'spectate_request',
      payload: { spectatorId: this.selfId, targetId },
    });
  }

  public sendSpectateStop(targetId: string): void {
    if (!this.channel || !targetId) return;
    void this.channel.send({
      type: 'broadcast',
      event: 'spectate_stop',
      payload: { spectatorId: this.selfId, targetId },
    });
  }

  public sendSpectatePacket(packet: SpectatePacket): void {
    if (!this.channel) return;
    void this.channel.send({
      type: 'broadcast',
      event: 'spectate_packet',
      payload: packet,
    });
  }

  public getIsHost(): boolean {
    return this.isHost;
  }

  public getPlayers(): PartyPlayer[] {
    const list = Array.from(this.playersMap.values());
    // Deterministic duplicate display-name disambiguation so identical names (e.g. multiple guests) are always distinguishable
    const counts = new Map<string, number>();
    for (const p of list) {
      const key = p.name.trim().toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const nameOrder = [...list].sort((a, b) => a.id.localeCompare(b.id));
    const seenIndex = new Map<string, number>();
    const uniqueNameById = new Map<string, string>();
    for (const p of nameOrder) {
      const base = p.name.trim() || 'Player';
      const key = base.toLowerCase();
      if ((counts.get(key) ?? 0) > 1) {
        const idx = (seenIndex.get(key) ?? 0) + 1;
        seenIndex.set(key, idx);
        const suffix = ` #${idx}`;
        uniqueNameById.set(
          p.id,
          idx === 1 ? base.slice(0, 14) : `${base.slice(0, Math.max(1, 14 - suffix.length))}${suffix}`
        );
      } else {
        uniqueNameById.set(p.id, base.slice(0, 14));
      }
    }

    return list
      .map((p) => ({
        ...p,
        name: uniqueNameById.get(p.id) ?? p.name,
      }))
      .sort((a, b) => b.totalScore - a.totalScore);
  }

  private emitPlayers(): void {
    this.onEvent({ type: 'players', players: this.getPlayers() });
  }

  public disconnect(immediate = false): void {
    this.disconnected = true;
    this.clearFinishRetryTimers();
    this.clearDisconnectTimers();
    if (this.startRetryTimer !== null) {
      window.clearTimeout(this.startRetryTimer);
      this.startRetryTimer = null;
    }
    if (this.hostGraceTimer !== null) {
      window.clearTimeout(this.hostGraceTimer);
      this.hostGraceTimer = null;
    }
    const ch = this.channel;
    this.channel = null;
    if (ch && supabase) {
      const sb = supabase;
      if (immediate) {
        void ch.untrack();
        void sb.removeChannel(ch);
        return;
      }
      void ch
        .send({
          type: 'broadcast',
          event: 'party_leave',
          payload: { playerId: this.selfId },
        })
        .catch(() => {})
        .finally(() => {
          void ch.untrack();
          window.setTimeout(() => {
            if (sb.getChannels().includes(ch)) {
              void sb.removeChannel(ch);
            }
          }, 120);
        });
    }
  }
}
