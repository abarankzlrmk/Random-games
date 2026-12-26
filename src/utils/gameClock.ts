// Deterministic 60Hz simulation clock & synthetic replay input router.
// In normal solo play, all helpers pass straight through to native browser APIs with zero overhead.
// During multiplayer broadcasting or TETR.IO-style live spectating, the active game runs on a locked
// 60Hz virtual tick clock so broadcaster and spectator simulate bit-for-bit identically at native 60 FPS
// with real canvas rendering, particles, screen shake, and Web Audio sound effects.

import { arcadeAudio } from './audio';

export const FIXED_TICK_HZ = 60;
export const FIXED_STEP_MS = 1000 / FIXED_TICK_HZ;

interface ClockSession {
  mode: 'broadcast' | 'replay';
  tick: number;
  nowMs: number;
  fastForwarding: boolean;
  deadAtTick: number | null;
  nextRafId: number;
  callbacks: Map<number, FrameRequestCallback>;
}

let activeSession: ClockSession | null = null;

export function setReplayDeadAtTick(deadTick: number | null): void {
  if (activeSession && activeSession.mode === 'replay') {
    activeSession.deadAtTick = deadTick;
  }
}

/**
 * True during live spectating while the broadcaster is still provably alive
 * (or well before their confirmed death tick). Prevents a 1–2px cross-device
 * near-miss on the spectator's full-screen canvas from falsely freezing the run
 * while the opponent is still playing.
 */
export function isReplayProtected(): boolean {
  if (!activeSession || activeSession.mode !== 'replay') return false;
  if (activeSession.deadAtTick === null) return true;
  return activeSession.tick < activeSession.deadAtTick - 10;
}

const syntheticEvents = new WeakSet<Event>();
const syntheticPointerCoords = new WeakMap<Event, { x: number; y: number }>();

export function gameNow(): number {
  return activeSession ? activeSession.nowMs : performance.now();
}

export function gameRaf(cb: FrameRequestCallback): number {
  if (!activeSession) {
    return window.requestAnimationFrame(cb);
  }
  const id = activeSession.nextRafId++;
  activeSession.callbacks.set(id, cb);
  return id;
}

export function gameCancelRaf(id: number): void {
  if (!activeSession) {
    window.cancelAnimationFrame(id);
    return;
  }
  activeSession.callbacks.delete(id);
}

export function isGameFastForwarding(): boolean {
  return Boolean(activeSession?.fastForwarding);
}

export function isReplayModeActive(): boolean {
  return activeSession?.mode === 'replay';
}

/**
 * Returns true if a DOM input event should be ignored by the active mini-game
 * (e.g. spectator pressing keys or clicking UI buttons while watching a live replay).
 */
export function shouldIgnoreInputEvent(e: Event): boolean {
  if (!activeSession || activeSession.mode !== 'replay') return false;
  return !syntheticEvents.has(e);
}

/**
 * Resolves a canvas pointer event into logical game coordinates (0..width, 0..height),
 * supporting both normal play and CSS-scaled / synthetic replay canvases identically.
 */
export function getCanvasPointerPos(
  canvas: HTMLCanvasElement,
  e: PointerEvent,
  width: number,
  height: number
): { x: number; y: number } {
  const synth = syntheticPointerCoords.get(e);
  if (synth) return synth;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: width * 0.5, y: height * 0.5 };
  }
  return {
    x: ((e.clientX - rect.left) / rect.width) * width,
    y: ((e.clientY - rect.top) / rect.height) * height,
  };
}

export function dispatchReplayPointer(
  target: HTMLCanvasElement | Window,
  type: 'pointerdown' | 'pointerup',
  nx: number,
  ny: number,
  simW: number,
  simH: number
): void {
  const x = nx * simW;
  const y = ny * simH;
  const rect =
    target instanceof HTMLCanvasElement
      ? target.getBoundingClientRect()
      : { left: 0, top: 0, width: simW, height: simH };
  const clientX = rect.left + nx * (rect.width || simW);
  const clientY = rect.top + ny * (rect.height || simH);

  let ev: Event;
  try {
    ev = new PointerEvent(type, {
      bubbles: false,
      cancelable: true,
      isPrimary: true,
      button: 0,
      pointerType: 'mouse',
      clientX,
      clientY,
    });
  } catch {
    ev = new MouseEvent(type, {
      bubbles: false,
      cancelable: true,
      button: 0,
      clientX,
      clientY,
    });
  }
  syntheticEvents.add(ev);
  syntheticPointerCoords.set(ev, { x, y });
  target.dispatchEvent(ev);
}

export function dispatchReplayKey(type: 'keydown' | 'keyup', code: string): void {
  const ev = new KeyboardEvent(type, {
    bubbles: false,
    cancelable: true,
    code,
    repeat: false,
  });
  syntheticEvents.add(ev);
  window.dispatchEvent(ev);
}

export interface DeterministicClockHandle {
  getTick: () => number;
  resetTick: () => void;
  stepOnce: (skipRender?: boolean) => void;
  startBroadcastLoop: (onAfterTick?: (tick: number) => void) => () => void;
  startReplayLoop: (opts: {
    getTargetTick: () => number;
    getDeadAtTick?: () => number | null;
    applyEventsAtTick: (tick: number) => void;
    onAfterRenderTick?: (tick: number) => void;
  }) => () => void;
  destroy: () => void;
}

