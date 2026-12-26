import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Crown,
  Eye,
  Flame,
  History,
  ListOrdered,
  Loader2,
  Lock,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  Swords,
  Timer,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { GAMES, getGameById } from '../games/gamesRegistry';
import type { GameId, MiniGameInstance } from '../types/arcade';
import { resetChaosModifiers, setActiveChaosModifiers } from '../utils/chaos';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import {
  ALL_PARTY_GAME_IDS,
  createPresetSettings,
  DEFAULT_PARTY_SETTINGS,
  formatRoomRuleSummary,
  formatSeriesLabel,
  generateRoomCode,
  PartyRoomClient,
  resolveMatchGames,
  type PartyFormat,
  type PartyMatchConfig,
  type PartyPlayer,
  type PartyPresetId,
  type PartyRoomSettings,
  type PartySeriesMode,
  type PartySprintDuration,
} from '../services/partyRoom';
import { installScopedSeed } from '../utils/prng';
import { buildPartyShareUrl } from '../utils/router';
import { arcadeAudio } from '../utils/audio';
import { formatDurationMs, formatNumber } from '../utils/format';
import { getOrCreateGuestDisplayName, getOrCreateGuestSessionId } from '../utils/storage';
import {
  attachBroadcastInputRecorder,
  createSpectateFeed,
  mountLiveSpectateEngine,
  NATIVE_POINTER_GAMES,
  SPECTATE_DELTA_INTERVAL_MS,
  SPECTATE_EXPIRY_MS,
  SPECTATE_FINISH_FREEZE_MS,
  SPECTATE_HEARTBEAT_MS,
  type LiveSpectateStreamMeta,
  type ReplayInputEvent,
  type SpectateFeed,
  type SpectatePacket,
  type SpectateSyncPayload,
} from '../utils/spectatorStream';
import {
  installDeterministicClock,
  type DeterministicClockHandle,
} from '../utils/gameClock';
import { recordSpecialMilestone } from '../utils/progression';
import {
  fetchDuelHistory,
  fetchPartyMatchState,
  patchDuelMatchPlayerFinish,
  saveDuelMatch,
  type DuelMatchRecord,
  type DuelPlayerGameStat,
  type DuelPlayerRecord,
} from '../utils/duelHistory';
import { formatRelativeTime } from '../utils/storage';

interface PartyShellProps {
  initialRoomCode?: string;
  initialIsHost?: boolean;
  initialTab?: 'play' | 'history';
  initialPreset?: 'battle-royale';
  muted: boolean;
  onToggleMute: () => void;
  onBackToHub: () => void;
  onAfkKick?: (msg: string) => void;
}

const SPRINT_DURATIONS: PartySprintDuration[] = [15, 30, 45, 60];
const ROUND_QUICK_CHIPS = [1, 3, 5, 10] as const;
const SERIES_OPTIONS: PartySeriesMode[] = [1, 3, 5];
const NEXT_GAME_MICRO_PAUSE_MS = 500;
const PARTY_AFK_START_LIMIT_SEC = 30;

