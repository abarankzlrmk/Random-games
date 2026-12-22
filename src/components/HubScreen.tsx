import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Crown,
  LogIn,
  Trophy,
  User,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { GameDefinition, GameId, ScoreEntry } from '../types/arcade';
import {
  getGuestBestScores,
  getGuestPersonalBest,
  getRatingFromScores,
  getTopScore,
} from '../utils/storage';
import { fetchAllTopScores, type LeaderboardSource } from '../services/leaderboard';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { getRankInfo } from '../utils/ranks';
import { GameCardPreview } from './GameCardPreview';
import { ThemeLangControls } from './ThemeLangControls';

interface HubScreenProps {
  games: GameDefinition[];
  muted: boolean;
  onPlayGame: (id: GameId) => void;
  onOpenLeaderboard: (id: GameId | 'overall') => void;
  onToggleMute: () => void;
}

export function HubScreen({
  games,
  muted,
  onPlayGame,
  onOpenLeaderboard,
  onToggleMute,
}: HubScreenProps) {
  const { t, lang } = useLanguage();
  const { user, username, userBestScores, openAuthModal, openAccountModal } = useAuth();
  const isSignedIn = Boolean(user && username);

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

  const gameIds = games.map((g) => g.id);
  const scoresByGame: Partial<Record<GameId, number>> = {};
  if (isSignedIn) {
    for (const id of gameIds) {
      scoresByGame[id] = userBestScores[id] ?? 0;
    }
  } else {
    const guestBests = getGuestBestScores(gameIds);
    for (const id of gameIds) {
      scoresByGame[id] = guestBests[id]?.score ?? 0;
    }
  }
  const rating = getRatingFromScores(scoresByGame, gameIds);
  const rankInfo = getRankInfo(rating.total, lang);

  return (
    <div className="min-h-[100dvh] w-full overflow-x-clip bg-[#D8DCE2] dark:bg-[#09090b] text-[#18181B] dark:text-zinc-50 transition-colors duration-200">
      {/* Frosted Minimal Top Bar */}
      <header className="sticky top-0 z-20 border-b border-zinc-400/50 dark:border-zinc-800/80 bg-[#E2E5EA]/90 dark:bg-[#09090b]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-1.5 sm:gap-2 px-3 sm:px-6 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]">
          {/* Brand */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <div className="flex h-7 w-7 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
              <Zap className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current" />
            </div>
            <span className="font-display text-sm sm:text-lg font-bold tracking-[0.04em] sm:tracking-[0.06em] text-zinc-900 dark:text-zinc-50 whitespace-nowrap">
              REFLEXA
            </span>
          </div>

          {/* Right Utility Controls: Lang | Theme | Mute | Auth */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <ThemeLangControls compact />
            <button
              type="button"
              onClick={onToggleMute}
              className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-lg bg-[#EAEDF1] dark:bg-zinc-900 hover:bg-[#D5D9E0] dark:hover:bg-zinc-800 border border-zinc-400/40 dark:border-zinc-800 text-[#52525B] dark:text-zinc-300 hover:text-[#18181B] dark:hover:text-zinc-50 transition-colors"
              title={muted ? t.unmute : t.mute}
              aria-label={muted ? t.unmute : t.mute}
            >
              {muted ? (
                <VolumeX className="w-4 h-4 text-rose-500" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
            {isSignedIn ? (
              <button
                type="button"
                onClick={openAccountModal}
                className="flex h-9 sm:h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#EAEDF1] dark:bg-zinc-900 hover:bg-[#D5D9E0] dark:hover:bg-zinc-800 border border-zinc-400/50 dark:border-zinc-700 px-2 sm:px-2.5 text-xs font-semibold text-[#18181B] dark:text-zinc-100 transition-colors max-w-[120px] sm:max-w-[140px]"
                title={t.accountTitle}
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-600 dark:bg-emerald-500" />
                <span className="truncate">{username}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('signup')}
                aria-label={t.authSignInSignUp}
                title={t.authSignInSignUp}
                className="flex h-9 w-9 sm:w-auto sm:h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#18181B] hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-0 sm:px-3 text-xs font-semibold transition-colors"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">{t.authSignInSignUp}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 sm:px-6 pt-4 sm:pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
        {/* Compact Profile & Total Score Strip */}
        <section className="flex flex-wrap items-center justify-start sm:justify-end gap-2 mb-5 sm:mb-6">
          {/* Player Profile + Rating Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenLeaderboard('overall')}
              className="group flex min-h-[40px] items-center gap-2.5 rounded-lg bg-[#EAEDF1] dark:bg-[#111113] hover:bg-[#D5D9E0] dark:hover:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 hover:border-amber-500/50 dark:hover:border-amber-400/40 px-3 py-1.5 text-left transition-colors"
              title={
                rankInfo.nextRankTitle && rankInfo.nextThreshold
                  ? `${rankInfo.rankTitle} → ${rankInfo.nextRankTitle} (${rating.total.toLocaleString()} / ${rankInfo.nextThreshold.toLocaleString()})`
                  : `${rankInfo.rankTitle} (MAX)`
              }
            >
              <div className="leading-tight">
                <div className="flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-[#52525B] dark:text-zinc-400">
                  <span>{t.totalPoints}</span>
                  <span>·</span>
                  <span className={`font-semibold ${rankInfo.tier.textClass}`}>
                    {rankInfo.rankTitle}
                  </span>
                </div>
                <div className="font-mono-num text-sm font-bold text-[#18181B] dark:text-zinc-50">
                  {rating.total.toLocaleString()}
                </div>
              </div>
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-400 group-hover:bg-amber-500/25 transition-colors">
                <Trophy className="h-3.5 w-3.5" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => onOpenLeaderboard('overall')}
              className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 border border-amber-500/35 dark:border-amber-400/30 px-3 text-xs font-semibold text-amber-800 dark:text-amber-300 transition-colors shrink-0"
            >
              <Crown className="h-3.5 w-3.5 shrink-0" />
              <span>{t.overallTab}</span>
            </button>

            {isSignedIn ? (
              <button
                type="button"
                onClick={openAccountModal}
                className="flex min-h-[40px] items-center gap-2 rounded-lg bg-[#EAEDF1] dark:bg-[#111113] hover:bg-[#D5D9E0] dark:hover:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 px-3 text-sm font-medium text-[#18181B] dark:text-zinc-100 transition-colors shrink-0"
                title={t.accountTitle}
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-600 dark:bg-emerald-500" />
                <span>{username}</span>
                <User className="w-3.5 h-3.5 shrink-0 text-[#52525B] dark:text-zinc-400" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('signup')}
                className="flex min-h-[40px] items-center gap-2 rounded-lg bg-[#EAEDF1] dark:bg-[#111113] hover:bg-[#D5D9E0] dark:hover:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 px-3 text-xs font-medium text-[#52525B] dark:text-zinc-300 transition-colors shrink-0"
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
                <span>{t.guestBadge}</span>
                <span className="text-zinc-400 dark:text-zinc-600">·</span>
                <span className="font-semibold text-[#18181B] dark:text-zinc-100">
                  {t.authSignInSignUp}
                </span>
              </button>
            )}
          </div>
        </section>

        {/* 6 Mini-Game Cards Grid (Clean flat matte cards with 1px hairline borders) */}
        <main className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {games.map((game) => {
            const gt = t.games[game.id];
            const pb = isSignedIn
              ? userBestScores[game.id] ?? 0
              : getGuestPersonalBest(game.id);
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
                      <div className="mt-1 inline-flex max-w-full items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-300">
                        <User className="h-3 w-3 shrink-0 opacity-80" />
                        <span className="truncate">{top.nickname}</span>
                      </div>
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