export function installDeterministicClock(
  mode: 'broadcast' | 'replay'
): DeterministicClockHandle {
  const session: ClockSession = {
    mode,
    tick: 0,
    nowMs: 0,
    fastForwarding: false,
    deadAtTick: null,
    nextRafId: 1,
    callbacks: new Map(),
  };
  activeSession = session;

  const stepOnce = (skipRender = false) => {
    if (activeSession !== session) return;
    session.tick += 1;
    session.nowMs = session.tick * FIXED_STEP_MS;
    session.fastForwarding = skipRender;
    const toRun = Array.from(session.callbacks.entries());
    session.callbacks.clear();
    for (const [, cb] of toRun) {
      cb(session.nowMs);
    }
    session.fastForwarding = false;
  };

  return {
    getTick: () => session.tick,
    resetTick: () => {
      session.tick = 0;
      session.nowMs = 0;
    },
    stepOnce,
    startBroadcastLoop: (onAfterTick) => {
      let stopped = false;
      let rafId = 0;
      let lastReal = performance.now();
      let accumulator = 0;
      const VSYNC_SNAP_EPS = 1.6;

      const frame = (realNow: number) => {
        if (stopped || activeSession !== session) return;
        const realDt = Math.min(50, Math.max(0, realNow - lastReal));
        lastReal = realNow;
        accumulator += realDt;

        // Vsync-friendly 60Hz snap prevents 0-step / 2-step micro-judder on 60Hz displays
        let stepsToRun = 0;
        while (accumulator >= FIXED_STEP_MS - VSYNC_SNAP_EPS && stepsToRun < 4) {
          accumulator = Math.max(0, accumulator - FIXED_STEP_MS);
          stepsToRun += 1;
        }
        for (let i = 0; i < stepsToRun; i++) {
          const isLast = i === stepsToRun - 1;
          stepOnce(!isLast);
        }
        if (stepsToRun > 0) {
          onAfterTick?.(session.tick);
        }
        rafId = window.requestAnimationFrame(frame);
      };

      rafId = window.requestAnimationFrame(frame);
      return () => {
        stopped = true;
        window.cancelAnimationFrame(rafId);
      };
    },
    startReplayLoop: ({ getTargetTick, getDeadAtTick, applyEventsAtTick, onAfterRenderTick }) => {
      let stopped = false;
      let rafId = 0;
      let lastReal = performance.now();
      let accumulator = 0;
      const VSYNC_SNAP_EPS = 1.6;
      const TARGET_BUFFER_TICKS = 3; // ~50ms tight jitter cushion for snappy live spectating on mobile & PC

      const frame = (realNow: number) => {
        if (stopped || activeSession !== session) return;
        if (getDeadAtTick) {
          session.deadAtTick = getDeadAtTick();
        }
        const realDt = Math.min(60, Math.max(0, realNow - lastReal));
        lastReal = realNow;
        const target = getTargetTick();
        const behind = target - session.tick;

        if (behind > 24) {
          // Silent high-speed catch-up (initial join or mobile network spike), landing right at target - 3 ticks
          const desiredEnd = Math.max(session.tick + 1, target - TARGET_BUFFER_TICKS);
          const catchUpCount = Math.min(desiredEnd - session.tick, 480);
          arcadeAudio.setSuppressed(true);
          try {
            for (let i = 0; i < catchUpCount; i++) {
              const isLast = i === catchUpCount - 1;
              stepOnce(!isLast);
              applyEventsAtTick(session.tick);
            }
          } finally {
            arcadeAudio.setSuppressed(false);
          }
          accumulator = 0;
          onAfterRenderTick?.(session.tick);
        } else if (behind > 0) {
          // Proactive drift-recovery pacing:
          // - Fast-finish when broadcaster died (1.5x)
          // - Smoothly trim mobile network drift (>=6 ticks behind) back down to 3-tick (~50ms) target
          // - Allow up to 2 steps/frame in normal play so 45-55fps mobile frames NEVER accumulate lag
          const paceMultiplier =
            session.deadAtTick !== null
              ? 1.5
              : behind >= 10
                ? 1.38
                : behind >= 6
                  ? 1.16
                  : behind <= 1
                    ? 0.94
                    : 1.0;
          accumulator += realDt * paceMultiplier;

          let stepsToRun = 0;
          const maxSteps =
            session.deadAtTick !== null || behind >= 10 ? 3 : behind >= 2 ? 2 : 1;
          while (
            accumulator >= FIXED_STEP_MS - VSYNC_SNAP_EPS &&
            session.tick + stepsToRun < target &&
            stepsToRun < maxSteps
          ) {
            accumulator = Math.max(0, accumulator - FIXED_STEP_MS);
            stepsToRun += 1;
          }

          for (let i = 0; i < stepsToRun; i++) {
            const isLast = i === stepsToRun - 1;
            stepOnce(!isLast);
            applyEventsAtTick(session.tick);
          }
          if (stepsToRun > 0) {
            onAfterRenderTick?.(session.tick);
          }
        } else {
          accumulator = Math.min(accumulator, FIXED_STEP_MS * 0.5);
          if (session.deadAtTick !== null && session.tick >= session.deadAtTick) {
            onAfterRenderTick?.(session.tick);
          }
        }

        if (!stopped) {
          rafId = window.requestAnimationFrame(frame);
        }
      };

      rafId = window.requestAnimationFrame(frame);
      return () => {
        stopped = true;
        window.cancelAnimationFrame(rafId);
        arcadeAudio.setSuppressed(false);
      };
    },
    destroy: () => {
      session.callbacks.clear();
      if (activeSession === session) {
        activeSession = null;
      }
      arcadeAudio.setSuppressed(false);
    },
  };
}
