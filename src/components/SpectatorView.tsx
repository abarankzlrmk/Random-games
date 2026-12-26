import { Eye, Flame, Loader2, Trophy } from 'lucide-react';
import { getGameById } from '../games/gamesRegistry';
import type { GameId } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { formatNumber } from '../utils/format';
import type { SpectateFramePayload } from '../utils/spectatorStream';

export interface SpectateTargetOption {
  id: string;
  name: string;
  score: number;
}

interface SpectatorViewProps {
  targetName: string;
  targetScore: number;
  frame: SpectateFramePayload | null;
  targets?: SpectateTargetOption[];
  selectedTargetId?: string | null;
  onSelectTarget?: (id: string) => void;
  onShowResults: () => void;
  statusBanner?: string | null;
  actionLabel?: string | null;
  actionLoading?: boolean;
  onAction?: () => void;
}

export function SpectatorView({
  targetName,
  targetScore,
  frame,
  targets,
  selectedTargetId,
  onSelectTarget,
  onShowResults,
  statusBanner,
  actionLabel,
  actionLoading,
  onAction,
}: SpectatorViewProps) {
  const { t, lang } = useLanguage();
  const displayName = frame?.playerName || targetName;
  const gameTitle = frame?.gameId
    ? t.games[frame.gameId as GameId]?.title ?? getGameById(frame.gameId).title
    : null;
  const displayScore = frame ? Math.max(frame.score, targetScore) : targetScore;

  return (
    <div className="relative h-full w-full overflow-hidden bg-[#F4F4F5] dark:bg-[#0D0F14] select-none">
      {/* Full-viewport rival gameplay canvas mirror */}
      {frame?.frame ? (
        <img
          src={frame.frame}
          alt={`${displayName} live gameplay`}
          draggable={false}
          className="block h-full w-full object-contain pointer-events-none select-none"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-indigo-500/35 bg-indigo-500/12 text-indigo-500 dark:text-indigo-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
          <div className="space-y-1">
            <div className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
              {lang === 'en' ? `Watching ${displayName}` : `${displayName} izleniyor`}
            </div>
            <div className="text-xs text-zinc-500 dark:text-zinc-400">
              {lang === 'en'
                ? 'Connecting to live gameplay…'
                : 'Canlı oynanışa bağlanılıyor…'}
            </div>
          </div>
        </div>
      )}

      {/* Top-right compact floating spectator pill ("<oyuncu adı> izleniyor") */}
      <div className="absolute right-3 top-3 z-20 flex flex-col items-end gap-1.5 max-w-[calc(100%-1.5rem)]">
        <div className="flex items-center gap-2 rounded-full border border-white/15 bg-zinc-950/80 pl-2.5 pr-1.5 py-1 text-white shadow-xl backdrop-blur-md">
          <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500 animate-pulse" />
          <Eye className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
          <span className="truncate max-w-[140px] sm:max-w-[200px] text-xs font-bold">
            {lang === 'en' ? `Watching ${displayName}` : `${displayName} izleniyor`}
          </span>
          {frame && frame.combo >= 2 && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-amber-300">
              <Flame className="h-2.5 w-2.5" />
              x{frame.combo}
            </span>
          )}
          <span className="font-mono-num text-xs font-extrabold text-emerald-400 shrink-0">
            {formatNumber(displayScore, lang)}
          </span>
          <button
            type="button"
            onClick={onShowResults}
            className="ml-0.5 inline-flex shrink-0 items-center gap-1 rounded-full bg-white/12 hover:bg-white/22 px-2.5 py-1 text-[10px] font-bold text-zinc-100 transition-colors"
            title={lang === 'en' ? 'View Results' : 'Sonuçları Gör'}
          >
            <Trophy className="h-3 w-3 text-amber-300" />
            <span>{lang === 'en' ? 'Results' : 'Sonuç'}</span>
          </button>
        </div>

        {(gameTitle || (frame && frame.totalRounds > 1)) && (
          <div className="pointer-events-none flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-950/65 px-2.5 py-0.5 text-[10px] font-semibold text-zinc-300 backdrop-blur-sm">
            {gameTitle && <span className="truncate max-w-[160px]">{gameTitle}</span>}
            {frame && frame.totalRounds > 1 && (
              <span className="font-mono-num text-indigo-300">
                {lang === 'en'
                  ? `R${frame.roundIndex + 1}/${frame.totalRounds}`
                  : `T${frame.roundIndex + 1}/${frame.totalRounds}`}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Optional disconnect / forfeit floating banner (Ranked) */}
      {statusBanner && (
        <div className="absolute left-1/2 top-16 z-20 -translate-x-1/2 flex flex-col items-center gap-2 px-3">
          <div className="rounded-full border border-amber-400/50 bg-zinc-950/85 px-3.5 py-1.5 text-xs font-bold text-amber-200 shadow-lg backdrop-blur-md whitespace-nowrap">
            {statusBanner}
          </div>
          {actionLabel && onAction && (
            <button
              type="button"
              disabled={actionLoading}
              onClick={onAction}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 text-xs font-bold shadow-lg disabled:opacity-60 transition-colors"
            >
              {actionLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{actionLabel}</span>
            </button>
          )}
        </div>
      )}

      {/* Multi-rival camera switcher when 2+ human rivals are still playing */}
      {targets && targets.length > 1 && onSelectTarget && (
        <div className="absolute bottom-4 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1.5 overflow-x-auto no-scrollbar rounded-full border border-white/15 bg-zinc-950/80 px-2.5 py-1.5 shadow-xl backdrop-blur-md">
          {targets.map((opt) => {
            const active = opt.id === selectedTargetId;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectTarget(opt.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'bg-white/10 text-zinc-300 hover:bg-white/20 hover:text-white'
                }`}
              >
                <span className="truncate max-w-[90px]">{opt.name}</span>
                <span className="font-mono-num text-[10px] opacity-80">
                  {formatNumber(opt.score, lang)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
