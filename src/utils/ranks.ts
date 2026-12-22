import { getCurrentLang, TRANSLATIONS, type Lang, type RankKey } from '../i18n/translations';

export interface RankTierSpec {
  key: RankKey;
  level: number;
  minScore: number;
  textClass: string;
  pillClass: string;
  dotColor: string;
  barColor: string;
}

export const RANK_TIERS: readonly RankTierSpec[] = [
  {
    key: 'sleepy',
    level: 1,
    minScore: 0,
    textClass: 'text-zinc-600 dark:text-zinc-400',
    pillClass:
      'bg-zinc-200/70 border-zinc-400/50 text-zinc-700 dark:bg-zinc-800/80 dark:border-zinc-700 dark:text-zinc-300',
    dotColor: '#71717a',
    barColor: '#71717a',
  },
  {
    key: 'warmup',
    level: 2,
    minScore: 800,
    textClass: 'text-teal-700 dark:text-teal-400',
    pillClass:
      'bg-teal-500/12 border-teal-600/30 text-teal-800 dark:bg-teal-500/12 dark:border-teal-400/30 dark:text-teal-300',
    dotColor: '#14b8a6',
    barColor: '#14b8a6',
  },
  {
    key: 'impulse',
    level: 3,
    minScore: 2200,
    textClass: 'text-emerald-700 dark:text-emerald-400',
    pillClass:
      'bg-emerald-500/12 border-emerald-600/30 text-emerald-800 dark:bg-emerald-500/12 dark:border-emerald-400/30 dark:text-emerald-300',
    dotColor: '#10b981',
    barColor: '#10b981',
  },
  {
    key: 'hairTrigger',
    level: 4,
    minScore: 4500,
    textClass: 'text-cyan-700 dark:text-cyan-400',
    pillClass:
      'bg-cyan-500/12 border-cyan-600/30 text-cyan-800 dark:bg-cyan-500/12 dark:border-cyan-400/30 dark:text-cyan-300',
    dotColor: '#06b6d4',
    barColor: '#06b6d4',
  },
  {
    key: 'neuro',
    level: 5,
    minScore: 8000,
    textClass: 'text-sky-700 dark:text-sky-400',
    pillClass:
      'bg-sky-500/12 border-sky-600/30 text-sky-800 dark:bg-sky-500/12 dark:border-sky-400/30 dark:text-sky-300',
    dotColor: '#0ea5e9',
    barColor: '#0ea5e9',
  },
  {
    key: 'noBlink',
    level: 6,
    minScore: 13000,
    textClass: 'text-indigo-700 dark:text-indigo-400',
    pillClass:
      'bg-indigo-500/12 border-indigo-600/30 text-indigo-800 dark:bg-indigo-500/12 dark:border-indigo-400/30 dark:text-indigo-300',
    dotColor: '#6366f1',
    barColor: '#6366f1',
  },
  {
    key: 'splitSecond',
    level: 7,
    minScore: 20000,
    textClass: 'text-violet-700 dark:text-violet-400',
    pillClass:
      'bg-violet-500/12 border-violet-600/30 text-violet-800 dark:bg-violet-500/12 dark:border-violet-400/30 dark:text-violet-300',
    dotColor: '#8b5cf6',
    barColor: '#8b5cf6',
  },
  {
    key: 'sus',
    level: 8,
    minScore: 29000,
    textClass: 'text-amber-700 dark:text-amber-400',
    pillClass:
      'bg-amber-500/14 border-amber-600/35 text-amber-800 dark:bg-amber-500/12 dark:border-amber-400/35 dark:text-amber-300',
    dotColor: '#f59e0b',
    barColor: '#f59e0b',
  },
  {
    key: 'glitch',
    level: 9,
    minScore: 40000,
    textClass: 'text-rose-700 dark:text-rose-400',
    pillClass:
      'bg-rose-500/14 border-rose-600/35 text-rose-800 dark:bg-rose-500/14 dark:border-rose-400/35 dark:text-rose-300',
    dotColor: '#f43f5e',
    barColor: '#f43f5e',
  },
  {
    key: 'singularity',
    level: 10,
    minScore: 55000,
    textClass: 'text-yellow-700 dark:text-yellow-300',
    pillClass:
      'bg-yellow-500/16 border-yellow-600/45 text-yellow-900 dark:bg-yellow-400/14 dark:border-yellow-300/45 dark:text-yellow-200',
    dotColor: '#eab308',
    barColor: '#eab308',
  },
] as const;

export interface RankEvaluation {
  tier: RankTierSpec;
  rankKey: RankKey;
  rankTitle: string;
  nextTier: RankTierSpec | null;
  nextRankTitle: string | null;
  nextThreshold: number | null;
  progressPct: number;
}

export function getRankInfo(totalScore: number, lang: Lang = getCurrentLang()): RankEvaluation {
  const safeScore = Math.max(0, Math.floor(totalScore || 0));
  const labels = TRANSLATIONS[lang].ranks;

  let idx = 0;
  for (let i = 0; i < RANK_TIERS.length; i++) {
    if (safeScore >= RANK_TIERS[i].minScore) {
      idx = i;
    } else {
      break;
    }
  }

  const tier = RANK_TIERS[idx];
  const nextTier = idx < RANK_TIERS.length - 1 ? RANK_TIERS[idx + 1] : null;
  const span = nextTier ? nextTier.minScore - tier.minScore : 1;
  const progressPct = nextTier
    ? Math.max(0, Math.min(100, Math.round(((safeScore - tier.minScore) / span) * 100)))
    : 100;

  return {
    tier,
    rankKey: tier.key,
    rankTitle: labels[tier.key],
    nextTier,
    nextRankTitle: nextTier ? labels[nextTier.key] : null,
    nextThreshold: nextTier ? nextTier.minScore : null,
    progressPct,
  };
}
