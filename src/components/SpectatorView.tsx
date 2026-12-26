import { Eye, Flame, Loader2, X } from 'lucide-react';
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
  onClose: () => void;
  accentClass?: string;
}

export function SpectatorView({
  targetName,
  targetScore,
  frame,
  targets,
  selectedTargetId,
  onSelectTarget,
  onClose,
}: SpectatorViewProps) {
  const { t, lang } = useLanguage();
  const gameTitle = frame?.gameId
    ? t.games[frame.gameId as GameId]?.title ?? getGameById(frame.gameId).title
    : null;
  const displayScore = frame ? Math.max(frame.score, targetScore) : targetScore;

  return (
    <div className="mt-4 overflow-hidden rounded-2xl border border-indigo-500/45 bg-zinc-950 text-white shadow-2xl animate-modal-in">
      {/* Top live bar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-zinc-900/90 px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-rose-500/50 bg-rose-500/20 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-rose-300">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
            <span>{lang === 'en' ? 'LIVE' : 'CANLI'}</span>
          </span>
          <span className="truncate text-xs font-bold">{frame?.playerName || targetName}</span>
          {gameTitle && (
            <span className="hidden sm:inline truncate text-[10px] font-semibold text-zinc-400">
              · {gameTitle}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono-num text-xs font-extrabold text-emerald-400">
            {formatNumber(displayScore, lang)}
          </span>
          {frame && frame.combo >= 2 && (
            <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-amber-300">
              <Flame className="h-2.5 w-2.5" />
              x{frame.combo}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'en' ? 'Stop watching' : 'İzlemeyi kapat'}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 text-zinc-300 transition-colors"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Multi-rival switcher (Party / Battle Royale) */}
      {targets && targets.length > 1 && onSelectTarget && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-white/10 bg-zinc-900/60 px-3 py-1.5">
          <Eye className="h-3 w-3 shrink-0 text-indigo-400" />
          {targets.map((opt) => {
            const active = opt.id === selectedTargetId;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectTarget(opt.id)}
                className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-bold transition-colors ${
                  active
                    ? 'border-indigo-400 bg-indigo-500/25 text-indigo-200'
                    : 'border-white/10 bg-white/5 text-zinc-400 hover:text-white'
                }`}
              >
                {opt.name}
              </button>
            );
          })}
        </div>
      )}

      {/* Live canvas frame */}
      <div className="relative flex min-h-[240px] max-h-[380px] w-full items-center justify-center bg-[#090b10] p-2">
        {frame?.frame ? (
          <>
            <img
              src={frame.frame}
              alt={`${targetName} live screen`}
              draggable={false}
              className="max-h-[360px] w-auto max-w-full rounded-xl border border-white/10 object-contain select-none"
            />
            {frame.totalRounds > 1 && (
              <span className="pointer-events-none absolute right-3 top-3 rounded-full bg-black/75 border border-white/15 px-2 py-0.5 font-mono-num text-[10px] font-bold text-zinc-200 backdrop-blur-sm">
                {lang === 'en'
                  ? `R${frame.roundIndex + 1}/${frame.totalRounds}`
                  : `T${frame.roundIndex + 1}/${frame.totalRounds}`}
              </span>
            )}
          </>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
            <span className="text-xs font-medium">
              {lang === 'en'
                ? `Connecting to ${targetName}'s live screen…`
                : `${targetName} canlı ekranına bağlanılıyor…`}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
