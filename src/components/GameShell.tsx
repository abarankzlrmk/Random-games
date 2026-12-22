import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  Flame,
  Loader2,
  RotateCcw,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  GameDefinition,
  GameOverSummary,
  MiniGameInstance,
  RecordScoreResult,
} from '../types/arcade';
import { getGuestBestScores, getGuestPersonalBest, getTopScore, recordGuestScore } from '../utils/storage';
import { getRankInfo } from '../utils/ranks';
import { GAMES } from '../games/gamesRegistry';
import { getGameOverCommentary } from '../utils/commentary';
import { arcadeAudio } from '../utils/audio';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { ThemeLangControls } from './ThemeLangControls';

interface GameShellProps {
  game: GameDefinition;
  muted: boolean;
  onBackToHub: () => void;
  onOpenLeaderboard: () => void;
  onToggleMute: () => void;
  onGuestRunFinished?: () => void;
}

type SyncState = 'idle' | 'syncing' | 'online' | 'guest' | 'local';

interface GameOverState {
  summary: GameOverSummary;
  result: RecordScoreResult;
  commentary: string;
  syncState: SyncState;
  onlineRank: number | null;
}

export function GameShell({
  game,
  muted,
  onBackToHub,
  onOpenLeaderboard,
  onToggleMute,
  onGuestRunFinished,
}: GameShellProps) {
  const { t, lang } = useLanguage();
  const { user, username, userBestScores, recordSignedInRun, openAuthModal } = useAuth();
  const isSignedIn = Boolean(user && username);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const gameOverAtRef = useRef<number>(0);
  const actionsTimerRef = useRef<number | null>(null);
  const runIdRef = useRef<number>(0);
  const GAME_OVER_LOCK_MS = 700;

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

  useEffect(() => {
    setPersonalBest(readCurrentPB());
  }, [readCurrentPB]);

  const handleStartGame = useCallback(() => {
    if (startedRef.current || gameOverRef.current) return;
    arcadeAudio.unlock();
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
    runIdRef.current += 1;
    setGameOver(null);
    setScore(0);
    setCombo(0);
    setMultiplier(1);
    setStarted(true);
    setPersonalBest(
      isSignedInRef.current ? userBestRef.current[game.id] ?? 0 : getGuestPersonalBest(game.id)
    );
    instanceRef.current?.restart();
    // Skip start overlay on instant restart so Play Again launches immediately
    instanceRef.current?.triggerAction();
  }, [clearActionsTimer, game.id, isGameOverActionLocked]);

  // Mount canvas game instance
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    clearActionsTimer();
    setActionsReady(false);
    runIdRef.current += 1;
    setGameOver(null);
    setScore(0);
    setCombo(0);
    setMultiplier(1);
    setStarted(false);
    setPersonalBest(
      isSignedInRef.current ? userBestRef.current[game.id] ?? 0 : getGuestPersonalBest(game.id)
    );

    const instance = game.factory(canvas, {
      onStarted: () => {
        setStarted(true);
      },
      onScoreChange: (newScore, newCombo, newMult) => {
        setScore(newScore);
        setCombo(newCombo);
        setMultiplier(newMult);
      },
      onGameOver: (summary) => {
        const currentRunId = ++runIdRef.current;
        const signedInNow = isSignedInRef.current;
        const previousPB = signedInNow
          ? userBestRef.current[game.id] ?? 0
          : getGuestPersonalBest(game.id);
        const topScoreLocal = getTopScore(game.id)?.score ?? 0;

        const baseRes: RecordScoreResult = signedInNow
          ? {
              rank: null,
              isNewPB: summary.score > previousPB,
              beatRank1: false, // Only confirmed after live leaderboard sync returns rank === 1
              previousPB,
              topScore: Math.max(topScoreLocal, summary.score),
              entries: [],
            }
          : {
              ...recordGuestScore(game.id, summary.score, summary.maxCombo),
              beatRank1: false, // Guests are not ranked on the live leaderboard
            };

        const isPendingOnlineSync = signedInNow && summary.score > 0;
        const playedRecordSound = !isPendingOnlineSync && baseRes.isNewPB && summary.score > 100;
        if (playedRecordSound) {
          arcadeAudio.playNewRecord();
        }
        setPersonalBest(Math.max(baseRes.previousPB, summary.score));
        // Hard 700ms lock prevents the losing tap's trailing pointerup/click from triggering Play Again
        gameOverAtRef.current = performance.now();
        setActionsReady(false);
        clearActionsTimer();
        actionsTimerRef.current = window.setTimeout(() => {
          actionsTimerRef.current = null;
          setActionsReady(true);
        }, GAME_OVER_LOCK_MS);

        if (isPendingOnlineSync) {
          // Hold final celebration badge & message until live rank resolves from Supabase
          setGameOver({
            summary,
            result: baseRes,
            commentary: '',
            syncState: 'syncing',
            onlineRank: null,
          });

          recordSignedInRunRef.current(game.id, summary.score, summary.maxCombo).then((onlineRes) => {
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
            if (confirmedRank1 || (baseRes.isNewPB && summary.score > 100)) {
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
          });
          if (!signedInNow) {
            onGuestRunFinishedRef.current?.();
          }
        }
      },
    });

    instanceRef.current = instance;

    const applySize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        instance.resize(rect.width, rect.height);
      }
    };
    applySize();

    const ro = new ResizeObserver(applySize);
    ro.observe(container);
    window.addEventListener('orientationchange', applySize);
    window.visualViewport?.addEventListener('resize', applySize);

    return () => {
      runIdRef.current += 1;
      clearActionsTimer();
      ro.disconnect();
      window.removeEventListener('orientationchange', applySize);
      window.visualViewport?.removeEventListener('resize', applySize);
      instance.destroy();
      instanceRef.current = null;
    };
  }, [clearActionsTimer, game]);

  // Keyboard bindings: Space / Enter for action or instant restart, Escape for Hub
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onBackToHub();
        return;
      }
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'Enter') {
        if (e.repeat) return;
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        if (gameOverRef.current) {
          if (!isGameOverActionLocked()) {
            handleRestart();
          }
        } else if (!startedRef.current) {
          handleStartGame();
        } else {
          instanceRef.current?.triggerAction();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRestart, handleStartGame, isGameOverActionLocked, onBackToHub]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    if (gameOverRef.current) return;
    if (!startedRef.current) {
      handleStartGame();
      return;
    }
    instanceRef.current?.triggerAction();
  };

  const surpassedPB = score > 0 && score > personalBest && !gameOver;

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#F4F4F5] dark:bg-[#0D0F14] text-zinc-900 dark:text-zinc-50 overflow-hidden select-none transition-colors duration-200">
      {/* Unified Seamless Top Bar matching canvas tone */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-200/80 dark:border-white/[0.07] bg-[#F4F4F5]/90 dark:bg-[#0D0F14]/90 backdrop-blur-md px-2.5 sm:px-4 pt-[max(0.375rem,env(safe-area-inset-top))] pb-1.5 pl-[max(0.625rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] min-h-[56px] z-20">
        {/* Left: Back to Hub */}
        <button
          type="button"
          onClick={onBackToHub}
          className="flex min-h-[40px] min-w-[40px] sm:min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 px-2 sm:px-3 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition-colors"
          aria-label={t.backToHub}
          title={t.backToHub}
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden md:inline">{t.backToHub}</span>
        </button>

        {/* Center: Score + Combo + PB */}
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          <div className="flex flex-col items-center leading-none">
            <span className="text-[9px] font-medium uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
              {t.score}
            </span>
            <span className="font-mono-num text-xl sm:text-2xl font-bold text-zinc-900 dark:text-zinc-50">
              {score.toLocaleString()}
            </span>
            <span
              className={`sm:hidden font-mono-num text-[10px] font-semibold mt-0.5 ${
                surpassedPB ? 'text-amber-600 dark:text-amber-400' : 'text-zinc-400'
              }`}
            >
              {surpassedPB ? t.newRecordShort : t.bestShort((personalBest || 0).toLocaleString())}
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
              {surpassedPB ? t.newRecordShort : t.best}
            </span>
            <span
              className={`font-mono-num text-sm font-semibold ${
                surpassedPB
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-zinc-700 dark:text-zinc-300'
              }`}
            >
              {(surpassedPB ? score : personalBest).toLocaleString()}
            </span>
          </div>
        </div>

        {/* Right: Lang | Theme | Leaderboard | Mute */}
        <div className="flex items-center gap-1 shrink-0">
          <div className="hidden sm:flex">
            <ThemeLangControls compact />
          </div>
          <button
            type="button"
            onClick={onOpenLeaderboard}
            className="flex h-9 w-9 sm:h-9 sm:w-9 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-amber-600 dark:text-amber-400 transition-colors"
            title={t.leaderboard}
            aria-label={t.leaderboard}
          >
            <Trophy className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            className="flex h-9 w-9 sm:h-9 sm:w-9 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 transition-colors"
            title={muted ? t.unmute : t.mute}
            aria-label={muted ? t.unmute : t.mute}
          >
            {muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Cohesive Edge-to-Edge Playfield (matches header tone in Light & Dark Mode) */}
      <div className="relative flex-1 w-full overflow-hidden">
        <div
          ref={containerRef}
          className="relative h-full w-full overflow-hidden bg-[#F4F4F5] dark:bg-[#0D0F14]"
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onClick={() => {
              // Fallback guard in case a synthetic/fast tap missed pointerdown on frame 1
              if (!gameOverRef.current && !startedRef.current) {
                handleStartGame();
              }
            }}
            className="block w-full h-full touch-canvas cursor-pointer"
          />

          {/* Large Translucent Floating Start Text (positioned cleanly above focal area per game; zero card/blur/dimming) */}
          {!gameOver && !started && (
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 z-20 flex items-center justify-center px-4 text-center ${
                game.id === 'bottle-streak'
                  ? 'top-[20%] sm:top-[22%]'
                  : game.id === 'razor-gap'
                    ? 'top-[20%] sm:top-[22%]'
                    : game.id === 'perfect-stack'
                      ? 'inset-y-0'
                      : game.id === 'pulse-lock'
                        ? 'top-[9%] sm:top-[10%]'
                        : game.id === 'blade-orbit'
                          ? 'top-[10%] sm:top-[8%]'
                          : 'top-[10%] sm:top-[9%]'
              }`}
            >
              <span className="animate-start-hint font-display text-2xl sm:text-4xl md:text-5xl font-bold tracking-tight text-zinc-900/28 dark:text-white/28 select-none">
                <span className="hidden sm:inline">{t.startClickPrompt}</span>
                <span className="sm:hidden">{t.startTapPrompt}</span>
              </span>
            </div>
          )}

          {/* Minimal Game Over Overlay */}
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
                    {/* Status Badge (strictly locked to live Supabase rank after sync) */}
                    {isSyncing ? (
                      <div className="inline-flex items-center gap-1.5 rounded-full bg-zinc-100 border border-zinc-200 text-zinc-600 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300 px-3 py-1 text-[11px] font-semibold mb-3">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>{t.syncing}</span>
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
                  {gameOver.summary.score.toLocaleString()}
                </div>

                {/* Witty Commentary (held cleanly while syncing so it always matches final rank) */}
                {isSyncing ? (
                  <p className="mt-3 text-xs text-zinc-400 dark:text-zinc-500 min-h-[20px]">
                    …
                  </p>
                ) : (
                  <p className="mt-3 text-sm leading-relaxed text-zinc-600 dark:text-zinc-400">
                    “{gameOver.commentary}”
                  </p>
                )}

                {/* Stats Grid */}
                <div className="mt-5 grid grid-cols-3 gap-2 rounded-xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200 dark:border-zinc-800 p-3">
                  <div>
                    <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
                      {t.best}
                    </div>
                    <div className="font-mono-num text-sm font-bold text-zinc-900 dark:text-zinc-100 mt-0.5">
                      {Math.max(gameOver.result.previousPB, gameOver.summary.score).toLocaleString()}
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

                {/* Current 10-Tier Reflex Rank Pill (strictly reflects confirmed scores) */}
                {(() => {
                  const allIds = GAMES.map((g) => g.id);
                  const totalNow = isSignedIn
                    ? allIds.reduce(
                        (sum, id) =>
                          sum +
                          (id === game.id && gameOver.syncState === 'online'
                            ? Math.max(userBestScores[id] ?? 0, gameOver.summary.score)
                            : userBestScores[id] ?? 0),
                        0
                      )
                    : (() => {
                        const gb = getGuestBestScores(allIds);
                        return allIds.reduce((sum, id) => sum + (gb[id]?.score ?? 0), 0);
                      })();
                  const rankBadge = getRankInfo(totalNow, lang);
                  return (
                    <div className="mt-2.5 flex items-center justify-center">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${rankBadge.tier.pillClass}`}
                      >
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: rankBadge.tier.dotColor }}
                        />
                        <span>{rankBadge.rankTitle}</span>
                        <span className="font-mono-num opacity-70">
                          · {totalNow.toLocaleString()}
                        </span>
                      </span>
                    </div>
                  );
                })()}

                {/* Online Sync Status (hidden while syncing so we don't duplicate the top syncing badge) */}
                {gameOver.summary.score > 0 && gameOver.syncState !== 'syncing' && (
                  <div className="mt-3 flex items-center justify-center">
                    {gameOver.syncState === 'online' && (
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        <Wifi className="w-3.5 h-3.5" />
                        {t.syncedOnline}
                      </span>
                    )}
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

                {/* Instant Restart & Secondary Actions (locked for 700ms after Game Over to block ghost clicks) */}
                <div className={actionsReady ? '' : 'pointer-events-none'}>
                  <button
                    type="button"
                    onClick={handleRestart}
                    aria-disabled={!actionsReady}
                    className={`mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-sm font-semibold transition-all active:scale-[0.99] ${
                      actionsReady ? 'opacity-100' : 'opacity-75'
                    }`}
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>{t.playAgain}</span>
                  </button>

                  <div className="mt-2 flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (isGameOverActionLocked()) return;
                        onOpenLeaderboard();
                      }}
                      className="min-h-[44px] px-3 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors flex items-center gap-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/80"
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
                      className="min-h-[44px] px-3 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/80"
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
    </div>
  );
}
