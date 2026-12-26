import type { GameId } from '../types/arcade';

export interface SpectateFramePayload {
  playerId: string;
  playerName: string;
  gameId: GameId;
  score: number;
  combo: number;
  roundIndex: number;
  totalRounds: number;
  frame: string; // Lightweight WebP/JPEG data URL (~8-24 KB)
  ts: number;
}

export const SPECTATE_FRAME_INTERVAL_MS = 115; // ~8.7 FPS — smooth gameplay feel while staying light on Realtime
export const SPECTATE_HEARTBEAT_MS = 2600;
export const SPECTATE_EXPIRY_MS = 6500;
const SOFT_FRAME_DATA_CHARS = 52_000;
const HARD_FRAME_DATA_CHARS = 78_000;

let sharedOffscreenCanvas: HTMLCanvasElement | null = null;
let sharedOffscreenCtx: CanvasRenderingContext2D | null = null;
let supportsWebp: boolean | null = null;

function getOffscreen(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === 'undefined') return null;
  if (!sharedOffscreenCanvas) {
    sharedOffscreenCanvas = document.createElement('canvas');
    sharedOffscreenCtx = sharedOffscreenCanvas.getContext('2d');
  }
  if (!sharedOffscreenCtx) return null;
  if (sharedOffscreenCanvas.width !== w || sharedOffscreenCanvas.height !== h) {
    sharedOffscreenCanvas.width = w;
    sharedOffscreenCanvas.height = h;
  }
  return { canvas: sharedOffscreenCanvas, ctx: sharedOffscreenCtx };
}

/**
 * Captures a crisp, aspect-preserved snapshot of the active game canvas.
 * Adaptive compression keeps payloads fast and safely below WebSocket limits.
 */
export function captureCanvasSnapshot(
  source: HTMLCanvasElement | null,
  maxWidth = 640,
  maxHeight = 640
): string | null {
  if (!source || source.width < 10 || source.height < 10) return null;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return null;
  try {
    const scale = Math.min(1, maxWidth / source.width, maxHeight / source.height);
    const outW = Math.max(120, Math.round(source.width * scale));
    const outH = Math.max(120, Math.round(source.height * scale));
    const off = getOffscreen(outW, outH);
    if (!off) return null;

    off.ctx.clearRect(0, 0, outW, outH);
    off.ctx.drawImage(source, 0, 0, outW, outH);

    let dataUrl: string;
    if (supportsWebp !== false) {
      dataUrl = off.canvas.toDataURL('image/webp', 0.58);
      if (supportsWebp === null) {
        supportsWebp = dataUrl.startsWith('data:image/webp');
      }
      if (!supportsWebp) {
        dataUrl = off.canvas.toDataURL('image/jpeg', 0.52);
      }
    } else {
      dataUrl = off.canvas.toDataURL('image/jpeg', 0.52);
    }

    if (dataUrl.length > SOFT_FRAME_DATA_CHARS) {
      dataUrl =
        supportsWebp !== false
          ? off.canvas.toDataURL('image/webp', 0.36)
          : off.canvas.toDataURL('image/jpeg', 0.34);
    }
    if (dataUrl.length > HARD_FRAME_DATA_CHARS) {
      const smallerW = Math.max(120, Math.round(outW * 0.72));
      const smallerH = Math.max(120, Math.round(outH * 0.72));
      const smallOff = getOffscreen(smallerW, smallerH);
      if (!smallOff) return null;
      smallOff.ctx.clearRect(0, 0, smallerW, smallerH);
      smallOff.ctx.drawImage(source, 0, 0, smallerW, smallerH);
      dataUrl =
        supportsWebp !== false
          ? smallOff.canvas.toDataURL('image/webp', 0.34)
          : smallOff.canvas.toDataURL('image/jpeg', 0.3);
    }
    return dataUrl.length <= HARD_FRAME_DATA_CHARS ? dataUrl : null;
  } catch {
    return null;
  }
}
