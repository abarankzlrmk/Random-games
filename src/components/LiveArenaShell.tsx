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
import {
  formatCountdown,
  getMsUntilNextUtcMidnight,
  getTodayDailyChallenge,
  recordDailyChallengeRun,
} from '../utils/dailyChallenge';
import { LiveArenaClient, type LiveArenaPlayer } from '../services/liveArena';

interface LiveArenaShellProps {
  muted: boolean;
  onToggleMute: () => void;
  onBackToHub: () => void;
}

export function LiveArenaShell({
  muted,
  onToggleMute,
  onBackToHub,
}: LiveArenaShellProps) {
  const { t, lang } = useLanguage();
  const { user, username, recordSignedInRun } = useAuth();
  const daily = useMemo(() => getTodayDailyChallenge(), []);
  const game = daily.game;
  const gt = t.games[game.id];

  const fallbackId = useMemo(() => `live-${Math.random().toString(36).slice(2, 8)}`, []);
  const selfId = user?.id ? `u-${user.id}` : fallbackId;
  const selfName = username || (lang === 'en' ? 'Guest' : 'Misafir');

  const [alivePlayers, setAlivePlayers] = useState<LiveArenaPlayer[]>([]);
  const [totalConnected, setTotalConnected] = useState(1);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [isAlive, setIsAlive] = useState(false);
  const [bestLiveRank, setBestLiveRank] = useState<number | null>(null);
  const [lastResult, setLastResult] = useState<{
    score: number;
    maxCombo: number;
    peakRank: number | null;
    reason?: string;
  } | null>(null);
  const [countdown, setCountdown] = useState(() => formatCountdown(getMsUntilNextUtcMidnight()));

  const clientRef = useRef<LiveArenaClient | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const bestRankRef = useRef<number | null>(null);
  const isAliveRef = useRef(false);
  const lastResultRef = useRef(lastResult);
  lastResultRef.current = lastResult;

  // Countdown until next daily shared game rotation
  useEffect(() => {
    const id = window.setInterval(() => {
      setCountdown(formatCountdown(getMsUntilNextUtcMidnight()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Connect to Live Arena Realtime Presence channel
  useEffect(() => {
    const client = new LiveArenaClient(
      daily.dateKey,
      game.id,
      selfId,
      selfName,
      (list, total) => {
        setAlivePlayers(list);
        setTotalConnected(total);
        if (isAliveRef.current) {
          const myIdx = list.findIndex((p) => p.id === selfId);
          if (myIdx >= 0) {
            const rank = myIdx + 1;
            if (bestRankRef.current === null || rank < bestRankRef.current) {
              bestRankRef.current = rank;
              setBestLiveRank(rank);
            }
          }
        }
      }
    );
    clientRef.current = client;
    client.connect();
    return () => {
      client.disconnect();
      clientRef.current = null;
    };
  }, [daily.dateKey, game.id, selfId, selfName]);

  const handleRestart = useCallback(() => {
    arcadeAudio.unlock();
    setLastResult(null);
    setScore(0);
    setCombo(0);
    bestRankRef.current = null;
    setBestLiveRank(null);
    isAliveRef.current = true;
    setIsAlive(true);
    clientRef.current?.updateRun(0, 0, true, true);
    instanceRef.current?.restart();
    instanceRef.current?.triggerAction();
  }, []);

  // Mount today's shared game canvas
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
          setLastResult(null);
          bestRankRef.current = null;
          setBestLiveRank(null);
          isAliveRef.current = true;
          setIsAlive(true);
          clientRef.current?.updateRun(0, 0, true, true);
        },
        onScoreChange: (sc, c) => {
          if (cancelled) return;
          setScore(sc);
          setCombo(c);
          if (isAliveRef.current) {
            clientRef.current?.updateRun(sc, c, true);
          }
        },
        onGameOver: (summary) => {
          if (cancelled) return;
          const finalScore = Math.max(0, Math.floor(summary.score));
          // Immediately remove self from Live Scoreboard!
          isAliveRef.current = false;
          setIsAlive(false);
          clientRef.current?.updateRun(0, 0, false, true);

          setLastResult({
            score: finalScore,
            maxCombo: summary.maxCombo,
            peakRank: bestRankRef.current,
            reason: summary.reason,
          });

          if (finalScore > 0) {
            recordDailyChallengeRun(game.id, finalScore);
            if (user && username) {
              void recordSignedInRun(game.id, finalScore, summary.maxCombo, {
                durationMs: 5000,
                actionsCount: Math.max(1, summary.maxCombo + 2),
                mode: 'daily',
                dailyDate: daily.dateKey,
              });
            }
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
  }, [daily.dateKey, game, recordSignedInRun, user, username]);

  // Keyboard bindings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onBackToHub();
        return;
      }
      if (e.code === 'Space' || e.code === 'ArrowUp') {
        if (e.repeat) return;
        e.preventDefault();
        if (lastResultRef.current) {
          handleRestart();
        } else {
          instanceRef.current?.triggerAction();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleRestart, onBackToHub]);

  const myLiveRank = alivePlayers.findIndex((p) => p.id === selfId) + 1;

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#D8DCE2] dark:bg-[#0D0F14] text-zinc-900 dark:text-zinc-50 overflow-hidden select-none">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-300/80 dark:border-white/[0.07] bg-[#E2E5EA]/90 dark:bg-[#0D0F14]/90 backdrop-blur-md px-3 sm:px-4 min-h-[58px] z-20">
        <button
          type="button"
          onClick={onBackToHub}
          className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800 px-2.5 text-xs font-medium"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden sm:inline">{t.backToHub}</span>
        </button>

        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/45 bg-rose-500/15 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-rose-600 dark:text-rose-400 shrink-0">
            <Radio className="h-3 w-3 animate-pulse" />
            <span>{lang === 'en' ? 'LIVE ARENA' : 'CANLI ARENA'}</span>
          </span>
          <span className="font-display text-sm sm:text-base font-bold truncate">
            {gt.title}
          </span>
          {isAlive && (
            <span className="font-mono-num text-base sm:text-lg font-black text-emerald-600 dark:text-emerald-400 shrink-0">
              {formatNumber(score, lang)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="hidden md:inline-flex items-center gap-1 rounded-lg border border-zinc-300/60 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 px-2.5 h-10 font-mono-num text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
            <Clock className="h-3.5 w-3.5" />
            <span>{countdown}</span>
          </span>
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? t.unmute : t.mute}
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800"
          >
            {muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Mobile Compact Live Ticker Strip (< lg) */}
      <div className="lg:hidden flex items-center gap-2 overflow-x-auto no-scrollbar border-b border-zinc-300/60 dark:border-zinc-800 bg-white/85 dark:bg-[#111319] px-3 py-1.5 text-xs shrink-0">
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono-num text-[10px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
          <span>{alivePlayers.length}</span>
        </span>
        {alivePlayers.length === 0 ? (
          <span className="text-[11px] text-zinc-500">
            {lang === 'en'
              ? 'Start playing to take live #1!'
              : 'Oyuna başla ve canlı #1 ol!'}
          </span>
        ) : (
          alivePlayers.slice(0, 8).map((p, idx) => (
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
                {formatNumber(p.id === selfId ? score : p.score, lang)}
              </span>
            </div>
          ))
        )}
      </div>

      {/* Main Split Area: Game Canvas (Left) + Live Survival Scoreboard (Right on Desktop) */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Game Canvas */}
        <div ref={containerRef} className="relative flex-1 h-full bg-[#0D0F14]">
          <canvas
            ref={canvasRef}
            onPointerDown={(e) => {
              if (!e.isPrimary) return;
              if (e.pointerType === 'mouse' && e.button !== 0) return;
              if (lastResult) return;
              instanceRef.current?.triggerAction();
            }}
            className="block h-full w-full touch-canvas cursor-pointer"
          />

          {/* Compact Live Rank Badge while playing */}
          {isAlive && myLiveRank > 0 && (
            <div className="pointer-events-none absolute left-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-zinc-950/75 px-3 py-1 text-xs font-bold text-white backdrop-blur-sm">
              {myLiveRank === 1 ? (
                <Crown className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <Flame className="h-3.5 w-3.5 text-emerald-400" />
              )}
              <span className="font-mono-num">
                {lang === 'en' ? `Live #${myLiveRank}` : `Canlı #${myLiveRank}`}
              </span>
              {combo >= 2 && (
                <span className="text-amber-400 font-mono-num">· x{combo}</span>
              )}
            </div>
          )}

          {/* Game Over Overlay (Instant Re-entry!) */}
          {lastResult && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4">
              <div className="w-full max-w-sm rounded-2xl border border-zinc-700 bg-[#111113] p-6 text-center text-white shadow-2xl animate-modal-in space-y-4">
                <div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-3 py-0.5 text-[11px] font-bold text-rose-300">
                    {lang === 'en'
                      ? 'Eliminated from Live Board'
                      : 'Canlı Tablodan Düştün'}
                  </span>
                  <div className="mt-3 font-mono-num text-4xl font-black">
                    {formatNumber(lastResult.score, lang)}
                  </div>
                  {lastResult.reason && (
                    <p className="mt-1 text-xs text-zinc-400">{lastResult.reason}</p>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 text-xs">
                  <div>
                    <div className="text-[10px] uppercase text-zinc-500">
                      {lang === 'en' ? 'Peak Live Rank' : 'Canlı Zirve'}
                    </div>
                    <div className="mt-0.5 font-mono-num text-base font-extrabold text-amber-400">
                      {bestLiveRank ? `#${bestLiveRank}` : '—'}
                    </div>
                  </div>
                  <div className="border-l border-zinc-800">
                    <div className="text-[10px] uppercase text-zinc-500">
                      {lang === 'en' ? 'Max Combo' : 'Maks Kombo'}
                    </div>
                    <div className="mt-0.5 font-mono-num text-base font-extrabold">
                      x{lastResult.maxCombo}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRestart}
                  className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-sm font-extrabold transition-colors"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>{lang === 'en' ? 'Jump Back In (Space)' : 'Tekrar Gir (Space)'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Desktop Right-Side Live Survival Scoreboard */}
        <aside className="hidden lg:flex w-72 xl:w-80 shrink-0 flex-col border-l border-zinc-300/80 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113]">
          <div className="flex items-center justify-between border-b border-zinc-300/70 dark:border-zinc-800 px-4 py-3">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider">
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                <span>{lang === 'en' ? 'Live Now' : 'Anlık Oynayanlar'}</span>
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-500">
                {lang === 'en'
                  ? 'Fail = instant removal from board'
                  : 'Yanan oyuncu tablodan anında silinir'}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-lg bg-zinc-200 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 px-2 py-1 font-mono-num text-xs font-bold">
              <Users className="h-3.5 w-3.5 text-emerald-500" />
              <span>{alivePlayers.length}/{totalConnected}</span>
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {alivePlayers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-400/50 dark:border-zinc-800 py-10 px-4 text-center space-y-1">
                <Crown className="mx-auto h-6 w-6 text-amber-500/60" />
                <p className="text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                  {lang === 'en' ? 'Arena is open!' : 'Arena boş!'}
                </p>
                <p className="text-[11px] text-zinc-500">
                  {lang === 'en'
                    ? 'Tap to start and claim live #1.'
                    : 'Başla ve canlı 1. sıraya otur.'}
                </p>
              </div>
            ) : (
              alivePlayers.map((p, idx) => {
                const isMe = p.id === selfId;
                const displayScore = isMe ? score : p.score;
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
                        <div className="truncate text-xs font-bold">
                          {p.name}
                          {isMe && (
                            <span className="ml-1 text-[10px] text-emerald-600 dark:text-emerald-400">
                              ({t.youBadge})
                            </span>
                          )}
                        </div>
                        {p.combo >= 2 && (
                          <div className="font-mono-num text-[10px] text-amber-600 dark:text-amber-400 font-semibold">
                            x{p.combo} kombo
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="font-mono-num text-sm font-black shrink-0">
                      {formatNumber(displayScore, lang)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
