import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  Flame,
  History,
  Loader2,
  LogIn,
  Medal,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Swords,
  Timer,
  Trophy,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { getGameById } from '../games/gamesRegistry';
import type { GameId, MiniGameInstance } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { arcadeAudio } from '../utils/audio';
import { playDuelDefeat, playDuelVictory, playMatchFound } from '../utils/sound';
import { formatNumber } from '../utils/format';
import { formatRelativeTime } from '../utils/storage';
import { getEloTier } from '../utils/eloTiers';
import { installScopedSeed } from '../utils/prng';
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
import {
  claimDuelForfeit,
  fetchDuelMatch,
  fetchEloLeaderboard,
  fetchMyEloProfile,
  fetchMyRankedMatches,
  getModeElo,
  getModeRecord,
  joinMatchmakingQueue,
  leaveMatchmakingQueue,
  sendDuelHeartbeat,
  submitDuelResult,
  subscribeToDuelMatch,
  subscribeToQueueMatched,
  subscribeToRankedPresence,
  type DuelMatchRow,
  type EloLeaderboardEntry,
  type PlayerEloProfile,
  type RankedMode,
} from '../services/rankedMatchmaking';
import { PlayerProfileModal, type PlayerProfileTarget } from './PlayerProfileModal';

interface RankedArenaShellProps {
  initialTab?: 'modes' | 'ladder' | 'history';
  muted: boolean;
  onToggleMute: () => void;
  onBackToHub: () => void;
  onAfkKick?: (msg: string) => void;
}

const SPRINT_SECONDS = 30;
const EXPAND_STEPS = [100, 200, 300, 500, 1000, 9999];
const FORFEIT_DISCONNECT_SEC = 20;
const FORFEIT_SPRINT_CAP_SEC = 90;
const FORFEIT_LONG_CAP_SEC = 15 * 60;
const AFK_START_LIMIT_SEC = 15;

