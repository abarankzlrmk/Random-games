import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  RotateCcw,
  Timer,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { MiniGameInstance } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { arcadeAudio } from '../utils/audio';
import { formatNumber } from '../utils/format';
import { getOrCreateGuestDisplayName, getOrCreateGuestSessionId } from '../utils/storage';
import { formatCountdown } from '../utils/dailyChallenge';
import {
  fetchLiveArenaLeaderboard,
  getCurrentKothSession,
  LiveSessionClient,
  mergePersistentAndLivePlayers,
  submitLiveArenaScore,
  type LiveSessionPlayer,
  type PersistentArenaRow,
} from '../services/liveArena';
import { getCachedGlobalRank } from '../services/leaderboard';
import { GlobalRankBadge } from './GlobalRankBadge';

interface KingOfTheHillShellProps {
  muted: boolean;
  onToggleMute: () => void;
  onBackToHub: () => void;
}

const KOTH_STORAGE_KEY = 'reflexa_koth_hourly_v1';

function loadKothProgress(slotKey: string): { best: number; runs: number } {
  try {
    const raw = localStorage.getItem(KOTH_STORAGE_KEY);
    if (!raw) return { best: 0, runs: 0 };
    const parsed = JSON.parse(raw) as { slotKey?: string; best?: number; runs?: number };
    if (parsed.slotKey !== slotKey) return { best: 0, runs: 0 };
    return { best: Number(parsed.best) || 0, runs: Number(parsed.runs) || 0 };
  } catch {
    return { best: 0, runs: 0 };
  }
}

function saveKothProgress(slotKey: string, best: number, runs: number): void {
  try {
    localStorage.setItem(KOTH_STORAGE_KEY, JSON.stringify({ slotKey, best, runs }));
  } catch {
    // ignore
  }
}

