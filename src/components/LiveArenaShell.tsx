import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Crown,
  Flame,
  Radio,
  RotateCcw,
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
  getCurrentHourlyRushSlot,
  LiveSessionClient,
  mergePersistentAndLivePlayers,
  submitLiveArenaScore,
  type LiveSessionPlayer,
  type PersistentArenaRow,
} from '../services/liveArena';
import { getCachedGlobalRank } from '../services/leaderboard';
import { GlobalRankBadge } from './GlobalRankBadge';

interface LiveArenaShellProps {
  muted: boolean;
  onToggleMute: () => void;
  onBackToHub: () => void;
}

const HOURLY_RUSH_KEY = 'reflexa_hourly_rush_v1';

function loadHourlyProgress(slotKey: string): { total: number; runs: number } {
  try {
    const raw = localStorage.getItem(HOURLY_RUSH_KEY);
    if (!raw) return { total: 0, runs: 0 };
    const parsed = JSON.parse(raw) as { slotKey?: string; total?: number; runs?: number };
    if (parsed.slotKey !== slotKey) return { total: 0, runs: 0 };
    return { total: Number(parsed.total) || 0, runs: Number(parsed.runs) || 0 };
  } catch {
    return { total: 0, runs: 0 };
  }
}

function saveHourlyProgress(slotKey: string, total: number, runs: number): void {
  try {
    localStorage.setItem(HOURLY_RUSH_KEY, JSON.stringify({ slotKey, total, runs }));
  } catch {
    // ignore
  }
}

