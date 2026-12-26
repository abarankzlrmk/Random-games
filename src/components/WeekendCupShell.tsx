import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  Loader2,
  Play,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { GameId, MiniGameInstance } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { arcadeAudio } from '../utils/audio';
import { installScopedSeed } from '../utils/prng';
import { formatNumber } from '../utils/format';
import {
  fetchWeekendCupLeaderboard,
  getCurrentWeekendCup,
  getLocalCupAttempts,
  submitWeekendCupRun,
  type WeekendCupEntry,
} from '../services/weekendCup';
import { getCachedGlobalRank } from '../services/leaderboard';
import { GlobalRankBadge } from './GlobalRankBadge';

interface WeekendCupShellProps {
  muted: boolean;
  onToggleMute: () => void;
  onBackToHub: () => void;
}

export function WeekendCupShell({
  muted,
  onToggleMute,
  onBackToHub,
}: WeekendCupShellProps) {
  const { t, lang } = useLanguage();
  const { user, username, openAuthModal } = useAuth();
  const cup = useMemo(() => getCurrentWeekendCup(), []);

  const [view, setView] = useState<'lobby' | 'playing' | 'intermission' | 'result'>('lobby');
  const [board, setBoard] = useState<WeekendCupEntry[]>([]);
  const [loadingBoard, setLoadingBoard] = useState(true);
  const [attemptsUsed, setAttemptsUsed] = useState(() => getLocalCupAttempts(cup.cupKey).used);

  const [stageIdx, setStageIdx] = useState(0);
  const [stageScore, setStageScore] = useState(0);
  const [totalScore, setTotalScore] = useState(0);
  const [stageResults, setStageResults] = useState<Array<{ gameId: GameId; score: number }>>([]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const totalRef = useRef(0);
  totalRef.current = totalScore;
  const resultsRef = useRef(stageResults);
  resultsRef.current = stageResults;

  const loadBoard = useCallback(async () => {
    setLoadingBoard(true);
    const rows = await fetchWeekendCupLeaderboard(cup.cupKey, 25);
    setBoard(rows);
    if (user?.id) {
      const mine = rows.find((r) => r.userId === user.id);
      if (mine) setAttemptsUsed((prev) => Math.max(prev, mine.attemptsUsed));
    }
    setLoadingBoard(false);
  }, [cup.cupKey, user?.id]);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  useEffect(() => {
    if (view !== 'intermission') return;
    const id = window.setTimeout(() => setView('playing'), 1200);
    return () => window.clearTimeout(id);
  }, [view]);

  const currentGame = cup.games[stageIdx] ?? cup.games[0];

  useEffect(() => {
    if (view !== 'playing') return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let cancelled = false;
    let activeInst: MiniGameInstance | null = null;
    let ro: ResizeObserver | null = null;
    const restoreSeed = installScopedSeed(`${cup.seed}-s${stageIdx}`);

    currentGame.loadFactory().then((factory) => {
      if (cancelled) return;
      const inst = factory(canvas, {
        onScoreChange: (sc) => {
          if (!cancelled) setStageScore(sc);
        },
        onGameOver: (summary) => {
          if (cancelled) return;
          const sc = Math.max(0, Math.floor(summary.score));
          const nextTotal = totalRef.current + sc;
          const nextResults = [...resultsRef.current, { gameId: currentGame.id, score: sc }];
          setTotalScore(nextTotal);
          setStageResults(nextResults);
          setStageScore(0);

          if (stageIdx + 1 >= cup.games.length) {
            arcadeAudio.playNewRecord();
            setView('result');
            void submitWeekendCupRun(
              cup.cupKey,
              user?.id,
              username || 'Player',
              nextTotal,
              nextResults
            ).then((res) => {
              setAttemptsUsed(res.attemptsUsed);
              void loadBoard();
            });
          } else {
            arcadeAudio.playStageClear();
            setStageIdx((i) => i + 1);
            setView('intermission');
          }
        },
      });
      activeInst = inst;
      instanceRef.current = inst;
      const r = container.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) inst.resize(r.width, r.height);
      if (stageIdx > 0) inst.triggerAction();

      ro = new ResizeObserver(() => {
        if (cancelled) return;
        const rect = container.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) inst.resize(rect.width, rect.height);
      });
      ro.observe(container);
    });

    return () => {
      cancelled = true;
      ro?.disconnect();
      activeInst?.destroy();
      instanceRef.current = null;
      restoreSeed();
    };
  }, [cup.cupKey, cup.games.length, cup.seed, currentGame, loadBoard, stageIdx, user?.id, username, view]);

  // Keyboard support (Space / ArrowUp / Escape)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onBackToHub();
        return;
      }
      if ((e.code === 'Space' || e.code === 'ArrowUp') && view === 'playing') {
        if (e.repeat) return;
        e.preventDefault();
        instanceRef.current?.triggerAction();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBackToHub, view]);

  const remaining = Math.max(0, 3 - attemptsUsed);

  const startCup = () => {
    if (!user || !username) {
      openAuthModal('signup');
      return;
    }
    if (remaining <= 0) return;
    arcadeAudio.unlock();
    setStageIdx(0);
    setStageScore(0);
    setTotalScore(0);
    setStageResults([]);
    setView('playing');
  };

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#D8DCE2] dark:bg-[#0D0F14] text-zinc-900 dark:text-zinc-50 overflow-hidden select-none">
      <header className="flex shrink-0 items-center justify-between gap-1.5 sm:gap-2 border-b border-zinc-300/80 dark:border-white/[0.07] bg-[#E2E5EA]/90 dark:bg-[#0D0F14]/90 backdrop-blur-md px-2.5 sm:px-4 min-h-[54px] sm:min-h-[58px] z-20">
        <button
          type="button"
          onClick={onBackToHub}
          aria-label={t.backToHub}
          className="flex h-9 w-9 sm:h-10 sm:w-auto items-center justify-center sm:gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800 sm:px-2.5 text-xs font-medium shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden sm:inline">{t.backToHub}</span>
        </button>

        {view === 'playing' ? (
          <div className="flex items-center gap-2 sm:gap-3 font-mono-num min-w-0">
            <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 sm:px-2.5 py-0.5 text-[11px] sm:text-xs font-bold text-amber-700 dark:text-amber-300 shrink-0">
              {stageIdx + 1}/{cup.games.length}
            </span>
            <span className="font-display text-xs sm:text-base font-bold truncate">
              {t.games[currentGame.id].title}
            </span>
            <span className="text-sm sm:text-lg font-extrabold shrink-0">
              {formatNumber(totalScore + stageScore, lang)}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 sm:gap-2 font-display text-sm sm:text-base font-bold truncate">
            <Crown className="h-4 w-4 text-amber-500 shrink-0" />
            <span className="truncate">{lang === 'en' ? 'Weekly Cup' : 'Haftalık Kupa'}</span>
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

      <div className="relative flex-1 w-full overflow-y-auto">
        {view === 'lobby' && (
          <div className="mx-auto max-w-2xl p-4 sm:p-6 space-y-5">
            <div className="rounded-2xl border border-amber-500/40 bg-gradient-to-br from-amber-500/15 via-[#EAEDF1] to-[#EAEDF1] dark:from-amber-500/15 dark:via-[#111113] dark:to-[#111113] p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[10px] font-bold uppercase text-amber-800 dark:text-amber-300">
                    {lang === 'en' ? '5 Seeded Games · Max 3 Attempts' : '5 Sabit Oyun · Sadece 3 Hak'}
                  </span>
                  <h1 className="mt-2 font-display text-xl sm:text-2xl font-bold">
                    {lang === 'en' ? 'Weekly Cup' : 'Haftalık Kupa'}
                  </h1>
                  <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                    {lang === 'en'
                      ? 'Everyone plays the exact same 5-game gauntlet. Only 3 entries count!'
                      : 'Herkes aynı 5 oyunluk seride yarışır. En iyi denemen sıralamaya yazılır!'}
                  </p>
                  <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/12 px-2.5 py-1 font-mono-num text-[10px] font-bold text-amber-800 dark:text-amber-300">
                    <span>🏆 #1 +850 GP</span>
                    <span>·</span>
                    <span>#2 +600 GP</span>
                    <span>·</span>
                    <span>#3 +420 GP</span>
                    <span>·</span>
                    <span>Top 10 +150 GP</span>
                  </div>
                </div>
                <div className="rounded-xl border border-amber-500/35 bg-white/80 dark:bg-zinc-900 px-3 py-2 text-center shrink-0">
                  <div className="text-[10px] font-bold uppercase text-zinc-500">
                    {lang === 'en' ? 'Tries Left' : 'Kalan Hak'}
                  </div>
                  <div className="font-mono-num text-xl font-black text-amber-600 dark:text-amber-400">
                    {remaining}/3
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {cup.games.map((g, i) => (
                  <span
                    key={g.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300/70 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/70 px-2.5 py-1 text-xs font-semibold"
                  >
                    <span className="font-mono-num text-[10px] text-zinc-400">{i + 1}.</span>
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: g.accent }} />
                    <span>{t.games[g.id].title}</span>
                  </span>
                ))}
              </div>

              <button
                type="button"
                disabled={remaining <= 0}
                onClick={startCup}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-extrabold disabled:opacity-50 transition-colors"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>
                  {remaining > 0
                    ? lang === 'en'
                      ? `Start Cup Run (${remaining} left)`
                      : `Kupa Turuna Başla (${remaining} hak)`
                    : lang === 'en'
                      ? 'All 3 attempts used this week'
                      : 'Bu haftaki 3 hakkını kullandın'}
                </span>
              </button>
            </div>

            <div className="rounded-2xl border border-zinc-400/45 dark:border-zinc-800 bg-white dark:bg-[#111113] p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-zinc-500">
                <Trophy className="h-4 w-4 text-amber-500" />
                <span>{lang === 'en' ? 'Cup Standings' : 'Kupa Sıralaması'}</span>
              </div>
              {loadingBoard ? (
                <div className="flex items-center justify-center py-8 text-zinc-500 gap-2 text-xs">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{t.loadingBoard}</span>
                </div>
              ) : board.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500">
                  {lang === 'en'
                    ? 'No cup runs yet this week. Claim #1!'
                    : 'Bu hafta henüz kupa skoru yok. İlk şampiyon sen ol!'}
                </div>
              ) : (
                board.map((row, idx) => (
                  <div
                    key={row.userId}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${
                      row.userId === user?.id
                        ? 'border-amber-500/50 bg-amber-500/10'
                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono-num text-xs font-extrabold w-6 shrink-0">#{idx + 1}</span>
                      <span className="truncate text-sm font-semibold">{row.nickname}</span>
                      <GlobalRankBadge
                        rank={getCachedGlobalRank(row.userId, row.nickname)}
                        size="xs"
                      />
                      <span className="rounded bg-zinc-200 dark:bg-zinc-800 px-1.5 py-0.5 font-mono-num text-[10px] text-zinc-500 shrink-0">
                        {row.attemptsUsed}/3
                      </span>
                    </div>
                    <span className="font-mono-num text-sm font-extrabold">
                      {formatNumber(row.bestScore, lang)}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {view === 'playing' && (
          <div ref={containerRef} className="relative h-full w-full bg-[#F4F4F5] dark:bg-[#0D0F14]">
            <canvas
              key={`cup-${stageIdx}-${currentGame.id}`}
              ref={canvasRef}
              onPointerDown={(e) => {
                if (!e.isPrimary) return;
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                e.preventDefault();
                instanceRef.current?.triggerAction();
              }}
              className="block h-full w-full touch-canvas cursor-pointer"
            />
          </div>
        )}

        {view === 'intermission' && (
          <div className="flex min-h-full items-center justify-center p-4 bg-[#D8DCE2] dark:bg-[#0D0F14] text-zinc-900 dark:text-white text-center">
            <div className="rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#111113] px-8 py-6 shadow-xl">
              <div className="font-mono-num text-xs font-bold text-amber-400">
                {stageIdx + 1}/{cup.games.length}
              </div>
              <div className="mt-2 font-display text-2xl font-bold">
                {t.games[currentGame.id].title}
              </div>
            </div>
          </div>
        )}

        {view === 'result' && (
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-white dark:bg-[#111113] p-6 text-center shadow-2xl space-y-4">
              <Crown className="mx-auto h-10 w-10 text-amber-500" />
              <h2 className="font-display text-2xl font-bold">
                {lang === 'en' ? 'Cup Run Complete!' : 'Kupa Turu Tamamlandı!'}
              </h2>
              <div className="font-mono-num text-4xl font-black text-amber-600 dark:text-amber-400">
                {formatNumber(totalScore, lang)}
              </div>
              <div className="flex flex-wrap justify-center gap-1.5">
                {stageResults.map((st, idx) => (
                  <span
                    key={`${st.gameId}-${idx}`}
                    className="rounded-lg bg-zinc-100 dark:bg-zinc-900 px-2.5 py-1 font-mono-num text-[11px]"
                  >
                    {t.games[st.gameId].title}: {formatNumber(st.score, lang)}
                  </span>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setView('lobby')}
                className="min-h-[44px] w-full rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-bold"
              >
                {lang === 'en' ? 'View Cup Standings' : 'Kupa Sıralamasını Gör'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
