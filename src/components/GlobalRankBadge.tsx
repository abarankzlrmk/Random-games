import { Crown } from 'lucide-react';
import { getGlobalRankStyle } from '../utils/scoringSystem';

interface GlobalRankBadgeProps {
  rank: number | null | undefined;
  size?: 'xs' | 'sm' | 'md';
  showUnranked?: boolean;
  className?: string;
}

export function GlobalRankBadge({
  rank,
  size = 'sm',
  showUnranked = false,
  className = '',
}: GlobalRankBadgeProps) {
  const valid = typeof rank === 'number' && Number.isFinite(rank) && rank > 0;
  if (!valid && !showUnranked) return null;

  const style = getGlobalRankStyle(valid ? rank : null);
  const sizeClass =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[10px] gap-0.5 rounded'
      : size === 'md'
        ? 'px-2.5 py-1 text-xs gap-1 rounded-lg'
        : 'px-1.5 py-0.5 text-[10px] sm:text-[11px] gap-1 rounded-md';

  return (
    <span
      className={`inline-flex shrink-0 items-center border font-mono-num font-extrabold leading-none ${style.pillClass} ${sizeClass} ${className}`}
      title={valid ? `Genel Sıra #${rank}` : undefined}
    >
      {valid && rank === 1 && (
        <Crown
          className={size === 'md' ? 'h-3.5 w-3.5 shrink-0' : 'h-2.5 w-2.5 shrink-0'}
        />
      )}
      <span>{valid ? `#${rank}` : '#—'}</span>
    </span>
  );
}
