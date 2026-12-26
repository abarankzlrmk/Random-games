import { getEscalatedAccent } from './difficulty';
import { getCurrentLang, TRANSLATIONS } from '../i18n/translations';
import { isDarkTheme } from '../context/ThemeContext';
import { getUserPreferences, isReducedMotionPreferred } from './haptics';
import { getSpectateViewport } from './gameClock';

export type ParticleKind = 'shard' | 'spark' | 'confetti' | 'ring' | 'dust';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: ParticleKind;
  rotation: number;
  vRot: number;
  gravity: number;
}

interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

export function setupHiDPICanvas(
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): { ctx: CanvasRenderingContext2D; dpr: number } {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const specVp = getSpectateViewport();
  if (specVp && specVp.containerW > 0 && specVp.containerH > 0) {
    const cw = Math.max(1, Math.floor(specVp.containerW));
    const ch = Math.max(1, Math.floor(specVp.containerH));
    if (canvas.width !== Math.floor(cw * dpr) || canvas.height !== Math.floor(ch * dpr)) {
      canvas.width = Math.floor(cw * dpr);
      canvas.height = Math.floor(ch * dpr);
    }
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
    const scale = Math.min(cw / w, ch / h);
    const offsetX = (cw - w * scale) * 0.5;
    const offsetY = (ch - h * scale) * 0.5;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, offsetX * dpr, offsetY * dpr);
    return { ctx, dpr };
  }
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, dpr };
}

export function getMultiplier(combo: number): number {
  return Math.min(6, 1 + Math.floor(combo / 4));
}

// Local visual-only PRNG so particles & screen shake never disturb seeded gameplay Math.random()
let fxSeed = 0x9e3779b9;
function fxRandom(): number {
  let x = fxSeed | 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  fxSeed = x;
  return (x >>> 0) / 4294967296;
}

export class ParticleSystem {
  private particles: Particle[] = [];

  public clear(): void {
    this.particles = [];
  }

  public burst(
    x: number,
    y: number,
    color: string,
    count = 16,
    kind: ParticleKind = 'spark',
    speed = 240
  ): void {
    if (kind === 'ring') {
      this.particles.push({
        x,
        y,
        vx: 0,
        vy: 0,
        life: 0.42,
        maxLife: 0.42,
        size: speed, // target radius
        color,
        kind: 'ring',
        rotation: 0,
        vRot: 0,
        gravity: 0,
      });
      return;
    }

    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (fxRandom() - 0.5) * 0.45;
      const mag = speed * (0.4 + fxRandom() * 0.85);
      const maxLife =
        kind === 'confetti'
          ? 0.9 + fxRandom() * 0.6
          : kind === 'shard'
            ? 0.5 + fxRandom() * 0.35
            : 0.32 + fxRandom() * 0.28;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * mag,
        vy: Math.sin(angle) * mag - (kind === 'confetti' ? 140 : kind === 'shard' ? 80 : 20),
        life: maxLife,
        maxLife,
        size:
          kind === 'shard'
            ? 4 + fxRandom() * 6
            : kind === 'confetti'
              ? 5 + fxRandom() * 5
              : kind === 'dust'
                ? 3 + fxRandom() * 5
                : 2 + fxRandom() * 3.5,
        color,
        kind,
        rotation: fxRandom() * Math.PI * 2,
        vRot: (fxRandom() - 0.5) * 14,
        gravity: kind === 'confetti' ? 420 : kind === 'shard' ? 680 : kind === 'dust' ? -40 : 260,
      });
    }
  }

  public update(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.kind !== 'ring') {
        p.vy += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.98;
        p.rotation += p.vRot * dt;
      }
    }
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      const t = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = t;

      if (p.kind === 'ring') {
        const radius = p.size * (1 - t * 0.78);
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, 5 * t);
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.kind === 'shard') {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size * 0.65, p.size * 0.55);
        ctx.lineTo(-p.size * 0.7, p.size * 0.35);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === 'confetti') {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.6, -p.size * 0.3, p.size * 1.2, p.size * 0.6);
      } else if (p.kind === 'dust') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1.2 - t * 0.4), 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * Math.max(0.35, t), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }
}

export class FloatingTextSystem {
  private items: FloatingText[] = [];

  public clear(): void {
    this.items = [];
  }

  public spawn(x: number, y: number, text: string, color: string, scale = 1): void {
    this.items.push({
      x,
      y,
      vy: -78,
      text,
      color,
      scale,
      life: 0.78,
      maxLife: 0.78,
    });
  }

