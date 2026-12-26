import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Award,
  Calendar,
  ChevronRight,
  Crown,
  Flame,
  History,
  LayoutGrid,
  LogIn,
  Menu,
  Shield,
  Target,
  Trophy,
  User,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import type { GameDefinition, GameId, GameMode, ScoreEntry, SkillCategory } from '../types/arcade';
import {
  getGuestBestScores,
  getGuestPersonalBest,
  getRatingFromScores,
  getTopScore,
} from '../utils/storage';
import { fetchAllTopScores, type LeaderboardSource } from '../services/leaderboard';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { GameCardPreview } from './GameCardPreview';
import { GlobalRankBadge } from './GlobalRankBadge';
import {
  computeGameMasteryGp,
  getGamePerformanceGrade,
  getGlobalRankStyle,
  getQuickestGpOpportunities,
} from '../utils/scoringSystem';
import { ThemeLangControls } from './ThemeLangControls';
import { formatNumber } from '../utils/format';
import { ModePickerModal } from './ModePickerModal';
import type { DailyBoardTab } from './DailyBoardModal';
import { getDailyQuests, getProgression } from '../utils/progression';

interface HubScreenProps {
  games: GameDefinition[];
  muted: boolean;
  nudgeVisible?: boolean;
  pendingFriendRequests?: number;
  onPlayGame: (id: GameId, mode?: GameMode) => void;
  onOpenLeaderboard: (id: GameId | 'overall') => void;
  onOpenDailyBoard: (tab: DailyBoardTab) => void;
  onOpenProfile: (tab?: 'overview' | 'quests' | 'friends' | 'settings') => void;
  onOpenGauntlet: () => void;
  onOpenParty: (tab?: 'play' | 'history', preset?: 'battle-royale') => void;
  onOpenRanked: (tab?: 'modes' | 'ladder' | 'history') => void;
  onOpenCup: () => void;
  onOpenLive: () => void;
  onOpenKoth: () => void;
  onToggleMute: () => void;
}

