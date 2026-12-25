import type { Lang } from '../i18n/translations';

export interface EloTierInfo {
  id: 'bronze' | 'silver' | 'gold' | 'diamond' | 'master' | 'grandmaster';
  label: string;
  minElo: number;
  nextMinElo: number | null;
  nextLabel: string | null;
  badgeClass: string;
  barClass: string;
  progressPct: number;
  pointsToNext: number;
}

const TIERS: Array<{
  id: EloTierInfo['id'];
  min: number;
  tr: string;
  en: string;
  badgeClass: string;
  barClass: string;
}> = [
  {
    id: 'bronze',
    min: 0,
    tr: 'Bronz',
    en: 'Bronze',
    badgeClass: 'border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300',
    barClass: 'bg-orange-500',
  },
  {
    id: 'silver',
    min: 1050,
    tr: 'Gümüş',
    en: 'Silver',
    badgeClass: 'border-zinc-400/50 bg-zinc-400/20 text-zinc-700 dark:text-zinc-200',
    barClass: 'bg-zinc-400',
  },
  {
    id: 'gold',
    min: 1200,
    tr: 'Altın',
    en: 'Gold',
    badgeClass: 'border-amber-500/45 bg-amber-500/15 text-amber-800 dark:text-amber-300',
    barClass: 'bg-amber-500',
  },
  {
    id: 'diamond',
    min: 1400,
    tr: 'Elmas',
    en: 'Diamond',
    badgeClass: 'border-cyan-500/45 bg-cyan-500/15 text-cyan-800 dark:text-cyan-300',
    barClass: 'bg-cyan-500',
  },
  {
    id: 'master',
    min: 1600,
    tr: 'Usta',
    en: 'Master',
    badgeClass: 'border-purple-500/45 bg-purple-500/15 text-purple-800 dark:text-purple-300',
    barClass: 'bg-purple-500',
  },
  {
    id: 'grandmaster',
    min: 1800,
    tr: 'Grandmaster',
    en: 'Grandmaster',
    badgeClass: 'border-rose-500/50 bg-rose-500/15 text-rose-700 dark:text-rose-300',
    barClass: 'bg-rose-500',
  },
];

export function getEloTier(elo: number, lang: Lang): EloTierInfo {
  const clean = Math.max(100, Math.round(elo || 1000));
  let idx = 0;
  for (let i = TIERS.length - 1; i >= 0; i--) {
    if (clean >= TIERS[i].min) {
      idx = i;
      break;
    }
  }
  const cur = TIERS[idx];
  const next = TIERS[idx + 1] ?? null;
  const span = next ? Math.max(1, next.min - cur.min) : 1;
  const progressPct = next
    ? Math.max(0, Math.min(100, Math.round(((clean - cur.min) / span) * 100)))
    : 100;

  return {
    id: cur.id,
    label: lang === 'en' ? cur.en : cur.tr,
    minElo: cur.min,
    nextMinElo: next ? next.min : null,
    nextLabel: next ? (lang === 'en' ? next.en : next.tr) : null,
    badgeClass: cur.badgeClass,
    barClass: cur.barClass,
    progressPct,
    pointsToNext: next ? Math.max(0, next.min - clean) : 0,
  };
}
