import type { Lang } from '../i18n/translations';
import { formatNumber } from './format';

export interface ShareCardOptions {
  gameTitle: string;
  accent: string;
  score: number;
  maxCombo: number;
  rankTitle: string;
  playerName: string;
  extraStat?: string;
  modeLabel?: string;
  format?: 'post' | 'story';
  lang: Lang;
}

export function renderShareCardDataUrl(opts: ShareCardOptions): string {
  const isStory = opts.format === 'story';
  const w = 1080;
  const h = isStory ? 1920 : 1350;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Deep studio dark gradient
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#09090b');
  bg.addColorStop(0.55, '#11131a');
  bg.addColorStop(1, '#09090b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Accent radial glow
  const glow = ctx.createRadialGradient(w / 2, h * 0.42, 40, w / 2, h * 0.42, 520);
  glow.addColorStop(0, `${opts.accent}38`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Subtle grid
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += 60) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += 60) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Outer frame
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(48, 48, w - 96, h - 96, 40);
  ctx.stroke();

  // Brand header
  ctx.fillStyle = '#fafafa';
  ctx.font = '800 44px "Space Grotesk", Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('⚡ REFLEXA', 100, 146);

  if (opts.modeLabel) {
    ctx.fillStyle = `${opts.accent}28`;
    ctx.strokeStyle = opts.accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(w - 380, 102, 280, 56, 999);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fafafa';
    ctx.font = '700 22px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(opts.modeLabel, w - 240, 138);
  }

  // Game title badge
  ctx.textAlign = 'center';
  ctx.fillStyle = opts.accent;
  ctx.font = '700 32px "JetBrains Mono", monospace';
  ctx.fillText(opts.gameTitle.toUpperCase(), w / 2, 340);

  // Big Score
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 176px "JetBrains Mono", monospace';
  ctx.fillText(formatNumber(opts.score, opts.lang), w / 2, 540);

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '600 28px Inter, sans-serif';
  ctx.fillText(opts.lang === 'en' ? 'FINAL SCORE' : 'FİNAL SKOR', w / 2, 608);

  // Stats card
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(110, 700, w - 220, 220, 28);
  ctx.fill();
  ctx.stroke();

  const cols = [
    {
      label: opts.lang === 'en' ? 'PLAYER' : 'OYUNCU',
      value: opts.playerName || 'Player',
    },
    {
      label: opts.lang === 'en' ? 'MAX COMBO' : 'MAKS KOMBO',
      value: `x${opts.maxCombo}`,
    },
    {
      label: opts.lang === 'en' ? 'GLOBAL RANK' : 'GENEL SIRA',
      value: opts.rankTitle,
    },
  ];

  cols.forEach((col, i) => {
    const cx = 110 + ((w - 220) / 3) * (i + 0.5);
    ctx.fillStyle = '#71717a';
    ctx.font = '700 22px "JetBrains Mono", monospace';
    ctx.fillText(col.label, cx, 774);
    ctx.fillStyle = i === 2 ? '#facc15' : '#fafafa';
    ctx.font = '800 38px "Space Grotesk", Inter, sans-serif';
    ctx.fillText(col.value.slice(0, 14), cx, 845);
  });

  if (opts.extraStat) {
    ctx.fillStyle = '#d4d4d8';
    ctx.font = '600 30px "JetBrains Mono", monospace';
    ctx.fillText(opts.extraStat, w / 2, 1015);
  }

  // CTA footer
  ctx.fillStyle = opts.accent;
  ctx.font = '700 34px "Space Grotesk", Inter, sans-serif';
  ctx.fillText(
    opts.lang === 'en' ? 'CAN YOU BEAT MY SCORE?' : 'BU SKORU GEÇEBİLİR MİSİN?',
    w / 2,
    1155
  );
  ctx.fillStyle = '#71717a';
  ctx.font = '600 24px "JetBrains Mono", monospace';
  ctx.fillText('REFLEXA • 17 REFLEX MINI-GAMES', w / 2, 1220);

  return canvas.toDataURL('image/png');
}
