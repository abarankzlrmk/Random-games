import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Crown,
  Edit3,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { GameDefinition, GameId, ScoreEntry } from '../types/arcade';
import { getPersonalBest, getTopScore, getTotalArcadeRating } from '../utils/storage';
import { fetchAllTopScores, type LeaderboardSource } from '../services/leaderboard';
import { useLanguage } from '../context/LanguageContext';
import { GameCardPreview } from './GameCardPreview';
import { ThemeLangControls } from './ThemeLangControls';

interface HubScreenProps {
  games: GameDefinition[];
  nickname: string;
  muted: boolean;
  onPlayGame: (id: GameId) => void;
  onOpenLeaderboard: (id: GameId) => void;
  onEditNickname: () => void;
  onToggleMute: () => void;
}

export function HubScreen({
  games,
  nickname,
  muted,
  onPlayGame,
  onOpenLeaderboard,
  onEditNickname,
  onToggleMute,
}: HubScreenProps) {
  const { t } = useLanguage();

  const [topByGame, setTopByGame] = useState<Partial<Record<GameId, ScoreEntry | null>>>(() => {
    const initial: Partial<Record<GameId, ScoreEntry | null>> = {};
    for (const g of games) {
      initial[g.id] = getTopScore(g.id);
    }
    return initial;
  });
  const [boardSource, setBoardSource] = useState<LeaderboardSource>('local');

  useEffect(() => {
    let cancelled = false;
    fetchAllTopScores(games.map((g) => g.id)).then((res) => {
      if (cancelled) return;
      setTopByGame(res.topByGame);
      setBoardSource(res.source);
    });
    return () => {
      cancelled = true;
    };
  }, [games]);

  const rating = getTotalArcadeRating(
    games.map((g) => g.id),
    nickname
  );

  return (
    <div className="min-h-[100dvh] w-full overflow-x-clip bg-[#D8DCE2] dark:bg-[#09090b] text-[#18181B] dark:text-zinc-50 transition-colors duration-200">
      {/* Frosted Minimal Top Bar */}
      <header className="sticky top-0 z-20 border-b border-zinc-400/50 dark:border-zinc-800/80 bg-[#E2E5EA]/90 dark:bg-[#09090b]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 sm:px-6 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
          {/* Brand */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
              <Zap className="w-4 h-4 fill-current" />
            </div>
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-50 truncate">
              ANLIK <span className="font-medium text-zinc-500 dark:text-zinc-400">ARCADE</span>
            </span>
          </div>

          {/* Right Utility Controls: Lang | Theme | Mute */}
          <div className="flex items-center gap-1.5 shrink-0">
            <ThemeLangControls />
            <button
              type="button"
              onClick={onToggleMute}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-50 transition-colors"
              title={muted ? t.unmute : t.mute}
              aria-label={muted ? t.unmute : t.mute}
            >
              {muted ? (
                <VolumeX className="w-4 h-4 text-rose-500" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 sm:px-6 pt-4 sm:pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
        {/* Compact Intro / Profile Strip (no duplicate large title) */}
        <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-5 sm:mb-6">
          <p className="text-sm text-[#52525B] dark:text-zinc-400">
            {t.brandSubtitle}
          </p>

          {/* Player Profile + Rating Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex min-h-[40px] items-center gap-2.5 rounded-lg bg-[#EAEDF1] dark:bg-[#111113] border border-zinc-400/40 dark:border-zinc-800 px-3 py-1.5">
              <div className="leading-tight">
                <div className="text-[10px] font-medium uppercase tracking-wider text-[#52525B] dark:text-zinc-400">
                  {t.totalPoints} · {t.ranks[rating.rankKey]}
                </div>
                <div className="font-mono-num text-sm font-bold text-[#18181B] dark:text-zinc-50">
                  {rating.total.toLocaleString()}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onEditNickname}
              className="flex min-h-[40px] items-center gap-2 rounded-lg bg-[#EAEDF1] dark:bg-[#111113] hover:bg-[#D5D9E0] dark:hover:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 px-3 text-sm font-medium text-[#18181B] dark:text-zinc-100 transition-colors shrink-0"
              title={t.editNickname}
            >
              <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-600 dark:bg-emerald-500" />
              <span>{nickname || t.defaultPlayer}</span>
              <Edit3 className="w-3.5 h-3.5 shrink-0 text-[#52525B] dark:text-zinc-400" />
            </button>
          </div>
        </section>

        {/* 6 Mini-Game Cards Grid (Clean flat matte cards with 1px hairline borders) */}
        <main className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {games.map((game) => {
            const gt = t.games[game.id];
            const pb = getPersonalBest(game.id, nickname);
            const top = topByGame[game.id] ?? getTopScore(game.id);

            return (
              <article
                key={game.id}
                onClick={() => onPlayGame(game.id)}
                className="group relative flex flex-col rounded-xl bg-[#EAEDF1] dark:bg-[#111113] border border-zinc-400/40 dark:border-zinc-800 hover:border-zinc-400/80 dark:hover:border-zinc-600 shadow-[0_1px_3px_rgba(0,0,0,0.06)] hover:shadow-md hover:-translate-y-0.5 dark:shadow-none dark:hover:shadow-none p-4 transition-all duration-150 cursor-pointer"
              >
                {/* Top badge row */}
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: game.accent }}
                    />
                    <span className="font-mono-num text-[10px] font-semibold tracking-wider uppercase text-zinc-500 dark:text-zinc-400">
                      {gt.badge}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenLeaderboard(game.id);
                    }}
                    className="flex min-h-[44px] min-w-[44px] -my-2 -mr-2 items-center justify-center gap-1 rounded-lg px-2.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                    title={t.leaderboard}
                  >
                    <Trophy className="w-3.5 h-3.5" />
                    <span>{t.scores}</span>
                  </button>
                </div>

                {/* Recessed Dark Preview Viewport */}
                <GameCardPreview gameId={game.id} accent={game.accent} />

                {/* Title & Tagline */}
                <div className="mt-4 flex-1">
                  <h2 className="font-display text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                    {gt.title}
                  </h2>
                  <p className="text-[11px] font-medium text-[#52525B] dark:text-zinc-400 mt-0.5">
                    {gt.subtitle}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-[#52525B] dark:text-zinc-400">
                    {gt.tagline}
                  </p>
                </div>

                {/* Hairline Scores Row */}
                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-zinc-400/40 dark:border-zinc-800/80 pt-3">
                  <div>
                    <div className="text-[10px] font-medium uppercase tracking-wider text-[#52525B] dark:text-zinc-500">
                      {t.personalBest}
                    </div>
                    <div className="font-mono-num text-sm font-semibold text-[#18181B] dark:text-zinc-100 mt-0.5">
                      {pb > 0 ? pb.toLocaleString() : '—'}
                    </div>
                  </div>
                  <div className="border-l border-zinc-400/40 dark:border-zinc-800/80 pl-3 min-w-0">
                    <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-amber-700 dark:text-amber-400">
                      <Crown className="w-3 h-3 shrink-0" />
                      <span className="truncate">{t.rank1}</span>
                    </div>
                    <div className="font-mono-num text-sm font-semibold text-[#18181B] dark:text-zinc-100 mt-0.5 truncate">
                      {top ? top.score.toLocaleString() : '—'}
                    </div>
                    {top && (
                      <div className="text-[10px] text-[#52525B] dark:text-zinc-500 truncate">{top.nickname}</div>
                    )}
                  </div>
                </div>

                {/* Softened Play Button: matte stone in Light Mode (deep charcoal on hover), calm matte dark in Dark Mode */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayGame(game.id);
                  }}
                  className="mt-3.5 flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-zinc-400/60 bg-[#D5D9E0] text-[#18181B] hover:border-[#18181B] hover:bg-[#18181B] hover:text-white dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-100 dark:hover:border-zinc-100 dark:hover:text-zinc-950 text-sm font-medium transition-all duration-150 active:scale-[0.99]"
                >
                  <span>{t.play}</span>
                  <ArrowUpRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </button>
              </article>
            );
          })}
        </main>

        {/* Minimal Footer */}
        <footer className="mt-10 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#52525B] dark:text-zinc-500 border-t border-zinc-400/50 dark:border-zinc-800/80 pt-5">
          <span>{t.controlsFooter}</span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium border ${
              boardSource === 'online'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:border-emerald-500/25 dark:text-emerald-400'
                : 'bg-[#D5D9E0] border-zinc-400/50 text-[#52525B] dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400'
            }`}
          >
            {boardSource === 'online' ? (
              <Wifi className="w-3 h-3" />
            ) : (
              <WifiOff className="w-3 h-3" />
            )}
            <span>{boardSource === 'online' ? t.liveBoard : t.offlineLocal}</span>
          </span>
        </footer>
      </div>
    </div>
  );
}
