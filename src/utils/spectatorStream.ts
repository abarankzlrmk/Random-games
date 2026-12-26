import { getGameById } from '../games/gamesRegistry';
import type { GameId, MiniGameInstance } from '../types/arcade';
import { arcadeAudio } from './audio';
import { resetChaosModifiers, setActiveChaosModifiers, type ChaosModifiers } from './chaos';
import {
  dispatchReplayKey,
  dispatchReplayPointer,
  installDeterministicClock,
  isGameFastForwarding,
  setSpectateViewport,
  type DeterministicClockHandle,
} from './gameClock';
import { installScopedSeed } from './prng';

export type ReplayInputEvent =
  | { t: number; k: 'act' }
  | { t: number; k: 'pd'; nx: number; ny: number }
  | { t: number; k: 'pu'; nx: number; ny: number }
  | { t: number; k: 'kd'; code: string }
  | { t: number; k: 'ku'; code: string }
  | { t: number; k: 'rs'; w: number; h: number }
  | { t: number; k: 'restart' };

export interface SpectateSyncPayload {
  kind: 'sync';
  playerId: string;
  playerName: string;
  streamId: string;
  gameId: GameId;
  seed: string;
  simW: number;
  simH: number;
  roundIndex: number;
  totalRounds: number;
  baseScore: number;
  score: number;
  combo: number;
  upToTick: number;
  events: ReplayInputEvent[];
  chaos?: ChaosModifiers | null;
}

export interface SpectateDeltaPayload {
  kind: 'delta';
  playerId: string;
  streamId: string;
  score: number;
  combo: number;
  alive?: boolean;
  upToTick: number;
  events: ReplayInputEvent[];
}

export type SpectatePacket = SpectateSyncPayload | SpectateDeltaPayload;

export interface SpectateFeed {
  push: (packet: SpectatePacket) => void;
  subscribe: (listener: (packet: SpectatePacket) => void) => () => void;
  getLastSync: (playerId: string) => SpectateSyncPayload | null;
  clear: () => void;
}

