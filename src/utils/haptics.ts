const PREFS_KEY = 'reflexa_prefs_v1';

export type SoundPack = 'synth' | 'arcade' | 'minimal';
export type CosmeticTheme = 'default' | 'cyber' | 'gold' | 'crimson';

export interface UserPreferences {
  hapticsEnabled: boolean;
  reducedMotion: boolean;
  pulseAudioEnabled: boolean;
  soundPack: SoundPack;
  cosmeticTheme: CosmeticTheme;
}

const DEFAULT_PREFS: UserPreferences = {
  hapticsEnabled: true,
  reducedMotion: false,
  pulseAudioEnabled: true,
  soundPack: 'synth',
  cosmeticTheme: 'default',
};

let cachedPrefs: UserPreferences | null = null;

export function getUserPreferences(): UserPreferences {
  if (cachedPrefs) return cachedPrefs;
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserPreferences>;
      cachedPrefs = {
        hapticsEnabled: parsed.hapticsEnabled ?? true,
        reducedMotion: Boolean(parsed.reducedMotion),
        pulseAudioEnabled: parsed.pulseAudioEnabled ?? true,
        soundPack:
          parsed.soundPack === 'arcade' || parsed.soundPack === 'minimal'
            ? parsed.soundPack
            : 'synth',
        cosmeticTheme:
          parsed.cosmeticTheme === 'cyber' ||
          parsed.cosmeticTheme === 'gold' ||
          parsed.cosmeticTheme === 'crimson'
            ? parsed.cosmeticTheme
            : 'default',
      };
      return cachedPrefs;
    }
  } catch {
    // ignore storage errors
  }
  cachedPrefs = { ...DEFAULT_PREFS };
  return cachedPrefs;
}

export function saveUserPreferences(patch: Partial<UserPreferences>): UserPreferences {
  const next: UserPreferences = {
    ...getUserPreferences(),
    ...patch,
  };
  cachedPrefs = next;
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function isReducedMotionPreferred(): boolean {
  const prefs = getUserPreferences();
  if (prefs.reducedMotion) return true;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  return false;
}

export function triggerHaptic(kind: 'tap' | 'perfect' | 'phase' | 'fail'): void {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  if (!getUserPreferences().hapticsEnabled) return;
  try {
    switch (kind) {
      case 'tap':
        navigator.vibrate(8);
        break;
      case 'perfect':
        navigator.vibrate([12, 18, 16]);
        break;
      case 'phase':
        navigator.vibrate([18, 22, 24]);
        break;
      case 'fail':
        navigator.vibrate([35, 25, 45]);
        break;
    }
  } catch {
    // ignore vibrate failures on unsupported devices
  }
}
