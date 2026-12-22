import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Crown,
  Loader2,
  Medal,
  RefreshCw,
  Shield,
  Swords,
  Timer,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import type { GameDefinition, GameId, LeaderboardPeriod, ScoreEntry } from '../types/arcade';
import {
  formatRelativeTime,
  getGuestPersonalBest,
  getLeaderboard,
  getGuestBestScores,
} from '../utils/storage';
import {
  fetchGlobalLeaderboard,
  fetchLeaderboard,
  getLocalGlobalLeaderboard,
  type GlobalScoreEntry,
  type LeaderboardSource,
} from '../services/leaderboard';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { getRankInfo } from '../utils/ranks';
import { isSupabaseConfigured } from '../lib/supabase';
import { formatNumber } from '../utils/format';
import {
  fetchWeeklyChampions,
  formatWeekDateRange,
  getMsUntilNextUtcMonday,
  type WeeklyChampionBadge,
} from '../services/playerStats';
import { formatCountdown, getMsUntilNextUtcMidnight } from '../utils/dailyChallenge';
import { PlayerProfileModal, type PlayerProfileTarget } from './PlayerProfileModal';
import {
  fetchEloLeaderboard,
  fetchMyEloProfile,
  getModeElo,
  type EloLeaderboardEntry,
  type PlayerEloProfile,
  type RankedMode,
} from '../services/rankedMatchmaking';

export type LeaderboardTab =
  | GameId
  | 'overall'
  | 'elo-marathon'
  | 'elo-single'
  | 'elo-sprint';

function getEloModeFromTab(tab: LeaderboardTab): RankedMode | null {
  if (tab === 'elo-marathon') return 'marathon';
  if (tab === 'elo-single') return 'single';
  if (tab === 'elo-sprint') return 'sprint';
  return null;
}

interface LeaderboardModalProps {
  games: GameDefinition[];
  initialGameId: LeaderboardTab;
  initialPeriod?: LeaderboardPeriod;
  onClose: () => void;
  onPlayGame?: (gameId: GameId) => void;
  onOpenRanked?: () => void;
}