export function createSpectateFeed(): SpectateFeed {
  const listeners = new Set<(packet: SpectatePacket) => void>();
  const lastSyncByPlayer = new Map<string, SpectateSyncPayload>();
  return {
    push: (packet) => {
      if (packet.kind === 'sync') {
        lastSyncByPlayer.set(packet.playerId, packet);
      }
      for (const cb of listeners) {
        cb(packet);
      }
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getLastSync: (playerId) => lastSyncByPlayer.get(playerId) ?? null,
    clear: () => {
      lastSyncByPlayer.clear();
    },
  };
}

export const SPECTATE_INPUT_THROTTLE_MS = 22; // Immediate ~22ms-throttled push on live inputs/actions
export const SPECTATE_DELTA_INTERVAL_MS = 50; // Lightweight (~80B) tick-advance heartbeat for silky 60fps pacing
export const SPECTATE_HEARTBEAT_MS = 2600;
export const SPECTATE_EXPIRY_MS = 6500;
export const SPECTATE_FINISH_FREEZE_MS = 750; // Smooth final-frame freeze before opening Result/Podium modal

/**
 * Games that listen directly to native pointerdown/pointerup/keydown/keyup on canvas/window.
 * All other 10 games are driven purely by `inst.triggerAction()`.
 */
export const NATIVE_POINTER_GAMES = new Set<GameId>([
  'aim-trainer',
  'memory-flash',
  'number-rush',
  'power-leap',
  'quick-split',
  'reverse-reflex',
  'split-mind',
]);

const POINTER_UP_GAMES = new Set<GameId>(['power-leap', 'reverse-reflex']);
const KEY_DOWN_GAMES = new Set<GameId>([
  'power-leap',
  'quick-split',
  'reverse-reflex',
  'split-mind',
]);
const KEY_UP_GAMES = new Set<GameId>(['power-leap']);

const RECORDABLE_KEY_CODES = new Set<string>([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
]);

function roundCoord(v: number): number {
  return Math.round(Math.max(0, Math.min(1, v)) * 10000) / 10000;
}

/**
 * Attaches lightweight capture-phase listeners for the 7 native-input games so every
 * tap, swipe, hold, and key press is stamped with its exact deterministic 60Hz tick.
 */
export function attachBroadcastInputRecorder(
  canvas: HTMLCanvasElement,
  gameId: GameId,
  getTick: () => number,
  record: (ev: ReplayInputEvent) => void
): () => void {
  const cleanups: Array<() => void> = [];

  if (NATIVE_POINTER_GAMES.has(gameId)) {
    const onPointerDown = (e: PointerEvent) => {
      if (!e.isPrimary) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      record({
        t: getTick(),
        k: 'pd',
        nx: roundCoord((e.clientX - rect.left) / rect.width),
        ny: roundCoord((e.clientY - rect.top) / rect.height),
      });
    };
    canvas.addEventListener('pointerdown', onPointerDown, true);
    cleanups.push(() => canvas.removeEventListener('pointerdown', onPointerDown, true));
  }

  if (POINTER_UP_GAMES.has(gameId)) {
    const onPointerUp = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const nx = rect.width > 0 ? roundCoord((e.clientX - rect.left) / rect.width) : 0.5;
      const ny = rect.height > 0 ? roundCoord((e.clientY - rect.top) / rect.height) : 0.5;
      record({ t: getTick(), k: 'pu', nx, ny });
    };
    window.addEventListener('pointerup', onPointerUp, true);
    cleanups.push(() => window.removeEventListener('pointerup', onPointerUp, true));
  }

  if (KEY_DOWN_GAMES.has(gameId)) {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || !RECORDABLE_KEY_CODES.has(e.code)) return;
      if (gameId === 'power-leap' && e.code !== 'Space' && e.code !== 'ArrowUp') return;
      if (
        (gameId === 'quick-split' || gameId === 'split-mind') &&
        e.code !== 'ArrowLeft' &&
        e.code !== 'ArrowRight' &&
        e.code !== 'KeyA' &&
        e.code !== 'KeyD'
      ) {
        return;
      }
      if (gameId === 'reverse-reflex' && e.code === 'Space') return;
      record({ t: getTick(), k: 'kd', code: e.code });
    };
    window.addEventListener('keydown', onKeyDown, true);
    cleanups.push(() => window.removeEventListener('keydown', onKeyDown, true));
  }

  if (KEY_UP_GAMES.has(gameId)) {
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space' && e.code !== 'ArrowUp') return;
      record({ t: getTick(), k: 'ku', code: e.code });
    };
    window.addEventListener('keyup', onKeyUp, true);
    cleanups.push(() => window.removeEventListener('keyup', onKeyUp, true));
  }

  return () => {
    for (const fn of cleanups) fn();
  };
}

export interface LiveSpectateStreamMeta {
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

/**
 * Mounts the REAL mini-game engine directly onto the shell's existing full-screen `<canvas>`
 * at native Retina DPR, projecting the broadcaster's exact logical physics space (simW x simH)
 * so close-call hitboxes and timings match 100% bit-for-bit across any screen size.
 */
export function mountLiveSpectateEngine(args: {
  canvas: HTMLCanvasElement;
  container: HTMLDivElement;
  meta: LiveSpectateStreamMeta;
  eventsByTickRef: { current: Map<number, ReplayInputEvent[]> };
  targetTickRef: { current: number };
  onLiveScore?: (totalScore: number, combo: number) => void;
  onGameOver?: (atTick: number) => void;
}): () => void {
  const { canvas, container, meta, eventsByTickRef, targetTickRef, onLiveScore, onGameOver } = args;

  let cancelled = false;
  let inst: MiniGameInstance | null = null;
  let stopLoop: (() => void) | null = null;
  let ro: ResizeObserver | null = null;
  let clock: DeterministicClockHandle | null = null;

  arcadeAudio.unlock();

  const restoreSeed = installScopedSeed(meta.seed);
  setActiveChaosModifiers(meta.chaos ?? undefined);
  clock = installDeterministicClock('replay');

  let simW = Math.max(240, Math.round(meta.simW || 800));
  let simH = Math.max(240, Math.round(meta.simH || 520));

  const syncViewport = () => {
    const rect = container.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setSpectateViewport({ containerW: rect.width, containerH: rect.height });
    }
  };

