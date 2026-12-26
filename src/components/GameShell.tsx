import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Crown,
  Flame,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Share2,
  ShieldCheck,
  Sparkles,
  Swords,
  Trophy,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import type {
  GameDefinition,
  GameMode,
  GameOverSummary,
  MiniGameInstance,
  RecordScoreResult,
  RunTelemetry,
} from '../types/arcade';
import {
  getGuestPersonalBest,
  getTopScore,
  recordGuestScore,
} from '../utils/storage';
import {
  computeGameMasteryGp,
  getGamePerformanceGrade,
} from '../utils/scoringSystem';
import { GlobalRankBadge } from './GlobalRankBadge';
import { getGameOverCommentary } from '../utils/commentary';
import { arcadeAudio } from '../utils/audio';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { ThemeLangControls } from './ThemeLangControls';
import { formatNumber } from '../utils/format';
import { installScopedSeed } from '../utils/prng';
import {
  getTodayDailyChallenge,
  getTodayUtcDateKey,
  recordDailyChallengeRun,
} from '../utils/dailyChallenge';
import {
  getAchievementText,
  recordRunProgression,
  type AchievementDef,
} from '../utils/progression';
import type { ChallengeTarget } from '../utils/router';
import { ShareCardModal } from './ShareCardModal';
import { fetchGameRunStats, type GameRunStats } from '../services/playerStats';

interface GameShellProps {
  game: GameDefinition;
  initialMode?: GameMode;
  challenge?: ChallengeTarget | null;
  muted: boolean;
  onBackToHub: () => void;
  onOpenLeaderboard: () => void;
  onToggleMute: () => void;
  onGuestRunFinished?: () => void;
}

type SyncState = 'idle' | 'syncing' | 'online' | 'guest' | 'local' | 'practice';

interface GameOverState {
  summary: GameOverSummary;
  result: RecordScoreResult;
  commentary: string;
  syncState: SyncState;
  onlineRank: number | null;
  beatChallenge: boolean;
  newAchievements: AchievementDef[];
  runStats: GameRunStats | null;
}

