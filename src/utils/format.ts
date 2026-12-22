import type { Lang } from '../i18n/translations';

const formatters: Record<Lang, Intl.NumberFormat> = {
  tr: new Intl.NumberFormat('tr-TR'),
  en: new Intl.NumberFormat('en-US'),
};

export function formatNumber(value: number, lang: Lang): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return formatters[lang].format(safe);
}

export function formatDurationMs(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}
