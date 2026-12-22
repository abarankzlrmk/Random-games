import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Award,
  Calendar,
  Clock,
  Crown,
  Flame,
  LogIn,
  Shield,
  Swords,
  Trophy,
  User,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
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
import { getRankInfo } from '../utils/ranks';
import { GameCardPreview } from './GameCardPreview';
import { ThemeLangControls } from './ThemeLangControls';
import { formatNumber } from '../utils/format';
import {
  formatCountdown,
  getDailyGauntletLocalRecord,
  getDailyLocalRecord,
  getMsUntilNextUtcMidnight,
  getTodayDailyChallenge,
  getTodayDailyGauntlet,
} from '../utils/dailyChallenge';
import type { DailyBoardTab } from './DailyBoardModal';
import { getDailyQuests, getProgression } from '../utils/progression';

interface HubScreenProps {
  games: GameDefinition[];
  muted: boolean;
  nudgeVisible?: boolean;
  onPlayGame: (id: GameId, mode?: GameMode) => void;
  onOpenLeaderboard: (id: GameId | 'overall') => void;
  onOpenDailyBoard: (tab: DailyBoardTab) => void;
  onOpenProfile: () => void;
  onOpenGauntlet: () => void;
  onOpenParty: () => void;
  onOpenRanked: () => void;
  onToggleMute: () => void;
}