  // Drain any queued events with tick <= currentTick in ascending order (never strands an event!)
  const applyEventsUpToTick = (tick: number) => {
    if (!inst) return;
    const map = eventsByTickRef.current;
    if (map.size === 0) return;

    // Fast path: check exact tick when no stale past keys exist
    const pendingTicks: number[] = [];
    for (const k of map.keys()) {
      if (k <= tick) pendingTicks.push(k);
    }
    if (pendingTicks.length === 0) return;
    if (pendingTicks.length > 1) pendingTicks.sort((a, b) => a - b);

    for (const tk of pendingTicks) {
      const list = map.get(tk);
      map.delete(tk);
      if (!list) continue;
      for (const ev of list) {
        if (ev.k === 'act') {
          inst.triggerAction();
        } else if (ev.k === 'pd') {
          dispatchReplayPointer(canvas, 'pointerdown', ev.nx, ev.ny, simW, simH);
        } else if (ev.k === 'pu') {
          dispatchReplayPointer(window, 'pointerup', ev.nx, ev.ny, simW, simH);
        } else if (ev.k === 'kd') {
          dispatchReplayKey('keydown', ev.code);
        } else if (ev.k === 'ku') {
          dispatchReplayKey('keyup', ev.code);
        } else if (ev.k === 'rs') {
          simW = Math.max(240, Math.round(ev.w));
          simH = Math.max(240, Math.round(ev.h));
          syncViewport();
          inst.resize(simW, simH);
        } else if (ev.k === 'restart') {
          inst.restart();
        }
      }
    }
  };

  const game = getGameById(meta.gameId);
  game
    .loadFactory()
    .then((factory) => {
      if (cancelled || !clock) return;

      // Step 1: Set canvas layout size to broadcaster's exact simW x simH before factory reads clientWidth/Height
      setSpectateViewport(null);
      canvas.style.width = `${simW}px`;
      canvas.style.height = `${simH}px`;

      // Step 2: Enable native full-screen Retina projection before setupHiDPICanvas runs inside factory & resize
      syncViewport();

      inst = factory(canvas, {
        onStarted: () => {},
        onScoreChange: (sc, combo) => {
          if (!cancelled && !isGameFastForwarding()) {
            onLiveScore?.(meta.baseScore + sc, combo);
          }
        },
        onGameOver: () => {
          if (!cancelled && clock) {
            onGameOver?.(clock.getTick());
          }
        },
      });
      inst.resize(simW, simH);

      ro = new ResizeObserver(() => {
        if (cancelled || !inst) return;
        syncViewport();
        inst.resize(simW, simH);
      });
      ro.observe(container);

      const catchingUp = targetTickRef.current > 15;
      if (catchingUp) arcadeAudio.setSuppressed(true);
      try {
        applyEventsUpToTick(0);
      } finally {
        if (catchingUp) arcadeAudio.setSuppressed(false);
      }

      stopLoop = clock.startReplayLoop({
        getTargetTick: () => targetTickRef.current,
        applyEventsAtTick: applyEventsUpToTick,
      });
    })
    .catch(() => {
      // Transient chunk failure; next sync will recover
    });

  return () => {
    cancelled = true;
    ro?.disconnect();
    stopLoop?.();
    stopLoop = null;
    inst?.destroy();
    inst = null;
    clock?.destroy();
    clock = null;
    setSpectateViewport(null);
    restoreSeed();
    resetChaosModifiers();
    canvas.style.width = '';
    canvas.style.height = '';
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  };
}
