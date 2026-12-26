import type { GameId } from '../types/arcade';

export interface SpectateFramePayload {
  playerId: string;
  playerName: string;
  gameId: GameId;
  score: number;
  combo: number;
  roundIndex: number;
  totalRounds: number;
  frame: string; // Lightweight WebP/JPEG data URL (~3-12 KB)
  ts: number;
}

export const SPECTATE_FRAME_INTERVAL_MS = 220; // ~4.5 FPS (smooth & light on WebSockets)
export const SPECTATE_HEARTBEAT_MS = 2800;
export const SPECTATE_EXPIRY_MS = 6500;
const MAX_FRAME_DATA_CHARS = 32_000;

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
 * Captures a tiny, aspect-preserved snapshot of any running game canvas.
 * Returns null if canvas is empty or unavailable.
 */
export function captureCanvasSnapshot(
  source: HTMLCanvasElement | null,
  maxWidth = 340,
  maxHeight = 440
): string | null {
  if (!source || source.width < 10 || source.height < 10) return null;
  try {
    const scale = Math.min(1, maxWidth / source.width, maxHeight / source.height);
    const outW = Math.max(80, Math.round(source.width * scale));
    const outH = Math.max(80, Math.round(source.height * scale));
    const off = getOffscreen(outW, outH);
    if (!off) return null;

    off.ctx.clearRect(0, 0, outW, outH);
    off.ctx.drawImage(source, 0, 0, outW, outH);

    let dataUrl: string;
    if (supportsWebp !== false) {
      dataUrl = off.canvas.toDataURL('image/webp', 0.45);
      if (supportsWebp === null) {
        supportsWebp = dataUrl.startsWith('data:image/webp');
      }
      if (!supportsWebp) {
        dataUrl = off.canvas.toDataURL('image/jpeg', 0.42);
      }
    } else {
      dataUrl = off.canvas.toDataURL('image/jpeg', 0.42);
    }

    if (dataUrl.length > MAX_FRAME_DATA_CHARS) {
      dataUrl = off.canvas.toDataURL('image/jpeg', 0.28);
    }
    return dataUrl.length <= MAX_FRAME_DATA_CHARS * 1.4 ? dataUrl : null;
  } catch {
    return null;
  }
}
