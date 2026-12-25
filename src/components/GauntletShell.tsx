import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Clock,
  Flame,
  Loader2,
  RotateCcw,
  Share2,
  Swords,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { GAMES, getGameById } from '../games/gamesRegistry';
import type { GameId, MiniGameInstance } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { arcadeAudio } from '../utils/audio';
import { formatDurationMs, formatNumber } from '../utils/format';
import { getProgression, recordSpecialMilestone } from '../utils/progression';
import { ShareCardModal } from './ShareCardModal';
import { getRankInfo } from '../utils/ranks';
import { getGuestBestScores, getRatingFromScores } from '../utils/storage';
import {
  formatCountdown,
  getDailyGauntletLocalRecord,
  getMsUntilNextUtcMidnight,
  getTodayDailyGauntlet,
  type GauntletStageStat,
} from '../utils/dailyChallenge';
import { installScopedSeed } from '../utils/prng';
import { submitDailyGauntletRun } from '../services/dailyBoards';

interface GauntletShellProps {
  muted: boolean;
  onToggleMute: () => void;
  onBackToHub: () => void;
  onOpenDailyBoard: () => void;
}

export function GauntletShell({
  muted,
  onToggleMute,
  onBackToHub,
  onOpenDailyBoard,
}: GauntletShellProps) {
  const { t, lang } = useLanguage();
  const { user, username, userBestScores } = useAuth();

  // Deterministic Daily 4-Game Lineup (same 4 games for everyone today, rotates daily!)
  const dailyGauntlet = useMemo(() => getTodayDailyGauntlet(), []);
  const stages = useMemo(() => dailyGauntlet.stages.map((g) => g.id), [dailyGauntlet]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const restoreSeedRef = useRef<(() => void) | null>(null);
  const stageStartRef = useRef<number>(0);

  const [stageIdx, setStageIdx] = useState(0);
  const [phase, setPhase] = useState<'intro' | 'playing' | 'intermission' | 'finished'>('intro');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [countdown, setCountdown] = useState(() => formatCountdown(getMsUntilNextUtcMidnight()));
  const [stageScore, setStageScore] = useState(0);
  const [stageStats, setStageStats] = useState<GauntletStageStat[]>([]);
  const [maxCombo, setMaxCombo] = useState(0);
  const [stageMaxCombo, setStageMaxCombo] = useState(0);
  const [loadingGame, setLoadingGame] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [dailyRank, setDailyRank] = useState<number | null>(null);
  const [syncingDaily, setSyncingDaily] = useState(false);
  const [lastFailReason, setLastFailReason] = useState<string>('');
  const [lastStageSummary, setLastStageSummary] = useState<GauntletStageStat | null>(null);
  const [stageStarted, setStageStarted] = useState(false);
  const stageStartedRef = useRef(false);
  stageStartedRef.current = stageStarted;

  const stageMaxComboRef = useRef(0);
  stageMaxComboRef.current = stageMaxCombo;
  const maxComboRef = useRef(0);
  maxComboRef.current = maxCombo;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const stageStatsRef = useRef(stageStats);
  stageStatsRef.current = stageStats;
  const advanceStageRef = useRef<
    (finalStageScore: number, reportedMaxCombo?: number, failReason?: string) => void
  >(() => {});

  const currentGame = getGameById(stages[stageIdx] ?? 'razor-gap');
  const accumulatedPrior = stageStats.reduce((a, b) => a + b.score, 0);
  const liveTotal = accumulatedPrior + (phase === 'playing' ? stageScore : 0);

  // Midnight reset countdown on intro/finished
  useEffect(() => {
    const id = window.setInterval(() => {
      setCountdown(formatCountdown(getMsUntilNextUtcMidnight()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const advanceStage = useCallback(
    (finalStageScore: number, reportedMaxCombo?: number, failReason?: string) => {
      if (phaseRef.current !== 'playing') return;
      instanceRef.current?.destroy();
      instanceRef.current = null;
      restoreSeedRef.current?.();
      restoreSeedRef.current = null;

      const durationMs =
        stageStartRef.current > 0
          ? Math.max(250, Math.round(performance.now() - stageStartRef.current))
          : 1000;
      const comboForStage = Math.max(stageMaxComboRef.current, reportedMaxCombo ?? 0);
      const stat: GauntletStageStat = {
        gameId: stages[stageIdx] ?? 'razor-gap',
        score: Math.max(0, Math.floor(finalStageScore)),
        maxCombo: comboForStage,
        durationMs,
      };
      const nextStats = [...stageStatsRef.current, stat];
      setStageStats(nextStats);
      setLastStageSummary(stat);
      setLastFailReason(failReason || '');
      setStageScore(0);
      setStageMaxCombo(0);
      setElapsedMs(0);
      setStageStarted(false);

      if (stageIdx + 1 >= stages.length) {
        const total = nextStats.reduce((a, b) => a + b.score, 0);
        recordSpecialMilestone('gauntlet', total);
        arcadeAudio.playNewRecord();
        setPhase('finished');

        setSyncingDaily(true);
        submitDailyGauntletRun(
          user?.id ?? null,
          username || t.guestBadge,
          total,
          nextStats,
          dailyGauntlet.dateKey
        ).then((res) => {
          setSyncingDaily(false);
          if (res.synced && res.rank) {
            setDailyRank(res.rank);
          }
        });
      } else {
        arcadeAudio.playStageClear();
        setStageIdx((i) => i + 1);
        setPhase('intermission');
      }
    },
    [dailyGauntlet.dateKey, stageIdx, stages, t.guestBadge, user?.id, username]
  );
  advanceStageRef.current = advanceStage;

  // Brief intermission banner between stages (player plays until fail!)
  useEffect(() => {
    if (phase !== 'intermission') return;
    const id = window.setTimeout(() => {
      setPhase('playing');
    }, 1800);
    return () => window.clearTimeout(id);
  }, [phase]);

  // Live elapsed stopwatch starts only once the player taps to begin the stage
  useEffect(() => {
    if (phase !== 'playing' || !stageStarted) return;
    const startedAt = performance.now();
    stageStartRef.current = startedAt;
    setElapsedMs(0);
    const interval = window.setInterval(() => {
      setElapsedMs(performance.now() - startedAt);
    }, 250);
    return () => window.clearInterval(interval);
  }, [phase, stageIdx, stageStarted]);

  // Mount active mini-game with deterministic daily seed (strictly isolated per stage)
  useEffect(() => {
    if (phase !== 'playing') return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let cancelled = false;
    let activeInstance: MiniGameInstance | null = null;
    let ro: ResizeObserver | null = null;

    setLoadingGame(true);
    setStageScore(0);
    setStageMaxCombo(0);

    // Clear any residual canvas pixels before mounting
    const clearCtx = canvas.getContext('2d');
    clearCtx?.clearRect(0, 0, canvas.width, canvas.height);

    // Destroy any lingering prior instance before loading the new stage
    instanceRef.current?.destroy();
    instanceRef.current = null;

    restoreSeedRef.current?.();
    restoreSeedRef.current = installScopedSeed(`${dailyGauntlet.seed}-${currentGame.id}`);

    const stageId = currentGame.id;
    currentGame.loadFactory().then((factory) => {
      if (cancelled || phaseRef.current !== 'playing') return;
      setLoadingGame(false);
      const instance = factory(canvas, {
        onStarted: () => {
          if (cancelled) return;
          stageStartRef.current = performance.now();
          setStageStarted(true);
        },
        onScoreChange: (sc, c) => {
          if (cancelled) return;
          setStageScore(sc);
          if (c > stageMaxComboRef.current) setStageMaxCombo(c);
          if (c > maxComboRef.current) setMaxCombo(c);
        },
        onGameOver: (summary) => {
          if (cancelled) return;
          advanceStageRef.current(summary.score, summary.maxCombo, summary.reason);
        },
      });
      activeInstance = instance;
      instanceRef.current = instance;
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        instance.resize(rect.width, rect.height);
      }
      // Wait for first tap on Stage 1 only; auto-start subsequent stages for snappy marathon flow!
      if (stageIdx > 0) {
        stageStartRef.current = performance.now();
        setStageStarted(true);
        instance.triggerAction();
      }

      ro = new ResizeObserver(() => {
        if (cancelled) return;
        const r = container.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) instance.resize(r.width, r.height);
      });
      ro.observe(container);
    });

    return () => {
      cancelled = true;
      ro?.disconnect();
      if (activeInstance) {
        activeInstance.destroy();
        activeInstance = null;
      }
      if (instanceRef.current) {
        instanceRef.current.destroy();
        instanceRef.current = null;
      }
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      restoreSeedRef.current?.();
      restoreSeedRef.current = null;
      void stageId;
    };
  }, [phase, stageIdx, currentGame, dailyGauntlet.seed]);

  // Keyboard Space/Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onBackToHub();
        return;
      }
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'Enter') {
        if (e.repeat) return;
        e.preventDefault();
        if (phaseRef.current === 'playing') {
          instanceRef.current?.triggerAction();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBackToHub]);

  const handleStartDaily = () => {
    arcadeAudio.unlock();
    setStageIdx(0);
    setStageStats([]);
    setStageScore(0);
    setStageMaxCombo(0);
    setMaxCombo(0);
    setElapsedMs(0);
    setDailyRank(null);
    setLastFailReason('');
    setLastStageSummary(null);
    setStageStarted(false);
    setPhase('playing');
  };

  const prog = getProgression();
  const todayLocal = getDailyGauntletLocalRecord(dailyGauntlet.dateKey);
  const allIds = GAMES.map((g) => g.id);
  const scoresByGame =
    user && username
      ? userBestScores
      : (() => {
          const g = getGuestBestScores(allIds);
          const map: Partial<Record<GameId, number>> = {};
          for (const id of allIds) map[id] = g[id]?.score ?? 0;
          return map;
        })();
  const rankInfo = getRankInfo(getRatingFromScores(scoresByGame, allIds).total, lang);

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#F4F4F5] dark:bg-[#0D0F14] text-zinc-900 dark:text-zinc-50 overflow-hidden select-none">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-1.5 sm:gap-2 border-b border-zinc-200/80 dark:border-white/[0.07] bg-[#F4F4F5]/90 dark:bg-[#0D0F14]/90 backdrop-blur-md px-2.5 sm:px-4 min-h-[54px] sm:min-h-[58px] z-20">
        <button
          type="button"
          onClick={onBackToHub}
          aria-label={t.backToHub}
          title={t.backToHub}
          className="flex h-9 w-9 sm:h-10 sm:w-auto items-center justify-center sm:gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 sm:px-2.5 text-xs font-medium shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden sm:inline">{t.backToHub}</span>
        </button>

        <div className="flex items-center gap-2 sm:gap-5 min-w-0">
          <div className="flex items-center gap-1 rounded-full border border-rose-400/40 bg-rose-500/10 px-2 sm:px-2.5 py-0.5 sm:py-1 text-[11px] sm:text-xs font-bold text-rose-700 dark:text-rose-300 shrink-0">
            <Swords className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
            <span>
              {stageIdx + 1}/{stages.length}
            </span>
          </div>

          <div className="flex flex-col items-center leading-none min-w-0">
            <span className="text-[9px] font-semibold uppercase tracking-widest text-zinc-500 truncate">
              {lang === 'en' ? 'MARATHON' : 'MARATON'}
            </span>
            <span className="font-mono-num text-lg sm:text-2xl font-bold">
              {formatNumber(liveTotal, lang)}
            </span>
          </div>

          {phase === 'playing' && (
            <div className="flex items-center gap-1 rounded-full border border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900 px-2 sm:px-2.5 py-0.5 sm:py-1 font-mono-num text-[11px] sm:text-xs font-bold shrink-0">
              <Clock className="h-3 w-3 sm:h-3.5 sm:w-3.5 text-emerald-500" />
              <span>{formatDurationMs(elapsedMs)}</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenDailyBoard}
            aria-label={t.leaderboard}
            title={lang === 'en' ? 'Daily Marathon Board' : 'Günlük Maraton Sıralaması'}
            className={`${phase === 'playing' ? 'hidden sm:flex' : 'flex'} h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-amber-600 dark:text-amber-400`}
          >
            <Trophy className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800"
            aria-label={muted ? t.unmute : t.mute}
          >
            {muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Playfield */}
      <div className="relative flex-1 w-full overflow-hidden">
        <div ref={containerRef} className="relative h-full w-full">
          {phase === 'playing' && (
            <canvas
              key={`gauntlet-${stageIdx}-${currentGame.id}`}
              ref={canvasRef}
              onPointerDown={(e) => {
                if (!e.isPrimary) return;
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                e.preventDefault();
                if (phaseRef.current === 'playing') {
                  instanceRef.current?.triggerAction();
                }
              }}
              className="block w-full h-full touch-canvas cursor-pointer"
            />
          )}

          {loadingGame && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/40">
              <Loader2 className="h-7 w-7 animate-spin text-white" />
            </div>
          )}

          {/* Intro Overlay */}
          {phase === 'intro' && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4">
              <div className="w-full max-w-md rounded-2xl border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#111113] p-6 text-center shadow-2xl animate-modal-in">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 border border-rose-500/30 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-300 mb-3">
                  <Calendar className="h-3 w-3" />
                  <span>
                    {dailyGauntlet.dateKey} · {countdown}
                  </span>
                </div>
                <h1 className="font-display text-2xl font-bold">
                  {lang === 'en' ? 'Daily Reflex Marathon' : 'Günlük Refleks Maratonu'}
                </h1>
                <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                  {lang === 'en'
                    ? '4 daily rotating games • Play each stage until you fail! Resets daily.'
                    : 'Her gün değişen 4 oyun • Her oyunda yanana kadar oyna! Sıralama her gün sıfırlanır.'}
                </p>

                <div className="mt-4 space-y-1.5 text-left">
                  {stages.map((gid, i) => {
                    const g = getGameById(gid);
                    return (
                      <div
                        key={gid}
                        className="flex items-center justify-between rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/70 px-3 py-2 text-xs"
                      >
                        <span className="flex items-center gap-2 font-semibold">
                          <span className="font-mono-num text-zinc-400">#{i + 1}</span>
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: g.accent }} />
                          <span>{t.games[gid].title}</span>
                        </span>
                        <span className="font-mono-num text-[10px] font-semibold uppercase text-zinc-500">
                          {lang === 'en' ? 'Until Fail' : 'Yanana Kadar'}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-3 flex items-center justify-center gap-3 text-xs">
                  {todayLocal && todayLocal.bestScore > 0 && (
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">
                      {lang === 'en' ? 'Today:' : 'Bugün:'}{' '}
                      <strong className="font-mono-num">
                        {formatNumber(todayLocal.bestScore, lang)}
                      </strong>
                    </span>
                  )}
                  {prog.gauntletBest > 0 && (
                    <span className="font-medium text-amber-600 dark:text-amber-400">
                      {lang === 'en' ? 'PB:' : 'Rekor:'}{' '}
                      <strong className="font-mono-num">
                        {formatNumber(prog.gauntletBest, lang)}
                      </strong>
                    </span>
                  )}
                </div>

                <div className="mt-5 flex gap-2">
                  <button
                    type="button"
                    onClick={handleStartDaily}
                    className="flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-sm font-semibold transition-colors"
                  >
                    <Flame className="h-4 w-4" />
                    <span>{t.gauntletPlay}</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenDailyBoard}
                    className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 text-xs font-bold text-amber-700 dark:text-amber-300"
                  >
                    <Trophy className="h-4 w-4" />
                    <span>{lang === 'en' ? 'Board' : 'Sıralama'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Intermission Banner (shows why the previous stage ended!) */}
          {phase === 'intermission' && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
              <div className="w-full max-w-sm rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#111113] px-7 py-6 text-center text-zinc-900 dark:text-white shadow-2xl animate-modal-in">
                {lastStageSummary && (
                  <div className="mb-3 rounded-xl border border-zinc-200 dark:border-white/10 bg-zinc-100 dark:bg-white/5 px-3 py-2 text-xs">
                    <div className="font-semibold text-zinc-800 dark:text-zinc-200">
                      {t.games[lastStageSummary.gameId].title}:{' '}
                      <span className="font-mono-num text-amber-600 dark:text-amber-400">
                        {formatNumber(lastStageSummary.score, lang)}
                      </span>
                    </div>
                    {lastFailReason && (
                      <div className="mt-0.5 text-[11px] text-rose-600 dark:text-rose-400">{lastFailReason}</div>
                    )}
                  </div>
                )}
                <div className="font-mono-num text-xs font-bold uppercase tracking-widest text-rose-600 dark:text-rose-400">
                  {lang === 'en'
                    ? `NEXT STAGE ${stageIdx + 1}/${stages.length}`
                    : `SIRADAKİ AŞAMA ${stageIdx + 1}/${stages.length}`}
                </div>
                <div className="mt-2 font-display text-3xl font-bold">
                  {t.games[currentGame.id].title}
                </div>
                <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{t.games[currentGame.id].tagline}</p>
              </div>
            </div>
          )}

          {/* Finished Summary */}
          {phase === 'finished' && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 overflow-y-auto">
              <div className="w-full max-w-sm rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111113] p-6 text-center shadow-2xl animate-modal-in">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 px-3 py-1 text-[11px] font-bold text-amber-600 dark:text-amber-300 mb-3">
                  <Trophy className="h-3.5 w-3.5" />
                  <span>
                    {syncingDaily
                      ? t.syncing
                      : dailyRank
                        ? `${lang === 'en' ? 'DAILY RANK' : 'GÜNLÜK SIRA'} #${dailyRank}`
                        : lang === 'en'
                          ? 'MARATHON COMPLETE!'
                          : 'MARATON TAMAMLANDI!'}
                  </span>
                </div>

                <div className="font-mono-num text-5xl font-bold">
                  {formatNumber(accumulatedPrior, lang)}
                </div>

                <div className="mt-4 space-y-1.5 text-left">
                  {stageStats.map((st, i) => (
                    <div
                      key={`${st.gameId}-${i}`}
                      className="flex items-center justify-between rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{t.games[st.gameId].title}</div>
                        <div className="text-[10px] text-zinc-500 font-mono-num">
                          x{st.maxCombo} · {formatDurationMs(st.durationMs)}
                        </div>
                      </div>
                      <span className="font-mono-num font-bold text-sm">
                        {formatNumber(st.score, lang)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleStartDaily}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 text-xs font-semibold"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>{t.playAgain}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShareOpen(true)}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span>{t.shareScoreBtn}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onOpenDailyBoard}
                  className="mt-2 flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-xs font-bold text-amber-700 dark:text-amber-300"
                >
                  <Trophy className="h-3.5 w-3.5" />
                  <span>
                    {lang === 'en' ? 'Daily Marathon Leaderboard' : 'Günlük Maraton Sıralaması'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={onBackToHub}
                  className="mt-1 min-h-[38px] w-full rounded-lg text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
                >
                  {t.backToHub}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <ShareCardModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        gameId={stages[0] ?? 'razor-gap'}
        gameTitle={lang === 'en' ? 'Daily Marathon' : 'Günlük Maraton'}
        accent="#f43f5e"
        score={accumulatedPrior}
        maxCombo={maxCombo}
        rankTitle={rankInfo.rankTitle}
        playerName={username || t.guestBadge}
        modeLabel={lang === 'en' ? `DAILY ${dailyGauntlet.dateKey}` : `GÜNLÜK ${dailyGauntlet.dateKey}`}
      />
    </div>
  );
}
