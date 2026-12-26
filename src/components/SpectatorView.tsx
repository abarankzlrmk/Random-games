import { useEffect, useRef, useState } from 'react';
import { Eye, Flame, Loader2, Trophy } from 'lucide-react';
import { getGameById } from '../games/gamesRegistry';
import type { GameId, MiniGameInstance } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { formatNumber } from '../utils/format';
import { installScopedSeed } from '../utils/prng';
import {
  resetChaosModifiers,
  setActiveChaosModifiers,
  type ChaosModifiers,
} from '../utils/chaos';
import { arcadeAudio } from '../utils/audio';
import {
  dispatchReplayKey,
  dispatchReplayPointer,
  installDeterministicClock,
  isGameFastForwarding,
  type DeterministicClockHandle,
} from '../utils/gameClock';
import type {
  ReplayInputEvent,
  SpectateFeed,
  SpectatePacket,
  SpectateSyncPayload,
} from '../utils/spectatorStream';

export interface SpectateTargetOption {
  id: string;
  name: string;
  score: number;
}

interface SpectatorViewProps {
  targetId: string;
  targetName: string;
  targetScore: number;
  feed: SpectateFeed;
  onRequestSync?: () => void;
  onLiveScore?: (score: number) => void;
  targets?: SpectateTargetOption[];
  selectedTargetId?: string | null;
  onSelectTarget?: (id: string) => void;
  onShowResults: () => void;
  statusBanner?: string | null;
  actionLabel?: string | null;
  actionLoading?: boolean;
  onAction?: () => void;
}

interface ActiveStreamMeta {
  streamId: string;
  playerName: string;
  gameId: GameId;
  seed: string;
  simW: number;
  simH: number;
  roundIndex: number;
  totalRounds: number;
  baseScore: number;
  chaos?: ChaosModifiers | null;
}