export function LeaderboardModal({
  games,
  initialGameId,
  initialPeriod = 'all',
  onClose,
  onPlayGame,
  onOpenRanked,
}: LeaderboardModalProps) {
  const { t, lang } = useLanguage();
  const { user, username, userBestScores } = useAuth();
  const isSignedIn = Boolean(user && username);
  const gameIds = useMemo(() => games.map((g) => g.id), [games]);

  const [selectedTab, setSelectedTab] = useState<LeaderboardTab>(initialGameId);
  const lastGameTabRef = useRef<GameId | 'overall'>(
    getEloModeFromTab(initialGameId) ? 'overall' : (initialGameId as GameId | 'overall')
  );
  const lastEloTabRef = useRef<'elo-marathon' | 'elo-single' | 'elo-sprint'>(
    getEloModeFromTab(initialGameId)
      ? (initialGameId as 'elo-marathon' | 'elo-single' | 'elo-sprint')
      : 'elo-marathon'
  );
  const [period, setPeriod] = useState<LeaderboardPeriod>(initialPeriod);
  const [entries, setEntries] = useState<ScoreEntry[]>(() => {
    const isSpecial = initialGameId === 'overall' || getEloModeFromTab(initialGameId) !== null;
    return isSupabaseConfigured || isSpecial ? [] : getLeaderboard(initialGameId as GameId);
  });
  const [globalEntries, setGlobalEntries] = useState<GlobalScoreEntry[]>(() =>
    isSupabaseConfigured ? [] : getLocalGlobalLeaderboard(games.map((g) => g.id)).slice(0, 10)
  );
  const [globalAllEntries, setGlobalAllEntries] = useState<GlobalScoreEntry[]>(() =>
    isSupabaseConfigured ? [] : getLocalGlobalLeaderboard(games.map((g) => g.id))
  );
  const [eloEntries, setEloEntries] = useState<EloLeaderboardEntry[]>([]);
  const [eloNeedsSql, setEloNeedsSql] = useState(false);
  const [myEloProfile, setMyEloProfile] = useState<PlayerEloProfile | null>(null);
  const [source, setSource] = useState<LeaderboardSource>(
    isSupabaseConfigured ? 'online' : 'local'
  );
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);
  const [inspectedPlayer, setInspectedPlayer] = useState<PlayerProfileTarget | null>(null);
  const [weeklyChampions, setWeeklyChampions] = useState<WeeklyChampionBadge[]>([]);
  const [showHallOfChampions, setShowHallOfChampions] = useState(false);
  const [dailyCountdown, setDailyCountdown] = useState(() =>
    formatCountdown(getMsUntilNextUtcMidnight())
  );

  useEffect(() => {
    if (period !== 'daily') return;
    setDailyCountdown(formatCountdown(getMsUntilNextUtcMidnight()));
    const id = window.setInterval(() => {
      setDailyCountdown(formatCountdown(getMsUntilNextUtcMidnight()));
    }, 1000);
    return () => window.clearInterval(id);
  }, [period]);

  useEffect(() => {
    let cancelled = false;
    fetchWeeklyChampions().then((list) => {
      if (!cancelled) setWeeklyChampions(list);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  const weeklyResetText = useMemo(() => {
    const ms = getMsUntilNextUtcMonday();
    const totalHours = Math.floor(ms / 3600000);
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    return lang === 'en'
      ? `Resets Mon 00:00 UTC (${days}d ${hours}h)`
      : `Pzt 00:00 UTC sıfırlanır (${days}g ${hours}s)`;
  }, [lang]);

  const isOverall = selectedTab === 'overall';
  const activeEloMode = getEloModeFromTab(selectedTab);
  const isEloTab = activeEloMode !== null;
  const selectedGame =
    isOverall || isEloTab ? null : games.find((g) => g.id === selectedTab) ?? games[0];
  const selectedText = selectedGame ? t.games[selectedGame.id] : null;

  const getEloTabLabel = (mode: RankedMode) =>
    mode === 'marathon'
      ? lang === 'en'
        ? 'Marathon ELO'
        : 'Maraton ELO'
      : mode === 'single'
        ? lang === 'en'
          ? 'Single ELO'
          : 'Tek Oyun ELO'
        : lang === 'en'
          ? '30s Sprint ELO'
          : '30sn Sprint ELO';

  const loadBoard = useCallback(
    async (
      tab: LeaderboardTab,
      activePeriod: LeaderboardPeriod,
      cancelledRef?: { cancelled: boolean }
    ) => {
      setLoading(true);
      const eloMode = getEloModeFromTab(tab);
      if (eloMode) {
        const [boardRes, myProfile] = await Promise.all([
          fetchEloLeaderboard(eloMode, 25),
          user ? fetchMyEloProfile() : Promise.resolve(null),
        ]);
        if (cancelledRef?.cancelled) return;
        setEloEntries(boardRes.entries);
        setEloNeedsSql(Boolean(boardRes.needsSql));
        setMyEloProfile(myProfile);
        setSource(isSupabaseConfigured ? 'online' : 'local');
        setLoading(false);
        return;
      }
      if (tab === 'overall') {
        const res = await fetchGlobalLeaderboard(gameIds, 20, activePeriod, user?.id ?? null);
        if (cancelledRef?.cancelled) return;
        setGlobalEntries(res.entries);
        setGlobalAllEntries(res.allEntries);
        setSource(res.source);
        setLoading(false);
      } else {
        const result = await fetchLeaderboard(tab as GameId, 15, activePeriod);
        if (cancelledRef?.cancelled) return;
        setEntries(result.entries);
        setSource(result.source);
        setLoading(false);
      }
    },
    [gameIds, user]
  );

  useEffect(() => {
    const ref = { cancelled: false };
    if (!isSupabaseConfigured) {
      if (selectedTab === 'overall') {
        const localAll = getLocalGlobalLeaderboard(gameIds, period);
        setGlobalEntries(localAll.slice(0, 10));
        setGlobalAllEntries(localAll);
      } else if (!getEloModeFromTab(selectedTab)) {
        setEntries(getLeaderboard(selectedTab as GameId));
      }
    }
    void loadBoard(selectedTab, period, ref);
    return () => {
      ref.cancelled = true;
    };
  }, [selectedTab, period, refreshTick, loadBoard, gameIds]);

  const isEntryCurrentUser = useCallback(
    (entry: { userId?: string | null; nickname: string; isSeeded?: boolean }): boolean => {
      if (entry.isSeeded || !user) return false;
      if (entry.userId) return entry.userId === user.id;
      const clean = (username ?? '').trim().toLowerCase();
      return clean.length > 0 && entry.nickname.trim().toLowerCase() === clean;
    },
    [user, username]
  );

  const onlinePlayerBest = useMemo(() => {
    if (!isSignedIn || isOverall || isEloTab) return 0;
    let best = 0;
    for (const e of entries) {
      if (isEntryCurrentUser(e) && e.score > best) best = e.score;
    }
    return best;
  }, [entries, isEntryCurrentUser, isSignedIn, isOverall, isEloTab]);

  const personalBest = useMemo(() => {
    if (isEloTab && activeEloMode) {
      return getModeElo(myEloProfile, activeEloMode);
    }
    if (isOverall) {
      if (isSignedIn) {
        return gameIds.reduce((sum, id) => sum + (userBestScores[id] ?? 0), 0);
      }
      const guest = getGuestBestScores(gameIds);
      return gameIds.reduce((sum, id) => sum + (guest[id]?.score ?? 0), 0);
    }
    return isSignedIn
      ? Math.max(userBestScores[selectedTab as GameId] ?? 0, onlinePlayerBest)
      : getGuestPersonalBest(selectedTab as GameId);
  }, [activeEloMode, gameIds, isEloTab, isOverall, isSignedIn, myEloProfile, onlinePlayerBest, selectedTab, userBestScores]);

  const playerRank = useMemo(() => {
    if (!isSignedIn || isOverall) return -1;
    if (isEloTab) {
      return eloEntries.findIndex((e) => e.userId === user?.id);
    }
    return entries.findIndex((e) => isEntryCurrentUser(e));
  }, [eloEntries, entries, isEloTab, isEntryCurrentUser, isOverall, isSignedIn, user?.id]);

  const overallPlayerIndex = useMemo(() => {
    if (!isSignedIn) return -1;
    return globalAllEntries.findIndex((e) => isEntryCurrentUser(e));
  }, [globalAllEntries, isEntryCurrentUser, isSignedIn]);

  const overallPlayerEntry =
    overallPlayerIndex >= 0 ? globalAllEntries[overallPlayerIndex] : null;
  const overallPlayerRankNumber =
    overallPlayerEntry?.rank ?? (overallPlayerIndex >= 0 ? overallPlayerIndex + 1 : -1);
  const isPlayerOutsideVisibleOverall =
    isOverall &&
    isSignedIn &&
    overallPlayerEntry !== null &&
    !globalEntries.some((e) => isEntryCurrentUser(e));

  const isOnline = source === 'online';

  const selectGameOrOverallTab = (tab: GameId | 'overall') => {
    lastGameTabRef.current = tab;
    setShowHallOfChampions(false);
    setSelectedTab(tab);
  };

  const selectEloTab = (tab: 'elo-marathon' | 'elo-single' | 'elo-sprint') => {
    lastEloTabRef.current = tab;
    setShowHallOfChampions(false);
    setSelectedTab(tab);
  };

  const getRankBadgeStyle = (rank: number) =>
    rank === 1
      ? 'bg-amber-50 border-amber-300 text-amber-700 dark:bg-amber-500/20 dark:border-amber-400/45 dark:text-amber-300'
      : rank === 2
        ? 'bg-zinc-100 border-zinc-300 text-zinc-700 dark:bg-zinc-700/40 dark:border-zinc-600 dark:text-zinc-200'
        : rank === 3
          ? 'bg-orange-50 border-orange-200 text-orange-700 dark:bg-orange-500/15 dark:border-orange-500/30 dark:text-orange-300'
          : 'bg-zinc-50 border-zinc-200 text-zinc-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400';

  return (
    <>
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="relative flex max-h-[88dvh] w-full max-w-2xl lg:max-w-[860px] flex-col rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-amber-600 dark:text-amber-400">
              {isEloTab ? (
                <Shield className="w-5 h-5 text-emerald-500" />
              ) : isOverall ? (
                <Crown className="w-5 h-5" />
              ) : (
                <Trophy className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base sm:text-lg font-semibold leading-tight text-zinc-900 dark:text-zinc-50">
                  {isEloTab && activeEloMode
                    ? getEloTabLabel(activeEloMode)
                    : isOverall
                      ? t.overallTitle
                      : t.leaderboard}
                </h2>
              </div>
              <p className="text-[11px] sm:text-xs text-zinc-500 dark:text-zinc-400">
                {isEloTab
                  ? lang === 'en'
                    ? 'Independent 1v1 Ranked Ladder · Top 25'
                    : 'Bağımsız 1v1 Dereceli Sıralama · İlk 25'
                  : isOverall
                    ? `${t.overallSubtitle} · ${isOnline ? t.overallTop20 : t.overallLocalTop10}`
                    : `${selectedText?.title} · ${isOnline ? t.globalTop15 : t.localTop10}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setRefreshTick((tick) => tick + 1)}
              disabled={loading}
              className="flex min-h-[42px] min-w-[42px] items-center justify-center gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 px-2.5 sm:px-3 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition-colors disabled:opacity-50"
              title={t.refresh}
              aria-label={t.refresh}
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t.refresh}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              aria-label={t.close}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Top-Level 2-Tab Switcher: Genel & Oyunlar vs 1v1 Dereceli (ELO) */}
        <div className="grid grid-cols-2 gap-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0c0c0e] px-3 sm:px-4 py-2.5">
          <button
            type="button"
            onClick={() => selectGameOrOverallTab(lastGameTabRef.current)}
            className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap ${
              !isEloTab
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-800 dark:border-amber-400/50 dark:bg-amber-500/15 dark:text-amber-300 shadow-xs'
                : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Trophy className="h-4 w-4 shrink-0" />
            <span>{lang === 'en' ? 'Overall & Games' : 'Genel & Oyunlar'}</span>
          </button>
          <button
            type="button"
            onClick={() => selectEloTab(lastEloTabRef.current)}
            className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs sm:text-sm font-bold transition-colors whitespace-nowrap ${
              isEloTab
                ? 'border-emerald-500/55 bg-emerald-500/15 text-emerald-800 dark:border-emerald-400/50 dark:bg-emerald-500/15 dark:text-emerald-300 shadow-xs'
                : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Shield className="h-4 w-4 shrink-0" />
            <span>{lang === 'en' ? '1v1 Ranked (ELO)' : '1v1 Dereceli (ELO)'}</span>
          </button>
        </div>

        {/* Sub-Controls: Tab 1 (Timeframe + Hall of Champions + Wrapping Game Grid) vs Tab 2 (3 ELO Ladders Only) */}
        {!isEloTab ? (
          <>
            {/* Timeframe Switch + Always-Visible Hall of Champions Button */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-[#0d0d10] px-3 sm:px-4 py-2">
              <div className="inline-flex rounded-lg bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800 p-0.5">
                {(
                  [
                    { id: 'all', label: t.periodAll },
                    { id: 'weekly', label: t.periodWeekly },
                    { id: 'daily', label: t.periodDaily },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setPeriod(opt.id);
                      setShowHallOfChampions(false);
                    }}
                    className={`min-h-[32px] rounded-md px-2.5 sm:px-3 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      period === opt.id && !showHallOfChampions
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {period === 'weekly' && !showHallOfChampions && (
                  <span className="inline-flex items-center rounded-md bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300 font-mono-num whitespace-nowrap">
                    <span className="sm:hidden">
                      {(() => {
                        const ms = getMsUntilNextUtcMonday();
                        const h = Math.floor(ms / 3600000);
                        return lang === 'en' ? `${Math.floor(h / 24)}d ${h % 24}h` : `${Math.floor(h / 24)}g ${h % 24}s`;
                      })()}
                    </span>
                    <span className="hidden sm:inline">{weeklyResetText}</span>
                  </span>
                )}
                {period === 'daily' && !showHallOfChampions && (
                  <span className="inline-flex items-center rounded-md bg-sky-500/10 border border-sky-500/25 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300 font-mono-num whitespace-nowrap">
                    <span className="sm:hidden">{dailyCountdown}</span>
                    <span className="hidden sm:inline">
                      {lang === 'en'
                        ? `Resets in: ${dailyCountdown}`
                        : `Sıfırlanmasına: ${dailyCountdown}`}
                    </span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setShowHallOfChampions((v) => !v)}
                  className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold whitespace-nowrap transition-colors ${
                    showHallOfChampions
                      ? 'border-amber-500 bg-amber-500 text-zinc-950 shadow-xs'
                      : 'border-amber-500/40 bg-amber-500/12 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20'
                  }`}
                >
                  <Crown className="h-3.5 w-3.5 shrink-0" />
                  <span>{lang === 'en' ? 'Hall of Champions' : 'Şampiyonlar Duvarı'}</span>
                </button>
              </div>
            </div>

            {/* Wrapping Pill Grid on Desktop (all 10 games visible at once, zero < > arrows) / Smooth Scroll on Mobile */}
            {!showHallOfChampions && (
              <div className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0c0c0e] px-3 sm:px-4 py-2.5">
                <div className="flex gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap sm:overflow-visible">
                  <button
                    type="button"
                    onClick={() => selectGameOrOverallTab('overall')}
                    className={`shrink-0 inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors border whitespace-nowrap ${
                      isOverall
                        ? 'bg-amber-50 border-amber-400 text-amber-800 dark:bg-amber-500/20 dark:border-amber-400/50 dark:text-amber-300 shadow-xs'
                        : 'bg-white/80 dark:bg-zinc-900/70 text-amber-700 dark:text-amber-400/85 border-zinc-200 dark:border-zinc-800 hover:border-amber-400/50'
                    }`}
                  >
                    <Crown className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.overallTab}</span>
                  </button>

                  {games.map((game) => {
                    const active = game.id === selectedTab;
                    return (
                      <button
                        key={game.id}
                        type="button"
                        onClick={() => selectGameOrOverallTab(game.id)}
                        className={`shrink-0 inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors border whitespace-nowrap ${
                          active
                            ? 'bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100 shadow-xs'
                            : 'bg-white/80 dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 hover:border-zinc-400 dark:hover:border-zinc-600'
                        }`}
                      >
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: game.accent }}
                        />
                        <span>{t.games[game.id].title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : (
          /* Tab 2: ONLY the 3 Independent ELO Ladders */
          <div className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0c0c0e] px-3 sm:px-4 py-2.5 space-y-2">
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'elo-marathon', mode: 'marathon', Icon: Swords },
                  { id: 'elo-single', mode: 'single', Icon: Zap },
                  { id: 'elo-sprint', mode: 'sprint', Icon: Timer },
                ] as const
              ).map(({ id, mode, Icon }) => {
                const active = selectedTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => selectEloTab(id)}
                    className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] sm:text-xs font-bold transition-colors border whitespace-nowrap ${
                      active
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-800 dark:bg-emerald-500/20 dark:border-emerald-400/50 dark:text-emerald-300 shadow-xs'
                        : 'bg-white dark:bg-zinc-900/70 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800 hover:border-emerald-400/50 hover:text-emerald-700 dark:hover:text-emerald-300'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0 hidden sm:block" />
                    <span className="truncate">
                      {mode === 'sprint' ? (
                        <>
                          <span className="sm:hidden">Sprint ELO</span>
                          <span className="hidden sm:inline">{getEloTabLabel(mode)}</span>
                        </>
                      ) : (
                        getEloTabLabel(mode)
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Player summary strip (hidden while viewing Hall of Champions archive) */}
        {!showHallOfChampions && (
        <div className="flex items-center justify-between gap-3 bg-zinc-50 dark:bg-zinc-900/50 border-b border-zinc-200 dark:border-zinc-800 px-5 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-400">
            <Award className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
            <span>
              {isEloTab
                ? lang === 'en'
                  ? 'Your ELO'
                  : 'Senin ELO'
                : isOverall
                  ? t.totalPoints
                  : t.yourBest}
              :{' '}
              <strong className="font-mono-num text-zinc-900 dark:text-zinc-50">
                {formatNumber(
                  isOverall && overallPlayerEntry
                    ? Math.max(personalBest, overallPlayerEntry.totalScore)
                    : personalBest,
                  lang
                )}
                {isEloTab ? ' ELO' : ''}
              </strong>
            </span>
          </div>
          <div className="text-zinc-500 dark:text-zinc-400">
            {isEloTab ? (
              playerRank >= 0 ? (
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {t.yourRank(playerRank + 1)}
                </span>
              ) : (
                <span>
                  {lang === 'en' ? 'Play Ranked 1v1 to climb' : 'Yükselmek için 1v1 Dereceli oyna'}
                </span>
              )
            ) : isOverall ? (
              overallPlayerRankNumber > 0 ? (
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {t.yourOverallRank(overallPlayerRankNumber)}
                </span>
              ) : (
                <span>{isOnline ? t.tryOverallTop20 : t.notInTop10}</span>
              )
            ) : playerRank >= 0 ? (
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                {t.yourRank(playerRank + 1)}
              </span>
            ) : (
              <span>{isOnline ? t.tryTop15 : t.notInTop10}</span>
            )}
          </div>
        </div>
        )}

        {/* Entries list */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-1.5">
          {!isEloTab && showHallOfChampions ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-gradient-to-r from-amber-500/12 to-transparent px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <Crown className="h-4 w-4 text-amber-500 shrink-0" />
                  <div>
                    <div className="text-xs font-bold text-zinc-900 dark:text-zinc-50">
                      {lang === 'en' ? 'Hall of Champions' : 'Şampiyonlar Duvarı'}
                    </div>
                    <div className="text-[10px] text-zinc-500 font-mono-num">{weeklyResetText}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowHallOfChampions(false)}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 whitespace-nowrap"
                >
                  {lang === 'en' ? 'Back to Board' : 'Sıralamaya Dön'}
                </button>
              </div>

              {weeklyChampions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-amber-500/35 bg-amber-500/5 py-10 px-4 text-center space-y-1.5">
                  <Crown className="h-8 w-8 text-amber-500/60 mx-auto" />
                  <p className="text-sm font-bold text-zinc-800 dark:text-zinc-200">
                    {lang === 'en'
                      ? 'No completed weeks yet — The first champion will be crowned this Sunday!'
                      : 'Henüz tamamlanan hafta yok — İlk şampiyon bu Pazar belli olacak!'}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {lang === 'en'
                      ? 'The #1 player on the Weekly board at Monday 00:00 UTC earns the permanent W1 Champion badge.'
                      : 'Pazartesi 00:00 UTC sıfırlamasında Haftalık #1 olan oyuncu kalıcı W1 Şampiyonu rozetini kazanır.'}
                  </p>
                </div>
              ) : (
                <>
                  {/* Previous Week Summary Hero Card */}
                  {(() => {
                    const latest = weeklyChampions[0];
                    const range = formatWeekDateRange(latest.weekStart, latest.weekEnd, lang);
                    return (
                      <div className="rounded-xl border border-amber-400/50 bg-gradient-to-br from-amber-500/15 via-amber-500/5 to-transparent p-3.5">
                        <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                          <span>
                            {lang === 'en'
                              ? `Previous Week Champion · ${latest.weekLabel}`
                              : `Geçen Haftanın Şampiyonu · ${latest.weekLabel}`}
                          </span>
                          {range && <span className="font-mono-num opacity-85">{range}</span>}
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              setInspectedPlayer({
                                userId: latest.userId,
                                nickname: latest.nickname ?? 'Player',
                              })
                            }
                            className="flex items-center gap-2 text-left group min-w-0"
                          >
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-600 dark:text-amber-300">
                              <Crown className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-zinc-900 dark:text-zinc-50 group-hover:underline truncate">
                                {latest.nickname}
                              </div>
                              <div className="text-[11px] text-zinc-500">
                                {lang === 'en' ? 'Click to inspect profile' : 'Profili incelemek için tıkla'}
                              </div>
                            </div>
                          </button>
                          <div className="text-right shrink-0">
                            <div className="font-mono-num text-lg font-extrabold text-amber-700 dark:text-amber-300">
                              {formatNumber(latest.totalScore, lang)}
                            </div>
                            <div className="text-[10px] text-zinc-500 uppercase font-semibold">
                              {lang === 'en' ? 'Winning Score' : 'Şampiyonluk Skoru'}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Full Weekly Archive */}
                  <div className="space-y-1.5">
                    {weeklyChampions.map((c) => {
                      const range = formatWeekDateRange(c.weekStart, c.weekEnd, lang);
                      return (
                        <div
                          key={c.weekLabel}
                          className="flex items-center gap-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#141417] px-3.5 py-2.5"
                        >
                          <span className="inline-flex h-7 min-w-[40px] shrink-0 items-center justify-center rounded-lg border border-amber-400/45 bg-amber-500/15 font-mono-num text-xs font-extrabold text-amber-800 dark:text-amber-300">
                            {c.weekLabel}
                          </span>
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedPlayer({
                                  userId: c.userId,
                                  nickname: c.nickname ?? 'Player',
                                })
                              }
                              className="truncate text-sm font-semibold text-zinc-900 dark:text-zinc-100 hover:underline text-left block"
                            >
                              {c.nickname}
                            </button>
                            <div className="text-[11px] text-zinc-500 font-mono-num">
                              {range}
                              {c.gamesPlayed
                                ? ` · ${c.gamesPlayed} ${lang === 'en' ? 'games' : 'oyun'}`
                                : ''}
                            </div>
                          </div>
                          <div className="font-mono-num text-sm font-bold text-amber-700 dark:text-amber-300 shrink-0">
                            {formatNumber(c.totalScore, lang)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          ) : (
            <>
          {!isEloTab && period === 'weekly' && weeklyChampions.length > 0 && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
              <div className="flex items-center gap-2 overflow-x-auto no-scrollbar min-w-0">
                <Crown className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 shrink-0">
                  {lang === 'en' ? 'Last Week #1:' : 'Geçen Hafta #1:'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setInspectedPlayer({
                      userId: weeklyChampions[0].userId,
                      nickname: weeklyChampions[0].nickname ?? 'Player',
                    })
                  }
                  className="shrink-0 inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-white/80 dark:bg-zinc-900 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-zinc-800 transition-colors"
                >
                  <span>{weeklyChampions[0].weekLabel}</span>
                  <span>·</span>
                  <span>{weeklyChampions[0].nickname}</span>
                  <span className="font-mono-num opacity-75">
                    ({formatNumber(weeklyChampions[0].totalScore, lang)})
                  </span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowHallOfChampions(true)}
                className="shrink-0 text-[10px] font-bold text-amber-800 dark:text-amber-300 hover:underline whitespace-nowrap"
              >
                {lang === 'en' ? 'Archive →' : 'Arşiv →'}
              </button>
            </div>
          )}

          {isEloTab ? (
            loading && eloEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-zinc-500 gap-2">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span className="text-xs font-medium">{t.loadingBoard}</span>
              </div>
            ) : eloNeedsSql ? (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-center text-xs text-amber-800 dark:text-amber-300">
                {lang === 'en'
                  ? 'Run the Ranked ELO SQL migration in Supabase to activate live ELO ladders.'
                  : 'Canlı ELO sıralamalarını aktifleştirmek için Supabase SQL dosyasını çalıştırın.'}
              </div>
            ) : eloEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center gap-2">
                <Shield className="w-8 h-8 text-zinc-300 dark:text-zinc-700" />
                <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                  {lang === 'en' ? 'No ranked matches yet' : 'Henüz dereceli maç yok'}
                </p>
                <p className="text-xs text-zinc-500">
                  {lang === 'en'
                    ? 'Be the first to claim #1 on this ELO ladder!'
                    : 'Bu ELO sıralamasında #1 sırayı ilk sen kap!'}
                </p>
              </div>
            ) : (
              <>
                {loading && (
                  <div className="flex items-center justify-center gap-1.5 pb-1 text-[11px] text-zinc-500">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>{t.updatingBoard}</span>
                  </div>
                )}
                {eloEntries.map((entry, idx) => {
                  const rank = idx + 1;
                  const isPlayer = Boolean(user && entry.userId === user.id);
                  const isRank1 = rank === 1;
                  return (
                    <div
                      key={entry.userId}
                      className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 border transition-colors ${
                        isPlayer
                          ? 'bg-emerald-50/70 border-emerald-300 dark:bg-emerald-500/10 dark:border-emerald-500/40'
                          : isRank1
                            ? 'bg-amber-50/60 border-amber-300/70 dark:bg-amber-500/8 dark:border-amber-400/35'
                            : 'bg-white dark:bg-[#141417] border-zinc-100 dark:border-zinc-800/80'
                      }`}
                    >
                      <div
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-mono-num text-xs font-bold ${getRankBadgeStyle(rank)}`}
                      >
                        {rank <= 3 ? <Medal className="w-3.5 h-3.5" /> : rank}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setInspectedPlayer({ userId: entry.userId, nickname: entry.nickname })
                            }
                            className={`truncate text-sm font-semibold hover:underline text-left ${
                              isPlayer
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : isRank1
                                  ? 'text-amber-800 dark:text-amber-300'
                                  : 'text-zinc-900 dark:text-zinc-100'
                            }`}
                          >
                            {entry.nickname}
                          </button>
                          {isPlayer && (
                            <span className="rounded bg-emerald-100 dark:bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                              {t.youBadge}
                            </span>
                          )}
                        </div>
                        <div className="font-mono-num text-[11px] text-zinc-500">
                          {lang === 'en'
                            ? `${entry.wins}W · ${entry.losses}L${entry.draws > 0 ? ` · ${entry.draws}D` : ''}`
                            : `${entry.wins}G · ${entry.losses}M${entry.draws > 0 ? ` · ${entry.draws}B` : ''}`}
                        </div>
                      </div>
                      <div
                        className={`font-mono-num text-base font-bold ${
                          isRank1
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-zinc-900 dark:text-zinc-50'
                        }`}
                      >
                        {formatNumber(entry.elo, lang)}{' '}
                        <span className="text-[10px] font-semibold text-zinc-500">ELO</span>
                      </div>
                    </div>
                  );
                })}
              </>
            )
          ) : isOverall ? (
            loading && globalEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-zinc-500 gap-2">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span className="text-xs font-medium">{t.loadingBoard}</span>
              </div>
            ) : globalEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center gap-2">
                <Crown className="w-8 h-8 text-zinc-300 dark:text-zinc-700" />
                <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                  {t.emptyBoardTitle}
                </p>
                <p className="text-xs text-zinc-500">{t.emptyBoardSub}</p>
              </div>
            ) : (
              <>
                {loading && (
                  <div className="flex items-center justify-center gap-1.5 pb-1 text-[11px] text-zinc-500">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>{t.updatingBoard}</span>
                  </div>
                )}
                {globalEntries.map((entry, idx) => {
                  const rank = entry.rank ?? idx + 1;
                  const isPlayer = isEntryCurrentUser(entry);
                  const isRank1 = rank === 1;
                  const entryRank = getRankInfo(entry.totalScore, lang);

                  return (
                    <div
                      key={entry.id}
                      className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 border transition-colors ${
                        isPlayer
                          ? 'bg-emerald-50/70 border-emerald-300 dark:bg-emerald-500/10 dark:border-emerald-500/40'
                          : isRank1
                            ? 'bg-amber-50/60 border-amber-300/70 dark:bg-amber-500/8 dark:border-amber-400/35'
                            : 'bg-white dark:bg-[#141417] border-zinc-100 dark:border-zinc-800/80'
                      }`}
                    >
                      <div
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-mono-num text-xs font-bold ${getRankBadgeStyle(rank)}`}
                      >
                        {rank <= 3 ? <Medal className="w-3.5 h-3.5" /> : rank}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setInspectedPlayer({ userId: entry.userId, nickname: entry.nickname })
                            }
                            className={`truncate text-sm font-semibold hover:underline text-left ${
                              isPlayer
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : isRank1
                                  ? 'text-amber-800 dark:text-amber-300'
                                  : 'text-zinc-900 dark:text-zinc-100'
                            }`}
                          >
                            {entry.nickname}
                          </button>
                          {isPlayer && (
                            <span className="rounded bg-emerald-100 dark:bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                              {t.youBadge}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                          <span
                            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${entryRank.tier.pillClass}`}
                          >
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{ backgroundColor: entryRank.tier.dotColor }}
                            />
                            {entryRank.rankTitle}
                          </span>
                          <span className="inline-flex items-center rounded bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-zinc-600 dark:text-zinc-300">
                            {t.gamesPlayedLabel(entry.gamesPlayed, entry.totalGames)}
                          </span>
                          <span className="whitespace-nowrap text-[10px] sm:text-[11px] text-zinc-500">
                            {formatRelativeTime(entry.timestamp, lang)}
                          </span>
                        </div>
                      </div>

                      <div
                        className={`font-mono-num text-base font-bold ${
                          isRank1
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-zinc-900 dark:text-zinc-50'
                        }`}
                      >
                        {formatNumber(entry.totalScore, lang)}
                      </div>
                    </div>
                  );
                })}

                {isPlayerOutsideVisibleOverall &&
                  overallPlayerEntry &&
                  (() => {
                    const playerRankBadge = getRankInfo(overallPlayerEntry.totalScore, lang);
                    return (
                      <div className="pt-2">
                        <div className="mb-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                          {t.outsideTopNotice}
                        </div>
                        <div className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 border bg-emerald-50/70 border-emerald-300 dark:bg-emerald-500/10 dark:border-emerald-500/40">
                          <div className="flex h-7 min-w-[28px] px-1 shrink-0 items-center justify-center rounded-lg border font-mono-num text-xs font-bold bg-zinc-50 border-zinc-200 text-zinc-700 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-200">
                            #{overallPlayerRankNumber}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setInspectedPlayer({
                                    userId: overallPlayerEntry.userId,
                                    nickname: overallPlayerEntry.nickname,
                                  })
                                }
                                className="truncate text-sm font-semibold text-emerald-700 dark:text-emerald-300 hover:underline text-left"
                              >
                                {overallPlayerEntry.nickname}
                              </button>
                              <span className="rounded bg-emerald-100 dark:bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                                {t.youBadge}
                              </span>
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${playerRankBadge.tier.pillClass}`}
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: playerRankBadge.tier.dotColor }}
                                />
                                {playerRankBadge.rankTitle}
                              </span>
                              <span className="inline-flex items-center rounded bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-zinc-600 dark:text-zinc-300">
                                {t.gamesPlayedLabel(
                                  overallPlayerEntry.gamesPlayed,
                                  overallPlayerEntry.totalGames
                                )}
                              </span>
                            </div>
                          </div>
                          <div className="font-mono-num text-base font-bold text-zinc-900 dark:text-zinc-50">
                            {formatNumber(overallPlayerEntry.totalScore, lang)}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
              </>
            )
          ) : loading && entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-zinc-500 gap-2">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="text-xs font-medium">{t.loadingBoard}</span>
            </div>
          ) : entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center gap-2">
              <Trophy className="w-8 h-8 text-zinc-300 dark:text-zinc-700" />
              <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                {t.emptyBoardTitle}
              </p>
              <p className="text-xs text-zinc-500">{t.emptyBoardSub}</p>
            </div>
          ) : (
            <>
              {loading && (
                <div className="flex items-center justify-center gap-1.5 pb-1 text-[11px] text-zinc-500">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>{t.updatingBoard}</span>
                </div>
              )}
              {entries.map((entry, idx) => {
                const rank = idx + 1;
                const isPlayer = isEntryCurrentUser(entry);

                return (
                  <div
                    key={entry.id}
                    className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 border transition-colors ${
                      isPlayer
                        ? 'bg-emerald-50/70 border-emerald-300 dark:bg-emerald-500/10 dark:border-emerald-500/40'
                        : 'bg-white dark:bg-[#141417] border-zinc-100 dark:border-zinc-800/80'
                    }`}
                  >
                    <div
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-mono-num text-xs font-bold ${getRankBadgeStyle(rank)}`}
                    >
                      {rank <= 3 ? <Medal className="w-3.5 h-3.5" /> : rank}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setInspectedPlayer({ userId: entry.userId, nickname: entry.nickname })
                          }
                          className={`truncate text-sm font-medium hover:underline text-left ${
                            isPlayer
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-zinc-900 dark:text-zinc-100'
                          }`}
                        >
                          {entry.nickname}
                        </button>
                        {isPlayer && (
                          <span className="rounded bg-emerald-100 dark:bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                            {t.youBadge}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        {t.maxCombo}:{' '}
                        <span className="font-mono-num text-zinc-600 dark:text-zinc-400">
                          {entry.maxCombo}
                        </span>{' '}
                        · {formatRelativeTime(entry.timestamp, lang)}
                      </div>
                    </div>

                    <div className="font-mono-num text-base font-bold text-zinc-900 dark:text-zinc-50">
                      {formatNumber(entry.score, lang)}
                    </div>
                  </div>
                );
              })}
            </>
          )}
            </>
          )}
        </div>

        {/* Footer CTA */}
        {isEloTab && onOpenRanked ? (
          <div className="border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0c0c0e] px-4 sm:px-5 py-3 flex justify-end">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenRanked();
              }}
              className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-5 py-2.5 text-sm font-semibold transition-colors active:scale-[0.99]"
            >
              <Shield className="h-4 w-4" />
              <span>{lang === 'en' ? 'Enter Ranked 1v1 Arena' : 'Dereceli 1v1 Arenaya Gir'}</span>
            </button>
          </div>
        ) : (
          onPlayGame &&
          selectedGame &&
          selectedText && (
            <div className="border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0c0c0e] px-4 sm:px-5 py-3 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onPlayGame(selectedGame.id);
                }}
                className="min-h-[44px] w-full sm:w-auto rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-5 py-2.5 text-sm font-medium transition-colors active:scale-[0.99]"
              >
                {t.playGameBtn(selectedText.title)}
              </button>
            </div>
          )
        )}
      </div>
    </div>

    <PlayerProfileModal target={inspectedPlayer} onClose={() => setInspectedPlayer(null)} />
    </>
  );
}
