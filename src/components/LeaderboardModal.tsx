import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, Crown, Loader2, Medal, RefreshCw, Trophy, Wifi, WifiOff, X } from 'lucide-react';
import type { GameDefinition, GameId, ScoreEntry } from '../types/arcade';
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

export type LeaderboardTab = GameId | 'overall';

interface LeaderboardModalProps {
  games: GameDefinition[];
  initialGameId: LeaderboardTab;
  onClose: () => void;
  onPlayGame?: (gameId: GameId) => void;
}

export function LeaderboardModal({
  games,
  initialGameId,
  onClose,
  onPlayGame,
}: LeaderboardModalProps) {
  const { t, lang } = useLanguage();
  const { user, username, userBestScores } = useAuth();
  const isSignedIn = Boolean(user && username);
  const gameIds = useMemo(() => games.map((g) => g.id), [games]);

  const [selectedTab, setSelectedTab] = useState<LeaderboardTab>(initialGameId);
  const [entries, setEntries] = useState<ScoreEntry[]>(() =>
    isSupabaseConfigured || initialGameId === 'overall' ? [] : getLeaderboard(initialGameId)
  );
  const [globalEntries, setGlobalEntries] = useState<GlobalScoreEntry[]>(() =>
    isSupabaseConfigured ? [] : getLocalGlobalLeaderboard(games.map((g) => g.id)).slice(0, 10)
  );
  const [globalAllEntries, setGlobalAllEntries] = useState<GlobalScoreEntry[]>(() =>
    isSupabaseConfigured ? [] : getLocalGlobalLeaderboard(games.map((g) => g.id))
  );
  const [source, setSource] = useState<LeaderboardSource>(
    isSupabaseConfigured ? 'online' : 'local'
  );
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);

  const isOverall = selectedTab === 'overall';
  const selectedGame = isOverall ? null : games.find((g) => g.id === selectedTab) ?? games[0];
  const selectedText = selectedGame ? t.games[selectedGame.id] : null;

  const loadBoard = useCallback(
    async (tab: LeaderboardTab, cancelledRef?: { cancelled: boolean }) => {
      setLoading(true);
      if (tab === 'overall') {
        const res = await fetchGlobalLeaderboard(gameIds, 20);
        if (cancelledRef?.cancelled) return;
        setGlobalEntries(res.entries);
        setGlobalAllEntries(res.allEntries);
        setSource(res.source);
        setLoading(false);
      } else {
        const result = await fetchLeaderboard(tab, 15);
        if (cancelledRef?.cancelled) return;
        setEntries(result.entries);
        setSource(result.source);
        setLoading(false);
      }
    },
    [gameIds]
  );

  useEffect(() => {
    const ref = { cancelled: false };
    if (!isSupabaseConfigured) {
      if (selectedTab === 'overall') {
        const localAll = getLocalGlobalLeaderboard(gameIds);
        setGlobalEntries(localAll.slice(0, 10));
        setGlobalAllEntries(localAll);
      } else {
        setEntries(getLeaderboard(selectedTab));
      }
    }
    void loadBoard(selectedTab, ref);
    return () => {
      ref.cancelled = true;
    };
  }, [selectedTab, refreshTick, loadBoard, gameIds]);

  const isEntryCurrentUser = useCallback(
    (entry: { userId?: string | null; nickname: string; isSeeded?: boolean }): boolean => {
      if (entry.isSeeded || !user) return false;
      if (entry.userId) return entry.userId === user.id;
      const clean = (username ?? '').trim().toLowerCase();
      return clean.length > 0 && entry.nickname.trim().toLowerCase() === clean;
    },
    [user, username]
  );

  // Per-game player stats
  const onlinePlayerBest = useMemo(() => {
    if (!isSignedIn || isOverall) return 0;
    let best = 0;
    for (const e of entries) {
      if (isEntryCurrentUser(e) && e.score > best) best = e.score;
    }
    return best;
  }, [entries, isEntryCurrentUser, isSignedIn, isOverall]);

  const personalBest = useMemo(() => {
    if (isOverall) {
      if (isSignedIn) {
        return gameIds.reduce((sum, id) => sum + (userBestScores[id] ?? 0), 0);
      }
      const guest = getGuestBestScores(gameIds);
      return gameIds.reduce((sum, id) => sum + (guest[id]?.score ?? 0), 0);
    }
    return isSignedIn
      ? Math.max(userBestScores[selectedTab] ?? 0, onlinePlayerBest)
      : getGuestPersonalBest(selectedTab);
  }, [gameIds, isOverall, isSignedIn, onlinePlayerBest, selectedTab, userBestScores]);

  const playerRank = useMemo(() => {
    if (!isSignedIn || isOverall) return -1;
    return entries.findIndex((e) => isEntryCurrentUser(e));
  }, [entries, isEntryCurrentUser, isSignedIn, isOverall]);

  // Global overall player rank across full ranked list (even if outside Top 20)
  const overallPlayerIndex = useMemo(() => {
    if (!isSignedIn) return -1;
    return globalAllEntries.findIndex((e) => isEntryCurrentUser(e));
  }, [globalAllEntries, isEntryCurrentUser, isSignedIn]);

  const overallPlayerEntry =
    overallPlayerIndex >= 0 ? globalAllEntries[overallPlayerIndex] : null;
  const isPlayerOutsideVisibleOverall =
    isOverall && isSignedIn && overallPlayerIndex >= globalEntries.length && overallPlayerEntry !== null;

  const isOnline = source === 'online';

  const getRankBadgeStyle = (rank: number) =>
    rank === 1
      ? 'bg-amber-50 border-amber-300 text-amber-700 dark:bg-amber-500/20 dark:border-amber-400/45 dark:text-amber-300'
      : rank === 2
        ? 'bg-zinc-100 border-zinc-300 text-zinc-700 dark:bg-zinc-700/40 dark:border-zinc-600 dark:text-zinc-200'
        : rank === 3
          ? 'bg-orange-50 border-orange-200 text-orange-700 dark:bg-orange-500/15 dark:border-orange-500/30 dark:text-orange-300'
          : 'bg-zinc-50 border-zinc-200 text-zinc-500 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="relative flex max-h-[88dvh] w-full max-w-2xl lg:max-w-[840px] flex-col rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 px-4 sm:px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-amber-600 dark:text-amber-400">
              {isOverall ? <Crown className="w-5 h-5" /> : <Trophy className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base sm:text-lg font-semibold leading-tight text-zinc-900 dark:text-zinc-50">
                  {isOverall ? t.overallTitle : t.leaderboard}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium border ${
                    isOnline
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/10 dark:border-emerald-500/25 dark:text-emerald-400'
                      : 'bg-zinc-100 border-zinc-200 text-zinc-600 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                  <span>{isOnline ? t.liveBoard : t.offlineLocal}</span>
                </span>
              </div>
              <p className="text-[11px] sm:text-xs text-zinc-500 dark:text-zinc-400">
                {isOverall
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
              className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 px-2.5 sm:px-3 text-xs font-medium text-zinc-700 dark:text-zinc-200 transition-colors disabled:opacity-50"
              title={t.refresh}
              aria-label={t.refresh}
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t.refresh}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-11 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
              aria-label={t.close}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tabs: Overall first, then individual games */}
        <div className="flex gap-1 overflow-x-auto no-scrollbar border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0c0c0e] px-3 sm:px-4 py-2">
          <button
            type="button"
            onClick={() => setSelectedTab('overall')}
            className={`shrink-0 min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors border ${
              isOverall
                ? 'bg-amber-50 border-amber-300 text-amber-800 dark:bg-amber-500/15 dark:border-amber-400/40 dark:text-amber-300 shadow-xs'
                : 'text-amber-700 dark:text-amber-400/85 border-transparent hover:bg-amber-50/60 dark:hover:bg-amber-500/10'
            }`}
          >
            <Crown className="h-3.5 w-3.5" />
            <span>{t.overallTab}</span>
          </button>

          <div className="mx-1 w-px self-stretch bg-zinc-200 dark:bg-zinc-800 shrink-0" />

          {games.map((game) => {
            const active = game.id === selectedTab;
            return (
              <button
                key={game.id}
                type="button"
                onClick={() => setSelectedTab(game.id)}
                className={`shrink-0 min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors border ${
                  active
                    ? 'bg-white dark:bg-zinc-800 border-zinc-300 dark:border-zinc-700 text-zinc-900 dark:text-zinc-50 shadow-xs'
                    : 'text-zinc-500 dark:text-zinc-400 border-transparent hover:text-zinc-900 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900'
                }`}
              >
                {t.games[game.id].title}
              </button>
            );
          })}
        </div>

        {/* Player summary strip */}
        <div className="flex items-center justify-between gap-3 bg-zinc-50 dark:bg-zinc-900/50 border-b border-zinc-200 dark:border-zinc-800 px-5 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-400">
            <Award className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
            <span>
              {isOverall ? t.totalPoints : t.yourBest}:{' '}
              <strong className="font-mono-num text-zinc-900 dark:text-zinc-50">
                {(isOverall && overallPlayerEntry
                  ? Math.max(personalBest, overallPlayerEntry.totalScore)
                  : personalBest
                ).toLocaleString()}
              </strong>
            </span>
          </div>
          <div className="text-zinc-500 dark:text-zinc-400">
            {isOverall ? (
              overallPlayerIndex >= 0 ? (
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  {t.yourOverallRank(overallPlayerIndex + 1)}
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

        {/* Entries list */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-1.5">
          {isOverall ? (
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
                  const rank = idx + 1;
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
                          <span
                            className={`truncate text-sm font-semibold ${
                              isPlayer
                                ? 'text-emerald-700 dark:text-emerald-300'
                                : isRank1
                                  ? 'text-amber-800 dark:text-amber-300'
                                  : 'text-zinc-900 dark:text-zinc-100'
                            }`}
                          >
                            {entry.nickname}
                          </span>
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
                        {entry.totalScore.toLocaleString()}
                      </div>
                    </div>
                  );
                })}

                {isPlayerOutsideVisibleOverall && overallPlayerEntry && (() => {
                  const playerRankBadge = getRankInfo(overallPlayerEntry.totalScore, lang);
                  return (
                  <div className="pt-2">
                    <div className="mb-1.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                      {t.outsideTopNotice}
                    </div>
                    <div className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 border bg-emerald-50/70 border-emerald-300 dark:bg-emerald-500/10 dark:border-emerald-500/40">
                      <div className="flex h-7 min-w-[28px] px-1 shrink-0 items-center justify-center rounded-lg border font-mono-num text-xs font-bold bg-zinc-50 border-zinc-200 text-zinc-700 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-200">
                        #{overallPlayerIndex + 1}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                            {overallPlayerEntry.nickname}
                          </span>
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
                        {overallPlayerEntry.totalScore.toLocaleString()}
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
                        <span
                          className={`truncate text-sm font-medium ${
                            isPlayer
                              ? 'text-emerald-700 dark:text-emerald-300'
                              : 'text-zinc-900 dark:text-zinc-100'
                          }`}
                        >
                          {entry.nickname}
                        </span>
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
                      {entry.score.toLocaleString()}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>

        {/* Footer CTA */}
        {onPlayGame && selectedGame && selectedText && (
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
        )}
      </div>
    </div>
  );
}