export function RankedArenaShell({
  initialTab = 'modes',
  muted,
  onToggleMute,
  onBackToHub,
  onAfkKick,
}: RankedArenaShellProps) {
  const { t, lang } = useLanguage();
  const { user, username, openAuthModal } = useAuth();
  const isSignedIn = Boolean(user && username);

  const [eloProfile, setEloProfile] = useState<PlayerEloProfile | null>(null);
  const [selectedMode, setSelectedMode] = useState<RankedMode>('single');
  const [view, setView] = useState<
    'lobby' | 'searching' | 'playing' | 'intermission' | 'spectating' | 'result'
  >('lobby');
  const [loadingEngine, setLoadingEngine] = useState(false);
  const [arenaTab, setArenaTab] = useState<'modes' | 'ladder' | 'history'>(initialTab);
  const [ladderMode, setLadderMode] = useState<RankedMode>('marathon');
  const [ladderEntries, setLadderEntries] = useState<EloLeaderboardEntry[]>([]);
  const [ladderLoading, setLadderLoading] = useState(false);
  const [ladderNeedsSql, setLadderNeedsSql] = useState(false);
  const [rankedHistory, setRankedHistory] = useState<DuelMatchRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [livePresence, setLivePresence] = useState<{ online: number; searching: number }>({
    online: 1,
    searching: 0,
  });
  const [inspectedPlayer, setInspectedPlayer] = useState<PlayerProfileTarget | null>(null);
  const presenceRef = useRef<{ setSearching: (s: boolean) => void; unsubscribe: () => void } | null>(null);

  // Queue state
  const [searchSec, setSearchSec] = useState(0);
  const [searchWindow, setSearchWindow] = useState(100);
  const [queueError, setQueueError] = useState<string | null>(null);

  // Active match state
  const [match, setMatch] = useState<DuelMatchRow | null>(null);
  const [stageIdx, setStageIdx] = useState(0);
  const [stageScore, setStageScore] = useState(0);
  const [accumulatedScore, setAccumulatedScore] = useState(0);
  const [sprintBestScore, setSprintBestScore] = useState(0);
  const [sprintAttempts, setSprintAttempts] = useState(1);
  const [sprintTimeLeft, setSprintTimeLeft] = useState(SPRINT_SECONDS);
  const [sprintStarted, setSprintStarted] = useState(false);
  const [sprintResetFlash, setSprintResetFlash] = useState(false);
  const [rivalLiveScore, setRivalLiveScore] = useState(0);
  const [stageStats, setStageStats] = useState<Array<{ gameId: GameId; score: number }>>([]);
  const [submittingResult, setSubmittingResult] = useState(false);
  const [oppSilentSec, setOppSilentSec] = useState(0);
  const [matchAgeSec, setMatchAgeSec] = useState(0);
  const [claimingForfeit, setClaimingForfeit] = useState(false);
  const [claimingHistoryId, setClaimingHistoryId] = useState<string | null>(null);
  const [stageStarted, setStageStarted] = useState(false);
  const [afkStartLeftSec, setAfkStartLeftSec] = useState(AFK_START_LIMIT_SEC);
  const [afkTimedOut, setAfkTimedOut] = useState(false);
  // Live Spectator state (in-place read-only engine mirror on the exact same full-screen canvas)
  const [spectateStreamMeta, setSpectateStreamMeta] = useState<LiveSpectateStreamMeta | null>(null);
  const [spectateLiveCombo, setSpectateLiveCombo] = useState(0);
  const [spectateFrozen, setSpectateFrozen] = useState(false);
  const [spectateMatchDone, setSpectateMatchDone] = useState(false);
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
  const spectatorActiveUntilRef = useRef<number>(0);
  const replayBroadcastRef = useRef<{
    streamId: string;
    gameId: GameId;
    seed: string;
    roundIndex: number;
    totalRounds: number;
    baseScore: number;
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
  const pendingStartTapRef = useRef(false);
  const stageStartedRef = useRef(false);
  stageStartedRef.current = stageStarted;
  const stageComboRef = useRef(0);

  const oppLastSeenMsRef = useRef<number>(Date.now());
  const finishedAtMsRef = useRef<number>(0);
  const forfeitRequestedRef = useRef<boolean>(false);
  const playedOutcomeMatchIdRef = useRef<string | null>(null);
  const enteringMatchIdRef = useRef<string | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const restoreSeedRef = useRef<(() => void) | null>(null);
  const duelSubRef = useRef<{
    sendLiveScore: (sc: number) => void;
    sendSpectateRequest: () => void;
    sendSpectateStop: () => void;
    sendSpectatePacket: (packet: SpectatePacket) => void;
    unsubscribe: () => void;
  } | null>(null);
  const queueUnsubRef = useRef<(() => void) | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const stageScoreRef = useRef(0);
  stageScoreRef.current = stageScore;
  const accumulatedRef = useRef(0);
  accumulatedRef.current = accumulatedScore;
  const sprintBestRef = useRef(0);
  sprintBestRef.current = sprintBestScore;
  const sprintAttemptsRef = useRef(1);
  sprintAttemptsRef.current = sprintAttempts;
  const stageStatsRef = useRef(stageStats);
  stageStatsRef.current = stageStats;
  const matchRef = useRef(match);
  matchRef.current = match;
  const swallowUntilRef = useRef(0);
  const sprintRetryTimerRef = useRef<number | null>(null);

  // Load caller's 3 independent ELO ratings
  const refreshMyElo = useCallback(async () => {
    if (!isSignedIn) return;
    const p = await fetchMyEloProfile(username);
    if (p) setEloProfile(p);
  }, [isSignedIn, username]);

  useEffect(() => {
    void refreshMyElo();
  }, [refreshMyElo]);

  // Live online / searching presence counter
  useEffect(() => {
    const key = user?.id || `guest-${Math.random().toString(36).slice(2, 8)}`;
    const sub = subscribeToRankedPresence(key, (counts) => {
      setLivePresence(counts);
    });
    presenceRef.current = sub;
    return () => {
      sub.unsubscribe();
      presenceRef.current = null;
    };
  }, [user?.id]);

  useEffect(() => {
    presenceRef.current?.setSearching(view === 'searching');
  }, [view]);

  // Load selected ELO leaderboard tab
  const loadLadder = useCallback(async (mode: RankedMode) => {
    setLadderLoading(true);
    const res = await fetchEloLeaderboard(mode, 25);
    setLadderEntries(res.entries);
    setLadderNeedsSql(Boolean(res.needsSql));
    setLadderLoading(false);
  }, []);

  const loadRankedHistory = useCallback(
    async (silent = false) => {
      if (!user?.id) {
        setRankedHistory([]);
        return;
      }
      if (!silent) setHistoryLoading(true);
      const rows = await fetchMyRankedMatches(user.id, 30);
      setRankedHistory(rows);
      if (!silent) setHistoryLoading(false);
    },
    [user?.id]
  );

  useEffect(() => {
    if (arenaTab === 'ladder') {
      void loadLadder(ladderMode);
    }
  }, [arenaTab, ladderMode, loadLadder]);

  useEffect(() => {
    if (isSignedIn && view === 'lobby') {
      void loadRankedHistory(arenaTab !== 'history');
    }
  }, [arenaTab, isSignedIn, loadRankedHistory, view]);

  // Auto-refresh Ranked Match History every 5s whenever there is an active in-progress match
  const hasActiveHistoryMatch = rankedHistory.some((m) => m.status === 'active');
  useEffect(() => {
    if (view !== 'lobby' || arenaTab !== 'history' || !hasActiveHistoryMatch || !user?.id) {
      return;
    }
    const id = window.setInterval(() => {
      void loadRankedHistory(true);
      void refreshMyElo();
    }, 5000);
    return () => window.clearInterval(id);
  }, [arenaTab, hasActiveHistoryMatch, loadRankedHistory, refreshMyElo, user?.id, view]);

  // Cleanup on unmount & tab close (pagehide)
  useEffect(() => {
    const onPageHide = () => {
      if (viewRef.current === 'searching') {
        void leaveMatchmakingQueue();
      }
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      if (sprintRetryTimerRef.current !== null) {
        window.clearTimeout(sprintRetryTimerRef.current);
        sprintRetryTimerRef.current = null;
      }
      if (
        (viewRef.current === 'playing' || viewRef.current === 'intermission') &&
        matchRef.current &&
        matchRef.current.status === 'active'
      ) {
        const currentTotal =
          matchRef.current.mode === 'marathon'
            ? accumulatedRef.current + stageScoreRef.current
            : matchRef.current.mode === 'sprint'
              ? Math.max(sprintBestRef.current, stageScoreRef.current)
              : stageScoreRef.current;
        void submitDuelResult(matchRef.current.id, currentTotal, { abandoned: true });
      }
      void leaveMatchmakingQueue();
      queueUnsubRef.current?.();
      duelSubRef.current?.unsubscribe();
      instanceRef.current?.destroy();
      restoreSeedRef.current?.();
    };
  }, []);

  const enterMatchedDuel = useCallback(
    async (matchId: string) => {
      if (enteringMatchIdRef.current === matchId) return;
      enteringMatchIdRef.current = matchId;
      queueUnsubRef.current?.();
      queueUnsubRef.current = null;
      const { match: row, error: fetchErr } = await fetchDuelMatch(matchId);
      if (!row || !user) {
        enteringMatchIdRef.current = null;
        const isPermErr = (fetchErr ?? '').toLowerCase().includes('permission denied');
        setQueueError(
          isPermErr
            ? lang === 'en'
              ? 'Online ranked service is temporarily unavailable. Please try again.'
              : 'Dereceli sunucusuna şu an ulaşılamıyor. Lütfen birazdan tekrar dene.'
            : lang === 'en'
              ? `Could not load match.${fetchErr ? ` (${fetchErr})` : ''}`
              : `Maç yüklenemedi.${fetchErr ? ` (${fetchErr})` : ''}`
        );
        setView('lobby');
        return;
      }

      duelSubRef.current?.unsubscribe();
      duelSubRef.current = subscribeToDuelMatch(row.id, user.id, {
        onRowUpdate: (updated) => {
          setMatch(updated);
          const isMeP1 = updated.player1_id === user.id;
          const oppScore = isMeP1 ? updated.player2_score : updated.player1_score;
          const oppSeenIso = isMeP1 ? updated.player2_last_seen_at : updated.player1_last_seen_at;
          if (oppSeenIso) {
            const seenMs = Date.parse(oppSeenIso);
            if (Number.isFinite(seenMs)) {
              oppLastSeenMsRef.current = Math.max(oppLastSeenMsRef.current, seenMs);
            }
          }
          if (typeof oppScore === 'number') {
            setRivalLiveScore((prev) => Math.max(prev, oppScore));
          }
          if (updated.status === 'completed') {
            if (playedOutcomeMatchIdRef.current !== updated.id) {
              playedOutcomeMatchIdRef.current = updated.id;
              if (updated.winner_id === user.id) playDuelVictory();
              else if (updated.winner_id !== null) playDuelDefeat();
            }
            void refreshMyElo();
          }
        },
        onLiveRivalScore: (sc) => {
          oppLastSeenMsRef.current = Date.now();
          setRivalLiveScore(sc);
        },
        onSpectateRequest: () => {
          spectatorActiveUntilRef.current = Date.now() + SPECTATE_EXPIRY_MS;
          sendFullSyncRef.current();
        },
        onSpectateStop: () => {
          spectatorActiveUntilRef.current = 0;
        },
        onSpectatePacket: (packet) => {
          oppLastSeenMsRef.current = Date.now();
          spectateFeedRef.current?.push(packet);
          if (packet.score > 0) {
            setRivalLiveScore((prev) => (packet.score > prev ? packet.score : prev));
          }
        },
      });

      oppLastSeenMsRef.current = Date.now();
      finishedAtMsRef.current = 0;
      forfeitRequestedRef.current = false;
      playedOutcomeMatchIdRef.current = null;
      pendingStartTapRef.current = false;
      stageComboRef.current = 0;
      spectateFeedRef.current?.clear();
      setOppSilentSec(0);
      setMatchAgeSec(0);
      setClaimingForfeit(false);
      setStageStarted(false);
      setAfkStartLeftSec(AFK_START_LIMIT_SEC);
      setAfkTimedOut(false);
      setMatch(row);
      setStageIdx(0);
      setStageScore(0);
      setAccumulatedScore(0);
      setSprintBestScore(0);
      setSprintAttempts(1);
      setSprintTimeLeft(SPRINT_SECONDS);
      setSprintStarted(false);
      setRivalLiveScore(0);
      setStageStats([]);
      spectatorActiveUntilRef.current = 0;
      spectateFeedRef.current?.clear();
      setSpectateMatchDone(false);
      playMatchFound();
      setView('playing');
    },
    [lang, refreshMyElo, user]
  );

  // Start skill-based matchmaking with expanding ELO window (±100 every 5s)
  const startSearch = useCallback(
    async (mode: RankedMode) => {
      if (!isSignedIn || !user || !username) {
        openAuthModal('signup');
        return;
      }
      arcadeAudio.unlock();
      setSelectedMode(mode);
      setQueueError(null);
      setSearchSec(0);
      setSearchWindow(EXPAND_STEPS[0]);
      enteringMatchIdRef.current = null;
      setView('searching');

      queueUnsubRef.current?.();
      queueUnsubRef.current = subscribeToQueueMatched(user.id, (matchId) => {
        if (viewRef.current === 'searching') {
          void enterMatchedDuel(matchId);
        }
      });

      const first = await joinMatchmakingQueue(mode, username, EXPAND_STEPS[0]);
      if (first.status === 'matched' && first.matchId) {
        void enterMatchedDuel(first.matchId);
      } else if (first.status === 'error') {
        setQueueError(
          first.error?.toLowerCase().includes('could not find')
            ? lang === 'en'
              ? 'Ranked matchmaking is currently unavailable. Please try again shortly.'
              : 'Dereceli eşleştirme şu an kullanılamıyor. Lütfen birazdan tekrar dene.'
            : first.error || (lang === 'en' ? 'Matchmaking error' : 'Eşleştirme hatası')
        );
        setView('lobby');
        queueUnsubRef.current?.();
      }
    },
    [enterMatchedDuel, isSignedIn, lang, openAuthModal, user, username]
  );

  const cancelSearch = useCallback(async () => {
    queueUnsubRef.current?.();
    queueUnsubRef.current = null;
    await leaveMatchmakingQueue();
    setView('lobby');
  }, []);

  // Expanding ELO window timer while searching
  useEffect(() => {
    if (view !== 'searching' || !username) return;
    let sec = 0;
    const tick = window.setInterval(() => {
      sec += 1;
      setSearchSec(sec);
      if (sec % 5 === 0) {
        const stepIdx = Math.min(EXPAND_STEPS.length - 1, Math.floor(sec / 5));
        const nextWindow = EXPAND_STEPS[stepIdx];
        setSearchWindow(nextWindow);
        void joinMatchmakingQueue(selectedMode, username, nextWindow).then((res) => {
          if (viewRef.current !== 'searching') return;
          if (res.status === 'matched' && res.matchId) {
            void enterMatchedDuel(res.matchId);
          }
        });
      }
    }, 1000);
    return () => window.clearInterval(tick);
  }, [enterMatchedDuel, selectedMode, username, view]);

  const finishMatchAndSubmit = useCallback(
    async (finalScore: number, statsObj: Record<string, unknown>) => {
      const active = matchRef.current;
      if (!active || viewRef.current === 'result' || viewRef.current === 'spectating') return;

      flushDeltaRef.current({ force: true, alive: false, matchFinished: true });
      instanceRef.current?.destroy();
      instanceRef.current = null;
      restoreSeedRef.current?.();
      restoreSeedRef.current = null;

      duelSubRef.current?.sendLiveScore(finalScore);
      finishedAtMsRef.current = Date.now();
      forfeitRequestedRef.current = false;

      const isMeP1 = user ? active.player1_id === user.id : false;
      const oppAlreadyDone =
        active.status === 'completed' ||
        (isMeP1 ? active.player2_finished : active.player1_finished);
      setView(oppAlreadyDone ? 'result' : 'spectating');
      setSubmittingResult(true);

      const updated = await submitDuelResult(active.id, finalScore, statsObj);
      setSubmittingResult(false);
      if (updated) {
        setMatch(updated);
        if (updated.status === 'completed') {
          if (user && playedOutcomeMatchIdRef.current !== updated.id) {
            playedOutcomeMatchIdRef.current = updated.id;
            if (updated.winner_id === user.id) playDuelVictory();
            else if (updated.winner_id !== null) playDuelDefeat();
          }
          setView('result');
          void refreshMyElo();
        }
      }
    },
    [refreshMyElo, user]
  );

  const handleClaimForfeit = useCallback(async () => {
    const active = matchRef.current;
    if (!active || active.status !== 'active' || claimingForfeit) return;
    setClaimingForfeit(true);
    const res = await claimDuelForfeit(active.id);
    setClaimingForfeit(false);
    if (res.match) {
      setMatch(res.match);
      if (res.match.status === 'completed') {
        if (user && playedOutcomeMatchIdRef.current !== res.match.id) {
          playedOutcomeMatchIdRef.current = res.match.id;
          if (res.match.winner_id === user.id) playDuelVictory();
          else if (res.match.winner_id !== null) playDuelDefeat();
        }
        setView('result');
        void refreshMyElo();
        void loadRankedHistory(true);
        return;
      }
    }
    // If server returned opponent_still_active (slight clock skew), allow automatic retry in 5s
    if (res.error === 'opponent_still_active' || !res.match) {
      window.setTimeout(() => {
        if (matchRef.current?.id === active.id && matchRef.current?.status === 'active') {
          forfeitRequestedRef.current = false;
        }
      }, 5000);
    }
  }, [claimingForfeit, loadRankedHistory, refreshMyElo, user]);

  const handleClaimHistoryForfeit = useCallback(
    async (matchId: string) => {
      if (claimingHistoryId) return;
      setClaimingHistoryId(matchId);
      const res = await claimDuelForfeit(matchId);
      setClaimingHistoryId(null);
      if (res.match && res.match.status === 'completed') {
        if (user && res.match.winner_id === user.id) playDuelVictory();
        void refreshMyElo();
        void loadRankedHistory(true);
      }
    },
    [claimingHistoryId, loadRankedHistory, refreshMyElo, user]
  );

  // Active match heartbeat (every 8s) ONLY while tab is visible so backgrounded/AFK tabs
  // trigger opponent disconnect protection cleanly instead of keeping zombie matches alive.
  useEffect(() => {
    if (
      (view !== 'playing' && view !== 'spectating' && view !== 'result') ||
      !match ||
      match.status !== 'active' ||
      !user
    ) {
      return;
    }
    const matchId = match.id;
    const isMeP1 = match.player1_id === user.id;
    const ping = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      void sendDuelHeartbeat(matchId).then((res) => {
        if (!res.ok) {
          // Match may have just completed on the server — fetch immediately
          void fetchDuelMatch(matchId).then(({ match: fresh }) => {
            if (fresh && fresh.status === 'completed') {
              setMatch(fresh);
              if (playedOutcomeMatchIdRef.current !== fresh.id) {
                playedOutcomeMatchIdRef.current = fresh.id;
                if (fresh.winner_id === user.id) playDuelVictory();
                else if (fresh.winner_id !== null) playDuelDefeat();
              }
              void refreshMyElo();
            }
          });
          return;
        }
        const oppIso = isMeP1 ? res.player2_last_seen_at : res.player1_last_seen_at;
        if (oppIso) {
          const ms = Date.parse(oppIso);
          if (Number.isFinite(ms)) {
            oppLastSeenMsRef.current = Math.max(oppLastSeenMsRef.current, ms);
          }
        }
      });
    };
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        ping();
        // Check if opponent already claimed forfeit while we were away
        void fetchDuelMatch(matchId).then(({ match: fresh }) => {
          if (fresh && fresh.status === 'completed') {
            setMatch(fresh);
            setView('result');
            void refreshMyElo();
          }
        });
      }
    };
    ping();
    const id = window.setInterval(ping, 8000);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [match?.id, match?.status, match?.player1_id, refreshMyElo, user, view]);

  // AFK Start-Screen Guard: player must start within 15s of match load or auto-submit 0 and kick to menu
  useEffect(() => {
    if (view !== 'playing' || !match || stageStarted || loadingEngine) {
      setAfkStartLeftSec(AFK_START_LIMIT_SEC);
      return;
    }
    let left = AFK_START_LIMIT_SEC;
    setAfkStartLeftSec(left);
    const id = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        window.clearInterval(id);
        setAfkStartLeftSec(0);
        const activeId = match.id;
        // Clear matchRef so unmount cleanup does not double-submit
        matchRef.current = null;
        setAfkTimedOut(true);
        void submitDuelResult(activeId, 0, { afk: true, reason: 'start_timeout' });
        const msg =
          lang === 'en'
            ? 'AFK timeout: returned to main menu because you did not start within 15s (score recorded as 0).'
            : 'AFK zaman aşımı: 15sn içinde başlamadığın için ana menüye yönlendirildin (skor: 0).';
        if (onAfkKick) {
          onAfkKick(msg);
        } else {
          onBackToHub();
        }
        return;
      }
      setAfkStartLeftSec(left);
    }, 1000);
    return () => window.clearInterval(id);
  }, [lang, loadingEngine, match?.id, onAfkKick, onBackToHub, stageStarted, view]);

  // Disconnect-only AFK watch while waiting/spectating opponent finish.
  // Never forfeits an actively playing opponent (even on 4-5+ min runs); only triggers
  // if opponent stops sending heartbeats (>= 20s) or exceeds mode hard cap (90s sprint / 15m other).
  useEffect(() => {
    if ((view !== 'result' && view !== 'spectating') || !match || match.status !== 'active') return;
    if (!finishedAtMsRef.current) finishedAtMsRef.current = Date.now();
    const createdMs = Date.parse(match.created_at) || Date.now();
    const hardCapSec = match.mode === 'sprint' ? FORFEIT_SPRINT_CAP_SEC : FORFEIT_LONG_CAP_SEC;

    const tick = window.setInterval(() => {
      const now = Date.now();
      const silentSec = Math.floor((now - oppLastSeenMsRef.current) / 1000);
      const ageSec = Math.floor((now - createdMs) / 1000);
      setOppSilentSec(silentSec);
      setMatchAgeSec(ageSec);

      if ((silentSec >= FORFEIT_DISCONNECT_SEC || ageSec >= hardCapSec) && !forfeitRequestedRef.current) {
        forfeitRequestedRef.current = true;
        void handleClaimForfeit();
      }
    }, 1000);

    // Fallback poll every 4s in case Realtime UPDATE missed opponent's finish
    const pollId = window.setInterval(() => {
      const activeId = matchRef.current?.id;
      if (!activeId || matchRef.current?.status !== 'active') return;
      void fetchDuelMatch(activeId).then(({ match: fresh }) => {
        if (!fresh) return;
        setMatch(fresh);
        if (fresh.status === 'completed') {
          if (user && playedOutcomeMatchIdRef.current !== fresh.id) {
            playedOutcomeMatchIdRef.current = fresh.id;
            if (fresh.winner_id === user.id) playDuelVictory();
            else if (fresh.winner_id !== null) playDuelDefeat();
          }
          void refreshMyElo();
        }
      });
    }, 4000);

    return () => {
      window.clearInterval(tick);
      window.clearInterval(pollId);
    };
  }, [handleClaimForfeit, match?.id, match?.status, refreshMyElo, user, view]);

  const finishMatchRef = useRef(finishMatchAndSubmit);
  finishMatchRef.current = finishMatchAndSubmit;

  // Strict 30-second countdown for Sprint mode (only counts once player starts!)
  useEffect(() => {
    if (view !== 'playing' || !match || match.mode !== 'sprint' || !sprintStarted) return;
    const interval = window.setInterval(() => {
      setSprintTimeLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          const best = Math.max(sprintBestRef.current, stageScoreRef.current);
          arcadeAudio.playStageClear();
          void finishMatchRef.current(best, {
            rule: 'best_single_run_30s',
            attempts: sprintAttemptsRef.current,
            bestScore: best,
          });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [match?.id, match?.mode, sprintStarted, view]);

  // Marathon intermission auto-advance
  useEffect(() => {
    if (view !== 'intermission') return;
    const id = window.setTimeout(() => {
      setView('playing');
    }, 1600);
    return () => window.clearTimeout(id);
  }, [view]);

  // Mount isolated game canvas for active stage
  const gamesList: GameId[] = match?.games_json?.length ? match.games_json : ['razor-gap'];
  const currentGameId: GameId = gamesList[stageIdx] ?? gamesList[0];
  const currentGame = getGameById(currentGameId);

  useEffect(() => {
    if (view !== 'playing' || !match) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let cancelled = false;
    let activeInstance: MiniGameInstance | null = null;
    let ro: ResizeObserver | null = null;
    let stopBroadcastLoop: (() => void) | null = null;
    let detachRecorder: (() => void) | null = null;
    let lastSend = 0;

    const clearCtx = canvas.getContext('2d');
    clearCtx?.clearRect(0, 0, canvas.width, canvas.height);
    instanceRef.current?.destroy();
    instanceRef.current = null;
    replayBroadcastRef.current = null;
    stageComboRef.current = 0;
    setLoadingEngine(true);

    const stageSeed = `${match.seed}-s${stageIdx}`;
    restoreSeedRef.current?.();
    restoreSeedRef.current = installScopedSeed(stageSeed);
    const clock: DeterministicClockHandle = installDeterministicClock('broadcast');

    const mountWithRetry = (attempt: number) => {
      currentGame
        .loadFactory()
        .then((factory) => {
          if (cancelled || viewRef.current !== 'playing') return;
          setLoadingEngine(false);

          const session = {
            streamId: `${match.id}-s${stageIdx}`,
            gameId: currentGameId,
            seed: stageSeed,
            roundIndex: stageIdx,
            totalRounds: gamesList.length,
            baseScore: match.mode === 'marathon' ? accumulatedRef.current : 0,
            getTick: clock.getTick,
            events: [] as ReplayInputEvent[],
            lastSentIndex: 0,
            lastSentTick: -1,
          };
          replayBroadcastRef.current = session;

          const inst = factory(canvas, {
            onStarted: () => {
              if (cancelled) return;
              stageStartedRef.current = true;
              setStageStarted(true);
              if (match.mode === 'sprint') {
                setSprintStarted(true);
              }
            },
            onScoreChange: (sc, c) => {
              if (cancelled) return;
              stageComboRef.current = c;
              if (sc > 0 && !stageStartedRef.current) {
                stageStartedRef.current = true;
                setStageStarted(true);
                if (match.mode === 'sprint') {
                  setSprintStarted(true);
                }
              }
              setStageScore(sc);
              let broadcastVal = sc;
              if (match.mode === 'marathon') {
                broadcastVal = accumulatedRef.current + sc;
              } else if (match.mode === 'sprint') {
                const bestNow = Math.max(sprintBestRef.current, sc);
                if (bestNow > sprintBestRef.current) {
                  setSprintBestScore(bestNow);
                }
                broadcastVal = bestNow;
              }
              const now = performance.now();
              if (now - lastSend > 450) {
                lastSend = now;
                duelSubRef.current?.sendLiveScore(broadcastVal);
              }
            },
            onGameOver: (summary) => {
              if (cancelled) return;
              const runScore = Math.max(0, Math.floor(summary.score));

              if (match.mode === 'sprint') {
                // Sprint mode: update Best Single Run and INSTANTLY restart from 0 inside the 30s window
                // with 160ms input swallow + setTimeout(..., 0) so rapid mobile double-taps never cause frame-1 deaths!
                const nextBest = Math.max(sprintBestRef.current, runScore);
                setSprintBestScore(nextBest);
                duelSubRef.current?.sendLiveScore(nextBest);
                setSprintAttempts((a) => a + 1);
                setStageScore(0);
                stageComboRef.current = 0;
                swallowUntilRef.current = performance.now() + 160;
                setSprintResetFlash(true);
                window.setTimeout(() => setSprintResetFlash(false), 260);
                if (sprintRetryTimerRef.current !== null) {
                  window.clearTimeout(sprintRetryTimerRef.current);
                }
                sprintRetryTimerRef.current = window.setTimeout(() => {
                  sprintRetryTimerRef.current = null;
                  if (!cancelled && viewRef.current === 'playing' && activeInstance) {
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

              if (match.mode === 'single') {
                void finishMatchRef.current(runScore, {
                  gameId: currentGameId,
                  maxCombo: summary.maxCombo,
                });
                return;
              }

              // Marathon mode: accumulate across 3 seeded games back-to-back
              const nextAcc = accumulatedRef.current + runScore;
              const nextStats = [...stageStatsRef.current, { gameId: currentGameId, score: runScore }];
              setAccumulatedScore(nextAcc);
              setStageStats(nextStats);
              setStageScore(0);
              stageComboRef.current = 0;
              duelSubRef.current?.sendLiveScore(nextAcc);

              if (stageIdx + 1 >= gamesList.length) {
                void finishMatchRef.current(nextAcc, { stages: nextStats });
              } else {
                flushDeltaRef.current({ force: true, alive: false, matchFinished: false });
                arcadeAudio.playStageClear();
                setStageIdx((i) => i + 1);
                setView('intermission');
              }
            },
          });

          activeInstance = inst;
          instanceRef.current = inst;
          const rect = container.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            inst.resize(rect.width, rect.height);
          }

          detachRecorder = attachBroadcastInputRecorder(canvas, currentGameId, clock.getTick, (ev) => {
            session.events.push(ev);
            flushDeltaRef.current();
          });

          // Auto-start Marathon Stages 2 & 3 smoothly, or honour an early tap during load
          if (match.mode === 'marathon' && stageIdx > 0) {
            stageStartedRef.current = true;
            setStageStarted(true);
            session.events.push({ t: clock.getTick(), k: 'act' });
            inst.triggerAction();
          } else if (pendingStartTapRef.current) {
            pendingStartTapRef.current = false;
            session.events.push({ t: clock.getTick(), k: 'act' });
            inst.triggerAction();
          }

          let sentMountSync = false;
          stopBroadcastLoop = clock.startBroadcastLoop((tickNow) => {
            if (!sentMountSync && tickNow >= 1 && Date.now() < spectatorActiveUntilRef.current) {
              sentMountSync = true;
              sendFullSyncRef.current();
              return;
            }
            if (session.lastSentIndex < session.events.length) {
              flushDeltaRef.current();
            }
          });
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
      if (sprintRetryTimerRef.current !== null) {
        window.clearTimeout(sprintRetryTimerRef.current);
        sprintRetryTimerRef.current = null;
      }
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
      restoreSeedRef.current?.();
      restoreSeedRef.current = null;
    };
  }, [currentGame, currentGameId, gamesList.length, match?.id, match?.mode, match?.seed, stageIdx, view]);

  // Demand-driven TETR.IO-style live input broadcast while playing AND opponent is spectating
  const matchIdForSpectate = match?.id ?? null;
  const matchModeForSpectate = match?.mode ?? null;
  const rivalFinishedForSpectate = Boolean(
    match &&
      user &&
      (match.status === 'completed' ||
        (match.player1_id === user.id ? match.player2_finished : match.player1_finished))
  );

  useEffect(() => {
    if (view !== 'playing' || !matchIdForSpectate || !matchModeForSpectate || !user?.id) {
      sendFullSyncRef.current = () => {};
      return;
    }
    const mSnap = matchRef.current;
    if (!mSnap) {
      sendFullSyncRef.current = () => {};
      return;
    }
    const pName = mSnap.player1_id === user.id ? mSnap.player1_name : mSnap.player2_name;
    const userId = user.id;

    const getCurTotal = () =>
      matchModeForSpectate === 'marathon'
        ? accumulatedRef.current + stageScoreRef.current
        : matchModeForSpectate === 'sprint'
          ? Math.max(sprintBestRef.current, stageScoreRef.current)
          : stageScoreRef.current;

    const sendFullSync = () => {
      if (Date.now() >= spectatorActiveUntilRef.current) return;
      const s = replayBroadcastRef.current;
      if (!s) return;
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
      const syncPkt: SpectateSyncPayload = {
        kind: 'sync',
        playerId: userId,
        playerName: pName,
        streamId: s.streamId,
        gameId: s.gameId,
        seed: s.seed,
        roundIndex: s.roundIndex,
        totalRounds: s.totalRounds,
        baseScore: s.baseScore,
        score: getCurTotal(),
        combo: stageComboRef.current,
        upToTick: sealedTick,
        events: sealedEvents,
      };
      lastDeltaFlushAtRef.current = performance.now();
      duelSubRef.current?.sendSpectatePacket(syncPkt);
    };
    sendFullSyncRef.current = sendFullSync;

    const flushDelta = (opts?: { force?: boolean; alive?: boolean; matchFinished?: boolean }) => {
      if (Date.now() >= spectatorActiveUntilRef.current) return;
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
      duelSubRef.current?.sendSpectatePacket({
        kind: 'delta',
        playerId: userId,
        streamId: s.streamId,
        score: getCurTotal(),
        combo: stageComboRef.current,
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
  }, [matchIdForSpectate, matchModeForSpectate, stageIdx, user?.id, view]);

  // Snappy transition to Duel Result modal right after rival crashes/finishes (matching local death speed)
  useEffect(() => {
    if (view !== 'spectating') return;
    if (!matchIdForSpectate || rivalFinishedForSpectate || spectateMatchDone) {
      const delayMs = spectateFrozenRef.current ? 70 : SPECTATE_FINISH_FREEZE_MS;
      const tid = window.setTimeout(() => {
        setView('result');
      }, delayMs);
      return () => window.clearTimeout(tid);
    }
  }, [matchIdForSpectate, rivalFinishedForSpectate, spectateMatchDone, view]);

  // Spectator heartbeat & cleanup (isolated from `spectateStreamMeta` so receiving sync never emits spectate_stop)
  useEffect(() => {
    if (view !== 'spectating' || !matchIdForSpectate || rivalFinishedForSpectate) {
      return;
    }
    duelSubRef.current?.sendSpectateRequest();
    const hb = window.setInterval(() => {
      duelSubRef.current?.sendSpectateRequest();
    }, SPECTATE_HEARTBEAT_MS);
    return () => {
      window.clearInterval(hb);
      duelSubRef.current?.sendSpectateStop();
    };
  }, [matchIdForSpectate, rivalFinishedForSpectate, view]);

  // Fast 450ms handshake retry ONLY until initial sync arrives (zero spectate_stop on cleanup)
  useEffect(() => {
    if (view !== 'spectating' || !matchIdForSpectate || rivalFinishedForSpectate || spectateStreamMeta) {
      return;
    }
    const retry = window.setInterval(() => {
      duelSubRef.current?.sendSpectateRequest();
    }, 450);
    return () => window.clearInterval(retry);
  }, [matchIdForSpectate, rivalFinishedForSpectate, spectateStreamMeta, view]);

  // Subscribe to opponent's lightweight JSON input packets while spectating on the same full-screen canvas
  const oppIdForSpectate = match && user ? (match.player1_id === user.id ? match.player2_id : match.player1_id) : null;
  useEffect(() => {
    const feed = spectateFeedRef.current;
    if (view !== 'spectating' || !oppIdForSpectate || !feed) {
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
    setSpectateLiveCombo(0);
    setSpectateFrozen(false);
    setSpectateMatchDone(false);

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
      setSpectateMatchDone(false);
      if (pkt.score > 0) setRivalLiveScore((prev) => Math.max(prev, pkt.score));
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
      if (pkt.playerId !== oppIdForSpectate) return;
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
          duelSubRef.current?.sendSpectateRequest();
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
        setRivalLiveScore((prev) => (pkt.score > prev ? pkt.score : prev));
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
        const now = Date.now();
        if (now - lastResyncReqAtRef.current > 2400) {
          lastResyncReqAtRef.current = now;
          spectateLocalDeadTickRef.current = null;
          spectateStreamIdRef.current = null;
          setSpectateFrozen(false);
          duelSubRef.current?.sendSpectateRequest();
        }
      }
    };

    const cached = feed.getLastSync(oppIdForSpectate);
    if (cached) ingestSync(cached);

    return feed.subscribe(handlePacket);
  }, [oppIdForSpectate, view]);

  // Mount the REAL game engine directly onto our existing full-screen `<canvas>` in read-only spectate mode
  useEffect(() => {
    if (view !== 'spectating' || !spectateStreamMeta) return;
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
        setRivalLiveScore((prev) => (total > prev ? total : prev));
        setSpectateLiveCombo((prev) => (prev === combo ? prev : combo));
      },
      onGameOver: (atTick) => {
        spectateLocalDeadTickRef.current = atTick;
        if (spectateDeadAtTickRef.current !== null) {
          setSpectateFrozen(true);
          if (spectateMatchFinishedRef.current) {
            setSpectateMatchDone(true);
          }
        }
      },
    });
  }, [spectateStreamMeta, spectateResyncNonce, view]);

  // Leave active match cleanly (submits current score so match doesn't become a zombie)
  const handleSafeBack = useCallback(() => {
    if (viewRef.current === 'searching') {
      void cancelSearch();
      return;
    }
    if ((viewRef.current === 'playing' || viewRef.current === 'intermission') && matchRef.current) {
      flushDeltaRef.current({ force: true, alive: false, matchFinished: true });
      const currentTotal =
        matchRef.current.mode === 'marathon'
          ? accumulatedRef.current + stageScoreRef.current
          : matchRef.current.mode === 'sprint'
            ? Math.max(sprintBestRef.current, stageScoreRef.current)
            : stageScoreRef.current;
      void submitDuelResult(matchRef.current.id, currentTotal, { abandoned: true });
    }
    onBackToHub();
  }, [cancelSearch, onBackToHub]);

  // Keyboard bindings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        handleSafeBack();
        return;
      }
      if ((e.code === 'Space' || e.code === 'ArrowUp') && viewRef.current === 'playing') {
        if (currentGameId === 'reverse-reflex' && e.code === 'ArrowUp') return;
        if (e.repeat) return;
        e.preventDefault();
        if (performance.now() < swallowUntilRef.current) return;
        if (instanceRef.current) {
          if (currentGameId !== 'power-leap') {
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
  }, [currentGameId, handleSafeBack, stageStarted]);

  const isP1 = Boolean(match && user && match.player1_id === user.id);
  const myName = match ? (isP1 ? match.player1_name : match.player2_name) : username || '';
  const oppName = match ? (isP1 ? match.player2_name : match.player1_name) : '';
  const myEloBefore = match
    ? isP1
      ? match.player1_elo_before
      : match.player2_elo_before
    : getModeElo(eloProfile, selectedMode);
  const oppEloBefore = match
    ? isP1
      ? match.player2_elo_before
      : match.player1_elo_before
    : 1000;
  const myFinalScore = match
    ? (isP1 ? match.player1_score : match.player2_score) ?? 0
    : 0;
  const oppFinalScore = match
    ? (isP1 ? match.player2_score : match.player1_score)
    : null;
  const myEloDelta = match ? (isP1 ? match.player1_elo_delta : match.player2_elo_delta) : null;
  const oppFinished = match ? (isP1 ? match.player2_finished : match.player1_finished) : false;

  const liveMyScore =
    match?.mode === 'marathon'
      ? accumulatedScore + stageScore
      : match?.mode === 'sprint'
        ? Math.max(sprintBestScore, stageScore)
        : stageScore;

  const modeCards: Array<{
    id: RankedMode;
    title: string;
    eloBadge: string;
    desc: string;
    rule: string;
    accentClass: string;
    icon: typeof Swords;
  }> = [
    {
      id: 'marathon',
      title: lang === 'en' ? 'Marathon Duel' : 'Maraton Düellosu',
      eloBadge: 'elo_marathon',
      desc:
        lang === 'en'
          ? '3 seeded games back-to-back. Highest combined score wins.'
          : '3 ortak oyun arka arkaya. En yüksek toplam skor kazanır.',
      rule: lang === 'en' ? '3 Games · Until Fail' : '3 Oyun · Yanana Kadar',
      accentClass: 'border-rose-500/40 from-rose-500/12',
      icon: Swords,
    },
    {
      id: 'single',
      title: lang === 'en' ? 'Sudden Death' : 'Tek Oyun / Ani Ölüm',
      eloBadge: 'elo_single',
      desc:
        lang === 'en'
          ? '1 random shared game, 1 life. Highest score wins immediately.'
          : 'Tek ortak oyun, tek can. En yüksek skor anında kazanır.',
      rule: lang === 'en' ? '1 Game · 1 Life' : '1 Oyun · Tek Can',
      accentClass: 'border-amber-500/40 from-amber-500/12',
      icon: Zap,
    },
    {
      id: 'sprint',
      title: lang === 'en' ? '30s Score Sprint' : '30sn Skor Sprinti',
      eloBadge: 'elo_sprint',
      desc:
        lang === 'en'
          ? 'Strict 30s timer. Fail = instant restart from 0. Best single run in 30s wins!'
          : '30 sn süre. Yandığında 0’dan anında devam. 30 sn’deki en iyi tek tur skoru kazanır!',
      rule: lang === 'en' ? '30s · Best Single Run' : '30sn · En İyi Tek Tur',
      accentClass: 'border-cyan-500/40 from-cyan-500/12',
      icon: Timer,
    },
  ];

  const getModeLabel = (m: RankedMode) =>
    m === 'marathon'
      ? lang === 'en'
        ? 'Marathon ELO'
        : 'Maraton ELO'
      : m === 'single'
        ? lang === 'en'
          ? 'Single Game ELO'
          : 'Tek Oyun ELO'
        : lang === 'en'
          ? '30s Sprint ELO'
          : '30sn Sprint ELO';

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

        {(view === 'playing' || view === 'spectating') && match ? (
          <div className="flex items-center gap-2 sm:gap-5 min-w-0">
            <div className="text-right leading-tight min-w-0">
              <div className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 truncate max-w-[76px] sm:max-w-[150px]">
                {myName}
                <span className="hidden sm:inline"> ({myEloBefore})</span>
              </div>
              <div className="font-mono-num text-base sm:text-xl font-bold">
                {formatNumber(view === 'playing' ? liveMyScore : myFinalScore, lang)}
              </div>
            </div>

            {view === 'playing' && match.mode === 'sprint' ? (
              <div
                className={`flex flex-col items-center rounded-xl border px-2 sm:px-3 py-0.5 sm:py-1 font-mono-num shrink-0 ${
                  sprintTimeLeft <= 5
                    ? 'border-rose-500/60 bg-rose-500/15 text-rose-500 animate-pulse'
                    : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                }`}
              >
                <span className="text-xs sm:text-sm font-extrabold">{sprintTimeLeft}s</span>
                <span className="text-[9px] uppercase">
                  {lang === 'en' ? `#${sprintAttempts}` : `#${sprintAttempts}`}
                </span>
              </div>
            ) : view === 'playing' && match.mode === 'marathon' ? (
              <span className="rounded-full border border-rose-500/40 bg-rose-500/10 px-2 sm:px-2.5 py-0.5 sm:py-1 font-mono-num text-[11px] sm:text-xs font-bold text-rose-600 dark:text-rose-300 shrink-0">
                {stageIdx + 1}/{gamesList.length}
              </span>
            ) : (
              <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 sm:px-2.5 py-0.5 sm:py-1 text-[10px] sm:text-[11px] font-bold text-amber-700 dark:text-amber-300 shrink-0">
                VS
              </span>
            )}

            <div className="text-left leading-tight min-w-0">
              <div className="text-[10px] font-semibold text-zinc-500 truncate max-w-[76px] sm:max-w-[150px]">
                {oppName}
                <span className="hidden sm:inline"> ({oppEloBefore})</span>
              </div>
              <div className="font-mono-num text-base sm:text-xl font-bold text-zinc-600 dark:text-zinc-300">
                {formatNumber(rivalLiveScore, lang)}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 sm:gap-2 font-display text-sm sm:text-base font-bold truncate">
            <Shield className="h-4 w-4 text-emerald-500 shrink-0" />
            <span className="truncate">{lang === 'en' ? 'Ranked 1v1 ELO' : 'Dereceli 1v1 ELO'}</span>
          </div>
        )}

        <button
          type="button"
          onClick={onToggleMute}
          aria-label={muted ? t.unmute : t.mute}
          className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800"
        >
          {muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </header>

      {/* Dedicated non-overlapping Live Spectator Bar above the full-screen canvas */}
      {view === 'spectating' && match && (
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
              {lang === 'en'
                ? `Spectating: ${spectateStreamMeta?.playerName || oppName}`
                : `İzleniyor: ${spectateStreamMeta?.playerName || oppName}`}
            </span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <span className="font-mono-num text-xs sm:text-sm font-black text-emerald-400">
              {formatNumber(rivalLiveScore, lang)}
            </span>
            {spectateLiveCombo >= 2 && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/20 border border-amber-400/35 px-1.5 sm:px-2 py-0.5 font-mono-num text-[10px] sm:text-xs font-extrabold text-amber-300">
                <Flame className="h-2.5 w-2.5 sm:h-3 sm:w-3" />
                x{spectateLiveCombo}
              </span>
            )}
            <button
              type="button"
              onClick={() => setView('result')}
              className="inline-flex items-center rounded-full bg-white/15 hover:bg-white/25 px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-bold text-white transition-colors"
            >
              {lang === 'en' ? 'Results' : 'Sonuç'}
            </button>
          </div>
        </div>
      )}

      {/* Sprint explicit rule + current run sub-bar */}
      {view === 'playing' && match?.mode === 'sprint' && (
        <div
          className={`flex items-center justify-center gap-3 border-b px-3 py-1.5 text-[11px] font-semibold transition-colors ${
            sprintResetFlash
              ? 'bg-rose-500/20 border-rose-500/40 text-rose-700 dark:text-rose-300'
              : 'bg-cyan-500/10 border-cyan-500/25 text-cyan-800 dark:text-cyan-300'
          }`}
        >
          <span>
            {lang === 'en'
              ? `Best in 30s: ${formatNumber(Math.max(sprintBestScore, stageScore), lang)}`
              : `30sn En İyi: ${formatNumber(Math.max(sprintBestScore, stageScore), lang)}`}
          </span>
          <span>·</span>
          <span className="opacity-80">
            {lang === 'en'
              ? `Current run: ${formatNumber(stageScore, lang)}`
              : `Mevcut tur: ${formatNumber(stageScore, lang)}`}
          </span>
        </div>
      )}

      {/* Main Content */}
      <div
        className={`relative flex-1 min-h-0 w-full ${
          view === 'playing' || view === 'spectating' ? 'overflow-hidden' : 'overflow-y-auto'
        }`}
      >
        {/* LOBBY: 3 Separate ELO Modes & ELO Ladders */}
        {view === 'lobby' && (
          <div className="mx-auto max-w-4xl p-4 sm:p-6 space-y-5">
            {/* Sub-tabs: Find Match vs ELO Ladders vs Match History */}
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5">
              <div className="grid grid-cols-3 w-full sm:w-auto sm:inline-flex rounded-xl bg-[#EAEDF1] dark:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 p-1 gap-0.5">
                <button
                  type="button"
                  onClick={() => setArenaTab('modes')}
                  className={`min-h-[38px] rounded-lg px-2 sm:px-3.5 text-[11px] sm:text-xs font-bold transition-colors truncate ${
                    arenaTab === 'modes'
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  {lang === 'en' ? '1v1 Modes' : '1v1 Modlar'}
                </button>
                <button
                  type="button"
                  onClick={() => setArenaTab('ladder')}
                  className={`min-h-[38px] rounded-lg px-2 sm:px-3.5 text-[11px] sm:text-xs font-bold transition-colors flex items-center justify-center gap-1 sm:gap-1.5 truncate ${
                    arenaTab === 'ladder'
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  <Trophy className="hidden sm:block h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{lang === 'en' ? 'ELO Board' : 'ELO Sıralaması'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setArenaTab('history');
                    void loadRankedHistory();
                  }}
                  className={`min-h-[38px] rounded-lg px-2 sm:px-3.5 text-[11px] sm:text-xs font-bold transition-colors flex items-center justify-center gap-1 sm:gap-1.5 truncate ${
                    arenaTab === 'history'
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  <History className="hidden sm:block h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{lang === 'en' ? 'History' : 'Geçmiş'}</span>
                  {hasActiveHistoryMatch && (
                    <span className="inline-flex h-2 w-2 rounded-full bg-sky-500 animate-pulse shrink-0" />
                  )}
                </button>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <span className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-3 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span>
                    {lang === 'en'
                      ? `${livePresence.online} online · ${livePresence.searching} searching`
                      : `${livePresence.online} çevrimiçi · ${livePresence.searching} rakip arıyor`}
                  </span>
                </span>
                {(() => {
                  let streak = 0;
                  for (const m of rankedHistory) {
                    if (m.status !== 'completed') continue;
                    if (m.winner_id === user?.id) streak += 1;
                    else break;
                  }
                  return streak >= 2 ? (
                    <span className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 text-[11px] font-extrabold text-amber-700 dark:text-amber-300">
                      <Flame className="h-3.5 w-3.5" />
                      <span>{lang === 'en' ? `${streak} Win Streak` : `${streak} Galibiyet Serisi`}</span>
                    </span>
                  ) : null;
                })()}
                {!isSignedIn && (
                  <button
                    type="button"
                    onClick={() => openAuthModal('signup')}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-amber-500 text-zinc-950 px-3.5 text-xs font-bold"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    <span>
                      {lang === 'en' ? 'Sign in to play Ranked' : 'Dereceli için Giriş Yap'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {queueError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {queueError}
              </div>
            )}

            {arenaTab === 'modes' ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {modeCards.map((c) => {
                  const Icon = c.icon;
                  const elo = getModeElo(eloProfile, c.id);
                  const rec = getModeRecord(eloProfile, c.id);
                  const tier = getEloTier(elo, lang);
                  return (
                    <div
                      key={c.id}
                      className={`flex flex-col justify-between rounded-2xl border bg-gradient-to-br via-[#EAEDF1] to-[#EAEDF1] dark:via-[#111113] dark:to-[#111113] p-5 shadow-xs ${c.accentClass}`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-900/10 dark:bg-white/10">
                              <Icon className="h-5 w-5" />
                            </div>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ${tier.badgeClass}`}
                            >
                              {tier.label}
                            </span>
                          </div>
                          <div className="text-right">
                            <div className="font-mono-num text-xl font-extrabold text-[#18181B] dark:text-zinc-50">
                              {formatNumber(elo, lang)} <span className="text-xs font-semibold opacity-60">ELO</span>
                            </div>
                            <div className="font-mono-num text-[10px] text-zinc-500">
                              {lang === 'en'
                                ? `${rec.wins}W · ${rec.losses}L${rec.draws > 0 ? ` · ${rec.draws}D` : ''}`
                                : `${rec.wins}G · ${rec.losses}M${rec.draws > 0 ? ` · ${rec.draws}B` : ''}`}
                            </div>
                          </div>
                        </div>

                        {/* Tier Progress Bar */}
                        {tier.nextLabel && (
                          <div className="mt-3">
                            <div className="flex items-center justify-between text-[10px] font-semibold text-zinc-500 mb-1">
                              <span>{tier.label}</span>
                              <span>
                                {lang === 'en'
                                  ? `${tier.pointsToNext} ELO to ${tier.nextLabel}`
                                  : `${tier.nextLabel} için +${tier.pointsToNext} ELO`}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-zinc-300/60 dark:bg-zinc-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${tier.barClass}`}
                                style={{ width: `${tier.progressPct}%` }}
                              />
                            </div>
                          </div>
                        )}

                        <h2 className="mt-4 font-display text-lg font-bold">{c.title}</h2>
                        <div className="mt-1 inline-block rounded-md bg-zinc-900/5 dark:bg-white/5 px-2 py-0.5 font-mono-num text-[10px] font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                          {c.rule}
                        </div>
                        <p className="mt-2.5 text-xs leading-relaxed text-[#52525B] dark:text-zinc-400">
                          {c.desc}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => void startSearch(c.id)}
                        className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-xs font-bold transition-colors"
                      >
                        <Search className="h-4 w-4" />
                        <span>{lang === 'en' ? 'Find Match' : 'Rakip Bul'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : arenaTab === 'ladder' ? (
              <div className="rounded-2xl border border-zinc-400/45 dark:border-zinc-800 bg-white dark:bg-[#111113] overflow-hidden">
                {/* 3 Independent ELO Ladder Tabs */}
                <div className="grid grid-cols-3 gap-1 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0c0c0e] p-2">
                  {(['marathon', 'single', 'sprint'] as RankedMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setLadderMode(m)}
                      className={`min-h-[38px] rounded-lg px-1.5 text-[11px] sm:text-xs font-bold transition-colors truncate ${
                        ladderMode === m
                          ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs border border-zinc-300 dark:border-zinc-700'
                          : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                      }`}
                    >
                      {getModeLabel(m)}
                    </button>
                  ))}
                </div>

                <div className="p-4 space-y-1.5">
                  {ladderNeedsSql && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                      {lang === 'en'
                        ? 'Live ELO standings are currently syncing.'
                        : 'Canlı ELO sıralamaları şu an hazırlanıyor.'}
                    </div>
                  )}
                  {ladderLoading ? (
                    <div className="flex items-center justify-center py-10 text-zinc-500 gap-2">
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span className="text-xs">{t.loadingBoard}</span>
                    </div>
                  ) : ladderEntries.length === 0 ? (
                    <div className="py-10 text-center text-xs text-zinc-500">
                      {lang === 'en'
                        ? 'No ranked matches completed in this mode yet. Be the first!'
                        : 'Bu modda henüz dereceli maç tamamlanmadı. İlk şampiyon sen ol!'}
                    </div>
                  ) : (
                    ladderEntries.map((entry, idx) => {
                      const rank = idx + 1;
                      const isMe = user && entry.userId === user.id;
                      return (
                        <div
                          key={entry.userId}
                          className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 ${
                            isMe
                              ? 'border-emerald-400/50 bg-emerald-500/10'
                              : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50'
                          }`}
                        >
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-300 dark:border-zinc-700 font-mono-num text-xs font-bold">
                            {rank <= 3 ? <Medal className="h-3.5 w-3.5 text-amber-500" /> : rank}
                          </div>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedPlayer({
                                  userId: entry.userId,
                                  nickname: entry.nickname,
                                })
                              }
                              className="truncate text-sm font-semibold hover:underline text-left"
                            >
                              {entry.nickname}
                            </button>
                            <div className="font-mono-num text-[11px] text-zinc-500">
                              {lang === 'en'
                                ? `${entry.wins}W · ${entry.losses}L${entry.draws > 0 ? ` · ${entry.draws}D` : ''}`
                                : `${entry.wins}G · ${entry.losses}M${entry.draws > 0 ? ` · ${entry.draws}B` : ''}`}
                            </div>
                          </div>
                          <div className="font-mono-num text-base font-extrabold">
                            {formatNumber(entry.elo, lang)}{' '}
                            <span className="text-[10px] font-semibold text-zinc-500">ELO</span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            ) : (
              /* RANKED MATCH HISTORY TAB */
              <div className="rounded-2xl border border-zinc-400/45 dark:border-zinc-800 bg-white dark:bg-[#111113] overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0c0c0e] px-4 py-3">
                  <div className="flex items-center gap-2 text-xs font-bold">
                    <History className="h-4 w-4 text-emerald-500" />
                    <span>
                      {lang === 'en'
                        ? `Ranked Match History (${rankedHistory.length})`
                        : `Dereceli Maç Geçmişi (${rankedHistory.length})`}
                    </span>
                    {hasActiveHistoryMatch && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-sky-500 animate-pulse" />
                        <span>{lang === 'en' ? 'Live' : 'Canlı'}</span>
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={historyLoading}
                    onClick={() => {
                      void loadRankedHistory();
                      void refreshMyElo();
                    }}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${historyLoading ? 'animate-spin' : ''}`} />
                    <span>{lang === 'en' ? 'Refresh' : 'Yenile'}</span>
                  </button>
                </div>

                <div className="p-3.5 sm:p-4 space-y-2.5">
                  {!isSignedIn ? (
                    <div className="py-10 text-center space-y-3">
                      <p className="text-xs text-zinc-500">
                        {lang === 'en'
                          ? 'Sign in to view your ranked matches and ELO history.'
                          : 'Dereceli maç geçmişini ve ELO değişimlerini görmek için giriş yap.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => openAuthModal('signup')}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-amber-500 text-zinc-950 px-4 text-xs font-bold"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        <span>{lang === 'en' ? 'Sign In' : 'Giriş Yap'}</span>
                      </button>
                    </div>
                  ) : historyLoading && rankedHistory.length === 0 ? (
                    <div className="flex items-center justify-center py-10 text-zinc-500 gap-2">
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span className="text-xs">
                        {lang === 'en' ? 'Loading matches…' : 'Maçlar yükleniyor…'}
                      </span>
                    </div>
                  ) : rankedHistory.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zinc-300 dark:border-zinc-800 py-10 px-4 text-center text-xs text-zinc-500">
                      {lang === 'en'
                        ? 'No ranked matches yet. Find a match to start earning ELO!'
                        : 'Henüz dereceli maçın yok. Rakip bulup ilk ELO maçını oyna!'}
                    </div>
                  ) : (
                    <>
                      {/* Last-20 Matches ELO Trend Sparkline */}
                      {(() => {
                        const completed = [...rankedHistory]
                          .filter((m) => m.status === 'completed')
                          .slice(0, 20)
                          .reverse();
                        if (completed.length < 2) return null;
                        const points = completed.map((m) => {
                          const meP1 = m.player1_id === user?.id;
                          const before = meP1 ? m.player1_elo_before : m.player2_elo_before;
                          const delta = (meP1 ? m.player1_elo_delta : m.player2_elo_delta) ?? 0;
                          return Math.max(100, before + delta);
                        });
                        const minV = Math.min(...points) - 10;
                        const maxV = Math.max(...points) + 10;
                        const span = Math.max(20, maxV - minV);
                        const w = 320;
                        const h = 54;
                        const poly = points
                          .map((val, i) => {
                            const x = (i / Math.max(1, points.length - 1)) * w;
                            const y = h - ((val - minV) / span) * (h - 10) - 5;
                            return `${x.toFixed(1)},${y.toFixed(1)}`;
                          })
                          .join(' ');
                        const net = points[points.length - 1] - points[0];
                        return (
                          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/60 p-3 mb-2">
                            <div className="flex items-center justify-between text-[11px] font-bold mb-1.5">
                              <span className="text-zinc-500 uppercase tracking-wider text-[10px]">
                                {lang === 'en'
                                  ? `ELO Trend (Last ${points.length} Matches)`
                                  : `ELO Gelişim Grafiği (Son ${points.length} Maç)`}
                              </span>
                              <span
                                className={`font-mono-num ${
                                  net >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {net >= 0 ? `+${net}` : net} ELO
                              </span>
                            </div>
                            <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-12 overflow-visible">
                              <polyline
                                fill="none"
                                stroke={net >= 0 ? '#10b981' : '#f43f5e'}
                                strokeWidth="2.5"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                points={poly}
                              />
                            </svg>
                          </div>
                        );
                      })()}

                      {rankedHistory.map((m) => {
                      const meIsP1 = m.player1_id === user?.id;
                      const myRowScore = meIsP1 ? m.player1_score : m.player2_score;
                      const oppRowScore = meIsP1 ? m.player2_score : m.player1_score;
                      const myRowFinished = meIsP1 ? m.player1_finished : m.player2_finished;
                      const oppRowFinished = meIsP1 ? m.player2_finished : m.player1_finished;
                      const myRowEloBefore = meIsP1 ? m.player1_elo_before : m.player2_elo_before;
                      const oppRowEloBefore = meIsP1 ? m.player2_elo_before : m.player1_elo_before;
                      const myRowDelta = meIsP1 ? m.player1_elo_delta : m.player2_elo_delta;
                      const oppRowDelta = meIsP1 ? m.player2_elo_delta : m.player1_elo_delta;
                      const oppRowId = meIsP1 ? m.player2_id : m.player1_id;
                      const oppRowName = meIsP1 ? m.player2_name : m.player1_name;
                      const myRowStats = (meIsP1 ? m.player1_stats_json : m.player2_stats_json) as {
                        stages?: Array<{ gameId: GameId; score: number }>;
                        attempts?: number;
                        afk?: boolean;
                        abandoned?: boolean;
                      } | null;
                      const oppRowStats = (meIsP1 ? m.player2_stats_json : m.player1_stats_json) as {
                        stages?: Array<{ gameId: GameId; score: number }>;
                        attempts?: number;
                        afk?: boolean;
                        abandoned?: boolean;
                      } | null;
                      const myWasAfk = Boolean(myRowStats?.afk);
                      const oppWasAfk = Boolean(oppRowStats?.afk);
                      const forfeitLoserName =
                        m.end_reason === 'forfeit'
                          ? m.winner_id === user?.id
                            ? oppRowName
                            : username || (lang === 'en' ? 'You' : 'Sen')
                          : null;

                      const isActive = m.status === 'active';
                      const isWin = m.status === 'completed' && m.winner_id === user?.id;
                      const isDraw = m.status === 'completed' && m.winner_id === null;
                      const isLoss = m.status === 'completed' && m.winner_id !== null && m.winner_id !== user?.id;
                      const isOpen = expandedHistoryId === m.id;
                      const playedAtMs = Date.parse(m.completed_at || m.created_at) || Date.now();

                      const modeBadge =
                        m.mode === 'marathon'
                          ? lang === 'en'
                            ? 'Marathon'
                            : 'Maraton'
                          : m.mode === 'single'
                            ? lang === 'en'
                              ? 'Sudden Death'
                              : 'Tek Oyun'
                            : lang === 'en'
                              ? '30s Sprint'
                              : '30sn Sprint';

                      return (
                        <div
                          key={m.id}
                          className={`rounded-xl border overflow-hidden transition-colors ${
                            isActive
                              ? 'border-sky-500/45 bg-sky-500/5'
                              : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setExpandedHistoryId(isOpen ? null : m.id)}
                            className="flex w-full items-center justify-between gap-2.5 p-3.5 text-left hover:bg-zinc-100/70 dark:hover:bg-zinc-800/40 transition-colors"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                                    isActive
                                      ? 'border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                      : isWin
                                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                        : isDraw
                                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                          : isLoss
                                            ? 'border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                            : 'border-zinc-400/40 bg-zinc-500/15 text-zinc-600 dark:text-zinc-300'
                                  }`}
                                >
                                  {isActive && <Loader2 className="h-2.5 w-2.5 animate-spin" />}
                                  <span>
                                    {isActive
                                      ? lang === 'en'
                                        ? 'IN PROGRESS'
                                        : 'DEVAM EDİYOR'
                                      : isWin
                                        ? m.end_reason === 'forfeit'
                                          ? lang === 'en'
                                            ? 'FORFEIT WIN'
                                            : 'HÜKMEN GALİBİYET'
                                          : lang === 'en'
                                            ? 'WIN'
                                            : 'KAZANDIN'
                                        : isDraw
                                          ? lang === 'en'
                                            ? 'DRAW'
                                            : 'BERABERE'
                                          : isLoss
                                            ? m.end_reason === 'forfeit'
                                              ? lang === 'en'
                                                ? 'FORFEIT LOSS'
                                                : 'HÜKMEN MAĞLUBİYET'
                                              : lang === 'en'
                                                ? 'LOSS'
                                                : 'KAYBETTİN'
                                            : lang === 'en'
                                              ? 'ABANDONED'
                                              : 'İPTAL'}
                                  </span>
                                </span>
                                <span className="truncate text-xs font-bold text-zinc-900 dark:text-zinc-100">
                                  vs {oppRowName}
                                </span>
                                <span className="rounded bg-zinc-200/80 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-600 dark:text-zinc-400">
                                  {modeBadge}
                                </span>
                                {myWasAfk && (
                                  <span className="rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                                    {lang === 'en' ? 'AFK: You' : 'AFK: Sen'}
                                  </span>
                                )}
                                {oppWasAfk && (
                                  <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                                    {lang === 'en' ? `AFK: ${oppRowName}` : `AFK: ${oppRowName}`}
                                  </span>
                                )}
                                {!myWasAfk && !oppWasAfk && forfeitLoserName && (
                                  <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                                    {lang === 'en'
                                      ? `Timeout: ${forfeitLoserName}`
                                      : `Zaman Aşımı: ${forfeitLoserName}`}
                                  </span>
                                )}
                              </div>

                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                                <span className="font-mono-num">
                                  {myRowFinished && myRowScore !== null
                                    ? formatNumber(myRowScore, lang)
                                    : lang === 'en'
                                      ? 'Playing…'
                                      : 'Oynanıyor…'}
                                  {' — '}
                                  {oppRowFinished && oppRowScore !== null
                                    ? formatNumber(oppRowScore, lang)
                                    : lang === 'en'
                                      ? 'Opponent playing…'
                                      : 'Rakip oynuyor…'}
                                </span>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  {formatRelativeTime(playedAtMs, lang)}
                                </span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <div className="text-right">
                                {isActive ? (
                                  <div className="rounded-lg border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono-num text-[11px] font-bold text-sky-700 dark:text-sky-300">
                                    {lang === 'en' ? 'ELO Pending' : 'ELO Bekleniyor'}
                                  </div>
                                ) : myRowDelta !== null ? (
                                  <div>
                                    <div
                                      className={`font-mono-num text-sm font-extrabold ${
                                        myRowDelta > 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : myRowDelta < 0
                                            ? 'text-rose-600 dark:text-rose-400'
                                            : 'text-amber-600 dark:text-amber-400'
                                      }`}
                                    >
                                      {myRowDelta > 0 ? `+${myRowDelta}` : myRowDelta} ELO
                                    </div>
                                    <div className="font-mono-num text-[10px] text-zinc-500">
                                      {myRowEloBefore} → {Math.max(100, myRowEloBefore + myRowDelta)}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="font-mono-num text-xs text-zinc-400">—</span>
                                )}
                              </div>
                              {isOpen ? (
                                <ChevronUp className="h-4 w-4 text-zinc-400" />
                              ) : (
                                <ChevronDown className="h-4 w-4 text-zinc-400" />
                              )}
                            </div>
                          </button>

                          {isOpen && (
                            <div className="border-t border-zinc-200/80 dark:border-zinc-800 bg-white/80 dark:bg-[#0d0d11] p-3.5 space-y-3 text-xs">
                              {isActive && (
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-800 dark:text-sky-200">
                                  <span>
                                    {myRowFinished && !oppRowFinished
                                      ? lang === 'en'
                                        ? 'You finished! Waiting for opponent to finish so final ELO can be calculated.'
                                        : 'Sen bitirdin! Rakip bitirdiğinde sonuç ve ELO otomatik hesaplanacak.'
                                      : lang === 'en'
                                        ? 'Match is still in progress.'
                                        : 'Maç hâlâ devam ediyor.'}
                                  </span>
                                  {myRowFinished && (
                                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                      {(() => {
                                        const oppLastSeen = Date.parse(
                                          (meIsP1 ? m.player2_last_seen_at : m.player1_last_seen_at) || m.created_at
                                        );
                                        const createdMs = Date.parse(m.created_at);
                                        const hardCapMs =
                                          (m.mode === 'sprint' ? FORFEIT_SPRINT_CAP_SEC : FORFEIT_LONG_CAP_SEC) * 1000;
                                        const nowMs = Date.now();
                                        const canClaimForfeitNow =
                                          !oppRowFinished &&
                                          ((Number.isFinite(oppLastSeen) && nowMs - oppLastSeen >= FORFEIT_DISCONNECT_SEC * 1000) ||
                                            (Number.isFinite(createdMs) && nowMs - createdMs >= hardCapMs));
                                        return canClaimForfeitNow ? (
                                          <button
                                            type="button"
                                            disabled={claimingHistoryId === m.id}
                                            onClick={() => void handleClaimHistoryForfeit(m.id)}
                                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white px-2.5 py-1 text-[11px] font-bold disabled:opacity-60"
                                          >
                                            {claimingHistoryId === m.id && (
                                              <Loader2 className="h-3 w-3 animate-spin" />
                                            )}
                                            <span>
                                              {lang === 'en' ? 'Claim Forfeit Win' : 'Hükmen Galibiyet Al'}
                                            </span>
                                          </button>
                                        ) : null;
                                      })()}
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setMatch(m);
                                          setRivalLiveScore(oppRowScore ?? 0);
                                          finishedAtMsRef.current = m.player1_id === user?.id
                                            ? Date.parse(m.player1_finished_at || m.created_at) || Date.now()
                                            : Date.parse(m.player2_finished_at || m.created_at) || Date.now();
                                          oppLastSeenMsRef.current = m.player1_id === user?.id
                                            ? Date.parse(m.player2_last_seen_at || m.created_at) || Date.now()
                                            : Date.parse(m.player1_last_seen_at || m.created_at) || Date.now();
                                          forfeitRequestedRef.current = false;
                                          setView('result');
                                        }}
                                        className="rounded-md bg-sky-600 hover:bg-sky-500 text-white px-2.5 py-1 text-[11px] font-bold shrink-0"
                                      >
                                        {lang === 'en' ? 'Track Live Result' : 'Canlı Sonucu Gör'}
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Both players summary */}
                              <div className="grid grid-cols-2 gap-2">
                                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-2.5">
                                  <div className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
                                    {lang === 'en' ? 'You' : 'Sen'}
                                  </div>
                                  <div className="mt-0.5 font-mono-num text-base font-extrabold">
                                    {myRowFinished && myRowScore !== null
                                      ? formatNumber(myRowScore, lang)
                                      : '…'}
                                  </div>
                                  <div className="mt-0.5 font-mono-num text-[10px] text-zinc-500">
                                    ELO: {myRowEloBefore}
                                    {myRowDelta !== null && (
                                      <span
                                        className={
                                          myRowDelta >= 0
                                            ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                                            : 'text-rose-600 dark:text-rose-400 font-bold'
                                        }
                                      >
                                        {' '}
                                        → {Math.max(100, myRowEloBefore + myRowDelta)} (
                                        {myRowDelta >= 0 ? `+${myRowDelta}` : myRowDelta})
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60 p-2.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspectedPlayer({
                                        userId: oppRowId,
                                        nickname: oppRowName,
                                      })
                                    }
                                    className="text-[10px] font-bold uppercase text-zinc-500 hover:underline truncate max-w-full block text-left"
                                  >
                                    {oppRowName}
                                  </button>
                                  <div className="mt-0.5 font-mono-num text-base font-extrabold">
                                    {oppRowFinished && oppRowScore !== null
                                      ? formatNumber(oppRowScore, lang)
                                      : lang === 'en'
                                        ? 'Playing…'
                                        : 'Oynuyor…'}
                                  </div>
                                  <div className="mt-0.5 font-mono-num text-[10px] text-zinc-500">
                                    ELO: {oppRowEloBefore}
                                    {oppRowDelta !== null && (
                                      <span
                                        className={
                                          oppRowDelta >= 0
                                            ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                                            : 'text-rose-600 dark:text-rose-400 font-bold'
                                        }
                                      >
                                        {' '}
                                        → {Math.max(100, oppRowEloBefore + oppRowDelta)} (
                                        {oppRowDelta >= 0 ? `+${oppRowDelta}` : oppRowDelta})
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Games played / Marathon stage breakdown */}
                              {Array.isArray(m.games_json) && m.games_json.length > 0 && (
                                <div className="space-y-1.5">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                                    {lang === 'en' ? 'Games Played' : 'Oynanan Oyunlar'}
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {m.games_json.map((gid, idx) => {
                                      const gMeta = getGameById(gid);
                                      const myStageSc = myRowStats?.stages?.[idx]?.score;
                                      const oppStageSc = oppRowStats?.stages?.[idx]?.score;
                                      return (
                                        <span
                                          key={`${gid}-${idx}`}
                                          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 px-2 py-1 text-[11px]"
                                        >
                                          <span
                                            className="h-2 w-2 rounded-full shrink-0"
                                            style={{ backgroundColor: gMeta.accent }}
                                          />
                                          <span className="font-semibold">
                                            {t.games[gid]?.title ?? gid}
                                          </span>
                                          {(myStageSc !== undefined || oppStageSc !== undefined) && (
                                            <span className="font-mono-num text-[10px] text-zinc-500">
                                              {myStageSc !== undefined ? formatNumber(myStageSc, lang) : '—'}
                                              {' / '}
                                              {oppStageSc !== undefined ? formatNumber(oppStageSc, lang) : '…'}
                                            </span>
                                          )}
                                        </span>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* SEARCHING QUEUE OVERLAY */}
        {view === 'searching' && (
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-white dark:bg-[#111113] p-6 text-center shadow-2xl animate-modal-in">
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-500">
                <Loader2 className="h-7 w-7 animate-spin" />
              </div>
              <h2 className="font-display text-xl font-bold">
                {lang === 'en' ? 'Searching for Opponent…' : 'Rakip Aranıyor…'}
              </h2>
              <p className="mt-1 text-xs font-semibold text-zinc-500">
                {getModeLabel(selectedMode)} · {formatNumber(getModeElo(eloProfile, selectedMode), lang)} ELO
              </p>

              <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-3 font-mono-num text-xs">
                <div>
                  <div className="text-[10px] uppercase text-zinc-500">
                    {lang === 'en' ? 'Elapsed' : 'Süre'}
                  </div>
                  <div className="font-bold text-sm mt-0.5">{searchSec}s</div>
                </div>
                <div className="border-l border-zinc-200 dark:border-zinc-800">
                  <div className="text-[10px] uppercase text-zinc-500">
                    {lang === 'en' ? 'ELO Range' : 'ELO Aralığı'}
                  </div>
                  <div className="font-bold text-sm mt-0.5 text-emerald-600 dark:text-emerald-400">
                    {searchWindow >= 9999 ? (lang === 'en' ? 'ALL' : 'TÜMÜ') : `±${searchWindow}`}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void cancelSearch()}
                className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
                <span>{lang === 'en' ? 'Cancel Search' : 'Aramayı İptal Et'}</span>
              </button>
            </div>
          </div>
        )}

        {/* UNIFIED FULL-SCREEN GAME CANVAS (local play + read-only isSpectating mode) */}
        {(view === 'playing' || view === 'spectating') && match && (() => {
          const isSpectating = view === 'spectating';
          const canClaimForfeit =
            oppSilentSec >= FORFEIT_DISCONNECT_SEC ||
            matchAgeSec >=
              (match.mode === 'sprint' ? FORFEIT_SPRINT_CAP_SEC : FORFEIT_LONG_CAP_SEC);

          return (
            <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-[#F4F4F5] dark:bg-[#0D0F14]">
              {!isSpectating && !stageStarted && !loadingEngine && (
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
                        ? `Tap to start · AFK forfeit in ${afkStartLeftSec}s`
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

              {isSpectating && oppSilentSec >= 10 && (
                <div className="absolute left-1/2 top-3 z-20 -translate-x-1/2 flex flex-col items-center gap-2 px-3">
                  <div className="rounded-full border border-amber-400/50 bg-zinc-950/85 px-3.5 py-1.5 text-xs font-bold text-amber-200 shadow-lg backdrop-blur-md whitespace-nowrap">
                    {lang === 'en'
                      ? `Opponent disconnected… (${Math.max(0, FORFEIT_DISCONNECT_SEC - oppSilentSec)}s)`
                      : `Rakip bağlantısı koptu… (${Math.max(0, FORFEIT_DISCONNECT_SEC - oppSilentSec)}sn)`}
                  </div>
                  {canClaimForfeit && (
                    <button
                      type="button"
                      disabled={claimingForfeit}
                      onClick={() => void handleClaimForfeit()}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 text-xs font-bold shadow-lg disabled:opacity-60 transition-colors"
                    >
                      {claimingForfeit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>{lang === 'en' ? 'Claim Forfeit Win' : 'Hükmen Galibiyet Al'}</span>
                    </button>
                  )}
                </div>
              )}

              <canvas
                key={
                  isSpectating
                    ? `ranked-spec-${spectateStreamMeta?.streamId ?? 'wait'}-${spectateResyncNonce}`
                    : `ranked-${match.id}-${stageIdx}-${currentGameId}`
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
                        if (viewRef.current === 'playing') {
                          if (instanceRef.current) {
                            if (!NATIVE_POINTER_GAMES.has(currentGameId)) {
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
                        if (viewRef.current === 'playing' && !stageStartedRef.current) {
                          if (NATIVE_POINTER_GAMES.has(currentGameId)) return;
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
            </div>
          );
        })()}

        {/* INTERMISSION BETWEEN MARATHON STAGES */}
        {view === 'intermission' && match && (
          <div className="flex min-h-full items-center justify-center p-4 bg-[#D8DCE2] dark:bg-[#0D0F14]">
            <div className="rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#111113] px-8 py-6 text-center text-zinc-900 dark:text-white shadow-2xl animate-modal-in">
              <div className="font-mono-num text-xs font-bold uppercase text-rose-600 dark:text-rose-400">
                {lang === 'en'
                  ? `NEXT STAGE ${stageIdx + 1}/${gamesList.length}`
                  : `SIRADAKİ AŞAMA ${stageIdx + 1}/${gamesList.length}`}
              </div>
              <div className="mt-2 font-display text-3xl font-bold">
                {t.games[currentGameId].title}
              </div>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{t.games[currentGameId].tagline}</p>
            </div>
          </div>
        )}

        {/* MATCH RESULT MODAL WITH ANIMATED ELO DELTA */}
        {view === 'result' && match && (
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="w-full max-w-md rounded-2xl border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#111113] p-6 text-center shadow-2xl animate-modal-in">
              {afkTimedOut && (
                <div className="mb-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                  {lang === 'en'
                    ? 'AFK protection triggered: you did not start within 15s (score recorded as 0).'
                    : 'AFK koruması devreye girdi: 15sn içinde başlamadığın için skorun 0 olarak işlendi.'}
                </div>
              )}
              {Boolean(
                (isP1
                  ? (match.player2_stats_json as { afk?: boolean } | null)?.afk
                  : (match.player1_stats_json as { afk?: boolean } | null)?.afk)
              ) && (
                <div className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                  {lang === 'en'
                    ? `${oppName} went AFK (start timeout · score 0).`
                    : `${oppName} AFK kaldı (zaman aşımı · skor 0).`}
                </div>
              )}

              {match.status === 'completed' ? (
                <>
                  <div
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-xs font-extrabold uppercase tracking-wider mb-3 border ${
                      match.winner_id === user?.id
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-300'
                        : match.winner_id === null
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300'
                          : 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-300'
                    }`}
                  >
                    <Flame className="h-3.5 w-3.5" />
                    <span>
                      {match.winner_id === user?.id
                        ? match.end_reason === 'forfeit'
                          ? lang === 'en'
                            ? 'FORFEIT WIN'
                            : 'HÜKMEN GALİBİYET'
                          : lang === 'en'
                            ? 'VICTORY'
                            : 'GALİBİYET'
                        : match.winner_id === null
                          ? lang === 'en'
                            ? 'DRAW'
                            : 'BERABERE'
                          : match.end_reason === 'forfeit'
                            ? lang === 'en'
                              ? 'FORFEIT LOSS'
                              : 'HÜKMEN MAĞLUBİYET'
                            : lang === 'en'
                              ? 'DEFEAT'
                              : 'MAĞLUBİYET'}
                    </span>
                  </div>

                  {/* Animated ELO Delta Pill */}
                  {myEloDelta !== null && (
                    <div className="my-2 flex flex-col items-center">
                      <div
                        className={`font-mono-num text-4xl font-black tracking-tight animate-modal-in ${
                          myEloDelta >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {myEloDelta >= 0 ? `+${myEloDelta}` : myEloDelta} ELO
                      </div>
                      <div className="mt-1 font-mono-num text-xs text-zinc-500">
                        {formatNumber(myEloBefore, lang)} →{' '}
                        <strong className="text-zinc-900 dark:text-zinc-100">
                          {formatNumber(Math.max(100, myEloBefore + myEloDelta), lang)} ELO
                        </strong>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="mb-3 space-y-2">
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/40 bg-sky-500/15 px-3 py-1 text-xs font-bold text-sky-700 dark:text-sky-300">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>
                      {submittingResult || spectateMatchDone
                        ? t.syncing
                        : oppSilentSec >= 10
                          ? lang === 'en'
                            ? `Opponent disconnected… (${Math.max(0, FORFEIT_DISCONNECT_SEC - oppSilentSec)}s)`
                            : `Rakip bağlantısı koptu… (${Math.max(0, FORFEIT_DISCONNECT_SEC - oppSilentSec)}sn)`
                          : lang === 'en'
                            ? 'Opponent is actively playing…'
                            : 'Rakip aktif olarak oynuyor…'}
                    </span>
                  </div>
                    <div className="text-[11px] text-zinc-500">
                      {lang === 'en'
                        ? 'You can leave now — this match stays as "In Progress" in Match History and updates your ELO once your opponent finishes.'
                        : 'Şimdi çıksan da maç geçmişinde "Devam Ediyor" olarak görünür; rakip bitirdiğinde ELO otomatik işlenir.'}
                    </div>
                  {!oppFinished && oppSilentSec < 10 && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setView('spectating');
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white px-4 text-xs font-bold shadow-sm transition-colors"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>{lang === 'en' ? 'Watch Opponent' : 'Rakibi İzle'}</span>
                      </button>
                    </div>
                  )}
                  {(oppSilentSec >= FORFEIT_DISCONNECT_SEC ||
                    matchAgeSec >= (match.mode === 'sprint' ? FORFEIT_SPRINT_CAP_SEC : FORFEIT_LONG_CAP_SEC)) && (
                    <div>
                      <button
                        type="button"
                        disabled={claimingForfeit}
                        onClick={() => void handleClaimForfeit()}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 text-xs font-bold disabled:opacity-60 transition-colors"
                      >
                        {claimingForfeit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span>
                          {lang === 'en' ? 'Claim Forfeit Win' : 'Hükmen Galibiyet Al'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Scores Comparison */}
              <div className="mt-4 grid grid-cols-2 gap-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 p-3.5">
                <div>
                  <div className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 truncate">
                    {myName}
                  </div>
                  <div className="font-mono-num text-2xl font-bold mt-1">
                    {formatNumber(myFinalScore, lang)}
                  </div>
                </div>
                <div className="border-l border-zinc-200 dark:border-zinc-800 pl-2">
                  <div className="text-[11px] font-semibold text-zinc-500 truncate">{oppName}</div>
                  <div className="font-mono-num text-2xl font-bold mt-1">
                    {oppFinished && oppFinalScore !== null
                      ? formatNumber(oppFinalScore, lang)
                      : formatNumber(rivalLiveScore, lang)}
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => void startSearch(match.mode)}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-sm font-bold"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>{lang === 'en' ? 'Find New Match' : 'Yeni Rakip Bul'}</span>
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setArenaTab('history');
                      setView('lobby');
                      void loadRankedHistory();
                    }}
                    className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
                  >
                    <History className="h-3.5 w-3.5" />
                    <span>{lang === 'en' ? 'Match History' : 'Maç Geçmişi'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setArenaTab('modes');
                      setView('lobby');
                    }}
                    className="min-h-[42px] rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
                  >
                    {lang === 'en' ? 'Modes / ELO' : 'Modlar / ELO'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <PlayerProfileModal target={inspectedPlayer} onClose={() => setInspectedPlayer(null)} />
    </div>
  );
}
