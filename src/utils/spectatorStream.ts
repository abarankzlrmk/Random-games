import type { GameId } from '../types/arcade';
import type { ChaosModifiers } from './chaos';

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

export const SPECTATE_INPUT_THROTTLE_MS = 25; // Immediate ~25ms-throttled push on live inputs/actions
export const SPECTATE_DELTA_INTERVAL_MS = 75; // Lightweight (~100B) tick-advance heartbeat when idle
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