export function KingOfTheHillShell({
  muted,
  onToggleMute,
  onBackToHub,
}: KingOfTheHillShellProps) {
  const { t, lang } = useLanguage();
  const { user, username } = useAuth();

  const [session, setSession] = useState(() => getCurrentKothSession());
  const game = session.game;
  const gt = t.games[game.id];

  const fallbackId = useMemo(() => getOrCreateGuestSessionId('koth'), []);
  const selfId = user?.id ? `u-${user.id}` : fallbackId;
  const selfName = username || getOrCreateGuestDisplayName('guest', lang);

  const initialSaved = useMemo(() => loadKothProgress(session.slotKey), [session.slotKey]);
  const [bestRun, setBestRun] = useState(initialSaved.best);
  const [runScore, setRunScore] = useState(0);
  const [runsCount, setRunsCount] = useState(initialSaved.runs);
  const [isPlaying, setIsPlaying] = useState(false);
  const [players, setPlayers] = useState<LiveSessionPlayer[]>([]);
  const [dbRows, setDbRows] = useState<PersistentArenaRow[]>([]);
  const [lastRunScore, setLastRunScore] = useState<number | null>(null);

  const clientRef = useRef<LiveSessionClient | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const bestRunRef = useRef(0);
  bestRunRef.current = bestRun;
  const runsRef = useRef(0);
  runsRef.current = runsCount;
  const lastRunRef = useRef<number | null>(null);
  lastRunRef.current = lastRunScore;
  const phaseRef = useRef(session.phase);
  phaseRef.current = session.phase;

  // Synchronized global 3-min session ticker
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = getCurrentKothSession();
      setSession((prev) => {
        if (next.sessionId !== prev.sessionId) {
          bestRunRef.current = 0;
          runsRef.current = 0;
          setDbRows([]);
          setPlayers([]);
          setBestRun(0);
          setRunScore(0);
          setRunsCount(0);
          setIsPlaying(false);
          setLastRunScore(null);
        }
        return next;
      });
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  // Connect to current 1-hour session Presence channel & hydrate persistent DB board
  useEffect(() => {
    let alive = true;
    const saved = loadKothProgress(session.slotKey);
    bestRunRef.current = saved.best;
    runsRef.current = saved.runs;
    setBestRun(saved.best);
    setRunsCount(saved.runs);

    const refreshDb = async () => {
      const rows = await fetchLiveArenaLeaderboard('koth', session.slotKey, game.id);
      if (!alive) return;
      setDbRows(rows);
      const mine = rows.find((r) => r.player_key === selfId);
      if (mine && mine.primary_score > bestRunRef.current) {
        bestRunRef.current = mine.primary_score;
        runsRef.current = Math.max(runsRef.current, mine.runs);
        saveKothProgress(session.slotKey, bestRunRef.current, runsRef.current);
        setBestRun(bestRunRef.current);
        setRunsCount(runsRef.current);
      }
    };

    void refreshDb();
    const pollId = window.setInterval(() => void refreshDb(), 15000);

    const client = new LiveSessionClient(
      'reflexa-koth',
      session.slotKey,
      game.id,
      selfId,
      selfName,
      (list) => setPlayers(list)
    );
    clientRef.current = client;
    client.connect(saved.best, saved.runs);
    return () => {
      alive = false;
      window.clearInterval(pollId);
      client.disconnect();
      clientRef.current = null;
    };
  }, [game.id, selfId, selfName, session.slotKey]);

  const handleRestart = useCallback(() => {
    if (phaseRef.current !== 'playing') return;
    arcadeAudio.unlock();
    setLastRunScore(null);
    setRunScore(0);
    setIsPlaying(true);
    clientRef.current?.update(
      {
        primaryScore: bestRunRef.current,
        currentScore: 0,
        combo: 0,
        isPlaying: true,
        runs: runsRef.current,
      },
      true
    );
    instanceRef.current?.restart();
    instanceRef.current?.triggerAction();
  }, []);

  // Mount session game canvas (only during 'playing' phase)
  useEffect(() => {
    if (session.phase !== 'playing') return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let cancelled = false;
    let activeInst: MiniGameInstance | null = null;
    let ro: ResizeObserver | null = null;

    game.loadFactory().then((factory) => {
      if (cancelled) return;
      const inst = factory(canvas, {
        onStarted: () => {
          if (cancelled) return;
          setLastRunScore(null);
          setIsPlaying(true);
          clientRef.current?.update(
            {
              primaryScore: bestRunRef.current,
              currentScore: 0,
              combo: 0,
              isPlaying: true,
              runs: runsRef.current,
            },
            true
          );
        },
        onScoreChange: (sc, c) => {
          if (cancelled) return;
          setRunScore(sc);
          const peak = Math.max(bestRunRef.current, sc);
          if (peak > bestRunRef.current) {
            bestRunRef.current = peak;
            setBestRun(peak);
          }
          clientRef.current?.update({
            primaryScore: peak,
            currentScore: sc,
            combo: c,
            isPlaying: true,
            runs: runsRef.current,
          });
        },
        onGameOver: (summary) => {
          if (cancelled) return;
          const sc = Math.max(0, Math.floor(summary.score));
          const peak = Math.max(bestRunRef.current, sc);
          bestRunRef.current = peak;
          runsRef.current += 1;
          saveKothProgress(session.slotKey, peak, runsRef.current);
          setBestRun(peak);
          setRunsCount(runsRef.current);
          setRunScore(0);
          setIsPlaying(false);
          setLastRunScore(sc);
          clientRef.current?.update(
            {
              primaryScore: peak,
              currentScore: 0,
              combo: 0,
              isPlaying: false,
              runs: runsRef.current,
            },
            true
          );

          if (peak > 0) {
            void submitLiveArenaScore({
              mode: 'koth',
              slotKey: session.slotKey,
              gameId: game.id,
              playerKey: selfId,
              userId: user?.id ?? null,
              nickname: selfName,
              score: peak,
              runs: runsRef.current,
            }).then((ok) => {
              if (ok) {
                void fetchLiveArenaLeaderboard('koth', session.slotKey, game.id).then(setDbRows);
              }
            });
          }
        },
      });

      activeInst = inst;
      instanceRef.current = inst;
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) inst.resize(rect.width, rect.height);

      ro = new ResizeObserver(() => {
        if (cancelled) return;
        const r = container.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) inst.resize(r.width, r.height);
      });
      ro.observe(container);
    });

    return () => {
      cancelled = true;
      ro?.disconnect();
      activeInst?.destroy();
      instanceRef.current = null;
    };
  }, [game, session.phase, session.sessionId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onBackToHub();
        return;
      }
      if ((e.code === 'Space' || e.code === 'ArrowUp') && phaseRef.current === 'playing') {
        if (game.id === 'reverse-reflex' && lastRunRef.current === null && e.code === 'ArrowUp') return;
        if (e.repeat) return;
        e.preventDefault();
        if (lastRunRef.current !== null) {
          handleRestart();
        } else {
          instanceRef.current?.triggerAction();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleRestart, onBackToHub]);

  const liveBest = Math.max(bestRun, isPlaying ? runScore : 0);
  const sortedPlayers = useMemo(() => {
    return mergePersistentAndLivePlayers(
      dbRows,
      players,
      selfId,
      liveBest,
      runScore,
      isPlaying,
      selfName,
      runsCount
    );
  }, [dbRows, isPlaying, liveBest, players, runScore, runsCount, selfId, selfName]);

  const king = sortedPlayers[0] ?? null;

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#D8DCE2] dark:bg-[#0D0F14] text-zinc-900 dark:text-zinc-50 overflow-hidden select-none">
      {/* Header */}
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

        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/45 bg-amber-500/15 px-1.5 sm:px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-amber-700 dark:text-amber-300 shrink-0">
            <Crown className="h-3 w-3" />
            <span className="hidden sm:inline">{lang === 'en' ? 'KING OF THE HILL' : 'TEPENİN KRALI'}</span>
          </span>
          <span className="font-display text-xs sm:text-base font-bold truncate">
            {gt.title}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 sm:px-2.5 py-0.5 font-mono-num text-[11px] sm:text-xs font-extrabold shrink-0 ${
              session.phase === 'playing' && session.secRemaining <= 15
                ? 'border-rose-500/60 bg-rose-500/15 text-rose-500 animate-pulse'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            }`}
          >
            <Timer className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
            <span>{formatCountdown(session.msRemaining)}</span>
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleMute}
          aria-label={muted ? t.unmute : t.mute}
          className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800"
        >
          {muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </header>

      {/* Mobile Compact Live Strip */}
      <div className="lg:hidden flex items-center gap-2 overflow-x-auto no-scrollbar border-b border-zinc-300/60 dark:border-zinc-800 bg-white/85 dark:bg-[#111319] px-3 py-1.5 text-xs shrink-0">
        {sortedPlayers.slice(0, 8).map((p, idx) => (
          <div
            key={p.id}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 shrink-0 ${
              idx === 0
                ? 'border-amber-500/55 bg-amber-500/15 text-amber-800 dark:text-amber-300 font-bold'
                : p.id === selfId
                  ? 'border-emerald-500/55 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold'
                  : 'border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
            }`}
          >
            <span>{idx === 0 ? '👑' : `#${idx + 1}`}</span>
            <span className="max-w-[76px] truncate">{p.name}</span>
            <span className="font-mono-num font-bold">{formatNumber(p.primaryScore, lang)}</span>
          </div>
        ))}
      </div>

      {/* Main Split Area */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div ref={containerRef} className="relative flex-1 h-full bg-[#F4F4F5] dark:bg-[#0D0F14]">
          {session.phase === 'intermission' ? (
            <div className="flex h-full w-full items-center justify-center p-4">
              <div className="w-full max-w-md rounded-2xl border border-amber-500/50 bg-white dark:bg-[#111113] p-6 text-center text-zinc-900 dark:text-white shadow-2xl animate-modal-in space-y-4">
                <Crown className="mx-auto h-12 w-12 text-amber-500 dark:text-amber-400" />
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                    {lang === 'en' ? 'HOURLY CROWN WINNER' : 'BU SAATİN KRALI'}
                  </div>
                  <h2 className="mt-1 font-display text-2xl font-black">
                    {king && king.primaryScore > 0 ? king.name : '—'}
                  </h2>
                  {king && king.primaryScore > 0 && (
                    <div className="mt-1 font-mono-num text-3xl font-black text-amber-600 dark:text-amber-400">
                      {formatNumber(king.primaryScore, lang)}
                    </div>
                  )}
                </div>
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900/70 px-4 py-2.5 text-xs text-zinc-600 dark:text-zinc-300">
                  {lang === 'en'
                    ? `Next random game starts in ${session.secRemaining}s…`
                    : `Yeni rastgele oyun ${session.secRemaining}sn içinde başlıyor…`}
                </div>
              </div>
            </div>
          ) : (
            <>
              <canvas
                key={`koth-${session.sessionId}-${game.id}`}
                ref={canvasRef}
                onPointerDown={(e) => {
                  if (!e.isPrimary) return;
                  if (e.pointerType === 'mouse' && e.button !== 0) return;
                  if (lastRunScore !== null) return;
                  instanceRef.current?.triggerAction();
                }}
                className="block h-full w-full touch-canvas cursor-pointer"
              />

              {lastRunScore !== null && (
                <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
                  <div className="w-full max-w-sm rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#111113] p-6 text-center text-zinc-900 dark:text-white shadow-2xl animate-modal-in space-y-4">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                        {lang === 'en' ? 'Hourly Best Run' : 'Saatlik En İyi Skorun'}
                      </div>
                      <div className="mt-1 font-mono-num text-4xl font-black">
                        {formatNumber(bestRun, lang)}
                      </div>
                      <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                        {lang === 'en'
                          ? `Last run: ${formatNumber(lastRunScore, lang)} · ${formatCountdown(session.msRemaining)} left`
                          : `Son tur: ${formatNumber(lastRunScore, lang)} · ${formatCountdown(session.msRemaining)} kaldı`}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleRestart}
                      className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-extrabold transition-colors"
                    >
                      <RotateCcw className="h-4 w-4" />
                      <span>{lang === 'en' ? 'Try Again (Space)' : 'Tekrar Dene (Space)'}</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Desktop Right-Side KotH Scoreboard */}
        <aside className="hidden lg:flex w-72 xl:w-80 shrink-0 flex-col border-l border-zinc-300/80 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113]">
          <div className="flex items-center justify-between border-b border-zinc-300/70 dark:border-zinc-800 px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider">
              <Crown className="h-3.5 w-3.5 text-amber-500" />
              <span>{lang === 'en' ? 'Hourly Best' : 'Saatlik En İyiler'}</span>
            </div>
            <span className="inline-flex items-center gap-1 rounded-lg bg-zinc-200 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 px-2 py-1 font-mono-num text-xs font-bold">
              <Users className="h-3.5 w-3.5 text-amber-500" />
              <span>{sortedPlayers.length}</span>
            </span>
          </div>

          <div className="border-b border-zinc-300/60 dark:border-zinc-800 bg-amber-500/8 px-3.5 py-1.5 font-mono-num text-[10px] font-bold text-amber-800 dark:text-amber-300">
            {lang === 'en'
              ? 'Hour End GP: #1 +120 · #2 +75 · #3 +50 (3+ players)'
              : 'Saat Sonu GP: #1 +120 · #2 +75 · #3 +50 (3+ oyuncu)'}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {sortedPlayers.map((p, idx) => {
              const isMe = p.id === selfId;
              const pUid = p.id.startsWith('u-') ? p.id.slice(2) : null;
              return (
                <div
                  key={p.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-all duration-150 ${
                    idx === 0 && p.primaryScore > 0
                      ? 'border-amber-500/55 bg-amber-500/15'
                      : isMe
                        ? 'border-emerald-500/50 bg-emerald-500/10'
                        : 'border-zinc-300/60 dark:border-zinc-800 bg-white/75 dark:bg-zinc-900/60'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono-num text-xs font-extrabold w-6 shrink-0 text-center">
                      {idx === 0 ? '👑' : `#${idx + 1}`}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 truncate text-xs font-bold">
                        <span className="truncate">{p.name}</span>
                        <GlobalRankBadge rank={getCachedGlobalRank(pUid, p.name)} size="xs" />
                        {p.isPlaying && (
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 shrink-0 animate-pulse" />
                        )}
                      </div>
                      {p.isPlaying && p.currentScore > 0 && (
                        <div className="font-mono-num text-[10px] text-zinc-500">
                          {lang === 'en' ? 'Live' : 'Canlı'}: {formatNumber(p.currentScore, lang)}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="font-mono-num text-sm font-black shrink-0">
                    {formatNumber(p.primaryScore, lang)}
                  </span>
                </div>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}
