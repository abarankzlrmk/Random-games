import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Check,
  ChevronDown,
  Crown,
  Info,
  Loader2,
  Medal,
  RefreshCw,
  Shield,
  Trophy,
  X,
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
  getCachedGlobalRank,
  getLocalGlobalLeaderboard,
  type GlobalScoreEntry,
  type LeaderboardSource,
} from '../services/leaderboard';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { computeTotalMasteryGp } from '../utils/scoringSystem';
import { GlobalRankBadge } from './GlobalRankBadge';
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
import { fetchMyFriends } from '../services/friends';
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
  const { user, username, userBestScores, globalPoints } = useAuth();
  const isSignedIn = Boolean(user && username);
  const gameIds = useMemo(() => games.map((g) => g.id), [games]);

  const [selectedTab, setSelectedTab] = useState<LeaderboardTab>(initialGameId);
  const lastGameTabRef = useRef<GameId | 'overall'>(
    getEloModeFromTab(initialGameId) ? 'overall' : (initialGameId as GameId | 'overall')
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
  const [showGpGuide, setShowGpGuide] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [boardScope, setBoardScope] = useState<'all' | 'friends'>('all');
  const [friendIds, setFriendIds] = useState<Set<string>>(new Set());
  const [dailyCountdown, setDailyCountdown] = useState(() =>
    formatCountdown(getMsUntilNextUtcMidnight())
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pickerOpen) {
          setPickerOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, pickerOpen]);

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
    if (user?.id) {
      fetchMyFriends().then((list) => {
        if (!cancelled) setFriendIds(new Set(list.map((f) => f.friendId)));
      });
    } else {
      setFriendIds(new Set());
      setBoardScope('all');
    }
    return () => {
      cancelled = true;
    };
  }, [refreshTick, user?.id]);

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
        const masteryOnly = computeTotalMasteryGp(userBestScores, gameIds);
        return period === 'all' ? Math.max(globalPoints, masteryOnly) : masteryOnly;
      }
      const guest = getGuestBestScores(gameIds);
      const map: Partial<Record<GameId, number>> = {};
      for (const id of gameIds) map[id] = guest[id]?.score ?? 0;
      return computeTotalMasteryGp(map, gameIds);
    }
    return isSignedIn
      ? Math.max(userBestScores[selectedTab as GameId] ?? 0, onlinePlayerBest)
      : getGuestPersonalBest(selectedTab as GameId);
  }, [activeEloMode, gameIds, globalPoints, isEloTab, isOverall, isSignedIn, myEloProfile, onlinePlayerBest, period, selectedTab, userBestScores]);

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
  const visibleEntries = useMemo(() => {
    if (boardScope !== 'friends' || !user?.id) return entries;
    return entries.filter((e) => e.userId === user.id || (e.userId && friendIds.has(e.userId)));
  }, [boardScope, entries, friendIds, user?.id]);

  const visibleGlobalEntries = useMemo(() => {
    if (boardScope !== 'friends' || !user?.id) return globalEntries;
    const pool = globalAllEntries.length > 0 ? globalAllEntries : globalEntries;
    return pool.filter((e) => e.userId === user.id || (e.userId && friendIds.has(e.userId)));
  }, [boardScope, friendIds, globalAllEntries, globalEntries, user?.id]);

  const isPlayerOutsideVisibleOverall =
    boardScope === 'all' &&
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
        {/* Header — Clean 2-State: Board View vs Game Selection */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 px-4 sm:px-5 py-3.5">
          {pickerOpen ? (
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="flex h-9 items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 px-2.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 transition-colors shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{lang === 'en' ? 'Back' : 'Geri'}</span>
              </button>
              <div className="min-w-0">
                <h2 className="font-display text-base font-bold leading-tight text-zinc-900 dark:text-zinc-50 truncate">
                  {lang === 'en' ? 'Select Game' : 'Oyun Seç'}
                </h2>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                  {lang === 'en'
                    ? 'Pick a game to inspect its high scores'
                    : 'Skorlarını görmek istediğin oyunu seç'}
                </p>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              className="group flex items-center gap-3 min-w-0 rounded-xl -ml-1.5 px-1.5 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 transition-colors text-left"
              title={lang === 'en' ? 'Change game' : 'Oyunu değiştir'}
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                {isOverall ? (
                  <Trophy className="w-5 h-5 text-amber-500" />
                ) : (
                  <span
                    className="h-3.5 w-3.5 rounded-full"
                    style={{ backgroundColor: selectedGame?.accent ?? '#f59e0b' }}
                  />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="font-display text-base sm:text-lg font-bold leading-tight text-zinc-900 dark:text-zinc-50 truncate">
                    {isOverall ? t.overallTab : selectedText?.title}
                  </h2>
                  <span className="inline-flex items-center gap-0.5 rounded-md border border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-600 dark:text-zinc-300 group-hover:border-zinc-400 dark:group-hover:border-zinc-500 shrink-0">
                    <span>{lang === 'en' ? 'Switch' : 'Değiştir'}</span>
                    <ChevronDown className="h-3 w-3" />
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                  {isOverall
                    ? isOnline
                      ? t.overallTop20
                      : t.overallLocalTop10
                    : isOnline
                      ? t.globalTop15
                      : t.localTop10}
                </p>
              </div>
            </button>
          )}

          <div className="flex items-center gap-1.5 shrink-0">
            {!pickerOpen && (
              <button
                type="button"
                onClick={() => setRefreshTick((tick) => tick + 1)}
                disabled={loading}
                className="flex h-9 w-9 sm:w-auto items-center justify-center gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 sm:px-3 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition-colors disabled:opacity-50"
                title={t.refresh}
                aria-label={t.refresh}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{t.refresh}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              aria-label={t.close}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Single Balanced Toolbar: Period Tabs + Your Best / Countdown (Hidden while picking a game!) */}
        {!pickerOpen && !isEloTab && !showHallOfChampions && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0c0c0e] px-4 sm:px-5 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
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
                    onClick={() => setPeriod(opt.id)}
                    className={`min-h-[30px] rounded-md px-2.5 sm:px-3 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      period === opt.id
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {isSignedIn && (
                <div className="inline-flex rounded-lg bg-zinc-200/70 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800 p-0.5">
                  <button
                    type="button"
                    onClick={() => setBoardScope('all')}
                    className={`min-h-[30px] rounded-md px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      boardScope === 'all'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    {lang === 'en' ? 'All' : 'Tümü'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBoardScope('friends')}
                    className={`min-h-[30px] rounded-md px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                      boardScope === 'friends'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                    }`}
                  >
                    {lang === 'en' ? 'Friends' : 'Arkadaşlar'}
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2.5 text-xs">
              {period === 'weekly' && (
                <span className="inline-flex items-center rounded-md bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300 font-mono-num whitespace-nowrap">
                  {(() => {
                    const ms = getMsUntilNextUtcMonday();
                    const h = Math.floor(ms / 3600000);
                    return lang === 'en'
                      ? `Resets in ${Math.floor(h / 24)}d ${h % 24}h`
                      : `${Math.floor(h / 24)}g ${h % 24}s kaldı`;
                  })()}
                </span>
              )}
              {period === 'daily' && (
                <span className="inline-flex items-center rounded-md bg-sky-500/10 border border-sky-500/25 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300 font-mono-num whitespace-nowrap">
                  {dailyCountdown}
                </span>
              )}

              <div className="flex items-center gap-1.5 text-zinc-500 dark:text-zinc-400">
                <Award className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isOverall ? (lang === 'en' ? 'Your GP' : 'Genel Puanın') : t.yourBest}:{' '}
                  <strong className="font-mono-num text-zinc-900 dark:text-zinc-50">
                    {formatNumber(
                      isOverall && overallPlayerEntry
                        ? period === 'all'
                          ? Math.max(personalBest, overallPlayerEntry.totalScore)
                          : overallPlayerEntry.totalScore
                        : personalBest,
                      lang
                    )}
                    {isOverall ? ' GP' : ''}
                  </strong>
                </span>
                {isOverall && overallPlayerRankNumber > 0 ? (
                  <GlobalRankBadge rank={overallPlayerRankNumber} size="xs" />
                ) : !isOverall && playerRank >= 0 ? (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                    #{playerRank + 1}
                  </span>
                ) : null}
                {isOverall && (
                  <button
                    type="button"
                    onClick={() => setShowGpGuide((v) => !v)}
                    className={`ml-1 inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10px] font-bold transition-colors ${
                      showGpGuide
                        ? 'border-amber-500/60 bg-amber-500/18 text-amber-800 dark:text-amber-300'
                        : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:border-amber-500/50'
                    }`}
                    title={lang === 'en' ? 'How Global Points work' : 'Puan sistemi nasıl çalışır?'}
                  >
                    <Info className="h-3 w-3" />
                    <span>GP?</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Entries list OR Full-Width Scrollable Game Picker */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-1.5">
          {pickerOpen ? (
            <div className="space-y-4 py-1 animate-modal-in">
              {/* Featured Overall Board Card */}
              <button
                type="button"
                onClick={() => {
                  selectGameOrOverallTab('overall');
                  setPickerOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-colors ${
                  isOverall
                    ? 'border-amber-500/60 bg-amber-500/12 text-amber-900 dark:text-amber-200'
                    : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60 hover:border-amber-500/40 text-zinc-900 dark:text-zinc-100'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
                    <Trophy className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">{t.overallTab}</div>
                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                      {lang === 'en'
                        ? 'Unified GP from all 17 games & public modes (excl. Private & ELO)'
                        : '17 oyun + tüm mod dereceleri birleşik GP (Özel Oda & ELO hariç)'}
                    </div>
                  </div>
                </div>
                {isOverall && <Check className="h-4 w-4 shrink-0 text-amber-500" />}
              </button>

              {/* Clean 2/3-Column Games Grid */}
              <div>
                <div className="px-1 pb-2 text-[10px] font-bold uppercase tracking-wider text-zinc-500">
                  {lang === 'en' ? `Individual Games (${games.length})` : `Oyun Skorları (${games.length})`}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {games.map((g) => {
                    const active = selectedTab === g.id;
                    const gt = t.games[g.id];
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          selectGameOrOverallTab(g.id);
                          setPickerOpen(false);
                        }}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-all ${
                          active
                            ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950 shadow-xs'
                            : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 hover:border-zinc-400 dark:hover:border-zinc-600 text-zinc-800 dark:text-zinc-200'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: g.accent }}
                          />
                          <span className="truncate text-xs font-semibold">{gt.title}</span>
                        </span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : !isEloTab && showHallOfChampions ? (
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
                  ? 'Live ELO standings are currently syncing.'
                  : 'Canlı ELO sıralamaları şu an hazırlanıyor.'}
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
                        <div className="flex items-center gap-1.5">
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
                          <GlobalRankBadge
                            rank={getCachedGlobalRank(entry.userId, entry.nickname)}
                            size="xs"
                          />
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
            <>
              {showGpGuide && (
                <div className="mb-2.5 rounded-xl border border-amber-500/35 bg-amber-500/8 dark:bg-amber-500/10 p-3.5 text-[11px] leading-relaxed text-zinc-700 dark:text-zinc-300 space-y-2 animate-modal-in">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-xs text-amber-800 dark:text-amber-300">
                      {lang === 'en' ? 'Unified Global Points (GP) System' : 'Genel Puan (GP) Sistemi & Denge'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowGpGuide(false)}
                      className="text-[10px] font-bold text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
                    >
                      {t.close}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono-num text-[10px]">
                    <div className="rounded-lg bg-white/80 dark:bg-zinc-900/70 px-2.5 py-1.5">
                      <strong>🎮 {lang === 'en' ? '17-Game Mastery:' : '17 Oyun Ustalığı:'}</strong>{' '}
                      {lang === 'en' ? '0–1,000 GP/game (balanced per game)' : 'Oyuna özel denge · maks 1.000 GP/oyun'}
                    </div>
                    <div className="rounded-lg bg-white/80 dark:bg-zinc-900/70 px-2.5 py-1.5">
                      <strong>👑 {lang === 'en' ? 'Per-Game Top 10:' : 'Oyun Sıralaması:'}</strong>{' '}
                      #1 +250 · #2 +175 · #3 +125 · Top10 +40
                    </div>
                    <div className="rounded-lg bg-white/80 dark:bg-zinc-900/70 px-2.5 py-1.5">
                      <strong>📅 {lang === 'en' ? 'Daily Challenge:' : 'Günlük Mücadele:'}</strong>{' '}
                      #1 +300 · #2 +200 · #3 +130 · +25
                    </div>
                    <div className="rounded-lg bg-white/80 dark:bg-zinc-900/70 px-2.5 py-1.5">
                      <strong>⚔️ {lang === 'en' ? 'Daily Marathon:' : 'Günlük Maraton:'}</strong>{' '}
                      #1 +400 · #2 +270 · #3 +180 · +35
                    </div>
                    <div className="rounded-lg bg-white/80 dark:bg-zinc-900/70 px-2.5 py-1.5">
                      <strong>🏆 {lang === 'en' ? 'Weekly Cup:' : 'Haftalık Kupa:'}</strong>{' '}
                      #1 +850 · #2 +600 · #3 +420 · +80
                    </div>
                    <div className="rounded-lg bg-white/80 dark:bg-zinc-900/70 px-2.5 py-1.5">
                      <strong>⚡ {lang === 'en' ? 'Rush / KotH (1H):' : 'Yarış / Kral (1S):'}</strong>{' '}
                      #1 +110/+120 (3+ {lang === 'en' ? 'players' : 'oyuncu'}, 300/gün limit)
                    </div>
                  </div>
                  <p className="text-[10px] text-zinc-500 dark:text-zinc-400">
                    {lang === 'en'
                      ? 'Anti-farm: Private Rooms & Ranked 1v1 ELO are excluded. Solo/empty lobbies grant reduced or no podium GP.'
                      : 'Anti-farm: Özel Oda ve Dereceli ELO dahil değildir. Tek kişilik boş odalarda podyum puanı verilmez; saatlik arenalar günlük 300 GP ile sınırlıdır.'}
                  </p>
                </div>
              )}
              {loading && visibleGlobalEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-zinc-500 gap-2">
                <Loader2 className="w-5 h-5 animate-spin" />
                <span className="text-xs font-medium">{t.loadingBoard}</span>
              </div>
            ) : visibleGlobalEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center gap-2">
                <Crown className="w-8 h-8 text-zinc-300 dark:text-zinc-700" />
                <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                  {boardScope === 'friends'
                    ? lang === 'en'
                      ? 'No friend scores yet'
                      : 'Henüz arkadaş skoru yok'
                    : t.emptyBoardTitle}
                </p>
                <p className="text-xs text-zinc-500">
                  {boardScope === 'friends'
                    ? lang === 'en'
                      ? 'Add friends from your profile to compare scores.'
                      : 'Profilinden arkadaş ekleyip skorlarını yarıştır.'
                    : t.emptyBoardSub}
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
                {visibleGlobalEntries.map((entry, idx) => {
                  const rank = boardScope === 'friends' ? idx + 1 : entry.rank ?? idx + 1;
                  const globalRankNum = entry.rank ?? rank;
                  const isPlayer = isEntryCurrentUser(entry);
                  const isRank1 = rank === 1;
                  const modeBonusGp = entry.breakdown
                    ? entry.breakdown.totalGp - entry.breakdown.masteryGp
                    : 0;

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
                        <div className="flex items-center gap-1.5">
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
                          <GlobalRankBadge rank={globalRankNum} size="xs" />
                          {isPlayer && (
                            <span className="rounded bg-emerald-100 dark:bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                              {t.youBadge}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                          <span className="inline-flex items-center rounded bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-zinc-600 dark:text-zinc-300">
                            {t.gamesPlayedLabel(entry.gamesPlayed, entry.totalGames)}
                          </span>
                          {modeBonusGp > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/12 border border-amber-500/25 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-amber-800 dark:text-amber-300">
                              <Trophy className="h-2.5 w-2.5" />
                              +{formatNumber(modeBonusGp, lang)} {lang === 'en' ? 'mode' : 'mod'}
                            </span>
                          )}
                          {(entry.top3Crowns ?? 0) > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/12 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                              👑 {entry.top3Crowns}
                            </span>
                          )}
                          <span className="whitespace-nowrap text-[10px] sm:text-[11px] text-zinc-500">
                            {formatRelativeTime(entry.timestamp, lang)}
                          </span>
                        </div>
                      </div>

                      <div
                        className={`font-mono-num text-base font-bold shrink-0 ${
                          isRank1
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-zinc-900 dark:text-zinc-50'
                        }`}
                      >
                        {formatNumber(entry.totalScore, lang)}{' '}
                        <span className="text-[10px] font-bold text-zinc-500">GP</span>
                      </div>
                    </div>
                  );
                })}

                {isPlayerOutsideVisibleOverall &&
                  overallPlayerEntry && (
                    <div className="pt-2">
                      <div className="mb-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        {t.outsideTopNotice}
                      </div>
                      <div className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 border bg-emerald-50/70 border-emerald-300 dark:bg-emerald-500/10 dark:border-emerald-500/40">
                        <div className="flex h-7 min-w-[28px] px-1 shrink-0 items-center justify-center rounded-lg border font-mono-num text-xs font-bold bg-zinc-50 border-zinc-200 text-zinc-700 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-200">
                          #{overallPlayerRankNumber}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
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
                            <GlobalRankBadge rank={overallPlayerRankNumber} size="xs" />
                            <span className="rounded bg-emerald-100 dark:bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                              {t.youBadge}
                            </span>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center rounded bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono-num text-[10px] font-semibold text-zinc-600 dark:text-zinc-300">
                              {t.gamesPlayedLabel(
                                overallPlayerEntry.gamesPlayed,
                                overallPlayerEntry.totalGames
                              )}
                            </span>
                          </div>
                        </div>
                        <div className="font-mono-num text-base font-bold text-zinc-900 dark:text-zinc-50 shrink-0">
                          {formatNumber(overallPlayerEntry.totalScore, lang)}{' '}
                          <span className="text-[10px] font-bold text-zinc-500">GP</span>
                        </div>
                      </div>
                    </div>
                  )}
              </>
            )}
            </>
          ) : loading && visibleEntries.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-zinc-500 gap-2">
              <Loader2 className="w-5 h-5 animate-spin" />
              <span className="text-xs font-medium">{t.loadingBoard}</span>
            </div>
          ) : visibleEntries.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center gap-2">
              <Trophy className="w-8 h-8 text-zinc-300 dark:text-zinc-700" />
              <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                {boardScope === 'friends'
                  ? lang === 'en'
                    ? 'No friend scores yet'
                    : 'Henüz arkadaş skoru yok'
                  : t.emptyBoardTitle}
              </p>
              <p className="text-xs text-zinc-500">
                {boardScope === 'friends'
                  ? lang === 'en'
                    ? 'Add friends from your profile to compare scores.'
                    : 'Profilinden arkadaş ekleyip skorlarını yarıştır.'
                  : t.emptyBoardSub}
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
              {visibleEntries.map((entry, idx) => {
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
                      <div className="flex items-center gap-1.5">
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
                        <GlobalRankBadge
                          rank={getCachedGlobalRank(entry.userId, entry.nickname)}
                          size="xs"
                        />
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

        {/* Footer CTA (hidden while picking a game) */}
        {!pickerOpen && isEloTab && onOpenRanked ? (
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
          !pickerOpen &&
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