export function GameShell({
  game,
  initialMode = 'normal',
  challenge = null,
  muted,
  onBackToHub,
  onOpenLeaderboard,
  onToggleMute,
  onGuestRunFinished,
}: GameShellProps) {
  const { t, lang } = useLanguage();
  const {
    user,
    username,
    userBestScores,
    globalRank,
    globalNextRival,
    recordSignedInRun,
    openAuthModal,
  } = useAuth();
  const isSignedIn = Boolean(user && username);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const restoreSeedRef = useRef<(() => void) | null>(null);
  const gameOverAtRef = useRef<number>(0);
  const actionsTimerRef = useRef<number | null>(null);
  const runIdRef = useRef<number>(0);
  const runStartedAtRef = useRef<number>(0);
  const runActionsCountRef = useRef<number>(0);
  const GAME_OVER_LOCK_MS = 700;

  const [mode, setMode] = useState<GameMode>(initialMode);
  const [loadingEngine, setLoadingEngine] = useState(true);
  const [paused, setPaused] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const modeRef = useRef<GameMode>(mode);
  modeRef.current = mode;

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const clearActionsTimer = useCallback(() => {
    if (actionsTimerRef.current !== null) {
      window.clearTimeout(actionsTimerRef.current);
      actionsTimerRef.current = null;
    }
  }, []);

  const readCurrentPB = useCallback((): number => {
    return isSignedIn ? userBestScores[game.id] ?? 0 : getGuestPersonalBest(game.id);
  }, [game.id, isSignedIn, userBestScores]);

  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [multiplier, setMultiplier] = useState(1);
  const [started, setStarted] = useState(false);
  const [actionsReady, setActionsReady] = useState(false);
  const [personalBest, setPersonalBest] = useState(() => readCurrentPB());
  const [gameOver, setGameOver] = useState<GameOverState | null>(null);

  const startedRef = useRef(false);
  startedRef.current = started;

  const gameOverRef = useRef<GameOverState | null>(null);
  gameOverRef.current = gameOver;

  const isSignedInRef = useRef(isSignedIn);
  isSignedInRef.current = isSignedIn;

  const userBestRef = useRef(userBestScores);
  userBestRef.current = userBestScores;

  const recordSignedInRunRef = useRef(recordSignedInRun);
  recordSignedInRunRef.current = recordSignedInRun;

  const onGuestRunFinishedRef = useRef(onGuestRunFinished);
  onGuestRunFinishedRef.current = onGuestRunFinished;

  const langRef = useRef(lang);
  langRef.current = lang;

  const challengeRef = useRef(challenge);
  challengeRef.current = challenge;

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode, game.id]);

  useEffect(() => {
    setPersonalBest(readCurrentPB());
  }, [readCurrentPB]);

  const applyDailySeedIfNeeded = useCallback((activeMode: GameMode) => {
    restoreSeedRef.current?.();
    restoreSeedRef.current = null;
    if (activeMode === 'daily') {
      const daily = getTodayDailyChallenge();
      restoreSeedRef.current = installScopedSeed(`${daily.seed}-${game.id}`);
    }
  }, [game.id]);

  const handleTogglePause = useCallback(() => {
    if (!startedRef.current || gameOverRef.current) return;
    const next = !pausedRef.current;
    setPaused(next);
    instanceRef.current?.setPaused?.(next);
  }, []);

  const handleStartGame = useCallback(() => {
    if (startedRef.current || gameOverRef.current || pausedRef.current) return;
    arcadeAudio.unlock();
    runStartedAtRef.current = performance.now();
    runActionsCountRef.current = 1;
    setStarted(true);
    instanceRef.current?.triggerAction();
  }, []);

  const isGameOverActionLocked = useCallback(() => {
    return performance.now() - gameOverAtRef.current < GAME_OVER_LOCK_MS;
  }, []);

  const handleRestart = useCallback(() => {
    if (gameOverRef.current && isGameOverActionLocked()) return;
    clearActionsTimer();
    setActionsReady(false);
    setPaused(false);
    instanceRef.current?.setPaused?.(false);
    runIdRef.current += 1;
    setGameOver(null);
    setScore(0);
    setCombo(0);
    setMultiplier(1);
    setStarted(true);
    runStartedAtRef.current = performance.now();
    runActionsCountRef.current = 1;
    setPersonalBest(
      isSignedInRef.current ? userBestRef.current[game.id] ?? 0 : getGuestPersonalBest(game.id)
    );
    applyDailySeedIfNeeded(modeRef.current);
    instanceRef.current?.restart();
    instanceRef.current?.triggerAction();
  }, [applyDailySeedIfNeeded, clearActionsTimer, game.id, isGameOverActionLocked]);

  // Mount lazy-loaded canvas game instance
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let cancelled = false;
    clearActionsTimer();
    setActionsReady(false);
    setPaused(false);
    setLoadingEngine(true);
    runIdRef.current += 1;
    setGameOver(null);
    setScore(0);
    setCombo(0);
    setMultiplier(1);
    setStarted(false);
    setPersonalBest(
      isSignedInRef.current ? userBestRef.current[game.id] ?? 0 : getGuestPersonalBest(game.id)
    );

    applyDailySeedIfNeeded(mode);

    let ro: ResizeObserver | null = null;
    let applySizeFn: (() => void) | null = null;

    game.loadFactory().then((factory) => {
      if (cancelled) return;
      setLoadingEngine(false);

      const instance = factory(canvas, {
        onStarted: () => {
          setStarted(true);
          if (runStartedAtRef.current === 0) {
            runStartedAtRef.current = performance.now();
          }
        },
        onScoreChange: (newScore, newCombo, newMult) => {
          setScore(newScore);
          setCombo(newCombo);
          setMultiplier(newMult);
        },
        onGameOver: (summary) => {
          const currentRunId = ++runIdRef.current;
          const activeMode = modeRef.current;
          const signedInNow = isSignedInRef.current;
          const durationMs =
            runStartedAtRef.current > 0
              ? Math.max(250, Math.round(performance.now() - runStartedAtRef.current))
              : 1000;
          const telemetry: RunTelemetry = {
            durationMs,
            actionsCount: Math.max(1, runActionsCountRef.current),
            mode: activeMode,
            dailyDate: activeMode === 'daily' ? getTodayUtcDateKey() : undefined,
          };

          const beatChallenge = Boolean(
            challengeRef.current &&
              challengeRef.current.gameId === game.id &&
              summary.score > challengeRef.current.targetScore
          );

          // Practice mode: never writes to leaderboard or guest PB
          if (activeMode === 'practice') {
            gameOverAtRef.current = performance.now();
            setActionsReady(false);
            clearActionsTimer();
            actionsTimerRef.current = window.setTimeout(() => {
              actionsTimerRef.current = null;
              setActionsReady(true);
            }, GAME_OVER_LOCK_MS);
            const previousPB = signedInNow
              ? userBestRef.current[game.id] ?? 0
              : getGuestPersonalBest(game.id);
            setGameOver({
              summary,
              result: {
                rank: null,
                isNewPB: false,
                beatRank1: false,
                previousPB,
                topScore: getTopScore(game.id)?.score ?? 0,
                entries: [],
              },
              commentary:
                langRef.current === 'en'
                  ? 'Warm-up complete! Switch to Ranked when ready.'
                  : 'Isınma tamam! Hazır olduğunda Sıralamalı moda geç.',
              syncState: 'practice',
              onlineRank: null,
              beatChallenge: false,
              newAchievements: [],
              runStats: null,
            });
            return;
          }

          if (activeMode === 'daily' && summary.score > 0) {
            recordDailyChallengeRun(game.id, summary.score);
          }

          const { newlyUnlocked } = recordRunProgression({
            gameId: game.id,
            score: summary.score,
            maxCombo: summary.maxCombo,
            mode: activeMode,
            beatChallenge,
          });

          const previousPB = signedInNow
            ? userBestRef.current[game.id] ?? 0
            : getGuestPersonalBest(game.id);
          const topScoreLocal = getTopScore(game.id)?.score ?? 0;

          const baseRes: RecordScoreResult = signedInNow
            ? {
                rank: null,
                isNewPB: summary.score > previousPB,
                beatRank1: false,
                previousPB,
                topScore: Math.max(topScoreLocal, summary.score),
                entries: [],
              }
            : {
                ...recordGuestScore(game.id, summary.score, summary.maxCombo),
                beatRank1: false,
              };

          const isPendingOnlineSync = signedInNow && summary.score > 0;
          const playedRecordSound =
            !isPendingOnlineSync && ((baseRes.isNewPB && summary.score > 100) || beatChallenge);
          if (playedRecordSound) {
            arcadeAudio.playNewRecord();
          }
          setPersonalBest(Math.max(baseRes.previousPB, summary.score));
          gameOverAtRef.current = performance.now();
          setActionsReady(false);
          clearActionsTimer();
          actionsTimerRef.current = window.setTimeout(() => {
            actionsTimerRef.current = null;
            setActionsReady(true);
          }, GAME_OVER_LOCK_MS);

          if (isPendingOnlineSync) {
            setGameOver({
              summary,
              result: baseRes,
              commentary: '',
              syncState: 'syncing',
              onlineRank: null,
              beatChallenge,
              newAchievements: newlyUnlocked,
              runStats: null,
            });

            fetchGameRunStats(game.id, summary.score).then((stats) => {
              if (runIdRef.current !== currentRunId) return;
              setGameOver((prev) => (prev ? { ...prev, runStats: stats } : prev));
            });

            recordSignedInRunRef
              .current(game.id, summary.score, summary.maxCombo, telemetry)
              .then((onlineRes) => {
                if (runIdRef.current !== currentRunId) return;
                const confirmedRank = onlineRes.synced ? onlineRes.onlineRank : null;
                const confirmedRank1 =
                  onlineRes.synced &&
                  confirmedRank === 1 &&
                  (baseRes.isNewPB || baseRes.previousPB === 0) &&
                  summary.score > 0;
                const nextTopScore = onlineRes.onlineTopScore ?? baseRes.topScore;
                const syncedCommentary = getGameOverCommentary({
                  score: summary.score,
                  maxCombo: summary.maxCombo,
                  previousPB: baseRes.previousPB,
                  topScore: nextTopScore,
                  isNewPB: baseRes.isNewPB,
                  beatRank1: confirmedRank1,
                  lang: langRef.current,
                });
                if (confirmedRank1 || (baseRes.isNewPB && summary.score > 100) || beatChallenge) {
                  arcadeAudio.playNewRecord();
                }
                setGameOver((prev) => {
                  if (!prev) return prev;
                  return {
                    ...prev,
                    syncState: onlineRes.synced ? 'online' : 'local',
                    onlineRank: confirmedRank,
                    commentary: syncedCommentary,
                    result: {
                      ...prev.result,
                      rank: onlineRes.synced ? confirmedRank : prev.result.rank,
                      beatRank1: confirmedRank1,
                      topScore: nextTopScore,
                    },
                  };
                });
              });
          } else {
            const initialCommentary = getGameOverCommentary({
              score: summary.score,
              maxCombo: summary.maxCombo,
              previousPB: baseRes.previousPB,
              topScore: baseRes.topScore,
              isNewPB: baseRes.isNewPB,
              beatRank1: false,
              lang: langRef.current,
            });
            setGameOver({
              summary,
              result: baseRes,
              commentary: initialCommentary,
              syncState: signedInNow ? 'local' : 'guest',
              onlineRank: null,
              beatChallenge,
              newAchievements: newlyUnlocked,
              runStats: null,
            });
            if (summary.score > 0) {
              fetchGameRunStats(game.id, summary.score).then((stats) => {
                if (runIdRef.current !== currentRunId) return;
                setGameOver((prev) => (prev ? { ...prev, runStats: stats } : prev));
              });
            }
            if (!signedInNow) {
              onGuestRunFinishedRef.current?.();
            }
          }
        },
      });

      instanceRef.current = instance;

      applySizeFn = () => {
        const rect = container.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          instance.resize(rect.width, rect.height);
        }
      };
      applySizeFn();

      ro = new ResizeObserver(applySizeFn);
      ro.observe(container);
      window.addEventListener('orientationchange', applySizeFn);
      window.visualViewport?.addEventListener('resize', applySizeFn);
    });

    return () => {
      cancelled = true;
      runIdRef.current += 1;
      clearActionsTimer();
      ro?.disconnect();
      if (applySizeFn) {
        window.removeEventListener('orientationchange', applySizeFn);
        window.visualViewport?.removeEventListener('resize', applySizeFn);
      }
      instanceRef.current?.destroy();
      instanceRef.current = null;
      restoreSeedRef.current?.();
      restoreSeedRef.current = null;
    };
  }, [applyDailySeedIfNeeded, clearActionsTimer, game, mode]);

  // Keyboard bindings: Space / Enter / ArrowUp, Escape, P (Pause), R (Restart), M (Mute)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.code === 'Escape') {
        e.preventDefault();
        if (pausedRef.current) {
          handleTogglePause();
        } else {
          onBackToHub();
        }
        return;
      }
      if (e.code === 'KeyP' && !e.repeat) {
        e.preventDefault();
        handleTogglePause();
        return;
      }
      if (e.code === 'KeyR' && !e.repeat && (startedRef.current || gameOverRef.current)) {
        e.preventDefault();
        if (gameOverRef.current && isGameOverActionLocked()) return;
        handleRestart();
        return;
      }
      if (e.code === 'KeyM' && !e.repeat) {
        e.preventDefault();
        onToggleMute();
        return;
      }
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'Enter') {
        if (game.id === 'reverse-reflex' && startedRef.current && !gameOverRef.current && e.code === 'ArrowUp') {
          return;
        }
        if (e.repeat) return;
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        if (pausedRef.current) {
          handleTogglePause();
          return;
        }
        if (gameOverRef.current) {
          if (!isGameOverActionLocked()) {
            handleRestart();
          }
        } else if (!startedRef.current) {
          handleStartGame();
        } else {
          runActionsCountRef.current += 1;
          instanceRef.current?.triggerAction();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleRestart,
    handleStartGame,
    handleTogglePause,
    isGameOverActionLocked,
    onBackToHub,
    onToggleMute,
  ]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    if (gameOverRef.current || pausedRef.current) return;
    if (!startedRef.current) {
      handleStartGame();
      return;
    }
    runActionsCountRef.current += 1;
    instanceRef.current?.triggerAction();
  };

  const surpassedPB = score > 0 && score > personalBest && !gameOver && mode !== 'practice';
  const pbGap =
    !surpassedPB && personalBest > 0 && score > 0 && personalBest - score <= 400
      ? personalBest - score
      : null;

  const currentRankTitle = globalRank ? `#${globalRank}` : lang === 'en' ? 'Unranked' : 'Sırasız';

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#F4F4F5] dark:bg-[#0D0F14] text-zinc-900 dark:text-zinc-50 overflow-hidden select-none transition-colors duration-200">
      {/* Unified Seamless Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-200/80 dark:border-white/[0.07] bg-[#F4F4F5]/90 dark:bg-[#0D0F14]/90 backdrop-blur-md px-2.5 sm:px-4 pt-[max(0.375rem,env(safe-area-inset-top))] pb-1.5 pl-[max(0.625rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] min-h-[58px] z-20">
        {/* Left: Back to Hub + Mode Pill */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onBackToHub}
            className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 px-2 sm:px-3 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition-colors"
            aria-label={t.backToHub}
            title={t.backToHub}
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden md:inline">{t.backToHub}</span>
          </button>

          {mode === 'daily' ? (
            <span className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-700 dark:text-amber-300">
              <Calendar className="h-3.5 w-3.5" />
              <span>{t.dailyChallengeTitle}</span>
            </span>
          ) : !started && !gameOver ? (
            <button
              type="button"
              onClick={() => setMode((m) => (m === 'practice' ? 'normal' : 'practice'))}
              className={`hidden sm:inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                mode === 'practice'
                  ? 'border-sky-400/50 bg-sky-500/15 text-sky-700 dark:text-sky-300'
                  : 'border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
              title={t.practiceMode}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>{mode === 'practice' ? t.practiceMode : t.rankedMode}</span>
            </button>
          ) : null}
        </div>

        {/* Center: Score + Combo + PB */}
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          <div className="flex flex-col items-center leading-none">
            <span className="text-[9px] font-medium uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
              {mode === 'practice' ? t.practiceBadge : t.score}
            </span>
            <span className="font-mono-num text-xl sm:text-2xl font-bold text-zinc-900 dark:text-zinc-50">
              {formatNumber(score, lang)}
            </span>
            <span
              className={`sm:hidden font-mono-num text-[10px] font-semibold mt-0.5 ${
                surpassedPB ? 'text-amber-600 dark:text-amber-400' : 'text-zinc-400'
              }`}
            >
              {surpassedPB
                ? t.newRecordShort
                : t.bestShort(formatNumber(personalBest || 0, lang))}
            </span>
          </div>

          {multiplier >= 2 && (
            <div
              className={`flex items-center gap-1 rounded-full px-2 py-0.5 font-mono-num text-xs font-bold border shrink-0 ${
                combo >= 5
                  ? 'animate-fever bg-amber-50 border-amber-300 text-amber-700 dark:bg-amber-500/15 dark:border-amber-400/50 dark:text-amber-300'
                  : 'bg-zinc-100 border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-100'
              }`}
            >
              <Flame className="w-3 h-3" />
              <span>x{multiplier}</span>
            </div>
          )}

          <div className="hidden sm:flex flex-col items-center leading-none pl-3 border-l border-zinc-200 dark:border-zinc-800">
            <span className="text-[9px] font-medium uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
              {surpassedPB
                ? t.newRecordShort
                : pbGap !== null
                  ? `-${formatNumber(pbGap, lang)}`
                  : t.best}
            </span>
            <span
              className={`font-mono-num text-sm font-semibold ${
                surpassedPB
                  ? 'text-amber-600 dark:text-amber-400'
                  : pbGap !== null
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-zinc-700 dark:text-zinc-300'
              }`}
            >
              {formatNumber(surpassedPB ? score : personalBest, lang)}
            </span>
          </div>
        </div>

        {/* Right: Pause | Lang/Theme | Leaderboard | Mute */}
        <div className="flex items-center gap-1 shrink-0">
          {started && !gameOver && (
            <button
              type="button"
              onClick={handleTogglePause}
              className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-200 transition-colors"
              title={`${t.pause} (P)`}
              aria-label={t.pause}
            >
              {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            </button>
          )}
          <div className="hidden md:flex">
            <ThemeLangControls compact />
          </div>
          <button
            type="button"
            onClick={onOpenLeaderboard}
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-amber-600 dark:text-amber-400 transition-colors"
            title={t.leaderboard}
            aria-label={t.leaderboard}
          >
            <Trophy className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 transition-colors"
            title={muted ? t.unmute : t.mute}
            aria-label={muted ? t.unmute : t.mute}
          >
            {muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Live Ghost Race Pace Bar (PB / Challenge Target) */}
      {started && !gameOver && (challenge?.targetScore || personalBest > 0) && (
        <div className="relative h-1.5 w-full bg-zinc-200 dark:bg-zinc-900 shrink-0 overflow-hidden">
          {(() => {
            const ghostTarget = challenge?.targetScore || personalBest;
            const pct = Math.min(100, Math.round((score / Math.max(1, ghostTarget)) * 100));
            const ahead = score > ghostTarget;
            return (
              <div
                className={`h-full transition-all duration-200 ${
                  ahead ? 'bg-emerald-500' : combo >= 5 ? 'bg-amber-500' : 'bg-indigo-500'
                }`}
                style={{ width: `${pct}%` }}
              />
            );
          })()}
        </div>
      )}

      {/* Friend Challenge Banner */}
      {challenge && challenge.gameId === game.id && (
        <div
          className={`flex items-center justify-center gap-2 border-b px-3 py-1.5 text-xs font-semibold ${
            score > challenge.targetScore
              ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'border-amber-400/40 bg-amber-500/15 text-amber-800 dark:text-amber-300'
          }`}
        >
          <Swords className="h-3.5 w-3.5 shrink-0" />
          <span>
            {score > challenge.targetScore
              ? t.challengeBeaten(challenge.challengerName)
              : t.challengeBanner(
                  challenge.challengerName,
                  formatNumber(challenge.targetScore, lang)
                )}
          </span>
        </div>
      )}

      {/* Playfield */}
      <div className="relative flex-1 w-full overflow-hidden">
        <div
          ref={containerRef}
          className="relative h-full w-full overflow-hidden bg-[#F4F4F5] dark:bg-[#0D0F14]"
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onClick={() => {
              if (!gameOverRef.current && !startedRef.current && !pausedRef.current) {
                handleStartGame();
              }
            }}
            className="block w-full h-full touch-canvas cursor-pointer"
          />

          {loadingEngine && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/20">
              <Loader2 className="h-6 w-6 animate-spin text-zinc-500 dark:text-zinc-300" />
            </div>
          )}

          {/* Start Hint (repositioned higher for razor-gap so it never overlaps the gate bar) */}
          {!loadingEngine && !gameOver && !started && (
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 z-20 flex items-center justify-center px-4 text-center ${
                game.id === 'bottle-streak'
                  ? 'top-[18%] sm:top-[20%]'
                  : game.id === 'razor-gap'
                    ? 'top-[11%] sm:top-[13%]'
                    : game.id === 'perfect-stack'
                      ? 'inset-y-0'
                      : 'top-[9%] sm:top-[10%]'
              }`}
            >
              <span className="animate-start-hint font-display text-2xl sm:text-4xl md:text-5xl font-bold tracking-tight text-zinc-900/28 dark:text-white/28 select-none">
                {game.id === 'power-leap' ? (
                  <span>
                    {lang === 'en' ? 'HOLD & RELEASE TO JUMP' : 'BASILI TUT VE BIRAK'}
                  </span>
                ) : (
                  <>
                    <span className="hidden sm:inline">{t.startClickPrompt}</span>
                    <span className="sm:hidden">{t.startTapPrompt}</span>
                  </>
                )}
              </span>
            </div>
          )}

          {/* Pause Overlay */}
          {paused && !gameOver && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-4">
              <div className="w-full max-w-xs rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111113] p-5 text-center shadow-2xl animate-modal-in">
                <h3 className="font-display text-xl font-bold">{t.pausedTitle}</h3>
                <p className="mt-1 text-xs text-zinc-500">
                  {t.games[game.id].title} · {formatNumber(score, lang)}
                </p>
                <div className="mt-4 space-y-2">
                  <button
                    type="button"
                    onClick={handleTogglePause}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-sm font-semibold"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>{t.resume}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRestart}
                    className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t.restart} (R)</span>
                  </button>
                  <button
                    type="button"
                    onClick={onBackToHub}
                    className="min-h-[40px] w-full rounded-lg text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                  >
                    {t.backToHub}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Game Over Overlay */}
          {gameOver &&
            (() => {
              const isSyncing = gameOver.syncState === 'syncing';
              const displayRank = gameOver.onlineRank ?? gameOver.result.rank;
              const isConfirmedRank1 =
                gameOver.syncState === 'online' &&
                displayRank === 1 &&
                (gameOver.result.isNewPB || gameOver.result.previousPB === 0) &&
                gameOver.summary.score > 0;
              return (
                <div className="absolute inset-0 z-30 flex items-center justify-center overflow-y-auto bg-black/60 backdrop-blur-[2px] p-3 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                  <div className="my-auto w-full max-w-sm rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800 p-5 sm:p-6 text-center shadow-xl animate-modal-in">
                    {/* Status Badge */}
                    {isSyncing ? (
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 border border-zinc-200 text-zinc-600 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300 px-3 py-1 text-[11px] font-semibold mb-3">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{t.syncing}</span>
                      </div>
                    ) : gameOver.beatChallenge && challenge ? (
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-500/30 dark:text-emerald-300 px-3 py-1 text-[11px] font-semibold mb-3">
                        <Swords className="w-3.5 h-3.5" />
                        <span>{t.challengeBeaten(challenge.challengerName)}</span>
                      </div>
                    ) : isConfirmedRank1 ? (
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 dark:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-300 px-3 py-1 text-[11px] font-semibold mb-3">
                        <Crown className="w-3.5 h-3.5" />
                        <span>{t.newRank1Badge}</span>
                      </div>
                    ) : gameOver.result.isNewPB && gameOver.summary.score > 0 ? (
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-500/30 dark:text-emerald-300 px-3 py-1 text-[11px] font-semibold mb-3">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{t.newRecordFull}</span>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 border border-zinc-200 text-zinc-700 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300 px-3 py-1 text-[11px] font-semibold mb-3">
                        <span>{gameOver.summary.reason || t.gameOver}</span>
                      </div>
                    )}

                    {/* Final Score */}
                    <div className="font-mono-num text-5xl font-bold text-zinc-900 dark:text-zinc-50 tracking-tight">
                      {formatNumber(gameOver.summary.score, lang)}
                    </div>

                    {gameOver.summary.extraStat && (
                      <div className="mt-1 font-mono-num text-xs font-semibold text-zinc-500">
                        {gameOver.summary.extraStat}
                      </div>
                    )}

                    {isSyncing ? (
                      <p className="mt-3 text-xs text-zinc-400 dark:text-zinc-500 min-h-[20px]">…</p>
                    ) : (
                      <p className="mt-3 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                        “{gameOver.commentary}”
                      </p>
                    )}

                    {/* Newly Unlocked Achievements */}
                    {gameOver.newAchievements.length > 0 && (
                      <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                        {gameOver.newAchievements.map((ach) => (
                          <span
                            key={ach.id}
                            className="inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
                          >
                            <span>{ach.icon}</span>
                            <span>{getAchievementText(ach, lang).title}</span>
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Stats Grid */}
                    <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 p-3">
                      <div>
                        <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                          {t.best}
                        </div>
                        <div className="font-mono-num text-sm font-bold text-zinc-900 dark:text-zinc-100 mt-0.5">
                          {formatNumber(
                            Math.max(gameOver.result.previousPB, gameOver.summary.score),
                            lang
                          )}
                        </div>
                      </div>
                      <div className="border-x border-zinc-200 dark:border-zinc-800">
                        <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                          {t.combo}
                        </div>
                        <div className="font-mono-num text-sm font-bold text-zinc-900 dark:text-zinc-100 mt-0.5">
                          {gameOver.summary.maxCombo}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                          {t.rank}
                        </div>
                        <div className="font-mono-num text-sm font-bold text-zinc-900 dark:text-zinc-100 mt-0.5">
                          {isSyncing ? '…' : displayRank ? `#${displayRank}` : '—'}
                        </div>
                      </div>
                    </div>

                    {/* Performance Grade + Mastery GP Gain + Global Rank Impact */}
                    {gameOver.summary.score > 0 && gameOver.syncState !== 'practice' && (() => {
                      const gradeInfo = getGamePerformanceGrade(game.id, gameOver.summary.score);
                      const prevGp = computeGameMasteryGp(game.id, gameOver.result.previousPB);
                      const gpDelta = Math.max(0, gradeInfo.gp - prevGp);
                      return (
                        <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono-num text-[11px] font-extrabold ${gradeInfo.badgeClass}`}
                          >
                            <span>{gradeInfo.grade}</span>
                            <span>·</span>
                            <span>{gradeInfo.gp}/1000 GP</span>
                          </span>
                          {gpDelta > 0 && (
                            <span className="inline-flex items-center rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 font-mono-num text-[11px] font-extrabold text-emerald-700 dark:text-emerald-300">
                              +{gpDelta} GP
                            </span>
                          )}
                          {isSignedIn && globalRank && (
                            <GlobalRankBadge rank={globalRank} size="xs" />
                          )}
                          {isSignedIn && globalNextRival && (
                            <span className="w-full text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                              {lang === 'en'
                                ? `#${globalNextRival.rank} ${globalNextRival.nickname} is +${formatNumber(globalNextRival.gap, lang)} GP ahead`
                                : `#${globalNextRival.rank} ${globalNextRival.nickname}'i geçmek için +${formatNumber(globalNextRival.gap, lang)} GP`}
                            </span>
                          )}
                        </div>
                      );
                    })()}

                    {/* Global Average & Percentile Comparative Line */}
                    {gameOver.runStats && gameOver.runStats.avgScore > 0 && gameOver.syncState !== 'practice' && (
                      <div className="mt-2.5 flex items-center justify-center">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-3 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300">
                          {lang === 'en'
                            ? `Better than ${gameOver.runStats.percentile}% of players · Avg: ${formatNumber(gameOver.runStats.avgScore, lang)}`
                            : `Oyuncuların %${gameOver.runStats.percentile}'inden daha iyisin · Ortalama: ${formatNumber(gameOver.runStats.avgScore, lang)}`}
                        </span>
                      </div>
                    )}

                    {/* Sync status */}
                    {gameOver.summary.score > 0 &&
                      (gameOver.syncState === 'local' || gameOver.syncState === 'guest') && (
                        <div className="mt-2.5 flex items-center justify-center">
                          {gameOver.syncState === 'local' && (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-zinc-500">
                              <WifiOff className="w-3 h-3" />
                              {t.savedOffline}
                            </span>
                          )}
                          {gameOver.syncState === 'guest' && (
                            <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                              <span>{t.guestSavedLocal}</span>
                              <button
                                type="button"
                                onClick={() => {
                                  if (isGameOverActionLocked()) return;
                                  openAuthModal('signup');
                                }}
                                className={`font-semibold text-amber-600 dark:text-amber-400 underline underline-offset-2 hover:opacity-80 ${
                                  actionsReady ? '' : 'pointer-events-none'
                                }`}
                              >
                                {t.guestSignInToRank}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                    {/* Action Buttons */}
                    <div className={actionsReady ? '' : 'pointer-events-none'}>
                      <div className="mt-4 flex gap-2">
                        <button
                          type="button"
                          onClick={handleRestart}
                          aria-disabled={!actionsReady}
                          className={`flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-sm font-semibold transition-all active:scale-[0.99] ${
                            actionsReady ? 'opacity-100' : 'opacity-75'
                          }`}
                        >
                          <RotateCcw className="w-4 h-4" />
                          <span>{t.playAgain}</span>
                        </button>
                        {gameOver.summary.score > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              if (isGameOverActionLocked()) return;
                              setShareOpen(true);
                            }}
                            className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 px-3.5 text-xs font-semibold text-zinc-800 dark:text-zinc-100 transition-colors"
                            title={t.challengeFriendBtn}
                          >
                            <Share2 className="w-4 h-4" />
                            <span>{t.challengeFriendBtn}</span>
                          </button>
                        )}
                      </div>

                      <div className="mt-2 flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            if (isGameOverActionLocked()) return;
                            onOpenLeaderboard();
                          }}
                          className="min-h-[42px] px-3 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors flex items-center gap-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/80"
                        >
                          <Trophy className="w-3.5 h-3.5" />
                          <span>{t.leaderboard}</span>
                        </button>
                        <span className="text-zinc-300 dark:text-zinc-700">·</span>
                        <button
                          type="button"
                          onClick={() => {
                            if (isGameOverActionLocked()) return;
                            onBackToHub();
                          }}
                          className="min-h-[42px] px-3 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/80"
                        >
                          {t.backToHub}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
        </div>
      </div>

      {gameOver && (
        <ShareCardModal
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          gameId={game.id}
          gameTitle={t.games[game.id].title}
          accent={game.accent}
          score={gameOver.summary.score}
          maxCombo={gameOver.summary.maxCombo}
          rankTitle={currentRankTitle}
          playerName={username || t.guestBadge}
          extraStat={gameOver.summary.extraStat}
          modeLabel={mode === 'daily' ? t.dailyChallengeTitle : undefined}
        />
      )}
    </div>
  );
}
