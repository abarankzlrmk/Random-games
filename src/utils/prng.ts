// Deterministic PRNG (Mulberry32) used for Daily Challenges and Party Room matches
// so every player competes on the exact same sequence.

export function hashStringToSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createSeededRng(seedStr: string): () => number {
  let a = hashStringToSeed(seedStr) || 1;
  return function next(): number {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let originalRandom: (() => number) | null = null;
let activeSeedDepth = 0;

/**
 * Installs a deterministic Math.random override while a Daily Challenge or
 * Party Room match is active. Returns a restore callback.
 */
export function installScopedSeed(seedStr: string): () => void {
  if (!originalRandom) {
    originalRandom = Math.random;
  }
  const rng = createSeededRng(seedStr);
  activeSeedDepth += 1;
  Math.random = rng;

  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    activeSeedDepth = Math.max(0, activeSeedDepth - 1);
    if (activeSeedDepth === 0 && originalRandom) {
      Math.random = originalRandom;
    }
  };
}
