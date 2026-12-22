import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Flame,
  Loader2,
  RotateCcw,
  Share2,
  Swords,
  Timer,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { GAMES, getGameById } from '../games/gamesRegistry';
import type { GameId, MiniGameInstance } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { arcadeAudio } from '../utils/audio';
import { formatNumber } from '../utils/format';
import { getProgression, recordSpecialMilestone } from '../utils/progression';
import { ShareCardModal } from './ShareCardModal';
import { getRankInfo } from '../utils/ranks';
import { getGuestBestScores, getRatingFromScores } from '../utils/storage';

interface GauntletShellProps {
  muted: boolean;
  onToggleMute: () => void;
  onBackToHub: () => void;
}

const STAGE_DURATION_SEC = 18;
const GAUNTLET_POOL: GameId[] = [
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

function pickGauntletStages(): GameId[] {
  const copy = [...GAUNTLET_POOL];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, 4);
}

export function GauntletShell({ muted, onToggleMute, onBackToHub }: GauntletShellProps) {
  const { t, lang } = useLanguage();
  const { user, username, userBestScores } = useAuth();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);

  const [stages, setStages] = useState<GameId[]>(() => pickGauntletStages());
  const [stageIdx, setStageIdx] = useState(0);
  const [phase, setPhase] = useState<'intro' | 'playing' | 'intermission' | 'finished'>('intro');
  const [timeLeft, setTimeLeft] = useState(STAGE_DURATION_SEC);
  const [stageScore, setStageScore] = useState(0);
  const [stageScores, setStageScores] = useState<number[]>([]);
  const [maxCombo, setMaxCombo] = useState(0);
  const [loadingGame, setLoadingGame] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const stageScoreRef = useRef(0);
  stageScoreRef.current = stageScore;
  const maxComboRef = useRef(0);
  maxComboRef.current = maxCombo;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const currentGame = getGameById(stages[stageIdx] ?? 'razor-gap');
  const accumulatedPrior = stageScores.reduce((a, b) => a + b, 0);
  const liveTotal = accumulatedPrior + (phase === 'playing' ? stageScore : 0);

  const advanceStage = useCallback(
    (finalStageScore: number) => {
      if (phaseRef.current !== 'playing') return;
      instanceRef.current?.destroy();
      instanceRef.current = null;

      const nextScores = [...stageScores, finalStageScore];
      setStageScores(nextScores);
      setStageScore(0);

      if (stageIdx + 1 >= stages.length) {
        const total = nextScores.reduce((a, b) => a + b, 0);
        recordSpecialMilestone('gauntlet', total);
        arcadeAudio.playNewRecord();
        setPhase('finished');
      } else {
        arcadeAudio.playStageClear();
        setStageIdx((i) => i + 1);
        setPhase('intermission');
      }
    },
    [stageIdx, stageScores, stages.length]
  );

  // Intermission auto-advance
  useEffect(() => {
    if (phase !== 'intermission') return;
    const id = window.setTimeout(() => {
      setTimeLeft(STAGE_DURATION_SEC);
      setPhase('playing');
    }, 2000);
    return () => window.clearTimeout(id);
  }, [phase]);

  // Countdown timer during active stage
  useEffect(() => {
    if (phase !== 'playing') return;
    const interval = window.setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          advanceStage(stageScoreRef.current);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [phase, advanceStage]);

  // Mount active mini-game
  useEffect(() => {
    if (phase !== 'playing') return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let cancelled = false;
    setLoadingGame(true);
    setStageScore(0);

    currentGame.loadFactory().then((factory) => {
      if (cancelled) return;
      setLoadingGame(false);
      const instance = factory(canvas, {
        onScoreChange: (sc, c) => {
          setStageScore(sc);
          if (c > maxComboRef.current) setMaxCombo(c);
        },
        onGameOver: (summary) => {
          // Early fail ends this stage immediately with earned points and moves to next stage!
          advanceStage(summary.score);
        },
      });
      instanceRef.current = instance;
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        instance.resize(rect.width, rect.height);
      }
      // Auto-launch stage right away!
      instance.triggerAction();

      const ro = new ResizeObserver(() => {
        const r = container.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) instance.resize(r.width, r.height);
      });
      ro.observe(container);

      return () => {
        ro.disconnect();
      };
    });

    return () => {
      cancelled = true;
      instanceRef.current?.destroy();
      instanceRef.current = null;
    };
  }, [phase, currentGame, advanceStage]);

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

  const handleBeginCurrentStages = () => {
    arcadeAudio.unlock();
    setStageIdx(0);
    setStageScores([]);
    setStageScore(0);
    setMaxCombo(0);
    setTimeLeft(STAGE_DURATION_SEC);
    setPhase('playing');
  };

  const handleStartFresh = () => {
    arcadeAudio.unlock();
    setStages(pickGauntletStages());
    setStageIdx(0);
    setStageScores([]);
    setStageScore(0);
    setMaxCombo(0);
    setTimeLeft(STAGE_DURATION_SEC);
    setPhase('playing');
  };

  const prog = getProgression();
  const allIds = GAMES.map((g) => g.id);
  const scoresByGame = user && username ? userBestScores : (() => {
    const g = getGuestBestScores(allIds);
    const map: Partial<Record<GameId, number>> = {};
    for (const id of allIds) map[id] = g[id]?.score ?? 0;
    return map;
  })();
  const rankInfo = getRankInfo(getRatingFromScores(scoresByGame, allIds).total, lang);

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#F4F4F5] dark:bg-[#0D0F14] text-zinc-900 dark:text-zinc-50 overflow-hidden select-none">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-200/80 dark:border-white/[0.07] bg-[#F4F4F5]/90 dark:bg-[#0D0F14]/90 backdrop-blur-md px-3 sm:px-4 min-h-[58px] z-20">
        <button
          type="button"
          onClick={onBackToHub}
          aria-label={t.backToHub}
          title={t.backToHub}
          className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-2.5 text-xs font-medium"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden sm:inline">{t.backToHub}</span>
        </button>

        <div className="flex items-center gap-3 sm:gap-5">
          <div className="flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 text-xs font-bold text-amber-700 dark:text-amber-300">
            <Swords className="h-3.5 w-3.5" />
            <span>
              {stageIdx + 1}/{stages.length}
            </span>
          </div>

          <div className="flex flex-col items-center leading-none">
            <span className="text-[9px] font-semibold uppercase tracking-widest text-zinc-500">
              {t.gauntletTitle}
            </span>
            <span className="font-mono-num text-xl sm:text-2xl font-bold">
              {formatNumber(liveTotal, lang)}
            </span>
          </div>

          {phase === 'playing' && (
            <div
              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono-num text-xs font-bold ${
                timeLeft <= 5
                  ? 'border-rose-400/60 bg-rose-500/15 text-rose-600 dark:text-rose-400 animate-pulse'
                  : 'border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900'
              }`}
            >
              <Timer className="h-3.5 w-3.5" />
              <span>{timeLeft}s</span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleMute}
          className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800"
          aria-label={muted ? t.unmute : t.mute}
        >
          {muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </header>

      {/* Main Playfield */}
      <div className="relative flex-1 w-full overflow-hidden">
        <div ref={containerRef} className="relative h-full w-full">
          <canvas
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

          {loadingGame && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/40">
              <Loader2 className="h-7 w-7 animate-spin text-white" />
            </div>
          )}

          {/* Intro Overlay */}
          {phase === 'intro' && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4">
              <div className="w-full max-w-md rounded-2xl border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#111113] p-6 text-center shadow-2xl animate-modal-in">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-500">
                  <Swords className="h-6 w-6" />
                </div>
                <h1 className="font-display text-2xl font-bold">{t.gauntletTitle}</h1>
                <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">{t.gauntletSub}</p>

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
                        <span className="font-mono-num text-zinc-500">{STAGE_DURATION_SEC}s</span>
                      </div>
                    );
                  })}
                </div>

                {prog.gauntletBest > 0 && (
                  <div className="mt-3 text-xs font-medium text-amber-600 dark:text-amber-400">
                    Gauntlet PB: <span className="font-mono-num font-bold">{formatNumber(prog.gauntletBest, lang)}</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleBeginCurrentStages}
                  className="mt-5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-sm font-semibold transition-colors"
                >
                  <Flame className="h-4 w-4" />
                  <span>{t.gauntletPlay}</span>
                </button>
              </div>
            </div>
          )}

          {/* Intermission Banner */}
          {phase === 'intermission' && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
              <div className="rounded-2xl border border-zinc-700 bg-[#111113] px-8 py-6 text-center text-white shadow-2xl animate-modal-in">
                <div className="font-mono-num text-xs font-bold uppercase tracking-widest text-amber-400">
                  {lang === 'en' ? `NEXT STAGE ${stageIdx + 1}/${stages.length}` : `SIRADAKİ AŞAMA ${stageIdx + 1}/${stages.length}`}
                </div>
                <div className="mt-2 font-display text-3xl font-bold">
                  {t.games[currentGame.id].title}
                </div>
                <p className="mt-1 text-xs text-zinc-400">{t.games[currentGame.id].tagline}</p>
              </div>
            </div>
          )}

          {/* Finished Summary */}
          {phase === 'finished' && (
            <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
              <div className="w-full max-w-sm rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#111113] p-6 text-center shadow-2xl animate-modal-in">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 px-3 py-1 text-[11px] font-bold text-amber-600 dark:text-amber-300 mb-3">
                  <Trophy className="h-3.5 w-3.5" />
                  <span>{lang === 'en' ? 'GAUNTLET COMPLETE!' : 'MARATON TAMAMLANDI!'}</span>
                </div>

                <div className="font-mono-num text-5xl font-bold">
                  {formatNumber(accumulatedPrior, lang)}
                </div>

                <div className="mt-4 space-y-1.5 text-left">
                  {stages.map((gid, i) => (
                    <div
                      key={gid}
                      className="flex items-center justify-between rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-3 py-1.5 text-xs"
                    >
                      <span className="font-medium">{t.games[gid].title}</span>
                      <span className="font-mono-num font-bold">
                        {formatNumber(stageScores[i] ?? 0, lang)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleStartFresh}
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
                  onClick={onBackToHub}
                  className="mt-2 min-h-[40px] w-full rounded-lg text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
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
        gameTitle={t.gauntletTitle}
        accent="#f59e0b"
        score={accumulatedPrior}
        maxCombo={maxCombo}
        rankTitle={rankInfo.rankTitle}
        playerName={username || t.guestBadge}
        modeLabel="GAUNTLET 4×18s"
      />
    </div>
  );
}