export function SpectatorView({
  targetId,
  targetName,
  targetScore,
  feed,
  onRequestSync,
  onLiveScore,
  targets,
  selectedTargetId,
  onSelectTarget,
  onShowResults,
  statusBanner,
  actionLabel,
  actionLoading,
  onAction,
}: SpectatorViewProps) {
  const { lang } = useLanguage();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [streamMeta, setStreamMeta] = useState<ActiveStreamMeta | null>(null);
  const [simSize, setSimSize] = useState<{ w: number; h: number }>({ w: 800, h: 520 });
  const [fitScale, setFitScale] = useState(1);
  const [liveScore, setLiveScore] = useState(targetScore);
  const [liveCombo, setLiveCombo] = useState(0);
  const [frozenEnded, setFrozenEnded] = useState(false);

  // Mutable replay state (read at 60 FPS inside deterministic replay loop with zero React re-renders)
  const activeStreamIdRef = useRef<string | null>(null);
  const eventsByTickRef = useRef<Map<number, ReplayInputEvent[]>>(new Map());
  const targetTickRef = useRef<number>(0);
  const simSizeRef = useRef<{ w: number; h: number }>({ w: 800, h: 520 });
  const lastResyncReqAtRef = useRef<number>(0);
  const onRequestSyncRef = useRef(onRequestSync);
  onRequestSyncRef.current = onRequestSync;
  const onLiveScoreRef = useRef(onLiveScore);
  onLiveScoreRef.current = onLiveScore;

  // Keep canvas cleanly fitted inside the spectator's full-screen playfield while keeping
  // logical clientWidth/clientHeight equal to the rival's exact simW x simH (zero desync!)
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const recompute = () => {
      const rect = wrapper.getBoundingClientRect();
      const sw = Math.max(200, simSizeRef.current.w);
      const sh = Math.max(200, simSizeRef.current.h);
      if (rect.width > 0 && rect.height > 0) {
        const s = Math.min(rect.width / sw, rect.height / sh);
        setFitScale(Number.isFinite(s) && s > 0 ? s : 1);
      }
    };
    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, [simSize.w, simSize.h]);

  // Subscribe to live input stream for `targetId`
  useEffect(() => {
    activeStreamIdRef.current = null;
    eventsByTickRef.current.clear();
    targetTickRef.current = 0;
    setStreamMeta(null);
    setLiveScore(targetScore);
    setLiveCombo(0);
    setFrozenEnded(false);

    const ingestSync = (pkt: SpectateSyncPayload) => {
      const map = new Map<number, ReplayInputEvent[]>();
      for (const ev of pkt.events) {
        const arr = map.get(ev.t);
        if (arr) arr.push(ev);
        else map.set(ev.t, [ev]);
      }
      eventsByTickRef.current = map;
      targetTickRef.current = Math.max(0, pkt.upToTick);
      activeStreamIdRef.current = pkt.streamId;
      const w = Math.max(240, Math.round(pkt.simW || 800));
      const h = Math.max(240, Math.round(pkt.simH || 520));
      simSizeRef.current = { w, h };
      setSimSize({ w, h });
      setFrozenEnded(false);
      setLiveScore((prev) => Math.max(prev, pkt.score));
      setLiveCombo(pkt.combo);
      setStreamMeta({
        streamId: pkt.streamId,
        playerName: pkt.playerName || targetName,
        gameId: pkt.gameId,
        seed: pkt.seed,
        simW: w,
        simH: h,
        roundIndex: pkt.roundIndex,
        totalRounds: pkt.totalRounds,
        baseScore: pkt.baseScore,
        chaos: pkt.chaos ?? null,
      });
      if (pkt.score > 0) {
        onLiveScoreRef.current?.(pkt.score);
      }
    };

    const handlePacket = (pkt: SpectatePacket) => {
      if (pkt.playerId !== targetId) return;
      if (pkt.kind === 'sync') {
        // Ignore duplicate sync for an already-running stream (only advance targetTick)
        if (activeStreamIdRef.current === pkt.streamId) {
          targetTickRef.current = Math.max(targetTickRef.current, pkt.upToTick);
          return;
        }
        ingestSync(pkt);
        return;
      }

      // Delta packet
      if (activeStreamIdRef.current !== pkt.streamId) {
        // Missed initial sync (e.g. rival just switched rounds) -> request fresh sync
        const now = Date.now();
        if (now - lastResyncReqAtRef.current > 1100) {
          lastResyncReqAtRef.current = now;
          onRequestSyncRef.current?.();
        }
        return;
      }
      const map = eventsByTickRef.current;
      for (const ev of pkt.events) {
        const arr = map.get(ev.t);
        if (arr) arr.push(ev);
        else map.set(ev.t, [ev]);
      }
      targetTickRef.current = Math.max(targetTickRef.current, pkt.upToTick);
      if (pkt.score > 0) {
        setLiveScore((prev) => Math.max(prev, pkt.score));
        onLiveScoreRef.current?.(pkt.score);
      }
      setLiveCombo(pkt.combo);
      if (pkt.alive === false) {
        setFrozenEnded(true);
      }
    };

    // Hydrate immediately if a sync packet already arrived for this target
    const cached = feed.getLastSync(targetId);
    if (cached) {
      ingestSync(cached);
    }

    return feed.subscribe(handlePacket);
  }, [feed, targetId, targetName]);

  // Mount the REAL mini-game engine onto the spectator canvas at native 60 FPS with full Web Audio!
  useEffect(() => {
    if (!streamMeta) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let inst: MiniGameInstance | null = null;
    let stopLoop: (() => void) | null = null;
    let clock: DeterministicClockHandle | null = null;

    arcadeAudio.unlock();

    const restoreSeed = installScopedSeed(streamMeta.seed);
    setActiveChaosModifiers(streamMeta.chaos ?? undefined);
    clock = installDeterministicClock('replay');

    const applyEventsAtTick = (tick: number) => {
      if (!inst) return;
      const list = eventsByTickRef.current.get(tick);
      if (!list || list.length === 0) return;
      eventsByTickRef.current.delete(tick);
      for (const ev of list) {
        if (ev.k === 'act') {
          inst.triggerAction();
        } else if (ev.k === 'pd') {
          dispatchReplayPointer(
            canvas,
            'pointerdown',
            ev.nx,
            ev.ny,
            simSizeRef.current.w,
            simSizeRef.current.h
          );
        } else if (ev.k === 'pu') {
          dispatchReplayPointer(
            window,
            'pointerup',
            ev.nx,
            ev.ny,
            simSizeRef.current.w,
            simSizeRef.current.h
          );
        } else if (ev.k === 'kd') {
          dispatchReplayKey('keydown', ev.code);
        } else if (ev.k === 'ku') {
          dispatchReplayKey('keyup', ev.code);
        } else if (ev.k === 'rs') {
          const nw = Math.max(240, Math.round(ev.w));
          const nh = Math.max(240, Math.round(ev.h));
          simSizeRef.current = { w: nw, h: nh };
          canvas.style.width = `${nw}px`;
          canvas.style.height = `${nh}px`;
          setSimSize({ w: nw, h: nh });
          inst.resize(nw, nh);
        } else if (ev.k === 'restart') {
          inst.restart();
        }
      }
    };

    const game = getGameById(streamMeta.gameId);
    game
      .loadFactory()
      .then((factory) => {
        if (cancelled || !clock) return;

        // Ensure canvas logical dimensions match the rival's exact simW x simH BEFORE factory reads clientWidth/Height
        canvas.style.width = `${streamMeta.simW}px`;
        canvas.style.height = `${streamMeta.simH}px`;

        inst = factory(canvas, {
          onStarted: () => {},
          onScoreChange: (sc, combo) => {
            if (!cancelled && !isGameFastForwarding()) {
              const total = streamMeta.baseScore + sc;
              setLiveScore((prev) => Math.max(prev, total));
              setLiveCombo(combo);
              onLiveScoreRef.current?.(total);
            }
          },
          onGameOver: () => {
            // Freeze cleanly on the final frame until rival's authoritative result or next round sync opens
            if (!cancelled) {
              setFrozenEnded(true);
            }
          },
        });
        inst.resize(streamMeta.simW, streamMeta.simH);

        // Apply any tick-0 events (e.g. Marathon auto-start) silently if catching up
        const catchingUp = targetTickRef.current > 15;
        if (catchingUp) arcadeAudio.setSuppressed(true);
        try {
          applyEventsAtTick(0);
        } finally {
          if (catchingUp) arcadeAudio.setSuppressed(false);
        }

        stopLoop = clock.startReplayLoop({
          getTargetTick: () => targetTickRef.current,
          applyEventsAtTick,
        });
      })
      .catch(() => {
        // Ignore transient load error; next sync retry will recover
      });

    return () => {
      cancelled = true;
      stopLoop?.();
      stopLoop = null;
      inst?.destroy();
      inst = null;
      clock?.destroy();
      clock = null;
      restoreSeed();
      resetChaosModifiers();
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [streamMeta]);

  const displayName = streamMeta?.playerName || targetName;
  const displayScore = Math.max(liveScore, targetScore);

  return (
    <div
      ref={wrapperRef}
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#F4F4F5] dark:bg-[#0D0F14] select-none"
    >
      {/* Real 60 FPS game engine canvas — visually & audibly identical to playing yourself */}
      {streamMeta ? (
        <>
          <canvas
            key={`spectate-${streamMeta.streamId}`}
            ref={canvasRef}
            style={{
              width: `${simSize.w}px`,
              height: `${simSize.h}px`,
              transform: `scale(${fitScale})`,
              transformOrigin: 'center center',
            }}
            className="block shrink-0 pointer-events-none select-none"
          />
          {streamMeta.chaos?.blackout && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-10"
              style={{
                background:
                  'radial-gradient(circle at 50% 48%, rgba(0,0,0,0) 0%, rgba(0,0,0,0.08) 22%, rgba(0,0,0,0.72) 48%, rgba(0,0,0,0.92) 72%)',
              }}
            />
          )}
        </>
      ) : (
        <div className="flex flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-indigo-500/35 bg-indigo-500/12 text-indigo-500 dark:text-indigo-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
          <div className="space-y-1">
            <div className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              {lang === 'en' ? `Spectating: ${displayName}` : `İzleniyor: ${displayName}`}
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              {lang === 'en' ? 'Syncing live engine…' : 'Canlı oyun motoru bağlanıyor…'}
            </div>
          </div>
        </div>
      )}

      {/* Minimal sleek top-right floating spectator pill: "👁 İzleniyor: {opponentName}" + live score/combo */}
      <div className="absolute right-3 top-3 z-20 flex items-center gap-2 rounded-full border border-white/15 bg-zinc-950/80 pl-2.5 pr-1.5 py-1 text-white shadow-xl backdrop-blur-md max-w-[calc(100%-1.5rem)]">
        <span
          className={`h-2 w-2 shrink-0 rounded-full ${
            frozenEnded ? 'bg-amber-400' : 'bg-rose-500 animate-pulse'
          }`}
        />
        <Eye className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
        <span className="truncate max-w-[140px] sm:max-w-[200px] text-xs font-bold">
          {lang === 'en' ? `Spectating: ${displayName}` : `İzleniyor: ${displayName}`}
        </span>
        <span className="font-mono-num text-xs font-extrabold text-emerald-400 shrink-0">
          {formatNumber(displayScore, lang)}
        </span>
        {liveCombo >= 2 && (
          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-amber-300">
            <Flame className="h-2.5 w-2.5" />
            x{liveCombo}
          </span>
        )}
        {streamMeta && streamMeta.totalRounds > 1 && (
          <span className="font-mono-num text-[10px] font-bold text-indigo-300 shrink-0">
            {lang === 'en'
              ? `R${streamMeta.roundIndex + 1}/${streamMeta.totalRounds}`
              : `T${streamMeta.roundIndex + 1}/${streamMeta.totalRounds}`}
          </span>
        )}
        <button
          type="button"
          onClick={onShowResults}
          className="ml-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-white/12 hover:bg-white/22 px-2.5 py-1 text-[10px] font-bold text-zinc-100 transition-colors"
          title={lang === 'en' ? 'View Results' : 'Sonuçları Gör'}
        >
          <Trophy className="h-3 w-3 text-amber-300" />
          <span>{lang === 'en' ? 'Results' : 'Sonuç'}</span>
        </button>
      </div>

      {/* Optional disconnect / forfeit floating notice (Ranked) */}
      {statusBanner && (
        <div className="absolute left-1/2 top-16 z-20 -translate-x-1/2 flex flex-col items-center gap-2 px-3">
          <div className="rounded-full border border-amber-400/50 bg-zinc-950/85 px-3.5 py-1.5 text-xs font-bold text-amber-200 shadow-lg backdrop-blur-md whitespace-nowrap">
            {statusBanner}
          </div>
          {actionLabel && onAction && (
            <button
              type="button"
              disabled={actionLoading}
              onClick={onAction}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 text-xs font-bold shadow-lg disabled:opacity-60 transition-colors"
            >
              {actionLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{actionLabel}</span>
            </button>
          )}
        </div>
      )}

      {/* Multi-rival camera switcher when 2+ human rivals are still playing */}
      {targets && targets.length > 1 && onSelectTarget && (
        <div className="absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1.5 overflow-x-auto no-scrollbar rounded-full border border-white/15 bg-zinc-950/80 px-2.5 py-1.5 shadow-xl backdrop-blur-md">
          {targets.map((opt) => {
            const active = opt.id === selectedTargetId;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectTarget(opt.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-white/10 text-zinc-300 hover:bg-white/20 hover:text-white'
                }`}
              >
                <span className="truncate max-w-[90px]">{opt.name}</span>
                <span className="font-mono-num text-[10px] opacity-80">
                  {formatNumber(opt.id === targetId ? Math.max(opt.score, targetScore) : opt.score, lang)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