export function LiveArenaShell({
  muted,
  onToggleMute,
  onBackToHub,
}: LiveArenaShellProps) {
  const { t, lang } = useLanguage();
  const { user, username } = useAuth();

  const [slot, setSlot] = useState(() => getCurrentHourlyRushSlot());
  const game = slot.game;
  const gt = t.games[game.id];

  const fallbackId = useMemo(() => getOrCreateGuestSessionId('rush'), []);
  const selfId = user?.id ? `u-${user.id}` : fallbackId;
  const selfName = username || getOrCreateGuestDisplayName('guest', lang);

  const initialSaved = useMemo(() => loadHourlyProgress(slot.slotKey), [slot.slotKey]);
  const [savedTotal, setSavedTotal] = useState(initialSaved.total);
  const [runsCount, setRunsCount] = useState(initialSaved.runs);
  const [runScore, setRunScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [players, setPlayers] = useState<LiveSessionPlayer[]>([]);
  const [dbRows, setDbRows] = useState<PersistentArenaRow[]>([]);
  const [lastRun, setLastRun] = useState<{ score: number; maxCombo: number } | null>(null);
  const [msLeft, setMsLeft] = useState(slot.msRemaining);

  const clientRef = useRef<LiveSessionClient | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const savedTotalRef = useRef(savedTotal);
  savedTotalRef.current = savedTotal;
  const runsRef = useRef(runsCount);
  runsRef.current = runsCount;
  const lastRunRef = useRef(lastRun);
  lastRunRef.current = lastRun;

  // Hourly slot rotation ticker
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = getCurrentHourlyRushSlot();
      setMsLeft(next.msRemaining);
      if (next.slotKey !== slot.slotKey) {
        setSlot(next);
        setDbRows([]);
        setPlayers([]);
        setSavedTotal(0);
        setRunsCount(0);
        setRunScore(0);
        setCombo(0);
        setIsPlaying(false);
        setLastRun(null);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [slot.slotKey]);

  // Connect to hourly Score Rush presence channel & hydrate persistent DB board
  useEffect(() => {
    let alive = true;
    const saved = loadHourlyProgress(slot.slotKey);
    setSavedTotal(saved.total);
    setRunsCount(saved.runs);

    const refreshDb = async () => {
      const rows = await fetchLiveArenaLeaderboard('rush', slot.slotKey, game.id);
      if (!alive) return;
      setDbRows(rows);
      const mine = rows.find((r) => r.player_key === selfId);
      if (mine && mine.primary_score > savedTotalRef.current) {
        savedTotalRef.current = mine.primary_score;
        runsRef.current = Math.max(runsRef.current, mine.runs);
        saveHourlyProgress(slot.slotKey, savedTotalRef.current, runsRef.current);
        setSavedTotal(savedTotalRef.current);
        setRunsCount(runsRef.current);
      }
    };

    void refreshDb();
    const pollId = window.setInterval(() => void refreshDb(), 15000);

    const client = new LiveSessionClient(
      'reflexa-hourly-rush',
      slot.slotKey,
      game.id,
      selfId,
      selfName,
      (list) => setPlayers(list)
    );
    clientRef.current = client;
    client.connect(saved.total, saved.runs);
    return () => {
      alive = false;
      window.clearInterval(pollId);
      client.disconnect();
      clientRef.current = null;
    };
  }, [game.id, selfId, selfName, slot.slotKey]);

  const handleRestart = useCallback(() => {
    arcadeAudio.unlock();
    setLastRun(null);
    setRunScore(0);
    setCombo(0);
    setIsPlaying(true);
    clientRef.current?.update(
      {
        primaryScore: savedTotalRef.current,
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

  // Mount hourly game canvas
  useEffect(() => {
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
          setLastRun(null);
          setIsPlaying(true);
          clientRef.current?.update(
            {
              primaryScore: savedTotalRef.current,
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
          setCombo(c);
          clientRef.current?.update({
            primaryScore: savedTotalRef.current + sc,
            currentScore: sc,
            combo: c,
            isPlaying: true,
            runs: runsRef.current,
          });
        },
        onGameOver: (summary) => {
          if (cancelled) return;
          const earned = Math.max(0, Math.floor(summary.score));
          const nextTotal = savedTotalRef.current + earned;
          const nextRuns = runsRef.current + 1;
          savedTotalRef.current = nextTotal;
          runsRef.current = nextRuns;
          saveHourlyProgress(slot.slotKey, nextTotal, nextRuns);
          setSavedTotal(nextTotal);
          setRunsCount(nextRuns);
          setRunScore(0);
          setCombo(0);
          setIsPlaying(false);
          setLastRun({ score: earned, maxCombo: summary.maxCombo });

          clientRef.current?.update(
            {
              primaryScore: nextTotal,
              currentScore: 0,
              combo: 0,
              isPlaying: false,
              runs: nextRuns,
            },
            true
          );

          if (nextTotal > 0) {
            void submitLiveArenaScore({
              mode: 'rush',
              slotKey: slot.slotKey,
              gameId: game.id,
              playerKey: selfId,
              userId: user?.id ?? null,
              nickname: selfName,
              score: nextTotal,
              runs: nextRuns,
            }).then((ok) => {
              if (ok) {
                void fetchLiveArenaLeaderboard('rush', slot.slotKey, game.id).then(setDbRows);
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
  }, [game, slot.slotKey]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onBackToHub();
        return;
      }
      if (e.code === 'Space' || e.code === 'ArrowUp') {
        if (game.id === 'reverse-reflex' && !lastRunRef.current && e.code === 'ArrowUp') return;
        if (e.repeat) return;
        e.preventDefault();
        if (lastRunRef.current) {
          handleRestart();
        } else {
          instanceRef.current?.triggerAction();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleRestart, onBackToHub]);

  const liveTotal = savedTotal + (isPlaying ? runScore : 0);
  const sortedPlayers = useMemo(() => {
    return mergePersistentAndLivePlayers(
      dbRows,
      players,
      selfId,
      liveTotal,
      runScore,
      isPlaying,
      selfName,
      runsCount
    );
  }, [dbRows, isPlaying, liveTotal, players, runScore, runsCount, selfId, selfName]);

  const myRank = sortedPlayers.findIndex((p) => p.id === selfId) + 1;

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
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/45 bg-amber-500/15 px-1.5 sm:px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-700 dark:text-amber-300 shrink-0">
            <Radio className="h-3 w-3 animate-pulse" />
            <span className="hidden sm:inline">{lang === 'en' ? 'SCORE RUSH' : 'SKOR YARIŞI'}</span>
          </span>
          <span className="font-display text-xs sm:text-base font-bold truncate">
            {gt.title}
          </span>
          <span className="font-mono-num text-sm sm:text-lg font-black text-emerald-600 dark:text-emerald-400 shrink-0">
            {formatNumber(liveTotal, lang)}
          </span>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <span
            title={lang === 'en' ? 'Next game rotation' : 'Sonraki oyun değişimi'}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-300/60 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 px-2 h-9 sm:h-10 font-mono-num text-[10px] sm:text-[11px] font-semibold text-zinc-600 dark:text-zinc-400"
          >
            <Clock className="h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0" />
            <span>{formatCountdown(msLeft)}</span>
          </span>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? t.unmute : t.mute}
            className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800"
          >
            {muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Mobile Compact Live Ticker Strip */}
      <div className="lg:hidden flex items-center gap-2 overflow-x-auto no-scrollbar border-b border-zinc-300/60 dark:border-zinc-800 bg-white/85 dark:bg-[#111319] px-3 py-1.5 text-xs shrink-0">
        {sortedPlayers.slice(0, 8).map((p, idx) => (
          <div
            key={p.id}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 shrink-0 ${
              p.id === selfId
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold'
                : idx === 0
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300 font-bold'
                  : 'border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
            }`}
          >
            <span className="font-mono-num text-[10px] opacity-80">
              {idx === 0 ? '👑' : `#${idx + 1}`}
            </span>
            <span className="max-w-[76px] truncate">{p.name}</span>
            <span className="font-mono-num font-bold">
              {formatNumber(p.primaryScore, lang)}
            </span>
          </div>
        ))}
      </div>

      {/* Split Arena */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        <div ref={containerRef} className="relative flex-1 h-full bg-[#F4F4F5] dark:bg-[#0D0F14]">
          <canvas
            key={`rush-${slot.slotKey}-${game.id}`}
            ref={canvasRef}
            onPointerDown={(e) => {
              if (!e.isPrimary) return;
              if (e.pointerType === 'mouse' && e.button !== 0) return;
              if (lastRun) return;
              instanceRef.current?.triggerAction();
            }}
            className="block h-full w-full touch-canvas cursor-pointer"
          />

          {/* Compact Live Rank Pill */}
          {isPlaying && myRank > 0 && (
            <div className="pointer-events-none absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-zinc-950/75 px-3 py-1 text-xs font-bold text-white backdrop-blur-sm">
              {myRank === 1 ? (
                <Crown className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Flame className="h-3.5 w-3.5 text-emerald-400" />
              )}
              <span className="font-mono-num">#{myRank}</span>
              <span className="text-emerald-400 font-mono-num">+{formatNumber(runScore, lang)}</span>
              {combo >= 2 && <span className="text-amber-400 font-mono-num">· x{combo}</span>}
            </div>
          )}

          {/* Fast Re-entry Overlay (adds to hourly total!) */}
          {lastRun && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
              <div className="w-full max-w-sm rounded-2xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#111113] p-6 text-center text-zinc-900 dark:text-white shadow-2xl animate-modal-in space-y-4">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                    +{formatNumber(lastRun.score, lang)} {lang === 'en' ? 'ADDED TO TOTAL' : 'TOPLAMA EKLENDİ'}
                  </div>
                  <div className="mt-2 font-mono-num text-4xl font-black">
                    {formatNumber(savedTotal, lang)}
                  </div>
                  <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                    {lang === 'en'
                      ? `Rank #${myRank || 1} · ${runsCount} runs this hour`
                      : `Sıra #${myRank || 1} · Bu saat ${runsCount} tur`}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRestart}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-extrabold transition-colors"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>{lang === 'en' ? 'Continue Rush (Space)' : 'Devam Et (Space)'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Desktop Right-Side Live Score Rush Board */}
        <aside className="hidden lg:flex w-72 xl:w-80 shrink-0 flex-col border-l border-zinc-300/80 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113]">
          <div className="flex items-center justify-between border-b border-zinc-300/70 dark:border-zinc-800 px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
              <span>{lang === 'en' ? 'Hourly Totals' : 'Saatlik Toplam'}</span>
            </div>
            <span className="inline-flex items-center gap-1 rounded-lg bg-zinc-200 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 px-2 py-1 font-mono-num text-xs font-bold">
              <Users className="h-3.5 w-3.5 text-amber-500" />
              <span>{sortedPlayers.length}</span>
            </span>
          </div>

          <div className="border-b border-zinc-300/60 dark:border-zinc-800 bg-amber-500/8 px-3.5 py-1.5 font-mono-num text-[10px] font-bold text-amber-800 dark:text-amber-300">
            {lang === 'en'
              ? 'Hour End GP: #1 +110 · #2 +70 · #3 +45 (3+ players)'
              : 'Saat Sonu GP: #1 +110 · #2 +70 · #3 +45 (3+ oyuncu)'}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {sortedPlayers.map((p, idx) => {
              const isMe = p.id === selfId;
              const pUid = p.id.startsWith('u-') ? p.id.slice(2) : null;
              return (
                <div
                  key={p.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-all duration-150 ${
                    isMe
                      ? 'border-emerald-500/55 bg-emerald-500/12'
                      : idx === 0
                        ? 'border-amber-500/50 bg-amber-500/12'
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
                        <div className="font-mono-num text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                          +{formatNumber(p.currentScore, lang)}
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