  public update(dt: number): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const f = this.items[i];
      f.life -= dt;
      if (f.life <= 0) {
        this.items.splice(i, 1);
        continue;
      }
      f.y += f.vy * dt;
      f.vy *= 0.94;
    }
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    const dark = isDarkTheme();
    for (const f of this.items) {
      const progress = 1 - f.life / f.maxLife;
      const alpha = progress < 0.7 ? 1 : Math.max(0, (1 - progress) / 0.3);
      const pop = progress < 0.14 ? 0.7 + (progress / 0.14) * 0.48 : 1.18 - Math.min(0.18, (progress - 0.14) * 0.45);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(f.x, f.y);
      ctx.scale(f.scale * pop, f.scale * pop);
      ctx.font = '800 18px "Space Grotesk", "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = dark ? f.color : 'rgba(0,0,0,0.12)';
      ctx.shadowBlur = dark ? 12 : 4;
      ctx.lineWidth = dark ? 4 : 3.5;
      ctx.strokeStyle = dark ? 'rgba(9,11,16,0.88)' : 'rgba(255,255,255,0.92)';
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = dark ? f.color : f.color;
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }
  }
}

export class ScreenShake {
  private intensity = 0;

  public trigger(amount: number): void {
    if (isReducedMotionPreferred()) return;
    this.intensity = Math.max(this.intensity, amount);
  }

  public update(dt: number): void {
    this.intensity = Math.max(0, this.intensity - dt * 36);
  }

  public getOffset(): { x: number; y: number } {
    if (this.intensity <= 0.2) return { x: 0, y: 0 };
    return {
      x: (fxRandom() - 0.5) * 2 * this.intensity,
      y: (fxRandom() - 0.5) * 2 * this.intensity,
    };
  }
}

export class HitStop {
  private remaining = 0;

  public trigger(seconds: number): void {
    this.remaining = Math.max(this.remaining, seconds);
  }

  public consume(dt: number): boolean {
    if (this.remaining > 0) {
      this.remaining -= dt;
      return true;
    }
    return false;
  }

  public reset(): void {
    this.remaining = 0;
  }
}