export function HubScreen({
  games,
  muted,
  nudgeVisible = false,
  pendingFriendRequests = 0,
  onPlayGame,
  onOpenLeaderboard,
  onOpenDailyBoard,
  onOpenProfile,
  onOpenGauntlet,
  onOpenParty,
  onOpenRanked,
  onOpenCup,
  onOpenLive,
  onOpenKoth,
  onToggleMute,
}: HubScreenProps) {
  const { t, lang } = useLanguage();
  const {
    user,
    username,
    userBestScores,
    globalRank,
    globalPoints,
    globalNextRival,
    globalLeadOverNext,
    openAuthModal,
    openAccountModal,
  } = useAuth();
  const isSignedIn = Boolean(user && username);

  const [menuOpen, setMenuOpen] = useState(false);
  const [modesOpen, setModesOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'all' | SkillCategory>('all');
  const [topByGame, setTopByGame] = useState<Partial<Record<GameId, ScoreEntry | null>>>(() => {
    const initial: Partial<Record<GameId, ScoreEntry | null>> = {};
    for (const g of games) {
      initial[g.id] = getTopScore(g.id);
    }
    return initial;
  });
  const [boardSource, setBoardSource] = useState<LeaderboardSource>('local');

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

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
  const displayGp = isSignedIn ? Math.max(globalPoints, rating.total) : rating.total;
  const rankStyle = getGlobalRankStyle(globalRank);
  const gpOpportunities = getQuickestGpOpportunities(scoresByGame, gameIds, 3);
  const rivalProgressPct = globalNextRival
    ? Math.max(10, Math.min(99, Math.round((displayGp / Math.max(1, globalNextRival.points)) * 100)))
    : globalRank === 1
      ? 100
      : 0;

  const prog = getProgression();
  const questsDone = getDailyQuests(prog).filter((q) => q.completed).length;

  const filteredGames =
    categoryFilter === 'all' ? games : games.filter((g) => g.category === categoryFilter);

  const runMenuAction = (fn: () => void) => {
    setMenuOpen(false);
    fn();
  };

  return (
    <div className="min-h-[100dvh] w-full overflow-x-clip bg-[#D8DCE2] dark:bg-[#09090b] text-[#18181B] dark:text-zinc-50 transition-colors duration-200">
      {/* Minimal Clean Top Bar (Fits cleanly down to 320px phones!) */}
      <header className="sticky top-0 z-20 border-b border-zinc-400/40 dark:border-zinc-800/80 bg-[#E2E5EA]/90 dark:bg-[#09090b]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-1.5 sm:gap-2 px-3 sm:px-6 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:py-2.5 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]">
          {/* Brand */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
              <Zap className="w-4 h-4 fill-current" />
            </div>
            <span className="hidden min-[350px]:inline font-display text-sm sm:text-lg font-bold tracking-[0.06em] text-zinc-900 dark:text-zinc-50 truncate">
              REFLEXA
            </span>
          </div>

          {/* Right: Leaderboard + Account + Lang/Theme + Menu */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenLeaderboard('overall')}
              aria-label={t.overallTab}
              title={t.overallTab}
              className="flex h-9 w-9 sm:h-10 sm:w-auto items-center justify-center sm:gap-1.5 rounded-lg bg-[#EAEDF1] dark:bg-zinc-900 hover:bg-[#D5D9E0] dark:hover:bg-zinc-800 border border-zinc-400/40 dark:border-zinc-800 sm:px-3 text-xs font-semibold text-amber-800 dark:text-amber-300 transition-colors shrink-0"
            >
              <Trophy className="h-4 w-4 shrink-0" />
              <span className="hidden sm:inline">{t.overallTab}</span>
            </button>

            {isSignedIn ? (
              <button
                type="button"
                onClick={openAccountModal}
                className="flex h-9 sm:h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#EAEDF1] dark:bg-zinc-900 hover:bg-[#D5D9E0] dark:hover:bg-zinc-800 border border-zinc-400/45 dark:border-zinc-700 px-2 sm:px-2.5 text-xs font-semibold text-[#18181B] dark:text-zinc-100 transition-colors max-w-[126px] min-[400px]:max-w-[164px] sm:max-w-[205px]"
                title={t.accountTitle}
              >
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-600 dark:bg-emerald-500" />
                <span className="truncate">{username}</span>
                <GlobalRankBadge rank={globalRank} size="xs" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('signup')}
                aria-label={t.authSignInSignUp}
                title={t.authSignInSignUp}
                className="flex h-9 sm:h-10 shrink-0 items-center justify-center gap-1 sm:gap-1.5 rounded-lg bg-[#18181B] hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-2 sm:px-3 text-xs font-semibold transition-colors"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span>{lang === 'en' ? 'Sign In' : 'Giriş'}</span>
              </button>
            )}

            <ThemeLangControls compact />

            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label={lang === 'en' ? 'Menu' : 'Menü'}
              title={lang === 'en' ? 'Menu' : 'Menü'}
              className="relative flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-lg bg-[#EAEDF1] dark:bg-zinc-900 hover:bg-[#D5D9E0] dark:hover:bg-zinc-800 border border-zinc-400/45 dark:border-zinc-800 text-[#18181B] dark:text-zinc-100 transition-colors"
            >
              <Menu className="h-4 w-4" />
              {pendingFriendRequests > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 font-mono-num text-[9px] font-bold text-white shadow">
                  {pendingFriendRequests > 9 ? '9+' : pendingFriendRequests}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div
        className={`mx-auto max-w-6xl px-4 sm:px-6 pt-4 sm:pt-5 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] ${
          nudgeVisible
            ? 'pb-40 sm:pb-32'
            : 'pb-[max(1.75rem,env(safe-area-inset-bottom))]'
        }`}
      >
        {/* Clean 3-Card Top Dock: Ranked 1v1, Private Room, Game Modes */}
        <section className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mb-6">
          {/* 1. Dereceli 1v1 */}
          <button
            type="button"
            onClick={() => onOpenRanked('modes')}
            className="group flex flex-col justify-between rounded-2xl border border-emerald-500/40 hover:border-emerald-500/70 bg-gradient-to-br from-emerald-500/14 via-[#EAEDF1] to-[#EAEDF1] dark:from-emerald-500/14 dark:via-[#111113] dark:to-[#111113] p-3.5 text-left transition-all active:scale-[0.99]"
          >
            <div className="flex items-center justify-between gap-1.5 w-full">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                <Shield className="h-4 w-4" />
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>ELO</span>
              </span>
            </div>
            <div className="mt-2.5 min-w-0">
              <div className="flex items-center justify-between gap-1">
                <span className="font-display text-sm sm:text-base font-bold truncate">
                  {lang === 'en' ? 'Ranked 1v1' : 'Dereceli 1v1'}
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </div>
              <p className="text-[11px] text-[#52525B] dark:text-zinc-400 truncate mt-0.5">
                {lang === 'en' ? 'Live ELO matchmaking' : 'Canlı ELO eşleşmesi'}
              </p>
            </div>
          </button>

          {/* 2. Özel Oda */}
          <button
            type="button"
            onClick={() => onOpenParty('play')}
            className="group flex flex-col justify-between rounded-2xl border border-indigo-500/40 hover:border-indigo-500/70 bg-gradient-to-br from-indigo-500/14 via-[#EAEDF1] to-[#EAEDF1] dark:from-indigo-500/14 dark:via-[#111113] dark:to-[#111113] p-3.5 text-left transition-all active:scale-[0.99]"
          >
            <div className="flex items-center justify-between gap-1.5 w-full">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-700 dark:text-indigo-300">
                <Users className="h-4 w-4" />
              </div>
              <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[10px] font-bold text-indigo-800 dark:text-indigo-300">
                1v1
              </span>
            </div>
            <div className="mt-2.5 min-w-0">
              <div className="flex items-center justify-between gap-1">
                <span className="font-display text-sm sm:text-base font-bold truncate">
                  {lang === 'en' ? 'Private Room' : 'Özel Oda'}
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </div>
              <p className="text-[11px] text-[#52525B] dark:text-zinc-400 truncate mt-0.5">
                {lang === 'en' ? 'Duel with a friend' : 'Arkadaşınla kapış'}
              </p>
            </div>
          </button>

          {/* 3. Oyun Modları (Opens all special & live modes) */}
          <button
            type="button"
            onClick={() => setModesOpen(true)}
            className="group col-span-2 sm:col-span-1 flex flex-col justify-between rounded-2xl border border-amber-500/40 hover:border-amber-500/70 bg-gradient-to-br from-amber-500/14 via-[#EAEDF1] to-[#EAEDF1] dark:from-amber-500/14 dark:via-[#111113] dark:to-[#111113] p-3.5 text-left transition-all active:scale-[0.99]"
          >
            <div className="flex items-center justify-between gap-1.5 w-full">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-300">
                <LayoutGrid className="h-4 w-4" />
              </div>
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                {lang === 'en' ? '4 Modes' : '4 Mod'}
              </span>
            </div>
            <div className="mt-2.5 min-w-0">
              <div className="flex items-center justify-between gap-1">
                <span className="font-display text-sm sm:text-base font-bold truncate">
                  {lang === 'en' ? 'Game Modes' : 'Oyun Modları'}
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </div>
              <p className="text-[11px] text-[#52525B] dark:text-zinc-400 truncate mt-0.5">
                {lang === 'en' ? 'Live arenas, marathon & cup' : 'Canlı arenalar, maraton & kupa'}
              </p>
            </div>
          </button>
        </section>

        {/* Live Global Standing + Next Rival Chase Strip */}
        {isSignedIn && (globalRank || displayGp > 0) && (
          <section className="mb-5 rounded-2xl border border-zinc-400/40 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] p-3.5 sm:p-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => onOpenLeaderboard('overall')}
                className="flex items-center gap-3 text-left min-w-0 group"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-700 dark:text-amber-300 font-mono-num text-sm font-black">
                  {globalRank ? `#${globalRank}` : '#—'}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num text-sm sm:text-base font-extrabold text-zinc-900 dark:text-zinc-50">
                      {formatNumber(displayGp, lang)}{' '}
                      <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400">GP</span>
                    </span>
                    <GlobalRankBadge rank={globalRank} size="xs" />
                  </div>
                  <div className="text-[11px] text-[#52525B] dark:text-zinc-400 truncate mt-0.5">
                    {globalNextRival ? (
                      <>
                        {lang === 'en' ? 'Next target:' : 'Hedef rakip:'}{' '}
                        <strong className="text-zinc-900 dark:text-zinc-100">
                          #{globalNextRival.rank} {globalNextRival.nickname}
                        </strong>{' '}
                        <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
                          (+{formatNumber(globalNextRival.gap, lang)} GP)
                        </span>
                      </>
                    ) : globalRank === 1 && globalLeadOverNext ? (
                      <>
                        👑{' '}
                        {lang === 'en'
                          ? `You lead #2 ${globalLeadOverNext.nickname} by +${formatNumber(globalLeadOverNext.gap, lang)} GP`
                          : `Zirvedesin! #2 ${globalLeadOverNext.nickname} ile fark +${formatNumber(globalLeadOverNext.gap, lang)} GP`}
                      </>
                    ) : (
                      lang === 'en'
                        ? 'Earn GP from all 17 games, daily modes, weekly cup & live arenas'
                        : '17 oyun, günlük modlar, haftalık kupa ve canlı arenalardan GP kazan'
                    )}
                  </div>
                </div>
              </button>

              {gpOpportunities.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                  <span className="hidden md:inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500 mr-0.5">
                    <Target className="h-3 w-3 text-emerald-500" />
                    <span>{lang === 'en' ? 'Fast GP:' : 'Hızlı GP:'}</span>
                  </span>
                  {gpOpportunities.slice(0, 2).map((opp) => (
                    <button
                      key={opp.gameId}
                      type="button"
                      onClick={() => onPlayGame(opp.gameId, 'normal')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/18 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 transition-colors shrink-0"
                    >
                      <span className="truncate max-w-[96px]">{t.games[opp.gameId].title}</span>
                      <span className="font-mono-num text-[10px] font-extrabold">
                        +{opp.projectedGain}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {globalNextRival && (
              <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-300/70 dark:bg-zinc-800">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${rivalProgressPct}%`, backgroundColor: rankStyle.barColor }}
                />
              </div>
            )}
          </section>
        )}

        {/* Games Section Header + Category Filter Pills */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 mb-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-sm font-bold uppercase tracking-wider text-[#52525B] dark:text-zinc-400">
              {lang === 'en' ? `Mini-Games (${filteredGames.length})` : `Oyunlar (${filteredGames.length})`}
            </h2>
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className="sm:hidden inline-flex items-center gap-1 text-[11px] font-semibold text-zinc-600 dark:text-zinc-400"
            >
              <History className="h-3.5 w-3.5" />
              <span>{lang === 'en' ? 'History & More' : 'Geçmiş & Menü'}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'all', label: t.allGamesFilter },
                { id: 'speed', label: t.categoryLabels.speed },
                { id: 'precision', label: t.categoryLabels.precision },
                { id: 'rhythm', label: t.categoryLabels.rhythm },
                { id: 'composure', label: t.categoryLabels.composure },
              ] as const
            ).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategoryFilter(cat.id)}
                className={`shrink-0 whitespace-nowrap min-h-[34px] rounded-full border px-3 text-xs font-semibold transition-colors ${
                  categoryFilter === cat.id
                    ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                    : 'border-zinc-400/45 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] text-[#52525B] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-zinc-100'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        {/* 10 Mini-Game Cards Grid — Clean & Airy */}
        <main className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredGames.map((game) => {
            const gt = t.games[game.id];
            const pb = isSignedIn
              ? userBestScores[game.id] ?? 0
              : getGuestPersonalBest(game.id);
            const masteryGp = pb > 0 ? computeGameMasteryGp(game.id, pb) : 0;
            const gradeInfo = pb > 0 ? getGamePerformanceGrade(game.id, pb) : null;
            const top =
              boardSource === 'online'
                ? (topByGame[game.id] ?? null)
                : (topByGame[game.id] ?? getTopScore(game.id));

            return (
              <article
                key={game.id}
                onClick={() => onPlayGame(game.id, 'normal')}
                className="group relative flex flex-col rounded-2xl bg-[#EAEDF1] dark:bg-[#111113] border border-zinc-400/35 dark:border-zinc-800/90 hover:border-zinc-400/80 dark:hover:border-zinc-600 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:shadow-md hover:-translate-y-0.5 dark:shadow-none p-3.5 sm:p-4 transition-all duration-150 cursor-pointer"
              >
                {/* Top Row: Category Dot + Scoreboard Icon */}
                <div className="flex items-center justify-between mb-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: game.accent }}
                    />
                    <span className="font-mono-num text-[10px] font-semibold tracking-wider uppercase text-zinc-500 dark:text-zinc-400 truncate">
                      {gt.badge}
                    </span>
                    {game.isNew && (
                      <span className="rounded bg-emerald-500/15 border border-emerald-500/35 px-1.5 py-0.5 font-mono-num text-[9px] font-bold uppercase text-emerald-700 dark:text-emerald-300">
                        {t.newBadge}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenLeaderboard(game.id);
                    }}
                    className="flex h-8 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors shrink-0"
                    title={t.leaderboard}
                  >
                    <Trophy className="w-3.5 h-3.5" />
                    <span>{t.scores}</span>
                  </button>
                </div>

                {/* Animated Preview */}
                <GameCardPreview gameId={game.id} accent={game.accent} />

                {/* Title & Short Tagline */}
                <div className="mt-3 flex-1">
                  <h3 className="font-display text-base sm:text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
                    {gt.title}
                  </h3>
                  <p className="mt-0.5 text-xs text-[#52525B] dark:text-zinc-400 line-clamp-2">
                    {gt.tagline}
                  </p>
                </div>

                {/* Compact PB / #1 Row + Play Action */}
                <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-zinc-400/30 dark:border-zinc-800/80 pt-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div>
                      <div className="flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wider text-zinc-500">
                        <span>{t.personalBest}</span>
                        {gradeInfo && (
                          <span
                            className={`rounded border px-1 py-px font-mono-num text-[8px] font-extrabold leading-none ${gradeInfo.badgeClass}`}
                          >
                            {gradeInfo.grade}
                          </span>
                        )}
                      </div>
                      <div className="flex items-baseline gap-1 font-mono-num text-xs font-bold text-[#18181B] dark:text-zinc-100">
                        <span>{pb > 0 ? formatNumber(pb, lang) : '—'}</span>
                        {masteryGp > 0 && (
                          <span className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                            · {masteryGp} GP
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="h-6 w-px bg-zinc-400/35 dark:bg-zinc-800" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                        <Crown className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{top ? top.nickname : t.rank1}</span>
                      </div>
                      <div className="font-mono-num text-xs font-bold text-[#18181B] dark:text-zinc-100">
                        {top ? formatNumber(top.score, lang) : '—'}
                      </div>
                    </div>
                  </div>

                  <span className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-[#D5D9E0] group-hover:bg-[#18181B] group-hover:text-white dark:bg-zinc-800 dark:group-hover:bg-zinc-100 dark:group-hover:text-zinc-950 px-3 text-xs font-semibold transition-colors">
                    <span>{t.play}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </article>
            );
          })}
        </main>
      </div>

      {/* Slide-Over Navigation & Settings Drawer */}
      {menuOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]"
          onClick={() => setMenuOpen(false)}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={lang === 'en' ? 'Navigation Menu' : 'Menü'}
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-[320px] flex-col bg-[#EAEDF1] dark:bg-[#111113] border-l border-zinc-400/45 dark:border-zinc-800 shadow-2xl animate-modal-in"
          >
            {/* Drawer Header */}
            <div className="flex items-center justify-between border-b border-zinc-400/35 dark:border-zinc-800 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3.5">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
                  <Zap className="h-3.5 w-3.5 fill-current" />
                </div>
                <span className="font-display text-sm font-bold tracking-wider">REFLEXA</span>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label={t.close}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-300/60 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Compact Player Progress Card */}
              <button
                type="button"
                onClick={() => runMenuAction(() => onOpenProfile('overview'))}
                className="w-full rounded-2xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/70 p-3.5 text-left hover:border-zinc-500/60 dark:hover:border-zinc-700 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                      <span>{lang === 'en' ? 'Global Points' : 'Genel Puan'}</span>
                      <GlobalRankBadge rank={globalRank} size="xs" showUnranked={isSignedIn} />
                    </div>
                    <div className="mt-0.5 font-mono-num text-xl font-extrabold">
                      {formatNumber(displayGp, lang)}{' '}
                      <span className="text-xs font-bold text-amber-600 dark:text-amber-400">GP</span>
                    </div>
                  </div>
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
                    <User className="h-4 w-4" />
                  </div>
                </div>
                <div className="mt-2.5 flex items-center gap-3 border-t border-zinc-200 dark:border-zinc-800 pt-2.5 text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                  <span className="inline-flex items-center gap-1">
                    <Flame className="h-3.5 w-3.5 text-amber-500" />
                    {t.streakDays(prog.streakDays)}
                  </span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Award className="h-3.5 w-3.5 text-emerald-500" />
                    {lang === 'en' ? `Quests ${questsDone}/3` : `Görev ${questsDone}/3`}
                  </span>
                </div>
              </button>

              {/* Modes & Match History */}
              <div className="space-y-1">
                <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  {lang === 'en' ? 'Modes & History' : 'Modlar & Geçmiş'}
                </div>

                <button
                  type="button"
                  onClick={() => runMenuAction(() => setModesOpen(true))}
                  className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 text-xs font-semibold hover:bg-zinc-300/50 dark:hover:bg-zinc-800/70 transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <LayoutGrid className="h-4 w-4 text-amber-500" />
                    <span>{lang === 'en' ? 'Game Modes' : 'Oyun Modları'}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-zinc-400" />
                </button>

                <button
                  type="button"
                  onClick={() => runMenuAction(() => onOpenRanked('history'))}
                  className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 text-xs font-semibold hover:bg-zinc-300/50 dark:hover:bg-zinc-800/70 transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <History className="h-4 w-4 text-emerald-500" />
                    <span>{lang === 'en' ? 'Ranked Match History' : 'Dereceli Maç Geçmişi'}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-zinc-400" />
                </button>

                <button
                  type="button"
                  onClick={() => runMenuAction(() => onOpenParty('history'))}
                  className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 text-xs font-semibold hover:bg-zinc-300/50 dark:hover:bg-zinc-800/70 transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <History className="h-4 w-4 text-indigo-500" />
                    <span>{lang === 'en' ? 'Private Room History' : 'Özel Oda Geçmişi'}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-zinc-400" />
                </button>
              </div>

              {/* Leaderboards & Profile */}
              <div className="space-y-1">
                <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  {lang === 'en' ? 'Boards & Profile' : 'Sıralamalar & Profil'}
                </div>

                <button
                  type="button"
                  onClick={() => runMenuAction(() => onOpenLeaderboard('overall'))}
                  className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 text-xs font-semibold hover:bg-zinc-300/50 dark:hover:bg-zinc-800/70 transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <Crown className="h-4 w-4 text-amber-500" />
                    <span>{t.overallTab}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-zinc-400" />
                </button>

                <button
                  type="button"
                  onClick={() => runMenuAction(() => onOpenDailyBoard('challenge'))}
                  className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 text-xs font-semibold hover:bg-zinc-300/50 dark:hover:bg-zinc-800/70 transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <Calendar className="h-4 w-4 text-amber-500" />
                    <span>{lang === 'en' ? 'Daily Leaderboards' : 'Günlük Sıralamalar'}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-zinc-400" />
                </button>

                <button
                  type="button"
                  onClick={() => runMenuAction(() => onOpenProfile('friends'))}
                  className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 text-xs font-semibold hover:bg-zinc-300/50 dark:hover:bg-zinc-800/70 transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <Users className="h-4 w-4 text-emerald-500" />
                    <span>{lang === 'en' ? 'Friends' : 'Arkadaşlar'}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    {pendingFriendRequests > 0 && (
                      <span className="rounded-full bg-rose-500 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-white">
                        {pendingFriendRequests}
                      </span>
                    )}
                    <ChevronRight className="h-4 w-4 text-zinc-400" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => runMenuAction(() => onOpenProfile('overview'))}
                  className="flex w-full min-h-[44px] items-center justify-between rounded-xl px-3 text-xs font-semibold hover:bg-zinc-300/50 dark:hover:bg-zinc-800/70 transition-colors"
                >
                  <span className="flex items-center gap-2.5">
                    <User className="h-4 w-4 text-zinc-500" />
                    <span>{t.profileTitle}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 text-zinc-400" />
                </button>
              </div>
            </div>

            {/* Drawer Footer: Sound */}
            <div className="border-t border-zinc-400/35 dark:border-zinc-800 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
              <button
                type="button"
                onClick={onToggleMute}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-zinc-400/45 dark:border-zinc-700 bg-white/80 dark:bg-zinc-900 px-3 text-xs font-semibold"
              >
                {muted ? (
                  <VolumeX className="h-4 w-4 text-rose-500" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
                <span>{muted ? t.unmute : t.mute}</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Unified Game Modes Modal */}
      {modesOpen && (
        <ModePickerModal
          onClose={() => setModesOpen(false)}
          onOpenLive={onOpenLive}
          onOpenKoth={onOpenKoth}
          onOpenGauntlet={onOpenGauntlet}
          onOpenCup={onOpenCup}
        />
      )}
    </div>
  );
}