export function HubScreen({
  games,
  muted,
  nudgeVisible = false,
  onPlayGame,
  onOpenLeaderboard,
  onOpenDailyBoard,
  onOpenProfile,
  onOpenGauntlet,
  onOpenParty,
  onOpenRanked,
  onToggleMute,
}: HubScreenProps) {
  const { t, lang } = useLanguage();
  const { user, username, userBestScores, openAuthModal, openAccountModal } = useAuth();
  const isSignedIn = Boolean(user && username);

  const [categoryFilter, setCategoryFilter] = useState<'all' | SkillCategory>('all');
  const [countdown, setCountdown] = useState(() => formatCountdown(getMsUntilNextUtcMidnight()));
  const [topByGame, setTopByGame] = useState<Partial<Record<GameId, ScoreEntry | null>>>(() => {
    const initial: Partial<Record<GameId, ScoreEntry | null>> = {};
    for (const g of games) {
      initial[g.id] = getTopScore(g.id);
    }
    return initial;
  });
  const [boardSource, setBoardSource] = useState<LeaderboardSource>('local');

  useEffect(() => {
    const id = window.setInterval(() => {
      setCountdown(formatCountdown(getMsUntilNextUtcMidnight()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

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

  const daily = getTodayDailyChallenge();
  const dailyGauntlet = getTodayDailyGauntlet();
  const dailyRec = getDailyLocalRecord(daily.dateKey);
  const dailyGauntletRec = getDailyGauntletLocalRecord(dailyGauntlet.dateKey);
  const prog = getProgression();
  const questsDone = getDailyQuests(prog).filter((q) => q.completed).length;

  const filteredGames =
    categoryFilter === 'all' ? games : games.filter((g) => g.category === categoryFilter);

  return (
    <div className="min-h-[100dvh] w-full overflow-x-clip bg-[#D8DCE2] dark:bg-[#09090b] text-[#18181B] dark:text-zinc-50 transition-colors duration-200">
      {/* Frosted Minimal Top Bar */}
      <header className="sticky top-0 z-20 border-b border-zinc-400/50 dark:border-zinc-800/80 bg-[#E2E5EA]/90 dark:bg-[#09090b]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-1.5 sm:gap-2 px-3 sm:px-6 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))]">
          {/* Brand */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
              <Zap className="w-4 h-4 fill-current" />
            </div>
            <span className="font-display text-base sm:text-lg font-bold tracking-[0.06em] text-zinc-900 dark:text-zinc-50 whitespace-nowrap">
              REFLEXA
            </span>
          </div>

          {/* Right Utility Controls */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <ThemeLangControls compact />
            <button
              type="button"
              onClick={onToggleMute}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#EAEDF1] dark:bg-zinc-900 hover:bg-[#D5D9E0] dark:hover:bg-zinc-800 border border-zinc-400/40 dark:border-zinc-800 text-[#52525B] dark:text-zinc-300 hover:text-[#18181B] dark:hover:text-zinc-50 transition-colors"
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
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-[#EAEDF1] dark:bg-zinc-900 hover:bg-[#D5D9E0] dark:hover:bg-zinc-800 border border-zinc-400/50 dark:border-zinc-700 px-2.5 text-xs font-semibold text-[#18181B] dark:text-zinc-100 transition-colors max-w-[120px] sm:max-w-[140px]"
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
                className="flex h-10 w-10 sm:w-auto shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#18181B] hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-0 sm:px-3 text-xs font-semibold transition-colors"
              >
                <LogIn className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">{t.authSignInSignUp}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <div
        className={`mx-auto max-w-6xl px-4 sm:px-6 pt-4 sm:pt-5 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] ${
          nudgeVisible
            ? 'pb-40 sm:pb-32'
            : 'pb-[max(1.5rem,env(safe-area-inset-bottom))]'
        }`}
      >
        {/* Profile, Rating, Streak & Quests Strip */}
        <section className="flex flex-wrap items-center justify-between gap-2 mb-4 sm:mb-5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenProfile}
              className="flex min-h-[40px] items-center gap-2 rounded-lg bg-[#EAEDF1] dark:bg-[#111113] hover:bg-[#D5D9E0] dark:hover:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 px-3 text-xs font-semibold text-[#18181B] dark:text-zinc-100 transition-colors"
            >
              <Flame className="h-3.5 w-3.5 text-amber-500" />
              <span>{t.streakDays(prog.streakDays)}</span>
              <span className="text-zinc-400 dark:text-zinc-600">·</span>
              <Award className="h-3.5 w-3.5 text-emerald-500" />
              <span>{questsDone}/3</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenLeaderboard('overall')}
              className="group flex min-h-[40px] items-center gap-2.5 rounded-lg bg-[#EAEDF1] dark:bg-[#111113] hover:bg-[#D5D9E0] dark:hover:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 hover:border-amber-500/50 dark:hover:border-amber-400/40 px-3 py-1.5 text-left transition-colors"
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
                  {formatNumber(rating.total, lang)}
                </div>
              </div>
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-400">
                <Trophy className="h-3.5 w-3.5" />
              </div>
            </button>

            <button
              type="button"
              onClick={onOpenRanked}
              className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20 border border-emerald-500/40 dark:border-emerald-400/35 px-3 text-xs font-semibold text-emerald-800 dark:text-emerald-300 transition-colors shrink-0"
            >
              <Shield className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">1v1 ELO</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenLeaderboard('overall')}
              className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 border border-amber-500/35 dark:border-amber-400/30 px-3 text-xs font-semibold text-amber-800 dark:text-amber-300 transition-colors shrink-0"
            >
              <Crown className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">{t.overallTab}</span>
            </button>

            <button
              type="button"
              onClick={onOpenProfile}
              className="flex min-h-[40px] whitespace-nowrap items-center gap-1.5 rounded-lg bg-[#EAEDF1] dark:bg-[#111113] hover:bg-[#D5D9E0] dark:hover:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 px-3 text-xs font-semibold text-[#18181B] dark:text-zinc-100 transition-colors shrink-0"
            >
              <User className="w-3.5 h-3.5 shrink-0 text-zinc-500" />
              <span>{t.profileTitle}</span>
            </button>
          </div>
        </section>

        {/* Featured Modes Row: Daily Challenge + Daily Marathon + 1v1 Party Room (Locked identical height across TR/EN) */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-3 mb-6 items-stretch">
          {/* Daily Challenge Card (6 cols) */}
          <div className="lg:col-span-6 h-full min-h-[152px] flex flex-col justify-between rounded-2xl border border-amber-500/40 bg-gradient-to-br from-amber-500/12 via-[#EAEDF1] to-[#EAEDF1] dark:from-amber-500/12 dark:via-[#111113] dark:to-[#111113] p-4 shadow-xs">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-500/15 border border-amber-500/35 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                  <Calendar className="h-3 w-3 shrink-0" />
                  <span>{t.dailyChallengeTitle}</span>
                </div>
                <h2 className="mt-2 font-display text-lg font-bold text-[#18181B] dark:text-zinc-50 truncate">
                  {t.games[daily.game.id].title}
                </h2>
                <p className="text-xs text-[#52525B] dark:text-zinc-400 truncate">
                  {t.dailyChallengeSub}
                </p>
              </div>
              <div className="flex flex-col items-end text-right shrink-0">
                <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono-num text-[11px] font-semibold text-zinc-600 dark:text-zinc-400">
                  <Clock className="h-3 w-3 shrink-0" />
                  {countdown}
                </span>
                {dailyRec && dailyRec.bestScore > 0 && (
                  <span className="mt-1 whitespace-nowrap rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-mono-num text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    {formatNumber(dailyRec.bestScore, lang)}
                  </span>
                )}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 pt-3 border-t border-amber-500/20">
              <div className="flex items-center gap-1.5 font-mono-num text-[10px] font-semibold shrink-0 whitespace-nowrap">
                <span className="rounded bg-orange-500/15 text-orange-700 dark:text-orange-300 px-1.5 py-0.5">
                  🥉 {formatNumber(daily.targets.bronze, lang)}
                </span>
                <span className="rounded bg-zinc-400/20 text-zinc-700 dark:text-zinc-300 px-1.5 py-0.5">
                  🥈 {formatNumber(daily.targets.silver, lang)}
                </span>
                <span className="rounded bg-amber-500/20 text-amber-800 dark:text-amber-300 px-1.5 py-0.5">
                  🥇 {formatNumber(daily.targets.gold, lang)}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
                <button
                  type="button"
                  onClick={() => onOpenDailyBoard('challenge')}
                  className="flex h-[36px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 px-3 text-xs font-bold transition-colors"
                >
                  <Trophy className="h-3.5 w-3.5 shrink-0" />
                  <span>{lang === 'en' ? 'Board' : 'Sıralama'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onPlayGame(daily.game.id, 'daily')}
                  className="flex h-[36px] shrink-0 whitespace-nowrap items-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 px-3.5 text-xs font-bold transition-colors"
                >
                  <span>{t.dailyChallengePlay}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                </button>
              </div>
            </div>
          </div>

          {/* Daily Reflex Marathon Card (3 cols) */}
          <div className="lg:col-span-3 h-full min-h-[152px] flex flex-col justify-between rounded-2xl border border-rose-500/35 bg-gradient-to-br from-rose-500/12 via-[#EAEDF1] to-[#EAEDF1] dark:from-rose-500/12 dark:via-[#111113] dark:to-[#111113] p-4 text-left">
            <div className="min-w-0">
              <div className="flex items-center justify-between gap-2 h-8">
                <div className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-600 dark:text-rose-400">
                  <Swords className="h-4 w-4" />
                </div>
                <button
                  type="button"
                  onClick={() => onOpenDailyBoard('gauntlet')}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[10px] font-bold text-rose-700 dark:text-rose-300 hover:bg-rose-500/20"
                >
                  <Trophy className="h-3 w-3 shrink-0" />
                  <span>{lang === 'en' ? 'Board' : 'Sıralama'}</span>
                </button>
              </div>
              <h3 className="mt-2 font-display text-base font-bold text-[#18181B] dark:text-zinc-50 truncate">
                {t.gauntletTitle}
              </h3>
              <p className="mt-0.5 text-xs text-[#52525B] dark:text-zinc-400 truncate">
                {t.gauntletSub}
              </p>
              <div className="mt-2 flex items-center gap-1.5 h-4">
                {dailyGauntlet.stages.map((g) => (
                  <span
                    key={g.id}
                    title={t.games[g.id].title}
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: g.accent }}
                  />
                ))}
                {dailyGauntletRec && dailyGauntletRec.bestScore > 0 && (
                  <span className="ml-auto whitespace-nowrap font-mono-num text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    {formatNumber(dailyGauntletRec.bestScore, lang)}
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenGauntlet}
              className="mt-3 group flex items-center justify-between whitespace-nowrap text-xs font-bold text-rose-700 dark:text-rose-400"
            >
              <span>{t.gauntletPlay}</span>
              <ArrowUpRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </button>
          </div>

          {/* 1v1 Ranked ELO & Party Room Card (3 cols, identical height to Daily Marathon) */}
          <div className="lg:col-span-3 h-full min-h-[152px] flex flex-col justify-between rounded-2xl border border-indigo-500/35 bg-gradient-to-br from-indigo-500/12 via-[#EAEDF1] to-[#EAEDF1] dark:from-indigo-500/12 dark:via-[#111113] dark:to-[#111113] p-4 text-left">
            <div className="min-w-0 w-full">
              <div className="flex items-center justify-between gap-2 h-8">
                <div className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
                  <Users className="h-4 w-4" />
                </div>
                <button
                  type="button"
                  onClick={onOpenRanked}
                  className="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-bold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-500/25 transition-colors"
                >
                  <Shield className="h-3 w-3 shrink-0" />
                  <span>{lang === 'en' ? 'Ranked ELO' : 'Dereceli ELO'}</span>
                </button>
              </div>
              <h3 className="mt-2 font-display text-base font-bold text-[#18181B] dark:text-zinc-50 truncate">
                {t.partyTitle}
              </h3>
              <p className="mt-0.5 text-xs text-[#52525B] dark:text-zinc-400 truncate">
                {t.partySub}
              </p>
              <div className="mt-2 h-4 flex items-center gap-1.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                <span className="truncate">
                  {lang === 'en'
                    ? 'Online 1v1 ELO · 3 Ladders'
                    : 'Online 1v1 ELO · 3 Lig'}
                </span>
              </div>
            </div>
            <div className="mt-3 w-full flex items-center justify-between gap-2 whitespace-nowrap text-xs font-bold">
              <button
                type="button"
                onClick={onOpenParty}
                className="group inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-400 hover:underline"
              >
                <span>{t.partyPlay}</span>
                <ArrowUpRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </button>
              <button
                type="button"
                onClick={onOpenRanked}
                className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline"
              >
                <span>{lang === 'en' ? 'ELO Match' : 'ELO Maç'}</span>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>
          </div>
        </section>

        {/* Category Filter Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar mb-4">
          {(
            [
              { id: 'all', label: `${t.allGamesFilter} (${games.length})` },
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
              className={`shrink-0 whitespace-nowrap min-h-[36px] rounded-full border px-3.5 text-xs font-semibold transition-colors ${
                categoryFilter === cat.id
                  ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                  : 'border-zinc-400/50 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] text-[#52525B] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-zinc-100'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* 10 Mini-Game Cards Grid */}
        <main className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredGames.map((game) => {
            const gt = t.games[game.id];
            const pb = isSignedIn
              ? userBestScores[game.id] ?? 0
              : getGuestPersonalBest(game.id);
            const top =
              boardSource === 'online'
                ? (topByGame[game.id] ?? null)
                : (topByGame[game.id] ?? getTopScore(game.id));

            return (
              <article
                key={game.id}
                onClick={() => onPlayGame(game.id, 'normal')}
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
                    className="flex min-h-[44px] min-w-[44px] -my-2 -mr-2 items-center justify-center gap-1 rounded-lg px-2.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                    title={t.leaderboard}
                  >
                    <Trophy className="w-3.5 h-3.5" />
                    <span>{t.scores}</span>
                  </button>
                </div>

                {/* Animated Preview */}
                <GameCardPreview gameId={game.id} accent={game.accent} />

                {/* Title & Tagline */}
                <div className="mt-4 flex-1">
                  <h2 className="font-display text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
                    {gt.title}
                  </h2>
                  <p className="text-[11px] font-medium text-[#52525B] dark:text-zinc-400 mt-0.5">
                    {gt.subtitle}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-[#52525B] dark:text-zinc-400 line-clamp-2 min-h-[39px]">
                    {gt.tagline}
                  </p>
                </div>

                {/* Hairline Scores Row */}
                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-zinc-400/40 dark:border-zinc-800/80 pt-3">
                  <div>
                    <div className="text-[10px] font-medium uppercase tracking-wider text-[#52525B] dark:text-zinc-500 truncate whitespace-nowrap">
                      {t.personalBest}
                    </div>
                    <div className="font-mono-num text-sm font-semibold text-[#18181B] dark:text-zinc-100 mt-0.5">
                      {pb > 0 ? formatNumber(pb, lang) : '—'}
                    </div>
                  </div>
                  <div className="border-l border-zinc-400/40 dark:border-zinc-800/80 pl-3 min-w-0">
                    <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-amber-700 dark:text-amber-400 whitespace-nowrap">
                      <Crown className="w-3 h-3 shrink-0" />
                      <span className="truncate">{t.rank1}</span>
                    </div>
                    <div className="font-mono-num text-sm font-semibold text-[#18181B] dark:text-zinc-100 mt-0.5 truncate">
                      {top ? formatNumber(top.score, lang) : '—'}
                    </div>
                    {top && (
                      <div className="mt-1 inline-flex max-w-full items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-400/25 dark:bg-amber-400/10 dark:text-amber-300">
                        <User className="h-3 w-3 shrink-0 opacity-80" />
                        <span className="truncate">{top.nickname}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Play Button */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayGame(game.id, 'normal');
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