export function drawFeverBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  accentHex: string,
  combo: number,
  time: number,
  tier = 0,
  phaseFlash = 0
): void {
  const dark = isDarkTheme();
  const reduced = isReducedMotionPreferred();
  const cosmetic = getUserPreferences().cosmeticTheme;
  const themeAccent =
    cosmetic === 'cyber'
      ? '#06b6d4'
      : cosmetic === 'gold'
        ? '#f59e0b'
        : cosmetic === 'crimson'
          ? '#f43f5e'
          : accentHex;
  const liveAccent = getEscalatedAccent(themeAccent, tier, combo);

  // Base radial studio/charcoal depth gradient
  const bgGrad = ctx.createRadialGradient(
    w / 2,
    h * 0.46,
    Math.min(w, h) * 0.08,
    w / 2,
    h * 0.5,
    Math.max(w, h) * 0.78
  );
  if (dark) {
    bgGrad.addColorStop(0, '#13161f');
    bgGrad.addColorStop(0.55, '#0D0F14');
    bgGrad.addColorStop(1, '#07080B');
  } else {
    bgGrad.addColorStop(0, '#FFFFFF');
    bgGrad.addColorStop(0.55, '#F4F4F5');
    bgGrad.addColorStop(1, '#E4E4E7');
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle scrolling geometric grid — accelerates with difficulty tier & combo
  ctx.save();
  const gridSpeed = reduced ? 0 : 12 + tier * 18 + Math.min(combo, 10) * 3.5;
  const step = 48;
  const scrollX = (time * gridSpeed * 0.6) % step;
  const scrollY = (time * gridSpeed) % step;
  ctx.strokeStyle = dark
    ? tier >= 3
      ? 'rgba(245, 158, 11, 0.045)'
      : 'rgba(255, 255, 255, 0.028)'
    : 'rgba(24, 24, 27, 0.042)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = -step; x < w + step; x += step) {
    const gx = x - scrollX;
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
  }
  for (let y = -step; y < h + step; y += step) {
    const gy = y + scrollY;
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
  }
  ctx.stroke();
  ctx.restore();

  // Gentle drifting ambient motes reacting to speed/combo
  ctx.save();
  const moteCount = Math.min(20, 12 + tier * 2);
  const moteSpeed = 0.25 + tier * 0.14 + Math.min(combo, 10) * 0.03;
  for (let i = 0; i < moteCount; i++) {
    const seed = i * 97.31;
    const mx = (((Math.sin(seed) * 0.5 + 0.5) * w) + time * 14 * moteSpeed * (i % 2 === 0 ? 1 : -0.7) + w * 4) % w;
    const my = (((Math.cos(seed * 1.3) * 0.5 + 0.5) * h) - time * (18 + (i % 5) * 6) * moteSpeed + h * 8) % h;
    const mr = 1.2 + (i % 3) * 0.85;
    ctx.fillStyle = dark
      ? hexToRgba(liveAccent, 0.1 + (i % 3) * 0.04)
      : hexToRgba(liveAccent, 0.12 + (i % 3) * 0.03);
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Dynamic ambient radial spotlight behind focal play area
  const fever = Math.min(1, Math.max(0, (combo - 3) / 6) + tier * 0.14);
  const pulse = fever > 0 ? 0.5 + 0.5 * Math.sin(time * (4.8 + tier * 0.9)) : 0;
  const spotAlpha = dark
    ? 0.075 + fever * (0.12 + pulse * 0.05)
    : 0.05 + fever * (0.08 + pulse * 0.03);

  const grad = ctx.createRadialGradient(
    w / 2,
    h / 2,
    20,
    w / 2,
    h / 2,
    Math.max(w, h) * 0.56
  );
  grad.addColorStop(0, hexToRgba(liveAccent, Math.min(dark ? 0.28 : 0.16, spotAlpha)));
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle edge vignette pulse at high combos or tier >= 2
  if (combo >= 5 || tier >= 2) {
    const edgeIntensity = Math.min(
      dark ? 0.22 : 0.12,
      (combo >= 5 ? 0.08 : 0) + tier * 0.03 + pulse * 0.04
    );
    const vig = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.34,
      w / 2,
      h / 2,
      Math.max(w, h) * 0.68
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, hexToRgba(liveAccent, edgeIntensity));
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  // Brief celebratory flash wash on phase level-up
  if (!reduced && phaseFlash > 0.01) {
    ctx.fillStyle = hexToRgba(liveAccent, phaseFlash * (dark ? 0.16 : 0.1));
    ctx.fillRect(0, 0, w, h);
  }
}

export function drawTierHud(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  tier: number,
  accentHex: string,
  bannerText: string,
  bannerAlpha: number
): void {
  const dark = isDarkTheme();
  const liveAccent = getEscalatedAccent(accentHex, tier, 0);

  if (tier >= 1) {
    ctx.save();
    const text = TRANSLATIONS[getCurrentLang()].phaseBadge(tier + 1);
    ctx.font = '800 10px "JetBrains Mono", monospace';
    const tw = ctx.measureText(text).width;
    const pw = tw + 18;
    const px = w - pw - 16;
    const py = 14;
    ctx.fillStyle = dark ? 'rgba(17, 17, 22, 0.88)' : 'rgba(255, 255, 255, 0.92)';
    ctx.strokeStyle = hexToRgba(liveAccent, 0.65);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(px, py, pw, 22, 999);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = liveAccent;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, px + pw / 2, py + 11.5);
    ctx.restore();
  }

  if (bannerAlpha > 0.02 && bannerText) {
    ctx.save();
    ctx.globalAlpha = bannerAlpha;
    const cx = w / 2;
    const cy = h < 420 ? Math.max(48, h * 0.14) : Math.max(82, h * 0.17);
    const scale = 0.94 + bannerAlpha * 0.1;
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);

    ctx.font = '800 16px "Space Grotesk", "Inter", sans-serif';
    const tw = ctx.measureText(bannerText).width;
    const pw = Math.min(w - 32, tw + 34);
    ctx.fillStyle = dark ? 'rgba(13, 15, 20, 0.92)' : 'rgba(255, 255, 255, 0.95)';
    ctx.strokeStyle = liveAccent;
    ctx.lineWidth = 1.8;
    ctx.shadowColor = dark ? liveAccent : 'rgba(0,0,0,0.12)';
    ctx.shadowBlur = dark ? 16 : 10;
    ctx.beginPath();
    ctx.roundRect(-pw / 2, -16, pw, 32, 999);
    ctx.fill();
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.fillStyle = dark ? '#fafafa' : '#18181b';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(bannerText, 0, 0.5);
    ctx.restore();
  }
}

export function drawStartPrompt(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  accentHex: string,
  shortHint: string,
  time: number,
  hideDefaultAction = false
): void {
  const dark = isDarkTheme();
  const pulse = 0.72 + 0.28 * Math.sin(time * 4.5);
  ctx.save();
  ctx.globalAlpha = pulse;
  const fontSize = w < 480 ? 11 : 13;
  ctx.font = `700 ${fontSize}px "JetBrains Mono", monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const y = h < 420 ? h - 22 : h - 38;
  const text = hideDefaultAction
    ? shortHint
    : `${shortHint}  •  ${TRANSLATIONS[getCurrentLang()].tapSpace}`;
  const metrics = ctx.measureText(text);
  const pillW = Math.min(w - 24, metrics.width + 28);
  ctx.fillStyle = dark ? 'rgba(19, 22, 31, 0.88)' : 'rgba(255, 255, 255, 0.94)';
  ctx.strokeStyle = hexToRgba(accentHex, dark ? 0.5 : 0.45);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(w / 2 - pillW / 2, y - 16, pillW, 32, 999);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = dark ? '#f8fafc' : '#18181b';
  ctx.fillText(text, w / 2, y + 0.5, pillW - 18);
  ctx.restore();
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
