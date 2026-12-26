import { Calendar, Crown, Gamepad2, Medal, Radio, Swords, Trophy } from 'lucide-react';
import type { Lang } from '../i18n/translations';
import { formatNumber } from '../utils/format';
import type { GlobalPointsBreakdown } from '../utils/scoringSystem';

interface GpBreakdownCardProps {
  breakdown: GlobalPointsBreakdown;
  lang: Lang;
  compact?: boolean;
}

export function GpBreakdownCard({ breakdown, lang, compact = false }: GpBreakdownCardProps) {
  const rows = [
    {
      key: 'mastery',
      label: lang === 'en' ? 'Game Mastery (17 Games)' : 'Oyun Ustalığı (17 Oyun)',
      value: breakdown.masteryGp,
      icon: Gamepad2,
      color: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      key: 'standing',
      label: lang === 'en' ? 'Per-Game Top 10' : 'Oyun Sıralaması (#1–#10)',
      value: breakdown.standingGp,
      icon: Medal,
      color: 'text-amber-600 dark:text-amber-400',
    },
    {
      key: 'daily',
      label: lang === 'en' ? 'Daily Challenge' : 'Günlük Mücadele',
      value: breakdown.dailyGp,
      icon: Calendar,
      color: 'text-sky-600 dark:text-sky-400',
    },
    {
      key: 'gauntlet',
      label: lang === 'en' ? 'Daily Marathon' : 'Günlük Maraton',
      value: breakdown.gauntletGp,
      icon: Swords,
      color: 'text-rose-600 dark:text-rose-400',
    },
    {
      key: 'cup',
      label: lang === 'en' ? 'Weekly Cup' : 'Haftalık Kupa',
      value: breakdown.cupGp,
      icon: Trophy,
      color: 'text-amber-600 dark:text-amber-300',
    },
    {
      key: 'arena',
      label: lang === 'en' ? 'Live Arenas (Rush / KotH)' : 'Canlı Arenalar (Yarış / Kral)',
      value: breakdown.arenaGp,
      icon: Radio,
      color: 'text-orange-600 dark:text-orange-400',
    },
    {
      key: 'weekly',
      label: lang === 'en' ? 'Weekly Titles' : 'Haftalık Şampiyonluk',
      value: breakdown.weeklyChampGp,
      icon: Crown,
      color: 'text-yellow-600 dark:text-yellow-300',
    },
  ];

  const visibleRows = compact ? rows.filter((r) => r.value > 0 || r.key === 'mastery') : rows;

  return (
    <div className="rounded-xl border border-zinc-400/35 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-3 space-y-2">
      <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-500">
        <span>{lang === 'en' ? 'Global Points Breakdown' : 'Genel Puan (GP) Dağılımı'}</span>
        <span className="font-mono-num text-zinc-800 dark:text-zinc-200">
          {formatNumber(breakdown.totalGp, lang)} GP
        </span>
      </div>
      <div className={`grid gap-1.5 ${compact ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2'}`}>
        {visibleRows.map((row) => {
          const Icon = row.icon;
          return (
            <div
              key={row.key}
              className="flex items-center justify-between gap-2 rounded-lg bg-zinc-100/80 dark:bg-zinc-900 px-2.5 py-1.5 text-[11px]"
            >
              <span className="flex items-center gap-1.5 min-w-0 text-zinc-600 dark:text-zinc-300">
                <Icon className={`h-3.5 w-3.5 shrink-0 ${row.color}`} />
                <span className="truncate">{row.label}</span>
              </span>
              <span
                className={`font-mono-num font-bold shrink-0 ${
                  row.value > 0 ? 'text-zinc-900 dark:text-zinc-50' : 'text-zinc-400 dark:text-zinc-600'
                }`}
              >
                +{formatNumber(row.value, lang)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