export function PartyShell({
  initialRoomCode,
  initialIsHost = false,
  initialTab = 'play',
  initialPreset,
  muted,
  onToggleMute,
  onBackToHub,
}: PartyShellProps) {
  const { t, lang } = useLanguage();
  const { user, username, loading: authLoading } = useAuth();

  const fallbackGuestId = useMemo(() => getOrCreateGuestSessionId('p'), []);
  const selfId = user?.id ? `u-${user.id}` : fallbackGuestId;
  const [playerName, setPlayerName] = useState(
    () => username || getOrCreateGuestDisplayName('racer', lang)
  );
  useEffect(() => {
    setPlayerName(username || getOrCreateGuestDisplayName('racer', lang));
  }, [username, lang]);
  const [roomCode, setRoomCode] = useState(initialRoomCode ?? '');
  const [joinInput, setJoinInput] = useState(initialRoomCode ?? '');
  const [isHost, setIsHost] = useState(Boolean(initialIsHost));
  const [entryTab, setEntryTab] = useState<'play' | 'history'>(initialTab);
  const [screen, setScreen] = useState<
    'entry' | 'lobby' | 'playing' | 'spectating' | 'podium' | 'history'
  >('entry');
  const [connecting, setConnecting] = useState(false);
  const [loadingEngine, setLoadingEngine] = useState(false);
  const [onlineRoom, setOnlineRoom] = useState(false);
  const [players, setPlayers] = useState<PartyPlayer[]>([]);
  const [settings, setSettings] = useState<PartyRoomSettings>(() =>
    initialPreset === 'battle-royale'
      ? createPresetSettings('battle-royale')
      : { ...DEFAULT_PARTY_SETTINGS }
  );
  const [brEliminatedBanner, setBrEliminatedBanner] = useState<string | null>(null);
  const autoBrInitRef = useRef(false);
  const [matchConfig, setMatchConfig] = useState<PartyMatchConfig | null>(null);
  const [roundIdx, setRoundIdx] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [roundStarted, setRoundStarted] = useState(false);
  const [afkStartLeftSec, setAfkStartLeftSec] = useState(PARTY_AFK_START_LIMIT_SEC);
  const [myTotal, setMyTotal] = useState(0);
  const [myRoundScore, setMyRoundScore] = useState(0);
  const [myRoundCombo, setMyRoundCombo] = useState(0);
  const [copied, setCopied] = useState(false);
  const [duelHistory, setDuelHistory] = useState<DuelMatchRecord[]>([]);
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [resultLocked, setResultLocked] = useState(false);
  // Live Spectator state (in-place read-only engine mirror on the exact same full-screen canvas)
  const [spectateTargetId, setSpectateTargetId] = useState<string | null>(null);
  const [spectateStreamMeta, setSpectateStreamMeta] = useState<LiveSpectateStreamMeta | null>(null);
  const [spectateLiveScore, setSpectateLiveScore] = useState(0);
  const [spectateLiveCombo, setSpectateLiveCombo] = useState(0);
  const [spectateFrozen, setSpectateFrozen] = useState(false);
  const spectateFeedRef = useRef<SpectateFeed | null>(null);
  if (!spectateFeedRef.current) {
    spectateFeedRef.current = createSpectateFeed();
  }
  const spectateStreamIdRef = useRef<string | null>(null);
  const spectateEventsByTickRef = useRef<Map<number, ReplayInputEvent[]>>(new Map());
  const spectateTargetTickRef = useRef<number>(0);
  const spectateDeadAtTickRef = useRef<number | null>(null);
  const spectateMatchFinishedRef = useRef<boolean>(false);
  const spectateLocalDeadTickRef = useRef<number | null>(null);
  const spectateFrozenRef = useRef(false);
  spectateFrozenRef.current = spectateFrozen;
  const lastResyncReqAtRef = useRef<number>(0);
  const [spectateResyncNonce, setSpectateResyncNonce] = useState(0);
  const spectatorsRef = useRef<Map<string, number>>(new Map());
  const spectateTargetRef = useRef<string | null>(null);
  spectateTargetRef.current = spectateTargetId;
  const replayBroadcastRef = useRef<{
    streamId: string;
    gameId: GameId;
    seed: string;
    roundIndex: number;
    totalRounds: number;
    baseScore: number;
    chaos: PartyRoomSettings['chaosModifiers'];
    getTick: () => number;
    events: ReplayInputEvent[];
    lastSentIndex: number;
    lastSentTick: number;
  } | null>(null);
  const sendFullSyncRef = useRef<() => void>(() => {});
  const flushDeltaRef = useRef<
    (opts?: { force?: boolean; alive?: boolean; matchFinished?: boolean }) => void
  >(() => {});
  const lastDeltaFlushAtRef = useRef(0);
  const connectSeqRef = useRef(0);
  const autoJoinedKeyRef = useRef<string | null>(null);
  const pendingStartTapRef = useRef(false);
  const roundStartedRef = useRef(false);
  roundStartedRef.current = roundStarted;

  // Timed Sprint state
  const [sprintTimeLeft, setSprintTimeLeft] = useState(30);
  const [sprintAttempts, setSprintAttempts] = useState(1);
  const [sprintBestScore, setSprintBestScore] = useState(0);
  const [sprintCumScore, setSprintCumScore] = useState(0);
  const [sprintResetFlash, setSprintResetFlash] = useState(false);
  const [roundFlash, setRoundFlash] = useState<{
    text: string;
    tone: 'indigo' | 'rose';
  } | null>(null);
  const [roundPause, setRoundPause] = useState<{
    score: number;
    nextLabel: string;
    accent: string;
  } | null>(null);

  const clientRef = useRef<PartyRoomClient | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const roundStartRef = useRef<number>(0);
  const hasMatchStartedRef = useRef(false);
  const swallowUntilRef = useRef(0);
  const flashTimerRef = useRef<number | null>(null);
  const advanceTimerRef = useRef<number | null>(null);
  const myTotalRef = useRef(0);
  myTotalRef.current = myTotal;
  const myRoundScoreRef = useRef(0);
  myRoundScoreRef.current = myRoundScore;
  const myRoundComboRef = useRef(0);
  myRoundComboRef.current = myRoundCombo;
  const sprintBestRef = useRef(0);
  sprintBestRef.current = sprintBestScore;
  const sprintCumRef = useRef(0);
  sprintCumRef.current = sprintCumScore;
  const sprintAttemptsRef = useRef(1);
  sprintAttemptsRef.current = sprintAttempts;
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const myPerGameRef = useRef<Partial<Record<GameId, DuelPlayerGameStat>>>({});
  const myPerRoundRef = useRef<Record<number, DuelPlayerGameStat>>({});
  const matchSavedRef = useRef(false);
  const lastMatchConfigRef = useRef<PartyMatchConfig | null>(null);
  const persistMatchRef = useRef<(config: PartyMatchConfig, finalPlayers: PartyPlayer[]) => void>(
    () => {}
  );
  const loadHistoryRef = useRef<() => Promise<void>>(async () => {});
  const userIdRef = useRef<string | null>(user?.id ?? null);
  userIdRef.current = user?.id ?? null;
  const finishRoundRef = useRef<(earned: number, reportedMaxCombo: number) => void>(() => {});
  const botTargetsRef = useRef<Map<string, number>>(new Map());
  const lockTimerRef = useRef<number | null>(null);

  const engageGhostClickLock = useCallback(() => {
    setResultLocked(true);
    if (lockTimerRef.current) window.clearTimeout(lockTimerRef.current);
    lockTimerRef.current = window.setTimeout(() => {
      setResultLocked(false);
      lockTimerRef.current = null;
    }, 700);
  }, []);

  const triggerRoundFlash = useCallback((text: string, tone: 'indigo' | 'rose' = 'indigo') => {
    setRoundFlash({ text, tone });
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      setRoundFlash(null);
      flashTimerRef.current = null;
    }, 650);
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    const items = await fetchDuelHistory(user?.id ?? null);
    setDuelHistory(items);
    setHistoryLoading(false);
  }, [user?.id]);
  loadHistoryRef.current = loadHistory;

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  // Auto-refresh Private Room history every 5s while viewing History if any recent match is still in progress
  const hasActiveHistoryDuel = duelHistory.some((m) => m.isComplete === false);
  useEffect(() => {
    const viewingHistory = screen === 'history' || (screen === 'entry' && entryTab === 'history');
    if (!viewingHistory || !hasActiveHistoryDuel) return;
    const id = window.setInterval(() => {
      void fetchDuelHistory(user?.id ?? null).then((items) => setDuelHistory(items));
    }, 5000);
    return () => window.clearInterval(id);
  }, [entryTab, hasActiveHistoryDuel, screen, user?.id]);

  const updateRoomSettings = useCallback(
    (updater: (prev: PartyRoomSettings) => PartyRoomSettings) => {
      if (!isHost) return;
      setSettings((prev) => {
        const next = updater(prev);
        clientRef.current?.broadcastSettings(next);
        return next;
      });
    },
    [isHost]
  );

  const connectRoom = useCallback(
    async (code: string, hostFlag: boolean) => {
      const cleanCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (cleanCode.length < 3) return;
      const seq = ++connectSeqRef.current;
      setConnecting(true);
      clientRef.current?.disconnect(true);

      const client = new PartyRoomClient(
        cleanCode,
        selfId,
        playerName.trim() || getOrCreateGuestDisplayName('racer', lang),
        hostFlag,
        (ev) => {
          if (clientRef.current !== client) return;
          if (ev.type === 'players') {
            setPlayers(ev.players);
          } else if (ev.type === 'settings') {
            setSettings(ev.settings);
          } else if (ev.type === 'host') {
            setIsHost(ev.isHost);
          } else if (ev.type === 'start') {
            const cfg = ev.config;
            lastMatchConfigRef.current = cfg;
            setMatchConfig(cfg);
            setSettings(cfg.settings);
            setRoundIdx(0);
            setMyTotal(0);
            setMyRoundScore(0);
            setMyRoundCombo(0);
            setElapsedMs(0);
            setRoundStarted(false);
            setSprintTimeLeft(cfg.settings.sprintDurationSec || 30);
            setSprintAttempts(1);
            setSprintBestScore(0);
            setSprintCumScore(0);
            setSprintResetFlash(false);
            roundStartRef.current = 0;
            hasMatchStartedRef.current = false;
            pendingStartTapRef.current = false;
            swallowUntilRef.current = 0;
            if (advanceTimerRef.current !== null) {
              window.clearTimeout(advanceTimerRef.current);
              advanceTimerRef.current = null;
            }
            setRoundPause(null);
            setRoundFlash(null);
            setBrEliminatedBanner(null);
            setResultLocked(false);
            sprintBestRef.current = 0;
            sprintCumRef.current = 0;
            sprintAttemptsRef.current = 1;
            myPerGameRef.current = {};
            myPerRoundRef.current = {};
            matchSavedRef.current = false;
            botTargetsRef.current.clear();
            spectatorsRef.current.clear();
            spectateFeedRef.current?.clear();
            setSpectateTargetId(null);
            setScreen('playing');
          } else if (ev.type === 'rematch_lobby') {
            // Host returned everyone from Podium to Lobby together — never interrupt a player still actively playing!
            if (screenRef.current === 'podium') {
              client.returnToLobby(false);
              setScreen('lobby');
            }
          } else if (ev.type === 'spectate_request') {
            if (screenRef.current === 'playing') {
              spectatorsRef.current.set(ev.spectatorId, Date.now() + SPECTATE_EXPIRY_MS);
              sendFullSyncRef.current();
            } else {
              // We already finished/left playing (e.g. our final party_score packet dropped) -> rebroadcast final score so spectator never sees a black screen!
              client.rebroadcastLastScore();
            }
          } else if (ev.type === 'spectate_stop') {
            spectatorsRef.current.delete(ev.spectatorId);
          } else if (ev.type === 'spectate_packet') {
            spectateFeedRef.current?.push(ev.packet);
          } else if (ev.type === 'score' && ev.finishedMatch && ev.playerId !== selfId) {
            if (screenRef.current === 'playing') {
              // Rival just finished early and is about to spectate us -> proactively push full sync with 0ms wait!
              spectatorsRef.current.set(ev.playerId, Date.now() + SPECTATE_EXPIRY_MS);
              sendFullSyncRef.current();
            }
            const cfg = lastMatchConfigRef.current;
            if (cfg && (!ev.matchId || ev.matchId === cfg.matchId)) {
              if (screenRef.current === 'podium' || screenRef.current === 'spectating') {
                persistMatchRef.current(cfg, client.getPlayers());
              } else {
                // Rival finished after we already clicked Rematch Lobby or History -> patch saved record immediately!
                void patchDuelMatchPlayerFinish(
                  cfg.matchId,
                  {
                    id: ev.playerId,
                    name: ev.playerName || 'Player',
                    totalScore: ev.totalScore,
                    finishedMatch: true,
                    afk: ev.afk,
                    perGame: ev.perGame,
                  },
                  userIdRef.current
                ).then((updated) => {
                  if (updated) void loadHistoryRef.current();
                });
              }
            }
          }
        },
        hostFlag ? settingsRef.current : undefined
      );

      clientRef.current = client;
      const res = await client.connect();
      if (connectSeqRef.current !== seq || clientRef.current !== client) return;
      setOnlineRoom(res.online);
      setRoomCode(cleanCode);
      setIsHost(client.getIsHost());
      setConnecting(false);
      // Never pull a player out of an already-started match if party_start arrived right as connect resolved
      if (screenRef.current === 'entry') {
        setScreen('lobby');
      }
    },
    [lang, playerName, selfId]
  );

  useEffect(() => {
    if (authLoading) return;
    if (initialRoomCode && screen === 'entry') {
      const joinKey = `${initialRoomCode.toUpperCase()}-${Boolean(initialIsHost)}`;
      if (autoJoinedKeyRef.current === joinKey) return;
      autoJoinedKeyRef.current = joinKey;
      void connectRoom(initialRoomCode, Boolean(initialIsHost));
    } else if (initialPreset === 'battle-royale' && screen === 'entry' && !autoBrInitRef.current) {
      autoBrInitRef.current = true;
      void connectRoom(generateRoomCode(), true).then(() => {
        clientRef.current?.addBotPlayer('CyberBot_1');
        clientRef.current?.addBotPlayer('VortexBot_2');
        clientRef.current?.addBotPlayer('NeonBot_3');
        clientRef.current?.addBotPlayer('ApexBot_4');
        clientRef.current?.addBotPlayer('NovaBot_5');
      });
    }
  }, [authLoading, initialRoomCode, initialIsHost, initialPreset, screen, connectRoom]);

  useEffect(() => {
    const onPageHide = () => {
      clientRef.current?.disconnect();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      if (lockTimerRef.current) window.clearTimeout(lockTimerRef.current);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      if (advanceTimerRef.current !== null) window.clearTimeout(advanceTimerRef.current);
      connectSeqRef.current += 1;
      autoJoinedKeyRef.current = null;
      autoBrInitRef.current = false;
      clientRef.current?.disconnect();
      instanceRef.current?.destroy();
    };
  }, []);

  const persistMatchToHistory = useCallback(
    (config: PartyMatchConfig, finalPlayers: PartyPlayer[]) => {
      const sorted = [...finalPlayers].sort((a, b) => b.totalScore - a.totalScore);
      const mapped: DuelPlayerRecord[] = sorted.map((p, idx) => ({
        id: p.id,
        name: p.name,
        isBot: p.isBot,
        isSelf: p.id === selfId,
        totalScore: p.id === selfId ? myTotalRef.current : p.totalScore,
        rank: idx + 1,
        finishedMatch:
          p.id === selfId || Boolean(p.isBot)
            ? true
            : Boolean(p.finishedMatch || p.disconnected || p.afk),
        afk: Boolean(p.afk),
        disconnected: Boolean(p.disconnected),
        perGame: p.id === selfId ? { ...myPerGameRef.current } : { ...p.perGame },
      }));
      mapped.sort((a, b) => b.totalScore - a.totalScore);
      mapped.forEach((p, idx) => {
        p.rank = idx + 1;
      });

      const isComplete = mapped.every((p) => p.isBot || p.finishedMatch || p.disconnected || p.afk);
      const selfRec = mapped.find((p) => p.isSelf);
      const topScore = mapped[0]?.totalScore ?? 0;
      const selfScore = selfRec?.totalScore ?? myTotalRef.current;
      const tiedTopCount = mapped.filter((p) => p.totalScore === topScore).length;
      const outcome: 'win' | 'loss' | 'draw' =
        mapped.length <= 1
          ? 'win'
          : selfScore === topScore
            ? tiedTopCount > 1
              ? 'draw'
              : 'win'
            : 'loss';

      const matchRecord: DuelMatchRecord = {
        id: config.matchId,
        matchId: config.matchId,
        roomCode: config.roomCode,
        playedAt: Date.now(),
        mode: mapped.length <= 2 ? '1v1' : 'party',
        outcome,
        selfScore,
        selfPlayerId: selfId,
        games: [...config.games],
        players: mapped,
        settings: config.settings,
        isComplete,
      };

      matchSavedRef.current = true;
      void saveDuelMatch(matchRecord, user?.id ?? null).then(() => loadHistory());
    },
    [loadHistory, selfId, user?.id]
  );
  persistMatchRef.current = persistMatchToHistory;

  // Auto-update saved duel record while spectating or on podium if rival finishes later
  useEffect(() => {
    if ((screen !== 'podium' && screen !== 'spectating') || !matchConfig || !matchSavedRef.current) return;
    if (!players.length) return;
    const tId = window.setTimeout(() => {
      persistMatchToHistory(matchConfig, players);
    }, 350);
    return () => window.clearTimeout(tId);
  }, [screen, matchConfig, players, persistMatchToHistory]);

  // Broadcast lightweight deterministic input deltas ONLY while playing AND watched
  useEffect(() => {
    if (screen !== 'playing' || !matchConfig) {
      sendFullSyncRef.current = () => {};
      return;
    }
    const buildSync = (): SpectateSyncPayload | null => {
      const s = replayBroadcastRef.current;
      if (!s) return null;
      // Seal tick-1 so no future input can ever be stamped <= upToTick (zero dropped inputs!)
      const sealedTick = Math.max(0, s.getTick() - 1);
      const sealedEvents: ReplayInputEvent[] = [];
      let nextIdx = 0;
      for (let i = 0; i < s.events.length; i++) {
        if (s.events[i].t <= sealedTick) {
          sealedEvents.push(s.events[i]);
          nextIdx = i + 1;
        }
      }
      s.lastSentIndex = nextIdx;
      s.lastSentTick = sealedTick;
      return {
        kind: 'sync',
        playerId: selfId,
        playerName: playerName.trim() || getOrCreateGuestDisplayName('racer', lang),
        streamId: s.streamId,
        gameId: s.gameId,
        seed: s.seed,
        roundIndex: s.roundIndex,
        totalRounds: s.totalRounds,
        baseScore: s.baseScore,
        score: myTotalRef.current + myRoundScoreRef.current,
        combo: myRoundComboRef.current,
        upToTick: sealedTick,
        events: sealedEvents,
        chaos: s.chaos,
      };
    };

    const sendFullSync = () => {
      const now = Date.now();
      for (const [sid, exp] of spectatorsRef.current.entries()) {
        if (exp <= now) spectatorsRef.current.delete(sid);
      }
      if (spectatorsRef.current.size === 0) return;
      const syncPkt = buildSync();
      if (syncPkt) {
        lastDeltaFlushAtRef.current = performance.now();
        clientRef.current?.sendSpectatePacket(syncPkt);
      }
    };
    sendFullSyncRef.current = sendFullSync;

    const flushDelta = (opts?: { force?: boolean; alive?: boolean; matchFinished?: boolean }) => {
      const now = Date.now();
      for (const [sid, exp] of spectatorsRef.current.entries()) {
        if (exp <= now) spectatorsRef.current.delete(sid);
      }
      if (spectatorsRef.current.size === 0) return;
      const s = replayBroadcastRef.current;
      if (!s) return;
      const isFinal = opts?.alive === false;
      const sealedTick = isFinal ? s.getTick() : Math.max(0, s.getTick() - 1);
      const unsent: ReplayInputEvent[] = [];
      let nextIdx = s.lastSentIndex;
      while (nextIdx < s.events.length && s.events[nextIdx].t <= sealedTick) {
        unsent.push(s.events[nextIdx]);
        nextIdx += 1;
      }
      if (!opts?.force && unsent.length === 0 && sealedTick <= s.lastSentTick) return;
      const perfNow = performance.now();
      // Always ship sealed real inputs (unsent.length > 0) immediately with 0ms throttle; only pace idle heartbeats
      if (!opts?.force && unsent.length === 0 && perfNow - lastDeltaFlushAtRef.current < SPECTATE_DELTA_INTERVAL_MS - 4) {
        return;
      }
      s.lastSentIndex = nextIdx;
      s.lastSentTick = Math.max(s.lastSentTick, sealedTick);
      lastDeltaFlushAtRef.current = perfNow;
      clientRef.current?.sendSpectatePacket({
        kind: 'delta',
        playerId: selfId,
        streamId: s.streamId,
        score: myTotalRef.current + myRoundScoreRef.current,
        combo: myRoundComboRef.current,
        alive: opts?.alive ?? true,
        matchFinished: opts?.matchFinished,
        upToTick: sealedTick,
        events: unsent,
      });
    };
    flushDeltaRef.current = flushDelta;

    const id = window.setInterval(() => flushDelta({ force: false }), SPECTATE_DELTA_INTERVAL_MS);

    return () => {
      window.clearInterval(id);
      sendFullSyncRef.current = () => {};
      flushDeltaRef.current = () => {};
    };
  }, [lang, matchConfig, playerName, roundIdx, screen, selfId]);

  // Auto-switch camera to next active rival, or freeze final frame briefly then open podium
  useEffect(() => {
    if (screen !== 'spectating') {
      if (spectateTargetId) {
        setSpectateTargetId(null);
      }
      return;
    }
    const activeRivals = players.filter(
      (p) => p.id !== selfId && !p.isBot && !p.finishedMatch && !p.disconnected
    );
    if (activeRivals.length === 0) {
      const delayMs = spectateFrozenRef.current ? 70 : SPECTATE_FINISH_FREEZE_MS;
      const tid = window.setTimeout(() => {
        setSpectateTargetId(null);
        setScreen('podium');
      }, delayMs);
      return () => window.clearTimeout(tid);
    }
    if (!spectateTargetId || !activeRivals.some((p) => p.id === spectateTargetId)) {
      setSpectateTargetId(activeRivals[0].id);
    }
  }, [players, screen, selfId, spectateTargetId]);

  // Spectator heartbeat & cleanup (isolated from `spectateStreamMeta` so receiving sync never emits spectate_stop)
  useEffect(() => {
    if (screen !== 'spectating' || !spectateTargetId) return;
    clientRef.current?.sendSpectateRequest(spectateTargetId);
    const hb = window.setInterval(() => {
      clientRef.current?.sendSpectateRequest(spectateTargetId);
    }, SPECTATE_HEARTBEAT_MS);
    return () => {
      window.clearInterval(hb);
      clientRef.current?.sendSpectateStop(spectateTargetId);
    };
  }, [screen, spectateTargetId]);

  // Fast 450ms handshake retry ONLY until initial sync arrives (zero spectate_stop on cleanup)
  useEffect(() => {
    if (screen !== 'spectating' || !spectateTargetId || spectateStreamMeta) return;
    const retry = window.setInterval(() => {
      clientRef.current?.sendSpectateRequest(spectateTargetId);
    }, 450);
    return () => window.clearInterval(retry);
  }, [screen, spectateStreamMeta, spectateTargetId]);

  // Safety escape hatch: if target player is already in lobby/podium (e.g. dropped final score), sync immediately instead of black screen
  useEffect(() => {
    if (screen !== 'spectating' || !spectateTargetId || spectateStreamMeta) return;
    const target = players.find((p) => p.id === spectateTargetId);
    if (target && (target.roomState === 'lobby' || target.roomState === 'podium')) {
      clientRef.current?.requestScoreSync();
      const tid = window.setTimeout(() => {
        if (screenRef.current === 'spectating') {
          clientRef.current?.requestScoreSync();
          setSpectateTargetId(null);
          setScreen('podium');
        }
      }, 1400);
      return () => window.clearTimeout(tid);
    }
  }, [players, screen, spectateStreamMeta, spectateTargetId]);

  // Subscribe to opponent's lightweight JSON input packets while spectating on the same full-screen canvas
  useEffect(() => {
    const feed = spectateFeedRef.current;
    if (screen !== 'spectating' || !spectateTargetId || !feed) {
      spectateStreamIdRef.current = null;
      spectateEventsByTickRef.current.clear();
      spectateTargetTickRef.current = 0;
      setSpectateStreamMeta(null);
      setSpectateLiveCombo(0);
      setSpectateFrozen(false);
      return;
    }

    spectateStreamIdRef.current = null;
    spectateEventsByTickRef.current.clear();
    spectateTargetTickRef.current = 0;
    spectateDeadAtTickRef.current = null;
    spectateMatchFinishedRef.current = false;
    spectateLocalDeadTickRef.current = null;
    setSpectateStreamMeta(null);
    setSpectateLiveScore(0);
    setSpectateLiveCombo(0);
    setSpectateFrozen(false);

    const ingestSync = (pkt: SpectateSyncPayload) => {
      const map = new Map<number, ReplayInputEvent[]>();
      for (const ev of pkt.events) {
        const arr = map.get(ev.t);
        if (arr) arr.push(ev);
        else map.set(ev.t, [ev]);
      }
      spectateEventsByTickRef.current = map;
      spectateTargetTickRef.current = Math.max(0, pkt.upToTick);
      spectateStreamIdRef.current = pkt.streamId;
      spectateDeadAtTickRef.current = null;
      spectateMatchFinishedRef.current = false;
      spectateLocalDeadTickRef.current = null;
      setSpectateFrozen(false);
      setSpectateLiveScore((prev) => Math.max(prev, pkt.score));
      setSpectateLiveCombo(pkt.combo);
      setSpectateResyncNonce((n) => n + 1);
      setSpectateStreamMeta({
        streamId: pkt.streamId,
        playerName: pkt.playerName,
        gameId: pkt.gameId,
        seed: pkt.seed,
        roundIndex: pkt.roundIndex,
        totalRounds: pkt.totalRounds,
        baseScore: pkt.baseScore,
        chaos: pkt.chaos ?? null,
      });
    };

    const handlePacket = (pkt: SpectatePacket) => {
      if (pkt.playerId !== spectateTargetId) return;
      if (pkt.kind === 'sync') {
        if (spectateStreamIdRef.current === pkt.streamId) {
          const prevTarget = spectateTargetTickRef.current;
          if (pkt.upToTick > prevTarget) {
            const map = spectateEventsByTickRef.current;
            for (const ev of pkt.events) {
              if (ev.t > prevTarget) {
                const arr = map.get(ev.t);
                if (arr) arr.push(ev);
                else map.set(ev.t, [ev]);
              }
            }
            spectateTargetTickRef.current = pkt.upToTick;
          }
          return;
        }
        ingestSync(pkt);
        return;
      }
      if (spectateStreamIdRef.current !== pkt.streamId) {
        const now = Date.now();
        if (now - lastResyncReqAtRef.current > 1100) {
          lastResyncReqAtRef.current = now;
          clientRef.current?.sendSpectateRequest(spectateTargetId);
        }
        return;
      }
      const map = spectateEventsByTickRef.current;
      for (const ev of pkt.events) {
        const arr = map.get(ev.t);
        if (arr) arr.push(ev);
        else map.set(ev.t, [ev]);
      }
      spectateTargetTickRef.current = Math.max(spectateTargetTickRef.current, pkt.upToTick);
      if (pkt.score > 0) {
        setSpectateLiveScore((prev) => (pkt.score > prev ? pkt.score : prev));
      }
      setSpectateLiveCombo((prev) => (prev === pkt.combo ? prev : pkt.combo));
      if (pkt.alive === false) {
        spectateDeadAtTickRef.current = pkt.upToTick;
        if (pkt.matchFinished) {
          spectateMatchFinishedRef.current = true;
        }
      } else if (
        spectateLocalDeadTickRef.current !== null &&
        pkt.upToTick > spectateLocalDeadTickRef.current + 18
      ) {
        // Broadcaster is provably still alive after a rare packet-drop false death -> auto-resync!
        const now = Date.now();
        if (now - lastResyncReqAtRef.current > 2400) {
          lastResyncReqAtRef.current = now;
          spectateLocalDeadTickRef.current = null;
          spectateStreamIdRef.current = null;
          setSpectateFrozen(false);
          clientRef.current?.sendSpectateRequest(spectateTargetId);
        }
      }
    };

    const cached = feed.getLastSync(spectateTargetId);
    if (cached) ingestSync(cached);

    return feed.subscribe(handlePacket);
  }, [screen, spectateTargetId]);

  // Mount the REAL game engine directly onto our existing full-screen `<canvas>` in read-only spectate mode
  useEffect(() => {
    if (screen !== 'spectating' || !spectateStreamMeta) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    return mountLiveSpectateEngine({
      canvas,
      container,
      meta: spectateStreamMeta,
      eventsByTickRef: spectateEventsByTickRef,
      targetTickRef: spectateTargetTickRef,
      deadAtTickRef: spectateDeadAtTickRef,
      onLiveScore: (total, combo) => {
        setSpectateLiveScore((prev) => (total > prev ? total : prev));
        setSpectateLiveCombo((prev) => (prev === combo ? prev : combo));
      },
      onGameOver: (atTick) => {
        spectateLocalDeadTickRef.current = atTick;
        if (spectateDeadAtTickRef.current !== null) {
          setSpectateFrozen(true);
          if (spectateMatchFinishedRef.current) {
            clientRef.current?.requestScoreSync();
          }
        }
      },
    });
  }, [screen, spectateStreamMeta, spectateResyncNonce]);

  // Live podium score reconciliation: request peer re-broadcast + poll authoritative DB merge
  // so both players always see the exact same final scores & winner even if a WebSocket packet dropped!
  useEffect(() => {
    if ((screen !== 'podium' && screen !== 'spectating') || !matchConfig) return;
    clientRef.current?.requestScoreSync();

    let cancelled = false;
    let ticks = 0;
    const poll = async () => {
      if (cancelled || !user?.id) return;
      ticks += 1;
      const state = await fetchPartyMatchState(matchConfig.matchId);
      if (cancelled || !state) return;
      if (state.players.length > 0) {
        clientRef.current?.mergeExternalPlayers(state.players);
      }
      if (state.isComplete && ticks >= 2) {
        window.clearInterval(intervalId);
      }
    };

    const firstTimer = window.setTimeout(() => {
      void poll();
    }, 900);
    const intervalId = window.setInterval(() => {
      if (ticks >= 20) {
        window.clearInterval(intervalId);
        return;
      }
      clientRef.current?.requestScoreSync();
      void poll();
    }, 3000);

    return () => {
      cancelled = true;
      window.clearTimeout(firstTimer);
      window.clearInterval(intervalId);
    };
  }, [screen, matchConfig, user?.id]);

  const finishRound = useCallback(
    (earned: number, reportedMaxCombo: number) => {
      if (screenRef.current !== 'playing' || !matchConfig) return;
      const isLastRound = roundIdx + 1 >= matchConfig.games.length;
      flushDeltaRef.current({ force: true, alive: false, matchFinished: isLastRound });
      instanceRef.current?.destroy();
      instanceRef.current = null;

      const gameId = matchConfig.games[roundIdx] ?? 'razor-gap';
      const durationMs =
        roundStartRef.current > 0
          ? Math.max(250, Math.round(performance.now() - roundStartRef.current))
          : 1000;
      roundStartRef.current = 0;
      const combo = Math.max(myRoundComboRef.current, reportedMaxCombo);
      const cleanEarned = Math.max(0, Math.floor(earned));
      const nextTotal = myTotalRef.current + cleanEarned;

      const stat: DuelPlayerGameStat = { score: cleanEarned, maxCombo: combo, durationMs };
      myPerGameRef.current = {
        ...myPerGameRef.current,
        [gameId]: stat,
      };
      myPerRoundRef.current = {
        ...myPerRoundRef.current,
        [roundIdx]: stat,
      };

      setMyTotal(nextTotal);
      setMyRoundScore(0);
      setMyRoundCombo(0);
      setRoundStarted(false);

      clientRef.current?.updatePlayerProgress({
        playerId: selfId,
        roundIndex: roundIdx,
        gameId,
        roundScore: cleanEarned,
        maxCombo: combo,
        durationMs,
        totalScore: nextTotal,
        finishedRound: true,
        finishedMatch: isLastRound,
      });

      if (isLastRound) {
        engageGhostClickLock();
        recordSpecialMilestone('party', nextTotal);
        if (clientRef.current) {
          for (const p of clientRef.current.getPlayers()) {
            if (p.isBot && !p.finishedMatch && !p.eliminated) {
              const botGame = gameId;
              const finalBotScore = Math.max(
                p.roundScore,
                botTargetsRef.current.get(`${p.id}-${roundIdx}`) ?? p.roundScore + 250
              );
              const delta = finalBotScore - p.roundScore;
              clientRef.current.updatePlayerProgress({
                playerId: p.id,
                roundIndex: roundIdx,
                gameId: botGame,
                roundScore: finalBotScore,
                maxCombo: Math.max(2, Math.floor(finalBotScore / 260)),
                durationMs: Math.max(4000, Math.floor(finalBotScore * 9)),
                totalScore: p.totalScore + delta,
                finishedRound: true,
                finishedMatch: true,
              });
            }
          }
          persistMatchToHistory(matchConfig, clientRef.current.getPlayers());
        }
        clientRef.current?.setRoomState('podium');
        const activeHumans =
          clientRef.current
            ?.getPlayers()
            .filter((p) => p.id !== selfId && !p.isBot && !p.finishedMatch && !p.disconnected) ?? [];
        if (activeHumans.length > 0) {
          setSpectateTargetId(activeHumans[0].id);
          setScreen('spectating');
        } else {
          arcadeAudio.playNewRecord();
          setScreen('podium');
        }
      } else {
        // Battle Royale per-round knockout check
        const isBR = Boolean(
          matchConfig.settings.eliminationMode || matchConfig.settings.presetId === 'battle-royale'
        );
        if (isBR && clientRef.current) {
          // Finalize bots' scores for this round before cutting lowest
          for (const p of clientRef.current.getPlayers()) {
            if (p.isBot && !p.eliminated && !(p.roundIndex === roundIdx && p.finishedRound)) {
              const finalBotScore = Math.max(
                p.roundScore,
                botTargetsRef.current.get(`${p.id}-${roundIdx}`) ??
                  Math.floor(280 + roundIdx * 140 + Math.random() * 1150)
              );
              const delta = Math.max(0, finalBotScore - p.roundScore);
              clientRef.current.updatePlayerProgress({
                playerId: p.id,
                roundIndex: roundIdx,
                gameId,
                roundScore: finalBotScore,
                maxCombo: Math.max(2, Math.floor(finalBotScore / 260)),
                durationMs: Math.max(3500, Math.floor(finalBotScore * 8)),
                totalScore: p.totalScore + delta,
                finishedRound: true,
                finishedMatch: false,
              });
            }
          }
          const cut = clientRef.current.applyRoundElimination(roundIdx);
          if (cut.eliminatedNames.length > 0) {
            setBrEliminatedBanner(
              lang === 'en'
                ? `Eliminated: ${cut.eliminatedNames.join(', ')} (${cut.aliveCount} left)`
                : `Elendi: ${cut.eliminatedNames.join(', ')} (${cut.aliveCount} kaldı)`
            );
            window.setTimeout(() => setBrEliminatedBanner(null), 2400);
          }
          if (cut.selfEliminated) {
            engageGhostClickLock();
            persistMatchToHistory(matchConfig, clientRef.current.getPlayers());
            clientRef.current?.setRoomState('podium');
            const activeHumans = clientRef.current
              .getPlayers()
              .filter((p) => p.id !== selfId && !p.isBot && !p.finishedMatch && !p.disconnected);
            if (activeHumans.length > 0) {
              setSpectateTargetId(activeHumans[0].id);
              setScreen('spectating');
            } else {
              setScreen('podium');
            }
            return;
          }
        }
        // Brief ~500ms micro-pause over the arena so player registers score/fail before next game auto-starts!
        arcadeAudio.playStageClear();
        hasMatchStartedRef.current = true;
        swallowUntilRef.current = performance.now() + NEXT_GAME_MICRO_PAUSE_MS + 160;
        const nextIdx = roundIdx + 1;
        const nextGameId = matchConfig.games[nextIdx] ?? gameId;
        const nextAccent = getGameById(nextGameId).accent;
        const nextLabel =
          nextGameId === gameId
            ? `${lang === 'en' ? 'Round' : 'Tur'} ${nextIdx + 1}/${matchConfig.games.length}`
            : t.games[nextGameId].title;
        sprintBestRef.current = 0;
        sprintCumRef.current = 0;
        sprintAttemptsRef.current = 1;
        setSprintTimeLeft(matchConfig.settings.sprintDurationSec || 30);
        setSprintAttempts(1);
        setSprintBestScore(0);
        setSprintCumScore(0);
        setSprintResetFlash(false);

        const isMultiGame = matchConfig.settings.format === 'marathon' || matchConfig.games.length > 1;
        if (isMultiGame) {
          setRoundPause({ score: cleanEarned, nextLabel, accent: nextAccent });
          if (advanceTimerRef.current !== null) {
            window.clearTimeout(advanceTimerRef.current);
          }
          advanceTimerRef.current = window.setTimeout(() => {
            advanceTimerRef.current = null;
            if (screenRef.current !== 'playing') return;
            setRoundPause(null);
            swallowUntilRef.current = performance.now() + 160;
            setRoundIdx(nextIdx);
          }, NEXT_GAME_MICRO_PAUSE_MS);
        } else {
          triggerRoundFlash(
            `+${formatNumber(cleanEarned, lang)} · ${nextLabel}`,
            'indigo'
          );
          swallowUntilRef.current = performance.now() + 160;
          setRoundIdx(nextIdx);
        }
      }
    },
    [engageGhostClickLock, lang, matchConfig, persistMatchToHistory, roundIdx, selfId, t.games, triggerRoundFlash]
  );
  finishRoundRef.current = finishRound;

  // Live elapsed stopwatch (non-sprint) OR strict countdown timer (Timed Sprint)
  useEffect(() => {
    if (screen !== 'playing' || !roundStarted || !matchConfig) return;
    const isSprint = matchConfig.settings.format === 'sprint';
    const totalSec = matchConfig.settings.sprintDurationSec || 30;
    const started = performance.now();
    roundStartRef.current = started;
    setElapsedMs(0);

    if (isSprint) {
      setSprintTimeLeft(totalSec);
      const id = window.setInterval(() => {
        const elapsed = performance.now() - started;
        setElapsedMs(elapsed);
        const remain = Math.max(0, Math.ceil((totalSec * 1000 - elapsed) / 1000));
        setSprintTimeLeft(remain);
        if (elapsed >= totalSec * 1000) {
          window.clearInterval(id);
          const finalScore =
            matchConfig.settings.lifeRule === 'endless-retry'
              ? matchConfig.settings.sprintScoring === 'cumulative'
                ? sprintCumRef.current + myRoundScoreRef.current
                : Math.max(sprintBestRef.current, myRoundScoreRef.current)
              : myRoundScoreRef.current;
          finishRoundRef.current(finalScore, myRoundComboRef.current);
        }
      }, 100);
      return () => window.clearInterval(id);
    }

    const id = window.setInterval(() => {
      setElapsedMs(performance.now() - started);
    }, 250);
    return () => window.clearInterval(id);
  }, [screen, roundIdx, roundStarted, matchConfig]);

  // Private Room AFK Start-Screen Guard (30s -> records 0 & moves to spectating/podium WITHOUT kicking friend out of room!)
  const hasHumanRivals = players.some((p) => p.id !== selfId && !p.isBot);
  useEffect(() => {
    if (screen !== 'playing' || !matchConfig || roundStarted || !hasHumanRivals || loadingEngine) {
      setAfkStartLeftSec(PARTY_AFK_START_LIMIT_SEC);
      return;
    }
    let left = PARTY_AFK_START_LIMIT_SEC;
    setAfkStartLeftSec(left);
    const id = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        window.clearInterval(id);
        setAfkStartLeftSec(0);
        flushDeltaRef.current({ force: true, alive: false, matchFinished: true });
        instanceRef.current?.destroy();
        instanceRef.current = null;
        const gid = matchConfig.games[roundIdx] ?? 'razor-gap';
        clientRef.current?.abandonMatch({
          roundIndex: roundIdx,
          gameId: gid,
          roundScore: 0,
          maxCombo: 0,
          durationMs: 0,
          totalScore: myTotalRef.current,
          afk: true,
        });
        if (clientRef.current) {
          persistMatchToHistory(matchConfig, clientRef.current.getPlayers());
          clientRef.current.setRoomState('podium');
          const activeHumans = clientRef.current
            .getPlayers()
            .filter((p) => p.id !== selfId && !p.isBot && !p.finishedMatch && !p.disconnected);
          if (activeHumans.length > 0) {
            setSpectateTargetId(activeHumans[0].id);
            setScreen('spectating');
          } else {
            setScreen('podium');
          }
        } else {
          setScreen('podium');
        }
        return;
      }
      setAfkStartLeftSec(left);
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasHumanRivals, loadingEngine, matchConfig, persistMatchToHistory, roundIdx, roundStarted, screen, selfId]);

  // Realistic Bot simulation during active match
  useEffect(() => {
    if (screen !== 'playing' || !matchConfig) return;
    const gameId = matchConfig.games[roundIdx] ?? 'razor-gap';

    const interval = window.setInterval(() => {
      const client = clientRef.current;
      if (!client) return;
      for (const p of client.getPlayers()) {
        if (!p.isBot || p.eliminated) continue;
        const botKey = `${p.id}-${roundIdx}`;
        let target = botTargetsRef.current.get(botKey);
        if (target === undefined) {
          // Local hash so bot ticks never consume seeded gameplay Math.random()
          const h = Math.abs(Math.sin((roundIdx + 1) * 91.7 + p.id.charCodeAt(p.id.length - 1) * 17.3));
          target = Math.floor(260 + roundIdx * 160 + h * 1250);
          botTargetsRef.current.set(botKey, target);
        }
        const alreadyDone = p.roundIndex === roundIdx && p.finishedRound;
        if (alreadyDone) continue;

        const baseRoundScore = p.roundIndex === roundIdx ? p.roundScore : 0;
        const stepNoise = ((Date.now() + p.id.charCodeAt(p.id.length - 1) * 37) % 100) / 100;
        const gain = Math.floor(90 + stepNoise * 165);
        const nextRound = Math.min(target, baseRoundScore + gain);
        const delta = nextRound - baseRoundScore;
        const doneNow = nextRound >= target;
        const dur = p.perRound?.[roundIdx]?.durationMs ?? p.perGame[gameId]?.durationMs ?? 0;

        client.updatePlayerProgress({
          playerId: p.id,
          roundIndex: roundIdx,
          gameId,
          roundScore: nextRound,
          maxCombo: Math.max(1, Math.floor(nextRound / 240)),
          durationMs: dur + 1000,
          totalScore: p.totalScore + delta,
          finishedRound: doneNow,
          finishedMatch: doneNow && roundIdx + 1 >= matchConfig.games.length,
        });
      }
    }, 900);

    return () => window.clearInterval(interval);
  }, [screen, matchConfig, roundIdx]);

  // Mount current round's seeded mini-game (instant auto-start after round 1 & zero-flicker Sprint retry!)
  useEffect(() => {
    if (screen !== 'playing' || !matchConfig) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const gid = matchConfig.games[roundIdx] ?? 'razor-gap';
    const game = getGameById(gid);
    const isEndlessSprint =
      matchConfig.settings.format === 'sprint' &&
      matchConfig.settings.lifeRule === 'endless-retry';
    const shouldAutoStart = roundIdx > 0 || hasMatchStartedRef.current;
    const roundSeed = `${matchConfig.seed}-r${roundIdx}`;
    const restoreSeed = installScopedSeed(roundSeed);
    setActiveChaosModifiers(matchConfig.settings.chaosModifiers);
    const clock: DeterministicClockHandle = installDeterministicClock('broadcast');
    let stopBroadcastLoop: (() => void) | null = null;
    let detachRecorder: (() => void) | null = null;
    let cancelled = false;
    let activeInstance: MiniGameInstance | null = null;
    let retryTimer: number | null = null;
    let lastBroadcast = 0;
    let lastSentEffective = -1;
    let scoreTrailingTimer: number | null = null;
    let ro: ResizeObserver | null = null;

    const clearCtx = canvas.getContext('2d');
    clearCtx?.clearRect(0, 0, canvas.width, canvas.height);
    instanceRef.current?.destroy();
    instanceRef.current = null;
    replayBroadcastRef.current = null;
    setLoadingEngine(true);

    const mountWithRetry = (attempt: number) => {
      game
        .loadFactory()
        .then((factory) => {
          if (cancelled || screenRef.current !== 'playing') return;
          setLoadingEngine(false);

          const streamId = `${matchConfig.matchId}-r${roundIdx}`;
          const session = {
            streamId,
            gameId: gid,
            seed: roundSeed,
            roundIndex: roundIdx,
            totalRounds: matchConfig.games.length,
            baseScore: myTotalRef.current,
            chaos: matchConfig.settings.chaosModifiers,
            getTick: clock.getTick,
            events: [] as ReplayInputEvent[],
            lastSentIndex: 0,
            lastSentTick: -1,
          };
          replayBroadcastRef.current = session;

          const inst = factory(canvas, {
            onStarted: () => {
              if (cancelled) return;
              hasMatchStartedRef.current = true;
              roundStartedRef.current = true;
              if (!roundStartRef.current) roundStartRef.current = performance.now();
              setRoundStarted(true);
            },
            onScoreChange: (sc, c) => {
              if (cancelled) return;
              if (sc > 0 && !roundStartedRef.current) {
                hasMatchStartedRef.current = true;
                roundStartedRef.current = true;
                if (!roundStartRef.current) roundStartRef.current = performance.now();
                setRoundStarted(true);
              }
              setMyRoundScore(sc);
              if (c > myRoundComboRef.current) setMyRoundCombo(c);
              const effectiveScore = isEndlessSprint
                ? matchConfig.settings.sprintScoring === 'cumulative'
                  ? sprintCumRef.current + sc
                  : Math.max(sprintBestRef.current, sc)
                : sc;
              const pushLiveScore = (scoreVal: number, comboVal: number) => {
                if (cancelled) return;
                const ts = performance.now();
                lastBroadcast = ts;
                lastSentEffective = scoreVal;
                clientRef.current?.updatePlayerProgress({
                  playerId: selfId,
                  roundIndex: roundIdx,
                  gameId: gid,
                  roundScore: scoreVal,
                  maxCombo: Math.max(myRoundComboRef.current, comboVal),
                  durationMs: Math.max(250, Math.round(ts - (roundStartRef.current || ts))),
                  totalScore: myTotalRef.current + scoreVal,
                  finishedRound: false,
                  finishedMatch: false,
                });
              };
              const now = performance.now();
              if (effectiveScore > 0 && (lastSentEffective <= 0 || now - lastBroadcast >= 180)) {
                if (scoreTrailingTimer !== null) {
                  window.clearTimeout(scoreTrailingTimer);
                  scoreTrailingTimer = null;
                }
                pushLiveScore(effectiveScore, c);
              } else if (effectiveScore !== lastSentEffective) {
                if (scoreTrailingTimer !== null) {
                  window.clearTimeout(scoreTrailingTimer);
                }
                scoreTrailingTimer = window.setTimeout(() => {
                  scoreTrailingTimer = null;
                  pushLiveScore(effectiveScore, c);
                }, 180);
              }
            },
            onGameOver: (summary) => {
              if (cancelled) return;
              if (isEndlessSprint) {
                // Zero-flicker instant restart from 0 inside the SAME mounted canvas & Sprint countdown!
                const runScore = Math.max(0, Math.floor(summary.score));
                const nextBest = Math.max(sprintBestRef.current, runScore);
                const nextCum = sprintCumRef.current + runScore;
                const nextAttempt = sprintAttemptsRef.current + 1;
                sprintBestRef.current = nextBest;
                sprintCumRef.current = nextCum;
                sprintAttemptsRef.current = nextAttempt;
                setSprintBestScore(nextBest);
                setSprintCumScore(nextCum);
                setSprintAttempts(nextAttempt);
                setMyRoundScore(0);
                if (summary.maxCombo > myRoundComboRef.current) {
                  setMyRoundCombo(summary.maxCombo);
                }
                const sprintTotalNow =
                  matchConfig.settings.sprintScoring === 'cumulative' ? nextCum : nextBest;
                clientRef.current?.updatePlayerProgress({
                  playerId: selfId,
                  roundIndex: roundIdx,
                  gameId: gid,
                  roundScore: sprintTotalNow,
                  maxCombo: Math.max(myRoundComboRef.current, summary.maxCombo),
                  durationMs: Math.max(250, Math.round(performance.now() - (roundStartRef.current || performance.now()))),
                  totalScore: myTotalRef.current + sprintTotalNow,
                  finishedRound: false,
                  finishedMatch: false,
                });
                swallowUntilRef.current = performance.now() + 160;
                setSprintResetFlash(true);
                triggerRoundFlash(
                  lang === 'en' ? `Retry #${nextAttempt}` : `Deneme #${nextAttempt}`,
                  'rose'
                );
                window.setTimeout(() => setSprintResetFlash(false), 320);
                if (retryTimer) window.clearTimeout(retryTimer);
                retryTimer = window.setTimeout(() => {
                  retryTimer = null;
                  if (!cancelled && screenRef.current === 'playing' && activeInstance) {
                    const tNow = clock.getTick();
                    session.events.push({ t: tNow, k: 'restart' });
                    activeInstance.restart();
                    session.events.push({ t: tNow, k: 'act' });
                    activeInstance.triggerAction();
                    flushDeltaRef.current();
                  }
                }, 0);
                return;
              }
              finishRoundRef.current(summary.score, summary.maxCombo);
            },
          });
          activeInstance = inst;
          instanceRef.current = inst;
          const rect = container.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            inst.resize(rect.width, rect.height);
          }

          detachRecorder = attachBroadcastInputRecorder(canvas, gid, clock.getTick, (ev) => {
            session.events.push(ev);
            flushDeltaRef.current();
          });

          // Skip "Tap to start" overlay on every round/game after Round 1 starts; keep 160ms swallow guard active
          if (shouldAutoStart) {
            roundStartedRef.current = true;
            setRoundStarted(true);
            swallowUntilRef.current = Math.max(swallowUntilRef.current, performance.now() + 160);
            session.events.push({ t: clock.getTick(), k: 'act' });
            inst.triggerAction();
          } else if (pendingStartTapRef.current) {
            pendingStartTapRef.current = false;
            session.events.push({ t: clock.getTick(), k: 'act' });
            inst.triggerAction();
          }

          let sentMountSync = false;
          stopBroadcastLoop = clock.startBroadcastLoop((tickNow) => {
            if (!sentMountSync && tickNow >= 1 && spectatorsRef.current.size > 0) {
              sentMountSync = true;
              sendFullSyncRef.current();
              return;
            }
            if (session.lastSentIndex < session.events.length) {
              flushDeltaRef.current();
            }
          });
          // Immediately push full sync if any spectator is already watching from previous round
          sendFullSyncRef.current();

          ro = new ResizeObserver(() => {
            if (cancelled) return;
            const r = container.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              inst.resize(r.width, r.height);
            }
          });
          ro.observe(container);
        })
        .catch(() => {
          if (cancelled) return;
          if (attempt < 2) {
            window.setTimeout(() => mountWithRetry(attempt + 1), 350);
          } else {
            setLoadingEngine(false);
          }
        });
    };
    mountWithRetry(0);

    return () => {
      cancelled = true;
      setLoadingEngine(false);
      if (retryTimer) window.clearTimeout(retryTimer);
      if (scoreTrailingTimer !== null) window.clearTimeout(scoreTrailingTimer);
      detachRecorder?.();
      stopBroadcastLoop?.();
      ro?.disconnect();
      if (activeInstance) {
        activeInstance.destroy();
        activeInstance = null;
      }
      if (instanceRef.current) {
        instanceRef.current.destroy();
        instanceRef.current = null;
      }
      replayBroadcastRef.current = null;
      clock.destroy();
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      restoreSeed();
      resetChaosModifiers();
    };
  }, [screen, matchConfig, roundIdx, selfId, lang, triggerRoundFlash]);

  // Leave active match cleanly so rivals never stay stuck waiting for a departed player
  const handleSafeBack = useCallback(() => {
    if (screenRef.current === 'playing' && matchConfig && clientRef.current) {
      flushDeltaRef.current({ force: true, alive: false, matchFinished: true });
      const gid = matchConfig.games[roundIdx] ?? 'razor-gap';
      const isEndlessSprint =
        matchConfig.settings.format === 'sprint' &&
        matchConfig.settings.lifeRule === 'endless-retry';
      const curScore = isEndlessSprint
        ? matchConfig.settings.sprintScoring === 'cumulative'
          ? sprintCumRef.current + myRoundScoreRef.current
          : Math.max(sprintBestRef.current, myRoundScoreRef.current)
        : myRoundScoreRef.current;
      const finalTotal = myTotalRef.current + curScore;
      clientRef.current.abandonMatch({
        roundIndex: roundIdx,
        gameId: gid,
        roundScore: curScore,
        maxCombo: myRoundComboRef.current,
        durationMs: roundStartRef.current > 0 ? Math.round(performance.now() - roundStartRef.current) : 0,
        totalScore: finalTotal,
      });
      persistMatchToHistory(matchConfig, clientRef.current.getPlayers());
    }
    onBackToHub();
  }, [matchConfig, onBackToHub, persistMatchToHistory, roundIdx]);

  // Keyboard support
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        handleSafeBack();
        return;
      }
      if ((e.code === 'Space' || e.code === 'ArrowUp') && screenRef.current === 'playing') {
        const activeGid = matchConfig?.games[roundIdx];
        if (activeGid === 'reverse-reflex' && e.code === 'ArrowUp') return;
        if (e.repeat) return;
        e.preventDefault();
        if (performance.now() < swallowUntilRef.current) return;
        if (instanceRef.current) {
          if (activeGid !== 'power-leap') {
            const s = replayBroadcastRef.current;
            if (s) {
              s.events.push({ t: s.getTick(), k: 'act' });
              flushDeltaRef.current();
            }
          }
          instanceRef.current.triggerAction();
        } else {
          pendingStartTapRef.current = true;
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleSafeBack, matchConfig, roundIdx]);

  // Host rule controls
  const applyPreset = (preset: Exclude<PartyPresetId, 'custom'>) => {
    updateRoomSettings(() => createPresetSettings(preset));
  };

  const setFormat = (format: PartyFormat) => {
    updateRoomSettings((prev) => ({
      ...prev,
      format,
      presetId: 'custom',
      roundCount: format === 'marathon' ? Math.max(1, prev.roundCount || 3) : 1,
      lifeRule: format === 'sprint' ? 'endless-retry' : 'one-life',
    }));
  };

  const toggleGameInPool = (gid: GameId) => {
    updateRoomSettings((prev) => {
      const exists = prev.selectedGames.includes(gid);
      if (exists) {
        if (prev.selectedGames.length <= 1) return prev;
        return {
          ...prev,
          presetId: 'custom',
          selectedGames: prev.selectedGames.filter((id) => id !== gid),
        };
      }
      return {
        ...prev,
        presetId: 'custom',
        selectedGames: [...prev.selectedGames, gid],
      };
    });
  };

  const selectRandomGames = () => {
    updateRoomSettings((prev) => {
      const count =
        prev.format === 'marathon'
          ? Math.max(1, Math.min(ALL_PARTY_GAME_IDS.length, prev.roundCount))
          : 1;
      const shuffled = [...ALL_PARTY_GAME_IDS].sort(() => Math.random() - 0.5);
      return {
        ...prev,
        presetId: 'custom',
        selectedGames: shuffled.slice(0, count),
      };
    });
  };

  const selectAllGames = () => {
    updateRoomSettings((prev) => ({
      ...prev,
      presetId: 'custom',
      selectedGames: [...ALL_PARTY_GAME_IDS],
    }));
  };

  const handleStartMatch = () => {
    if (!clientRef.current || !isHost) return;
    arcadeAudio.unlock();
    const seed = `party-${roomCode}-${Date.now()}`;
    const resolvedGames = resolveMatchGames(settings, seed);
    const config: PartyMatchConfig = {
      matchId: `${roomCode}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      roomCode,
      seed,
      games: resolvedGames,
      settings: { ...settings },
    };
    clientRef.current.broadcastStart(config);
  };

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(buildPartyShareUrl(roomCode));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const isActiveSprint = matchConfig?.settings.format === 'sprint';
  const isActiveEndlessSprint =
    isActiveSprint && matchConfig?.settings.lifeRule === 'endless-retry';
  const liveMyRoundScore = isActiveEndlessSprint
    ? matchConfig?.settings.sprintScoring === 'cumulative'
      ? sprintCumScore + myRoundScore
      : Math.max(sprintBestScore, myRoundScore)
    : myRoundScore;

  const sortedPlayers = [...players].sort((a, b) => {
    if (matchConfig?.settings.eliminationMode) {
      const aElim = Boolean(a.eliminated);
      const bElim = Boolean(b.eliminated);
      if (aElim !== bElim) return aElim ? 1 : -1;
      if (aElim && bElim) {
        const roundDiff = (b.eliminatedRound ?? 0) - (a.eliminatedRound ?? 0);
        if (roundDiff !== 0) return roundDiff;
      }
    }
    const getLiveScore = (p: PartyPlayer) => {
      if (p.id === selfId) {
        return screen === 'playing'
          ? Math.max(myTotal + liveMyRoundScore, p.totalScore)
          : Math.max(myTotal, p.totalScore);
      }
      if (screen === 'spectating' && p.id === spectateTargetId) {
        return Math.max(p.totalScore, spectateLiveScore);
      }
      return p.totalScore;
    };
    return getLiveScore(b) - getLiveScore(a) || a.name.localeCompare(b.name);
  });
  const currentRoundGame = matchConfig ? getGameById(matchConfig.games[roundIdx] ?? 'razor-gap') : null;

  const ruleSummaryText = formatRoomRuleSummary(settings, lang);

  const presets: Array<{
    id: Exclude<PartyPresetId, 'custom'>;
    label: string;
    sub: string;
    icon: typeof Zap;
  }> = [
    {
      id: 'quick-duel',
      label: lang === 'en' ? 'Quick Duel' : 'Hızlı Düello',
      sub: lang === 'en' ? '1 Game · Bo1' : '1 Oyun · Tek Maç',
      icon: Zap,
    },
    {
      id: 'classic-marathon',
      label: lang === 'en' ? 'Classic Marathon' : 'Klasik Maraton',
      sub: lang === 'en' ? '3 Games · Random' : '3 Oyun · Rastgele',
      icon: Swords,
    },
    {
      id: 'grand-marathon',
      label: lang === 'en' ? 'Grand Marathon' : 'Büyük Maraton',
      sub:
        lang === 'en'
          ? `${ALL_PARTY_GAME_IDS.length} Games · All`
          : `${ALL_PARTY_GAME_IDS.length} Oyun · Tümü`,
      icon: Flame,
    },
    {
      id: 'sprint-30',
      label: lang === 'en' ? '30s Sprint' : '30sn Sprint',
      sub: lang === 'en' ? '30s · Endless' : '30sn · Sınırsız',
      icon: Timer,
    },
    {
      id: 'battle-royale',
      label: lang === 'en' ? 'Battle Royale' : 'Eleme Modu',
      sub: lang === 'en' ? '5 Games · Knockout' : '5 Oyun · Son Kalan',
      icon: Crown,
    },
  ];

  const getStartButtonLabel = () => {
    if (settings.format === 'sprint') {
      const count = Math.max(1, settings.selectedGames.length);
      if (count > 1) {
        return lang === 'en'
          ? `Start ${count}-Game ${settings.sprintDurationSec}s Sprint`
          : `${count} Oyun · ${settings.sprintDurationSec}sn Sprinti Başlat`;
      }
      return lang === 'en'
        ? `Start ${settings.sprintDurationSec}s Sprint`
        : `${settings.sprintDurationSec}sn Sprinti Başlat`;
    }
    if (settings.format === 'single') {
      const series = formatSeriesLabel(settings.seriesBestOf, lang);
      return lang === 'en'
        ? `Start Duel · ${series}`
        : `Düelloyu Başlat · ${series}`;
    }
    return lang === 'en'
      ? `Start ${settings.roundCount}-Game Match`
      : `${settings.roundCount} Oyunluk Maçı Başlat`;
  };

  const renderHistoryList = () => (
    <div className="space-y-3">
      {historyLoading && duelHistory.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 text-zinc-500 gap-2">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span className="text-xs">{lang === 'en' ? 'Loading history…' : 'Geçmiş yükleniyor…'}</span>
        </div>
      ) : duelHistory.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-400/50 dark:border-zinc-700 py-10 px-4 text-center text-xs text-zinc-500">
          {lang === 'en'
            ? 'No custom room duels yet. Finish a match to track detailed round stats!'
            : 'Henüz özel oda düellosu yok. Bir maç bitirdiğinde tüm skor ve istatistikler burada görünecek!'}
        </div>
      ) : (
        duelHistory.map((match) => {
          const isOpen = expandedMatchId === match.id;
          const selfRec = match.players.find((p) => p.isSelf) ?? match.players[0];
          const rivals = match.players.filter((p) => p.id !== selfRec?.id);
          const rivalNames =
            rivals.length > 0
              ? rivals.map((r) => r.name).join(', ')
              : lang === 'en'
                ? 'Solo Run'
                : 'Tekli Maç';

          return (
            <div
              key={match.id}
              className="rounded-xl border border-zinc-400/45 dark:border-zinc-800 bg-white/85 dark:bg-zinc-900/70 overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setExpandedMatchId(isOpen ? null : match.id)}
                className="flex w-full items-center justify-between gap-3 p-3.5 text-left hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                        match.isComplete === false
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/35'
                          : match.outcome === 'win'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                            : match.outcome === 'draw'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35'
                      }`}
                    >
                      {match.isComplete === false
                        ? lang === 'en'
                          ? 'IN PROGRESS'
                          : 'DEVAM EDİYOR'
                        : match.outcome === 'win'
                          ? lang === 'en'
                            ? 'WIN'
                            : 'KAZANDIN'
                          : match.outcome === 'draw'
                            ? lang === 'en'
                              ? 'DRAW'
                              : 'BERABERE'
                            : lang === 'en'
                              ? 'LOSS'
                              : 'KAYBETTİN'}
                    </span>
                    <span className="truncate text-xs font-bold text-[#18181B] dark:text-zinc-100">
                      vs {rivalNames}
                    </span>
                    {match.players
                      .filter((p) => p.afk || p.disconnected)
                      .map((p) => (
                        <span
                          key={`flag-${p.id}`}
                          className="rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300"
                        >
                          {p.afk
                            ? lang === 'en'
                              ? `AFK: ${p.name}`
                              : `AFK: ${p.name}`
                            : lang === 'en'
                              ? `Left: ${p.name}`
                              : `Ayrıldı: ${p.name}`}
                        </span>
                      ))}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                    <span className="font-mono-num uppercase">#{match.roomCode}</span>
                    <span>·</span>
                    <span>
                      {match.settings
                        ? formatRoomRuleSummary(match.settings, lang)
                        : `${match.games.length} ${lang === 'en' ? 'games' : 'oyun'}`}
                    </span>
                    <span>·</span>
                    <span>{formatRelativeTime(match.playedAt, lang)}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <div className="font-mono-num text-sm font-bold text-[#18181B] dark:text-zinc-50">
                      {formatNumber(selfRec?.totalScore ?? match.selfScore, lang)}
                      {rivals[0] && (
                        <span className="text-zinc-400 font-medium">
                          {' '}
                          / {formatNumber(rivals[0].totalScore, lang)}
                        </span>
                      )}
                    </div>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="h-4 w-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-zinc-400" />
                  )}
                </div>
              </button>

              {isOpen && (
                <div className="border-t border-zinc-300/60 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0d0d11] p-3 space-y-2">
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {match.players.map((p) => (
                      <span
                        key={p.id}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          p.isSelf
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300'
                        }`}
                      >
                        <span className="font-mono-num opacity-70">#{p.rank}</span>
                        <span>{p.name}</span>
                        {p.afk && (
                          <span className="rounded bg-rose-500/15 px-1 py-0.2 text-[9px] font-extrabold text-rose-600 dark:text-rose-400">
                            AFK
                          </span>
                        )}
                        {!p.afk && p.disconnected && (
                          <span className="rounded bg-zinc-500/15 px-1 py-0.2 text-[9px] font-extrabold text-zinc-500">
                            {lang === 'en' ? 'LEFT' : 'AYRILDI'}
                          </span>
                        )}
                        <span className="font-mono-num font-bold">
                          {formatNumber(p.totalScore, lang)}
                        </span>
                      </span>
                    ))}
                  </div>

                  <div className="space-y-1.5">
                    {Array.from(new Set(match.games)).map((gid) => {
                      const gameTitle = t.games[gid]?.title ?? gid;
                      const bestInRound = Math.max(
                        0,
                        ...match.players.map((p) => p.perGame[gid]?.score ?? 0)
                      );
                      return (
                        <div
                          key={gid}
                          className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-2.5"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#18181B] dark:text-zinc-200 mb-1.5">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: getGameById(gid).accent }}
                            />
                            <span>{gameTitle}</span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            {match.players.map((p) => {
                              const st = p.perGame[gid];
                              const isRoundWinner = (st?.score ?? 0) === bestInRound && bestInRound > 0;
                              return (
                                <div
                                  key={p.id}
                                  className={`flex items-center justify-between rounded-md px-2 py-1 text-[11px] ${
                                    isRoundWinner
                                      ? 'bg-emerald-500/10 border border-emerald-500/30'
                                      : 'bg-zinc-100/80 dark:bg-zinc-800/50'
                                  }`}
                                >
                                  <span className="truncate font-medium">
                                    {p.name}
                                    {p.isSelf ? ` (${t.youBadge})` : ''}
                                  </span>
                                  <span className="font-mono-num flex items-center gap-1.5 shrink-0">
                                    {st ? (
                                      <>
                                        <span className="text-[10px] text-zinc-500">
                                          x{st.maxCombo} · {formatDurationMs(st.durationMs)}
                                        </span>
                                        <strong className={isRoundWinner ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                                          {formatNumber(st.score, lang)}
                                        </strong>
                                      </>
                                    ) : (
                                      <span className="text-zinc-400">—</span>
                                    )}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#D8DCE2] dark:bg-[#0D0F14] text-zinc-900 dark:text-zinc-50 overflow-hidden select-none">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-1.5 sm:gap-2 border-b border-zinc-300/80 dark:border-white/[0.07] bg-[#E2E5EA]/90 dark:bg-[#0D0F14]/90 backdrop-blur-md px-2.5 sm:px-4 min-h-[54px] sm:min-h-[58px] z-20">
        <button
          type="button"
          onClick={handleSafeBack}
          aria-label={t.backToHub}
          title={t.backToHub}
          className="flex h-9 w-9 sm:h-10 sm:w-auto items-center justify-center sm:gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800 sm:px-2.5 text-xs font-medium shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden sm:inline">{t.backToHub}</span>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <div className="flex items-center gap-1.5 font-display text-xs sm:text-base font-bold truncate">
            <Users className="h-4 w-4 shrink-0 text-indigo-500" />
            <span className={`truncate ${roomCode ? 'hidden min-[380px]:inline' : ''}`}>
              {lang === 'en' ? 'Private Room' : 'Özel Oda'}
            </span>
            {roomCode && (
              <span className="rounded-md bg-indigo-500/15 border border-indigo-400/40 px-1.5 sm:px-2 py-0.5 font-mono-num text-[11px] sm:text-xs text-indigo-600 dark:text-indigo-300 shrink-0">
                {roomCode}
              </span>
            )}
          </div>
          {screen === 'playing' && (
            isActiveSprint ? (
              <div
                className={`flex items-center gap-1 rounded-full border px-2 sm:px-2.5 py-0.5 font-mono-num text-[11px] sm:text-xs font-extrabold shrink-0 ${
                  sprintTimeLeft <= 5
                    ? 'border-rose-500/60 bg-rose-500/15 text-rose-500 animate-pulse'
                    : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                }`}
              >
                <Timer className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                <span>{sprintTimeLeft}s</span>
              </div>
            ) : (
              <div className="flex items-center gap-1 rounded-full border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 sm:px-2.5 py-0.5 font-mono-num text-[11px] sm:text-xs font-bold shrink-0">
                <Clock className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-emerald-500" />
                <span>{formatDurationMs(elapsedMs)}</span>
              </div>
            )
          )}
        </div>

        <button
          type="button"
          onClick={onToggleMute}
          className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800"
          aria-label={muted ? t.unmute : t.mute}
        >
          {muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </header>

      {/* Live Rival Score Strip during match & spectating */}
      {(screen === 'playing' || screen === 'spectating') && (
        <>
          <div className="flex items-center justify-center gap-2 overflow-x-auto no-scrollbar border-b border-zinc-300/50 dark:border-zinc-800 bg-white/80 dark:bg-[#111319] px-3 py-1.5 text-xs shrink-0">
            {matchConfig && matchConfig.games.length > 1 && screen === 'playing' && (
              <span className="rounded-full border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-mono-num text-[10px] font-bold text-indigo-700 dark:text-indigo-300 shrink-0">
                {roundIdx + 1}/{matchConfig.games.length}
              </span>
            )}
            {sortedPlayers.map((p, idx) => (
              <div
                key={p.id}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 shrink-0 ${
                  p.eliminated
                    ? 'border-rose-500/35 bg-rose-500/10 text-rose-500/70 line-through opacity-60'
                    : screen === 'spectating' && p.id === spectateTargetId
                      ? 'border-indigo-500 bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 font-bold'
                      : p.id === selfId
                        ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold'
                        : 'border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
                }`}
              >
                <span className="font-mono-num opacity-70">#{idx + 1}</span>
                <span className="truncate max-w-[85px]">{p.name}</span>
                <span className="font-mono-num font-bold">
                  {formatNumber(
                    p.id === selfId
                      ? screen === 'playing'
                        ? myTotal + liveMyRoundScore
                        : myTotal
                      : screen === 'spectating' && p.id === spectateTargetId
                        ? Math.max(p.totalScore, spectateLiveScore)
                        : p.totalScore,
                    lang
                  )}
                </span>
              </div>
            ))}
          </div>

          {/* Dedicated non-overlapping Live Spectator Bar above the full-screen canvas */}
          {screen === 'spectating' && (() => {
            const activeRivals = sortedPlayers.filter(
              (p) => p.id !== selfId && !p.isBot && !p.finishedMatch && !p.disconnected
            );
            const activeTarget =
              activeRivals.find((p) => p.id === spectateTargetId) ?? activeRivals[0] ?? null;
            if (!activeTarget) return null;
            const specDisplayName = spectateStreamMeta?.playerName || activeTarget.name;
            const specDisplayScore = Math.max(spectateLiveScore, activeTarget.totalScore);
            return (
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-indigo-400/35 bg-indigo-950/95 dark:bg-[#101426] px-2.5 sm:px-4 py-1.5 sm:py-2 text-white shadow-md z-20">
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-500/25 border border-rose-400/45 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-rose-200">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        spectateFrozen ? 'bg-amber-400' : 'bg-rose-500 animate-pulse'
                      }`}
                    />
                    {lang === 'en' ? 'LIVE' : 'CANLI'}
                  </span>
                  <Eye className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0 text-indigo-300" />
                  <span className="truncate text-xs sm:text-sm font-extrabold tracking-tight">
                    {lang === 'en' ? `Spectating: ${specDisplayName}` : `İzleniyor: ${specDisplayName}`}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                  <span className="font-mono-num text-xs sm:text-sm font-black text-emerald-400">
                    {formatNumber(specDisplayScore, lang)}
                  </span>
                  {spectateLiveCombo >= 2 && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/20 border border-amber-400/35 px-1.5 sm:px-2 py-0.5 font-mono-num text-[10px] sm:text-xs font-extrabold text-amber-300">
                      <Flame className="h-2.5 w-2.5 sm:h-3 sm:w-3" />
                      x{spectateLiveCombo}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSpectateTargetId(null);
                      setScreen('podium');
                    }}
                    className="inline-flex items-center rounded-full bg-white/15 hover:bg-white/25 px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-bold text-white transition-colors"
                  >
                    {lang === 'en' ? 'Results' : 'Sonuç'}
                  </button>
                </div>
              </div>
            );
          })()}

          {screen === 'playing' && isActiveEndlessSprint && matchConfig && (
            <div
              className={`flex items-center justify-center gap-2.5 border-b px-3 py-1 text-[11px] font-semibold shrink-0 transition-colors ${
                sprintResetFlash
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-700 dark:text-rose-300'
                  : 'bg-cyan-500/10 border-cyan-500/25 text-cyan-800 dark:text-cyan-300'
              }`}
            >
              <span>
                {matchConfig.settings.sprintScoring === 'cumulative'
                  ? lang === 'en'
                    ? `Total: ${formatNumber(sprintCumScore + myRoundScore, lang)}`
                    : `Toplam: ${formatNumber(sprintCumScore + myRoundScore, lang)}`
                  : lang === 'en'
                    ? `Best Run: ${formatNumber(Math.max(sprintBestScore, myRoundScore), lang)}`
                    : `En İyi Tur: ${formatNumber(Math.max(sprintBestScore, myRoundScore), lang)}`}
              </span>
              <span>·</span>
              <span className="opacity-80">
                {lang === 'en'
                  ? `Run #${sprintAttempts}: ${formatNumber(myRoundScore, lang)}`
                  : `Deneme #${sprintAttempts}: ${formatNumber(myRoundScore, lang)}`}
              </span>
            </div>
          )}
        </>
      )}

      {/* Body */}
      <div
        className={`relative flex-1 min-h-0 w-full ${
          screen === 'playing' || screen === 'spectating'
            ? 'overflow-hidden'
            : 'overflow-y-auto overflow-x-hidden'
        }`}
      >
        {screen === 'entry' && (
          <div className="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center p-4">
            <div className="w-full rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] p-5 sm:p-6 shadow-xl">
              {/* Entry tabs: Play vs History */}
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#D5D9E0] dark:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 p-1 mb-5">
                <button
                  type="button"
                  onClick={() => setEntryTab('play')}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    entryTab === 'play'
                      ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                      : 'text-[#52525B] dark:text-zinc-400'
                  }`}
                >
                  <Swords className="h-3.5 w-3.5" />
                  <span>{lang === 'en' ? 'Custom Room' : 'Özel Oda'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryTab('history');
                    void loadHistory();
                  }}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    entryTab === 'history'
                      ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                      : 'text-[#52525B] dark:text-zinc-400'
                  }`}
                >
                  <History className="h-3.5 w-3.5" />
                  <span>
                    {lang === 'en' ? `Past Duels (${duelHistory.length})` : `Geçmiş Düellolar (${duelHistory.length})`}
                  </span>
                </button>
              </div>

              {entryTab === 'play' ? (
                <>
                  <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/15 border border-indigo-400/35 text-indigo-500">
                    <SlidersHorizontal className="h-6 w-6" />
                  </div>
                  <h1 className="text-center font-display text-xl font-bold">
                    {lang === 'en' ? 'Private Room' : 'Özel Oda'}
                  </h1>
                  <p className="mt-1 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    {lang === 'en'
                      ? 'Unranked friend duels · Custom format, 1–14 rounds, Bo3/Bo5, Knockout, or Sprint.'
                      : 'Derecesiz arkadaş düelloları · Özel format, 1–14 tur, seri, Eleme veya Sprint.'}
                  </p>

                  <div className="mt-5">
                    <label className="block text-xs font-semibold mb-1">
                      {lang === 'en' ? 'Display Name' : 'Oda Adın'}
                    </label>
                    <input
                      type="text"
                      maxLength={14}
                      value={playerName}
                      onChange={(e) => setPlayerName(e.target.value.slice(0, 14))}
                      className="min-h-[44px] w-full rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 text-sm"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={connecting}
                    onClick={() => void connectRoom(generateRoomCode(), true)}
                    className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition-colors disabled:opacity-60"
                  >
                    {connecting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Crown className="h-4 w-4" />
                    )}
                    <span>{lang === 'en' ? 'Create Custom Room' : 'Özel Oda Kur'}</span>
                  </button>

                  <div className="my-4 flex items-center gap-3">
                    <div className="h-px flex-1 bg-zinc-400/40 dark:bg-zinc-800" />
                    <span className="text-[10px] font-semibold uppercase text-zinc-500">
                      {lang === 'en' ? 'or join with code' : 'veya kod ile katıl'}
                    </span>
                    <div className="h-px flex-1 bg-zinc-400/40 dark:bg-zinc-800" />
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={6}
                      placeholder="K7QM"
                      value={joinInput}
                      onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
                      className="min-h-[44px] flex-1 rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 font-mono-num text-sm uppercase tracking-widest"
                    />
                    <button
                      type="button"
                      disabled={connecting || joinInput.trim().length < 3}
                      onClick={() => void connectRoom(joinInput, false)}
                      className="min-h-[44px] rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 px-4 text-xs font-semibold disabled:opacity-50"
                    >
                      {lang === 'en' ? 'Join' : 'Katıl'}
                    </button>
                  </div>
                </>
              ) : (
                renderHistoryList()
              )}
            </div>
          </div>
        )}

        {/* CUSTOMIZABLE LOBBY: Desktop Side-by-Side (1280x800) + Mobile Compact Scrollable (360x640) */}
        {screen === 'lobby' && (
          <div className="mx-auto max-w-5xl p-3 sm:p-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* LEFT COLUMN: Room Info, Live Rule Summary Badge, Players & Start CTA */}
              <div className="lg:col-span-5 rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] p-4 sm:p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                      {lang === 'en' ? 'Room Code' : 'Oda Kodu'} ·{' '}
                      {onlineRoom
                        ? lang === 'en'
                          ? 'Online · Unranked'
                          : 'Çevrimiçi · Derecesiz'
                        : lang === 'en'
                          ? 'Bot Mode · Unranked'
                          : 'Bot Modu · Derecesiz'}
                    </div>
                    <div className="font-mono-num text-3xl font-extrabold tracking-widest text-indigo-600 dark:text-indigo-400 leading-tight">
                      {roomCode}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap shrink-0">
                    {isHost ? <Crown className="h-3 w-3" /> : <Users className="h-3 w-3" />}
                    <span>
                      {isHost
                        ? lang === 'en'
                          ? 'Host'
                          : 'Oda Sahibi'
                        : lang === 'en'
                          ? 'Guest'
                          : 'Misafir'}
                    </span>
                  </span>
                </div>

                {/* Live Rule Summary Badge (Visible to Host & Guests, synced in real time) */}
                <div className="rounded-xl border border-indigo-500/35 bg-indigo-500/10 px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                    <span className="inline-flex items-center gap-1">
                      <Sparkles className="h-3 w-3 shrink-0" />
                      <span>{lang === 'en' ? 'Active Room Rules' : 'Aktif Oda Kuralları'}</span>
                    </span>
                    <span className="font-mono-num opacity-80">
                      {settings.selectedGames.length}/{ALL_PARTY_GAME_IDS.length} {lang === 'en' ? 'pool' : 'havuz'}
                    </span>
                  </div>
                  <div className="mt-1 text-xs sm:text-sm font-bold text-[#18181B] dark:text-zinc-50">
                    {ruleSummaryText}
                  </div>
                </div>

                {/* Invite + Add Bot Actions */}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyInvite()}
                    className="flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-semibold whitespace-nowrap"
                  >
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>
                      {copied
                        ? t.copiedLink
                        : lang === 'en'
                          ? 'Copy Invite Link'
                          : 'Davet Linki'}
                    </span>
                  </button>
                  {isHost && (
                    <button
                      type="button"
                      onClick={() => clientRef.current?.addBotPlayer(`ReflexBot_${players.length}`)}
                      className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap"
                    >
                      <Bot className="h-3.5 w-3.5 shrink-0" />
                      <span>{lang === 'en' ? '+ Add Bot' : '+ Bot Ekle'}</span>
                    </button>
                  )}
                </div>

                {/* Players */}
                <div>
                  <div className="text-[11px] font-semibold text-zinc-500 mb-2">
                    {lang === 'en' ? `Players (${players.length})` : `Oyuncular (${players.length})`}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {players.map((p) => (
                      <div
                        key={p.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1 text-xs font-semibold"
                      >
                        {p.isHost && <Crown className="h-3.5 w-3.5 text-amber-500 shrink-0" />}
                        {p.isBot && <Bot className="h-3.5 w-3.5 text-indigo-500 shrink-0" />}
                        <span>{p.name}</span>
                        {p.id === selfId && (
                          <span className="text-[10px] text-emerald-600 dark:text-emerald-400">
                            ({t.youBadge})
                          </span>
                        )}
                        {p.id !== selfId && !p.isBot && p.roomState === 'playing' && (
                          <span className="text-[10px] text-sky-600 dark:text-sky-400">
                            ({lang === 'en' ? 'Playing' : 'Oynuyor'})
                          </span>
                        )}
                        {p.id !== selfId && !p.isBot && p.roomState === 'podium' && (
                          <span className="text-[10px] text-amber-600 dark:text-amber-400">
                            ({lang === 'en' ? 'Podium' : 'Sonuçta'})
                          </span>
                        )}
                        {p.isBot && isHost && (
                          <button
                            type="button"
                            onClick={() => clientRef.current?.removeBotPlayer(p.id)}
                            aria-label={lang === 'en' ? `Remove ${p.name}` : `${p.name} sil`}
                            title={lang === 'en' ? 'Remove bot' : 'Botu sil'}
                            className="ml-0.5 flex h-4 w-4 items-center justify-center rounded text-zinc-400 hover:bg-rose-500/15 hover:text-rose-500 transition-colors"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Start CTA (Host) or Live Waiting Banner (Guest) */}
                {isHost ? (() => {
                  const busyHumans = players.filter(
                    (p) => p.id !== selfId && !p.isBot && p.roomState === 'playing'
                  );
                  return (
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        disabled={busyHumans.length > 0}
                        onClick={handleStartMatch}
                        className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:bg-zinc-500/40 disabled:cursor-not-allowed text-white text-sm font-bold shadow-sm transition-colors"
                      >
                        <Play className="h-4 w-4 fill-current shrink-0" />
                        <span>
                          {busyHumans.length > 0
                            ? lang === 'en'
                              ? `Waiting for ${busyHumans[0].name} to finish…`
                              : `${busyHumans[0].name} maçı bitiriyor…`
                            : getStartButtonLabel()}
                        </span>
                      </button>
                    </div>
                  );
                })() : (
                  <div className="rounded-xl border border-zinc-300/80 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/70 p-3.5 text-center text-xs text-zinc-600 dark:text-zinc-400 flex items-center justify-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500 shrink-0" />
                    <span>
                      {lang === 'en'
                        ? 'Waiting for the host to start the match…'
                        : 'Oda sahibinin maçı başlatması bekleniyor…'}
                    </span>
                  </div>
                )}
              </div>

              {/* RIGHT COLUMN: Customizable Room Rules Panel (Editable by Host, Live Read-Only for Guests) */}
              <div className="lg:col-span-7 rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="h-4 w-4 text-indigo-500 shrink-0" />
                    <h2 className="font-display text-sm sm:text-base font-bold">
                      {lang === 'en' ? 'Room Rules' : 'Oda Kuralları'}
                    </h2>
                  </div>
                  {!isHost && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-zinc-200 dark:bg-zinc-800 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                      <Lock className="h-3 w-3 shrink-0" />
                      <span>{lang === 'en' ? 'Host Only' : 'Sadece Oda Sahibi'}</span>
                    </span>
                  )}
                </div>

                {/* 1. Quick Presets (One-Tap Setup) */}
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">
                    {lang === 'en' ? 'Quick Presets' : 'Hızlı Ön Ayarlar'}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {presets.map((pr, idx) => {
                      const Icon = pr.icon;
                      const active = settings.presetId === pr.id;
                      const isLastOdd = idx === presets.length - 1 && presets.length % 2 === 1;
                      return (
                        <button
                          key={pr.id}
                          type="button"
                          disabled={!isHost}
                          onClick={() => applyPreset(pr.id)}
                          className={`flex flex-col items-start rounded-xl border px-2.5 py-2 text-left transition-colors ${
                            isLastOdd ? 'col-span-2' : ''
                          } ${
                            active
                              ? 'border-indigo-500 bg-indigo-500/15 text-indigo-800 dark:text-indigo-200'
                              : 'border-zinc-300/80 dark:border-zinc-800 bg-white/75 dark:bg-zinc-900/60 text-zinc-700 dark:text-zinc-300'
                          } ${isHost ? 'hover:border-indigo-400 cursor-pointer' : 'opacity-85 cursor-default'}`}
                        >
                          <div className="flex items-center gap-1 text-[11px] font-bold truncate w-full">
                            <Icon className="h-3 w-3 shrink-0 text-indigo-500" />
                            <span className="truncate">{pr.label}</span>
                          </div>
                          <span className="mt-0.5 text-[10px] text-zinc-500 dark:text-zinc-400 truncate w-full">
                            {pr.sub}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. Match Format (Single | Marathon | Timed Sprint) */}
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">
                    {lang === 'en' ? 'Format' : 'Format'}
                  </div>
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#D5D9E0] dark:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 p-1">
                    {(
                      [
                        { id: 'single', label: lang === 'en' ? 'Single Game' : 'Tek Oyun', icon: Zap },
                        { id: 'marathon', label: lang === 'en' ? 'Marathon' : 'Maraton', icon: Swords },
                        { id: 'sprint', label: lang === 'en' ? 'Timed Sprint' : 'Süreli Sprint', icon: Timer },
                      ] as const
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const active = settings.format === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={!isHost}
                          onClick={() => setFormat(opt.id)}
                          className={`flex min-h-[36px] items-center justify-center gap-1 rounded-lg px-1.5 sm:px-2 text-[11px] font-bold transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                              : 'text-[#52525B] dark:text-zinc-400'
                          } ${!isHost ? 'cursor-default' : ''}`}
                        >
                          <Icon className="hidden sm:block h-3.5 w-3.5 shrink-0" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 3. Format-Specific Options + Life & Scoring Rules */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Left sub-box: Round Count (Marathon) OR Series Bo1/Bo3/Bo5 (Single) OR Timer (Sprint) */}
                  <div className="rounded-xl border border-zinc-300/70 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/50 p-3">
                    {settings.format === 'marathon' ? (
                      <>
                        <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
                          <span>
                            {lang === 'en'
                              ? `Rounds (1–${ALL_PARTY_GAME_IDS.length})`
                              : `Tur Sayısı (1–${ALL_PARTY_GAME_IDS.length})`}
                          </span>
                          <span className="font-mono-num text-xs text-indigo-600 dark:text-indigo-400">
                            {settings.roundCount}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={!isHost || settings.roundCount <= 1}
                            onClick={() =>
                              updateRoomSettings((p) => ({
                                ...p,
                                presetId: 'custom',
                                roundCount: Math.max(1, p.roundCount - 1),
                              }))
                            }
                            aria-label="Decrease rounds"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 disabled:opacity-40"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <div className="grid grid-cols-4 gap-1 flex-1">
                            {ROUND_QUICK_CHIPS.map((n) => (
                              <button
                                key={n}
                                type="button"
                                disabled={!isHost}
                                onClick={() =>
                                  updateRoomSettings((p) => ({
                                    ...p,
                                    presetId: 'custom',
                                    roundCount: n,
                                  }))
                                }
                                className={`h-8 rounded-lg border font-mono-num text-xs font-bold transition-colors ${
                                  settings.roundCount === n
                                    ? 'border-indigo-500 bg-indigo-500 text-white'
                                    : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300'
                                }`}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            disabled={!isHost || settings.roundCount >= ALL_PARTY_GAME_IDS.length}
                            onClick={() =>
                              updateRoomSettings((p) => ({
                                ...p,
                                presetId: 'custom',
                                roundCount: Math.min(ALL_PARTY_GAME_IDS.length, p.roundCount + 1),
                              }))
                            }
                            aria-label={lang === 'en' ? 'Increase rounds' : 'Tur sayısını artır'}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 disabled:opacity-40"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </>
                    ) : settings.format === 'single' ? (
                      <>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
                          {lang === 'en' ? 'Series' : 'Seri'}
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          {SERIES_OPTIONS.map((bo) => {
                            const sub =
                              lang === 'en'
                                ? bo === 1
                                  ? '1 match'
                                  : bo === 3
                                    ? 'First to 2'
                                    : 'First to 3'
                                : bo === 1
                                  ? '1 tur'
                                  : bo === 3
                                    ? '2 alan'
                                    : '3 alan';
                            return (
                              <button
                                key={bo}
                                type="button"
                                disabled={!isHost}
                                onClick={() =>
                                  updateRoomSettings((p) => ({
                                    ...p,
                                    presetId: 'custom',
                                    seriesBestOf: bo,
                                  }))
                                }
                                className={`flex flex-col items-center justify-center rounded-lg border py-1.5 px-1 transition-colors ${
                                  settings.seriesBestOf === bo
                                    ? 'border-indigo-500 bg-indigo-500 text-white'
                                    : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300'
                                }`}
                              >
                                <span className="font-mono-num text-xs font-bold leading-tight">
                                  {formatSeriesLabel(bo, lang)}
                                </span>
                                <span
                                  className={`text-[9px] leading-tight mt-0.5 ${
                                    settings.seriesBestOf === bo ? 'text-white/85' : 'text-zinc-500'
                                  }`}
                                >
                                  {sub}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
                          {lang === 'en' ? 'Countdown' : 'Süre'}
                        </div>
                        <div className="grid grid-cols-4 gap-1">
                          {SPRINT_DURATIONS.map((sec) => (
                            <button
                              key={sec}
                              type="button"
                              disabled={!isHost}
                              onClick={() =>
                                updateRoomSettings((p) => ({
                                  ...p,
                                  presetId: 'custom',
                                  sprintDurationSec: sec,
                                }))
                              }
                              className={`h-8 rounded-lg border font-mono-num text-xs font-bold transition-colors ${
                                settings.sprintDurationSec === sec
                                  ? 'border-cyan-500 bg-cyan-600 text-white'
                                  : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300'
                              }`}
                            >
                              {lang === 'en' ? `${sec}s` : `${sec}sn`}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Right sub-box: Order (Marathon) OR Life & Sprint Scoring Rule */}
                  <div className="rounded-xl border border-zinc-300/70 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/50 p-3">
                    {settings.format === 'sprint' ? (
                      <>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
                          {lang === 'en' ? 'Life & Scoring Rule' : 'Kural & Skor'}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            disabled={!isHost}
                            onClick={() =>
                              updateRoomSettings((p) => ({
                                ...p,
                                presetId: 'custom',
                                lifeRule: 'endless-retry',
                              }))
                            }
                            className={`h-8 rounded-lg border px-2 text-[11px] font-bold whitespace-nowrap transition-colors ${
                              settings.lifeRule === 'endless-retry'
                                ? 'border-cyan-500 bg-cyan-600 text-white'
                                : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300'
                            }`}
                          >
                            {lang === 'en' ? 'Endless Retry' : 'Sınırsız Deneme'}
                          </button>
                          <button
                            type="button"
                            disabled={!isHost}
                            onClick={() =>
                              updateRoomSettings((p) => ({
                                ...p,
                                presetId: 'custom',
                                lifeRule: 'one-life',
                              }))
                            }
                            className={`h-8 rounded-lg border px-2 text-[11px] font-bold whitespace-nowrap transition-colors ${
                              settings.lifeRule === 'one-life'
                                ? 'border-indigo-500 bg-indigo-500 text-white'
                                : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300'
                            }`}
                          >
                            {lang === 'en' ? 'Play Until Fail' : 'Yanana Kadar'}
                          </button>
                        </div>
                        {settings.lifeRule === 'endless-retry' && (
                          <div className="mt-2 grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              disabled={!isHost}
                              onClick={() =>
                                updateRoomSettings((p) => ({
                                  ...p,
                                  presetId: 'custom',
                                  sprintScoring: 'best',
                                }))
                              }
                              className={`h-7 rounded-md border px-2 text-[10px] font-bold whitespace-nowrap ${
                                settings.sprintScoring === 'best'
                                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'border-zinc-300 dark:border-zinc-700 text-zinc-500'
                              }`}
                            >
                              {lang === 'en' ? 'Best Single Run' : 'En İyi Skor'}
                            </button>
                            <button
                              type="button"
                              disabled={!isHost}
                              onClick={() =>
                                updateRoomSettings((p) => ({
                                  ...p,
                                  presetId: 'custom',
                                  sprintScoring: 'cumulative',
                                }))
                              }
                              className={`h-7 rounded-md border px-2 text-[10px] font-bold whitespace-nowrap ${
                                settings.sprintScoring === 'cumulative'
                                  ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'border-zinc-300 dark:border-zinc-700 text-zinc-500'
                              }`}
                            >
                              {lang === 'en' ? 'Cumulative' : 'Toplam Skor'}
                            </button>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
                          {settings.format === 'single' && settings.selectedGames.length <= 1
                            ? lang === 'en'
                              ? 'Match Rule'
                              : 'Tur Kuralı'
                            : lang === 'en'
                              ? 'Sequence'
                              : 'Oyun Sırası'}
                        </div>
                        {settings.format === 'single' && settings.selectedGames.length <= 1 ? (
                          <div className="flex min-h-[36px] items-center justify-between rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100/70 dark:bg-zinc-950/60 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-600 dark:text-zinc-300">
                            <span>{lang === 'en' ? 'Play Until Fail' : 'Yanana Kadar'}</span>
                            <span className="text-[10px] font-normal text-zinc-500">
                              {lang === 'en' ? '1 game selected' : '1 oyun seçili'}
                            </span>
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              disabled={!isHost}
                              onClick={() =>
                                updateRoomSettings((p) => ({
                                  ...p,
                                  presetId: 'custom',
                                  orderMode: 'ordered',
                                }))
                              }
                              className={`flex h-8 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-bold whitespace-nowrap transition-colors ${
                                settings.orderMode === 'ordered'
                                  ? 'border-indigo-500 bg-indigo-500 text-white'
                                  : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300'
                              }`}
                            >
                              <ListOrdered className="h-3.5 w-3.5 shrink-0" />
                              <span>{lang === 'en' ? 'Ordered' : 'Sıralı'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={!isHost}
                              onClick={() =>
                                updateRoomSettings((p) => ({
                                  ...p,
                                  presetId: 'custom',
                                  orderMode: 'shuffled',
                                }))
                              }
                              className={`flex h-8 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-bold whitespace-nowrap transition-colors ${
                                settings.orderMode === 'shuffled'
                                  ? 'border-indigo-500 bg-indigo-500 text-white'
                                  : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300'
                              }`}
                            >
                              <Shuffle className="h-3.5 w-3.5 shrink-0" />
                              <span>{lang === 'en' ? 'Shuffled' : 'Karışık'}</span>
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* 3b. Chaos Modifiers */}
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/40 p-3">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2 flex items-center gap-1.5">
                    <Sparkles className="h-3 w-3 text-rose-500" />
                    <span>{lang === 'en' ? 'Chaos Modifiers (Optional)' : 'Kaos Kuralları (İsteğe Bağlı)'}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={!isHost}
                      onClick={() =>
                        updateRoomSettings((p) => ({
                          ...p,
                          presetId: 'custom',
                          chaosModifiers: {
                            ...p.chaosModifiers,
                            blackout: !p.chaosModifiers?.blackout,
                          },
                        }))
                      }
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        settings.chaosModifiers?.blackout
                          ? 'border-rose-500 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold leading-tight truncate">
                          {lang === 'en' ? 'Blackout' : 'Kör Nokta'}
                        </div>
                        <div className="text-[9px] text-zinc-500 truncate">
                          {lang === 'en' ? 'Spotlight tunnel vision' : 'Sadece merkez görünür'}
                        </div>
                      </div>
                      <span
                        className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                          settings.chaosModifiers?.blackout ? 'bg-rose-500' : 'bg-zinc-300 dark:bg-zinc-700'
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      disabled={!isHost}
                      onClick={() =>
                        updateRoomSettings((p) => ({
                          ...p,
                          presetId: 'custom',
                          chaosModifiers: {
                            ...p.chaosModifiers,
                            turboStart: !p.chaosModifiers?.turboStart,
                          },
                        }))
                      }
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                        settings.chaosModifiers?.turboStart
                          ? 'border-amber-500 bg-amber-500/15 text-amber-800 dark:text-amber-300'
                          : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold leading-tight truncate">
                          {lang === 'en' ? 'Turbo Start' : 'Turbo Başlangıç'}
                        </div>
                        <div className="text-[9px] text-zinc-500 truncate">
                          {lang === 'en' ? 'Starts at Phase 3 speed' : 'Faz 3 hızında başlar'}
                        </div>
                      </div>
                      <span
                        className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                          settings.chaosModifiers?.turboStart ? 'bg-amber-500' : 'bg-zinc-300 dark:bg-zinc-700'
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* 4. Game Pool Selector */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                      {lang === 'en'
                        ? `Game Pool (${settings.selectedGames.length}/${GAMES.length})`
                        : `Oyun Havuzu (${settings.selectedGames.length}/${GAMES.length})`}
                    </div>
                    {isHost && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={selectRandomGames}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-[10px] font-bold text-zinc-700 dark:text-zinc-200 hover:border-indigo-400 whitespace-nowrap"
                        >
                          <Shuffle className="h-3 w-3" />
                          <span>{lang === 'en' ? 'Random' : 'Rastgele'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={selectAllGames}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2 text-[10px] font-bold text-zinc-700 dark:text-zinc-200 hover:border-indigo-400 whitespace-nowrap"
                        >
                          <span>{lang === 'en' ? 'All' : 'Tümü'}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {GAMES.map((g) => {
                      const selIdx = settings.selectedGames.indexOf(g.id);
                      const active = selIdx >= 0;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          disabled={!isHost}
                          onClick={() => toggleGameInPool(g.id)}
                          className={`flex min-h-[36px] items-center justify-between gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                            active
                              ? 'border-indigo-500 bg-indigo-500/15 text-indigo-800 dark:text-indigo-200 font-semibold'
                              : 'border-zinc-300/80 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/50 text-zinc-500 dark:text-zinc-400'
                          } ${!isHost ? 'cursor-default' : ''}`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0">
                            <span
                              className="h-2 w-2 rounded-full shrink-0"
                              style={{ backgroundColor: g.accent }}
                            />
                            <span className="truncate">{t.games[g.id].title}</span>
                          </span>
                          {active &&
                            settings.orderMode === 'ordered' &&
                            (settings.format === 'marathon' ||
                              (settings.format === 'sprint' && settings.selectedGames.length > 1)) && (
                              <span className="font-mono-num text-[10px] font-bold opacity-75 shrink-0">
                                {selIdx + 1}
                              </span>
                            )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {(screen === 'playing' || screen === 'spectating') && (() => {
          const isSpectating = screen === 'spectating';
          const activeRivals = isSpectating
            ? sortedPlayers.filter(
                (p) => p.id !== selfId && !p.isBot && !p.finishedMatch && !p.disconnected
              )
            : [];
          const activeTarget = isSpectating
            ? activeRivals.find((p) => p.id === spectateTargetId) ?? activeRivals[0] ?? null
            : null;
          const blackoutOn = isSpectating
            ? Boolean(spectateStreamMeta?.chaos?.blackout)
            : Boolean(matchConfig?.settings.chaosModifiers?.blackout);

          return (
            <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-[#F4F4F5] dark:bg-[#0D0F14]">
              {!isSpectating && !roundStarted && !loadingEngine && hasHumanRivals && (
                <div className="pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2">
                  <div
                    className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold shadow-lg backdrop-blur-sm whitespace-nowrap ${
                      afkStartLeftSec <= 5
                        ? 'border-rose-500/70 bg-rose-500/25 text-rose-100 animate-pulse'
                        : 'border-amber-400/50 bg-zinc-950/80 text-amber-200'
                    }`}
                  >
                    <Timer className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {lang === 'en'
                        ? `Tap to start · AFK auto-end in ${afkStartLeftSec}s`
                        : `Başlamak için dokun · ${afkStartLeftSec}sn AFK koruması`}
                    </span>
                  </div>
                </div>
              )}

              {/* Subtle full-screen edge glow indicating live spectate mode without overlapping game HUD */}
              {isSpectating && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-10 ring-2 ring-inset ring-indigo-400/40 shadow-[inset_0_0_28px_rgba(99,102,241,0.16)]"
                />
              )}

              <canvas
                key={
                  isSpectating
                    ? `party-spec-${spectateStreamMeta?.streamId ?? 'wait'}-${spectateResyncNonce}`
                    : `party-${roundIdx}-${currentRoundGame?.id ?? 'game'}`
                }
                ref={canvasRef}
                onPointerDown={
                  isSpectating
                    ? undefined
                    : (e) => {
                        if (!e.isPrimary) return;
                        if (e.pointerType === 'mouse' && e.button !== 0) return;
                        e.preventDefault();
                        if (performance.now() < swallowUntilRef.current) return;
                        if (screenRef.current === 'playing') {
                          if (instanceRef.current) {
                            const gidNow = currentRoundGame?.id;
                            if (!gidNow || !NATIVE_POINTER_GAMES.has(gidNow)) {
                              const s = replayBroadcastRef.current;
                              if (s) {
                                s.events.push({ t: s.getTick(), k: 'act' });
                                flushDeltaRef.current();
                              }
                              instanceRef.current.triggerAction();
                            }
                          } else {
                            pendingStartTapRef.current = true;
                          }
                        }
                      }
                }
                onClick={
                  isSpectating
                    ? undefined
                    : () => {
                        if (performance.now() < swallowUntilRef.current) return;
                        if (screenRef.current === 'playing' && !roundStartedRef.current) {
                          const gidNow = currentRoundGame?.id;
                          if (gidNow && NATIVE_POINTER_GAMES.has(gidNow)) return;
                          if (instanceRef.current) {
                            const s = replayBroadcastRef.current;
                            if (s) {
                              s.events.push({ t: s.getTick(), k: 'act' });
                              flushDeltaRef.current();
                            }
                            instanceRef.current.triggerAction();
                          } else {
                            pendingStartTapRef.current = true;
                          }
                        }
                      }
                }
                className={`block h-full w-full ${
                  isSpectating ? 'pointer-events-none select-none' : 'touch-canvas cursor-pointer'
                }`}
              />

              {((!isSpectating && loadingEngine) || (isSpectating && !spectateStreamMeta)) && (
                <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/20">
                  <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
                  {isSpectating && (
                    <span className="rounded-full bg-zinc-950/80 border border-white/10 px-3 py-1 text-xs font-semibold text-zinc-200 backdrop-blur-sm">
                      {lang === 'en' ? 'Connecting live view…' : 'Canlı görüntüye bağlanıyor…'}
                    </span>
                  )}
                </div>
              )}

              {blackoutOn && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-10"
                  style={{
                    background:
                      'radial-gradient(circle at 50% 48%, rgba(0,0,0,0) 0%, rgba(0,0,0,0.08) 22%, rgba(0,0,0,0.72) 48%, rgba(0,0,0,0.92) 72%)',
                  }}
                />
              )}

              {/* Multi-rival switcher ONLY when 2+ human rivals are still playing */}
              {isSpectating && activeRivals.length > 1 && (
                <div className="absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1.5 overflow-x-auto no-scrollbar rounded-full border border-white/15 bg-zinc-950/75 px-2.5 py-1.5 shadow-xl backdrop-blur-md">
                  {activeRivals.map((opt) => {
                    const active = opt.id === activeTarget?.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSpectateTargetId(opt.id)}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                          active
                            ? 'bg-indigo-600 text-white shadow-sm'
                            : 'bg-white/10 text-zinc-300 hover:bg-white/20 hover:text-white'
                        }`}
                      >
                        <span className="truncate max-w-[90px]">{opt.name}</span>
                        <span className="font-mono-num text-[10px] opacity-80">
                          {formatNumber(opt.totalScore, lang)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Brief 500ms micro-pause score / next-game badge (auto-advances, zero click required) */}
              {!isSpectating && roundPause && (
                <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-black/25">
                  <div className="inline-flex items-center gap-2.5 rounded-2xl border border-white/15 bg-zinc-950/85 px-4 py-2.5 text-white shadow-xl backdrop-blur-sm animate-modal-in">
                    <span className="font-mono-num text-sm font-extrabold text-emerald-400">
                      +{formatNumber(roundPause.score, lang)}
                    </span>
                    <span className="h-3.5 w-px bg-white/20" />
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: roundPause.accent }}
                      />
                      <span>{roundPause.nextLabel}</span>
                    </span>
                  </div>
                </div>
              )}
              {!isSpectating && brEliminatedBanner && (
                <div className="pointer-events-none fixed left-1/2 top-24 z-30 -translate-x-1/2">
                  <div className="rounded-full border border-rose-500/60 bg-rose-600/90 px-4 py-1.5 text-xs font-extrabold text-white shadow-xl backdrop-blur-sm animate-modal-in whitespace-nowrap">
                    💀 {brEliminatedBanner}
                  </div>
                </div>
              )}
              {/* Brief non-blocking score/round flash (never pauses or blocks input) */}
              {!isSpectating && roundFlash && (
                <div className="pointer-events-none fixed left-1/2 top-24 z-30 -translate-x-1/2">
                  <div
                    className={`rounded-full border px-3.5 py-1 text-xs font-bold shadow-lg backdrop-blur-sm animate-modal-in whitespace-nowrap ${
                      roundFlash.tone === 'rose'
                        ? 'border-rose-400/60 bg-rose-500/20 text-rose-100'
                        : 'border-indigo-400/60 bg-indigo-500/25 text-indigo-50'
                    }`}
                  >
                    {roundFlash.text}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {screen === 'podium' && (
          <div className="mx-auto flex min-h-full max-w-lg flex-col items-center justify-center p-4 pb-8">
            <div className="w-full rounded-2xl border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#111113] p-5 sm:p-6 text-center shadow-2xl animate-modal-in">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
                <Crown className="h-6 w-6" />
              </div>
              <h2 className="font-display text-2xl font-bold">
                {matchConfig?.settings.eliminationMode
                  ? sortedPlayers.find((p) => p.id === selfId)?.eliminated
                    ? lang === 'en'
                      ? 'Eliminated!'
                      : 'Elendin!'
                    : sortedPlayers[0]?.id === selfId
                      ? lang === 'en'
                        ? 'Battle Royale Champion!'
                        : 'Battle Royale Şampiyonu!'
                      : lang === 'en'
                        ? 'Battle Royale Results'
                        : 'Battle Royale Sonucu'
                  : lang === 'en'
                    ? 'Match Podium'
                    : 'Maç Sonucu'}
              </h2>
              {matchConfig?.settings.eliminationMode && (() => {
                const selfPlayer = sortedPlayers.find((p) => p.id === selfId);
                return selfPlayer?.eliminated ? (
                  <div className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-3 py-0.5 text-[11px] font-bold text-rose-600 dark:text-rose-300">
                    {lang === 'en'
                      ? `Knocked out in Round ${selfPlayer.eliminatedRound ?? '?'} (lowest round score)`
                      : `${selfPlayer.eliminatedRound ?? '?'}. Turda Elendin (o turdaki en düşük skor)`}
                  </div>
                ) : null;
              })()}
              {matchConfig && (
                <div className="mt-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                  {formatRoomRuleSummary(matchConfig.settings, lang)}
                </div>
              )}

              {(() => {
                const activeRivals = sortedPlayers.filter(
                  (p) => p.id !== selfId && !p.isBot && !p.finishedMatch && !p.disconnected
                );
                if (activeRivals.length === 0) return null;
                return (
                  <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/10 px-3 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      <span>
                        {lang === 'en'
                          ? 'Rival still playing — final scores sync automatically!'
                          : 'Rakip hâlâ oynuyor — bitirdiğinde skor otomatik işlenir!'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSpectateTargetId(activeRivals[0].id);
                        setScreen('spectating');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1 text-[11px] font-bold shadow-sm transition-colors"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{lang === 'en' ? 'Watch' : 'İzle'}</span>
                    </button>
                  </div>
                );
              })()}

              <div className="mt-4 space-y-2 text-left">
                {sortedPlayers.map((p, idx) => (
                  <div
                    key={p.id}
                    className={`rounded-xl border px-3.5 py-2.5 ${
                      idx === 0
                        ? 'border-amber-400/60 bg-amber-500/15'
                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-semibold">
                        <span className="font-mono-num w-6">#{idx + 1}</span>
                        <span>{p.name}</span>
                        {p.eliminated && (
                          <span className="rounded bg-rose-500/15 border border-rose-500/35 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-rose-500">
                            {lang === 'en' ? `OUT R${p.eliminatedRound ?? '?'}` : `ELENDİ T${p.eliminatedRound ?? '?'}`}
                          </span>
                        )}
                        {p.afk && (
                          <span className="rounded bg-rose-500/15 border border-rose-500/35 px-1.5 py-0.5 text-[10px] font-bold text-rose-500">
                            {lang === 'en' ? 'AFK TIMEOUT' : 'AFK · ZAMAN AŞIMI'}
                          </span>
                        )}
                        {!p.afk && p.disconnected && (
                          <span className="rounded bg-zinc-500/15 border border-zinc-500/35 px-1.5 py-0.5 text-[10px] font-bold text-zinc-500">
                            {lang === 'en' ? 'LEFT' : 'AYRILDI'}
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        {p.id !== selfId &&
                          !p.isBot &&
                          !p.finishedMatch &&
                          !p.disconnected && (
                            <button
                              type="button"
                              onClick={() => {
                                setSpectateTargetId(p.id);
                                setScreen('spectating');
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-2 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 transition-colors"
                            >
                              <Eye className="h-3 w-3" />
                              <span>{lang === 'en' ? 'Watch' : 'İzle'}</span>
                            </button>
                          )}
                        <span className="font-mono-num text-base font-bold">
                          {formatNumber(p.id === selfId ? myTotal : p.totalScore, lang)}
                        </span>
                      </span>
                    </div>
                    {matchConfig && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {matchConfig.games.map((gid, rIdx) => {
                          const st =
                            p.id === selfId
                              ? myPerRoundRef.current[rIdx] ?? myPerGameRef.current[gid]
                              : p.perRound?.[rIdx] ?? p.perGame[gid];
                          const isSeries =
                            matchConfig.settings.format === 'single' &&
                            matchConfig.settings.seriesBestOf > 1;
                          return (
                            <span
                              key={`${gid}-${rIdx}`}
                              className="rounded bg-zinc-200/70 dark:bg-zinc-800 px-2 py-0.5 font-mono-num text-[10px]"
                            >
                              {isSeries
                                ? `${lang === 'en' ? 'R' : 'T'}${rIdx + 1}`
                                : t.games[gid].title}
                              : {formatNumber(st?.score ?? 0, lang)}
                              {st ? ` (x${st.maxCombo})` : ''}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="mt-5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={resultLocked}
                  onClick={() => {
                    if (screenRef.current !== 'podium') return;
                    const anyStillPlaying = sortedPlayers.some(
                      (p) => p.id !== selfId && !p.isBot && !p.finishedMatch && !p.disconnected
                    );
                    clientRef.current?.returnToLobby(isHost && !anyStillPlaying);
                    setScreen('lobby');
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-60 transition-colors"
                >
                  <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                  <span>{lang === 'en' ? 'Rematch Lobby' : 'Tekrar Oyna'}</span>
                </button>
                <button
                  type="button"
                  disabled={resultLocked}
                  onClick={() => {
                    void loadHistory();
                    setScreen('history');
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold disabled:opacity-60"
                >
                  <History className="h-3.5 w-3.5 shrink-0" />
                  <span>{lang === 'en' ? 'Duel History' : 'Düello Geçmişi'}</span>
                </button>
              </div>
              <button
                type="button"
                disabled={resultLocked}
                onClick={onBackToHub}
                className="mt-2 min-h-[40px] w-full rounded-xl text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 disabled:opacity-50"
              >
                {t.backToHub}
              </button>
            </div>
          </div>
        )}

        {screen === 'history' && (
          <div className="mx-auto max-w-xl p-4 sm:p-6">
            <div className="rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-display text-lg font-bold flex items-center gap-2">
                  <History className="h-5 w-5 text-indigo-500" />
                  <span>{lang === 'en' ? 'Past Duels' : 'Geçmiş Düellolar'}</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setScreen('entry')}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-semibold"
                >
                  {lang === 'en' ? 'New Room' : 'Yeni Oda'}
                </button>
              </div>
              {renderHistoryList()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
