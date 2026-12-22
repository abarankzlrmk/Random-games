import { arcadeAudio } from './audio';

/**
 * Lightweight zero-asset Web Audio helper for REFLEXA.
 * Delegates to the shared singleton `arcadeAudio` synthesizer so mute state
 * and mobile AudioContext unlocking stay globally consistent.
 */

let autoUnlockInstalled = false;

export function installAutoAudioUnlock(): void {
  if (autoUnlockInstalled || typeof window === 'undefined') return;
  autoUnlockInstalled = true;
  const unlock = () => {
    arcadeAudio.unlock();
  };
  window.addEventListener('pointerdown', unlock, { once: true, passive: true });
  window.addEventListener('touchstart', unlock, { once: true, passive: true });
  window.addEventListener('keydown', unlock, { once: true, passive: true });
}

export function unlockAudio(): void {
  arcadeAudio.unlock();
}

export function setSoundMuted(muted: boolean): void {
  arcadeAudio.setMuted(muted);
}

export function isSoundMuted(): boolean {
  return arcadeAudio.isMuted();
}

export function playHit(combo = 0, tier = 0): void {
  arcadeAudio.playComboChime(combo, tier);
}

export function playFail(): void {
  arcadeAudio.playFail();
}

export function playMatchFound(): void {
  arcadeAudio.playMatchFound();
}

export function playDuelVictory(): void {
  arcadeAudio.playDuelVictory();
}

export function playDuelDefeat(): void {
  arcadeAudio.playDuelDefeat();
}

export function playUiTick(): void {
  arcadeAudio.playTick();
}
