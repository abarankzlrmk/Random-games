import { getUserPreferences, triggerHaptic } from './haptics';

// Procedural Web Audio API synthesizer — zero external files required.

const PENTATONIC_HZ = [
  261.63, // C4
  293.66, // D4
  329.63, // E4
  392.0,  // G4
  440.0,  // A4
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0,  // A5
  1046.5, // C6
];

class ArcadeAudio {
  private ctx: AudioContext | null = null;
  private muted = false;
  private suppressed = false;
  private lastPulseAt = 0;
  private noiseSeed = 0x6d2b79f5;

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
  }

  public setSuppressed(suppressed: boolean): void {
    this.suppressed = suppressed;
  }

  public unlock(): void {
    if (this.muted || this.suppressed) return;
    const ctx = this.getCtx();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  private getCtx(): AudioContext | null {
    if (this.muted || this.suppressed) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private nextNoise(): number {
    // Local xorshift32 so procedural noise never consumes seeded gameplay Math.random()
    let x = this.noiseSeed | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.noiseSeed = x;
    return ((x >>> 0) / 4294967296) * 2 - 1;
  }

  private createNoiseBuffer(ctx: AudioContext, duration: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = this.nextNoise();
    }
    return buffer;
  }

  private getWave(defaultType: OscillatorType): OscillatorType {
    const pack = getUserPreferences().soundPack;
    if (pack === 'arcade') return defaultType === 'sine' ? 'square' : 'sawtooth';
    if (pack === 'minimal') return 'sine';
    return defaultType;
  }

  private getVolumeScale(): number {
    const pack = getUserPreferences().soundPack;
    if (pack === 'minimal') return 0.72;
    if (pack === 'arcade') return 0.85;
    return 1;
  }

  private haptic(kind: 'tap' | 'perfect' | 'fail' | 'phase'): void {
    if (this.suppressed) return;
    triggerHaptic(kind);
  }

  public playShot(tier = 0): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const pitchBoost = 1 + Math.min(4, tier) * 0.08;
    const vol = this.getVolumeScale();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = this.getWave('triangle');
    osc.frequency.setValueAtTime(680 * pitchBoost, now);
    osc.frequency.exponentialRampToValueAtTime(140 * pitchBoost, now + 0.085);

    gain.gain.setValueAtTime(0.16 * vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.095);
    this.haptic('tap');
  }

  public playGlassShatter(combo: number, tier = 0): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const pitchBoost = 1 + Math.min(4, tier) * 0.06;

    // Crisp high-passed noise burst
    const noise = ctx.createBufferSource();
    noise.buffer = this.createNoiseBuffer(ctx, 0.14);
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime((2400 + Math.min(combo, 10) * 180) * pitchBoost, now);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(0.18, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + 0.14);

    // Sparkling glass tinkles
    const baseFreq = PENTATONIC_HZ[Math.min(combo, PENTATONIC_HZ.length - 1)] * 2 * pitchBoost;
    [1, 1.33, 1.62].forEach((ratio, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.018;
      osc.frequency.setValueAtTime(baseFreq * ratio, t);
      gain.gain.setValueAtTime(0.065, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.12);
    });
  }

  public playComboChime(combo: number, tier = 0): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Smooth monotonic upward pitch scaling capped cleanly at C6 (combo >= 16)
    const clampedCombo = Math.max(0, Math.min(16, combo));
    const scaleIdx = Math.min(PENTATONIC_HZ.length - 1, clampedCombo);
    const highStep = clampedCombo > PENTATONIC_HZ.length - 1 ? 1 + (clampedCombo - (PENTATONIC_HZ.length - 1)) * 0.035 : 1;
    const tierBoost = 1 + Math.min(4, tier) * 0.03;
    const freq = Math.min(1244.5, PENTATONIC_HZ[scaleIdx] * highStep * tierBoost);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = this.getWave(combo >= 5 || tier >= 3 ? 'triangle' : 'sine');
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.02, now + 0.11);

    gain.gain.setValueAtTime(0.14 * this.getVolumeScale(), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);

    // Subtle percussive pop transient for crisp tactile feedback
    const pop = ctx.createOscillator();
    const pGain = ctx.createGain();
    pop.type = 'sine';
    pop.frequency.setValueAtTime(Math.min(1600, freq * 1.5), now);
    pop.frequency.exponentialRampToValueAtTime(freq * 0.8, now + 0.035);
    pGain.gain.setValueAtTime(0.07 * this.getVolumeScale(), now);
    pGain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
    pop.connect(pGain);
    pGain.connect(ctx.destination);
    pop.start(now);
    pop.stop(now + 0.045);

    // Harmonic shimmer for fever combo x5+
    if (combo >= 5 || tier >= 3) {
      const over = ctx.createOscillator();
      const oGain = ctx.createGain();
      over.type = 'sine';
      over.frequency.setValueAtTime(Math.min(1864, freq * 1.5), now + 0.01);
      oGain.gain.setValueAtTime(0.055 * this.getVolumeScale(), now + 0.01);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
      over.connect(oGain);
      oGain.connect(ctx.destination);
      over.start(now + 0.01);
      over.stop(now + 0.22);
    }
  }

  public playMatchFound(): void {
    this.haptic('perfect');
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const vol = this.getVolumeScale();
    const notes = [659.25, 830.61, 987.77, 1318.51]; // E5 -> G#5 -> B5 -> E6
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = this.getWave('triangle');
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.13 * vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.27);
    });
  }

  public playDuelVictory(): void {
    this.haptic('perfect');
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const vol = this.getVolumeScale();
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    chord.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      const t = now + i * 0.065;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.13 * vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.37);
    });
  }

  public playDuelDefeat(): void {
    this.haptic('fail');
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const vol = this.getVolumeScale();
    const notes = [293.66, 220.0];
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.11;
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.88, t + 0.18);
      gain.gain.setValueAtTime(0.12 * vol, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.21);
    });
  }

  public playCritical(): void {
    this.haptic('perfect');
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      const t = now + i * 0.022;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.1, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.25);
    });
  }

  public playCloseCall(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.11);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1100, now);

    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  public playWoodThud(combo = 0, tier = 0): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const pitch = (140 + Math.min(combo, 12) * 14) * (1 + Math.min(4, tier) * 0.05);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(pitch * 1.4, now);
    osc.frequency.exponentialRampToValueAtTime(pitch * 0.55, now + 0.09);

    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playMetalClink(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    [1180, 1790, 2410].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.85, now + 0.12);

      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(900, now);

      gain.gain.setValueAtTime(0.06 / (i + 1), now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.14);
    });
  }

  public playTick(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(960, now);
    gain.gain.setValueAtTime(0.045, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  public playStageClear(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [392.0, 523.25, 659.25, 783.99];
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.14, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.23);
    });
  }

  public playFail(): void {
    this.haptic('fail');
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.28);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(750, now);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  public playPhaseUp(tier: number): void {
    this.haptic('phase');
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const baseMult = 1 + Math.min(4, tier) * 0.1;
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.048;
      osc.frequency.setValueAtTime(f * baseMult, t);
      gain.gain.setValueAtTime(0.11, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  public playMissCrack(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.075);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900, now);

    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  public playWarningTick(urgency = 0.5): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const clamped = Math.max(0, Math.min(1, urgency));

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(720 + clamped * 520, now);
    gain.gain.setValueAtTime(0.04 + clamped * 0.035, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  public playNewRecord(): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const fanfare = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    fanfare.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.075;
      osc.frequency.setValueAtTime(f, t);
      gain.gain.setValueAtTime(0.13, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.35);
    });
  }

  /**
   * Subtle low-pass tension heartbeat pulse at higher difficulty tiers.
   * Rate-limited internally so any game loop can call it safely every frame.
   */
  public pulseHeartbeat(tier: number): void {
    if (this.muted || tier < 2) return;
    if (!getUserPreferences().pulseAudioEnabled) return;
    const nowMs = performance.now();
    const intervalMs = tier >= 4 ? 540 : tier === 3 ? 720 : 940;
    if (nowMs - this.lastPulseAt < intervalMs) return;
    const ctx = this.getCtx();
    if (!ctx) return;
    this.lastPulseAt = nowMs;

    const now = ctx.currentTime;
    const vol = (tier >= 4 ? 0.055 : tier === 3 ? 0.04 : 0.028) * this.getVolumeScale();

    const thump = (offset: number, freq: number, amp: number) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      osc.frequency.exponentialRampToValueAtTime(38, now + offset + 0.11);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(160, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.linearRampToValueAtTime(amp, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.14);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.15);
    };

    thump(0, 82, vol);
    thump(0.15, 68, vol * 0.68);
  }
}

export const arcadeAudio = new ArcadeAudio();
