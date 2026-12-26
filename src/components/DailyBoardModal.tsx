import { useCallback, useEffect, useState } from 'react';
import { Calendar, Clock, Loader2, Medal, RefreshCw, Swords, Trophy, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import {
  formatCountdown,
  getMsUntilNextUtcMidnight,
  getTodayDailyChallenge,
  getTodayDailyGauntlet,
} from '../utils/dailyChallenge';
import {
  fetchDailyChallengeLeaderboard,
  fetchDailyGauntletLeaderboard,
  type DailyGauntletEntry,
} from '../services/dailyBoards';
import type { ScoreEntry } from '../types/arcade';
import { formatDurationMs, formatNumber } from '../utils/format';
import { formatRelativeTime } from '../utils/storage';
import { getGameById } from '../games/gamesRegistry';
import { PlayerProfileModal, type PlayerProfileTarget } from './PlayerProfileModal';
import { GlobalRankBadge } from './GlobalRankBadge';
import { getCachedGlobalRank } from '../services/leaderboard';

export type DailyBoardTab = 'challenge' | 'gauntlet';

interface DailyBoardModalProps {
  initialTab?: DailyBoardTab;
  onClose: () => void;
  onPlayDailyChallenge: () => void;
  onPlayDailyGauntlet: () => void;
}

export function DailyBoardModal({
  initialTab = 'challenge',
  onClose,
  onPlayDailyChallenge,
  onPlayDailyGauntlet,
}: DailyBoardModalProps) {
  const { t, lang } = useLanguage();
  const { user, username } = useAuth();

  const daily = getTodayDailyChallenge();
  const gauntlet = getTodayDailyGauntlet();

  const [tab, setTab] = useState<DailyBoardTab>(initialTab);
  const [countdown, setCountdown] = useState(() => formatCountdown(getMsUntilNextUtcMidnight()));
  const [challengeEntries, setChallengeEntries] = useState<ScoreEntry[]>([]);
  const [gauntletEntries, setGauntletEntries] = useState<DailyGauntletEntry[]>([]);
  const [needsSql, setNeedsSql] = useState(false);
  const [loading, setLoading] = useState(true);
  const [inspectedPlayer, setInspectedPlayer] = useState<PlayerProfileTarget | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setCountdown(formatCountdown(getMsUntilNextUtcMidnight()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const load = useCallback(async (activeTab: DailyBoardTab) => {
    setLoading(true);
    setNeedsSql(false);
    if (activeTab === 'challenge') {
      const res = await fetchDailyChallengeLeaderboard(daily.game.id, daily.dateKey, 20);
      setChallengeEntries(res.entries);
    } else {
      const res = await fetchDailyGauntletLeaderboard(gauntlet.dateKey, 20);
      setGauntletEntries(res.entries);
      setNeedsSql(Boolean(res.needsSql));
    }
    setLoading(false);
  }, [daily.dateKey, daily.game.id, gauntlet.dateKey]);

  useEffect(() => {
    void load(tab);
  }, [tab, load]);

  const isMe = (entry: { userId?: string | null; nickname: string }) => {
    if (!user) return false;
    if (entry.userId) return entry.userId === user.id;
    const clean = (username ?? '').trim().toLowerCase();
    return clean.length > 0 && entry.nickname.trim().toLowerCase() === clean;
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-xl flex-col rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden animate-modal-in"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base sm:text-lg font-bold text-zinc-900 dark:text-zinc-50">
                {lang === 'en' ? 'Daily Leaderboards' : 'Günlük Sıralamalar'}
              </h2>
            </div>
            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500 font-mono-num">
              <Clock className="h-3 w-3" />
              <span>
                {daily.dateKey} · {lang === 'en' ? 'Resets in' : 'Sıfırlanma:'} {countdown}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void load(tab)}
              disabled={loading}
              aria-label={t.refresh}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={t.close}
              className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Tab switch */}
        <div className="grid grid-cols-2 gap-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#0c0c0e] p-2.5">
          <button
            type="button"
            onClick={() => setTab('challenge')}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors border ${
              tab === 'challenge'
                ? 'bg-amber-50 border-amber-300 text-amber-800 dark:bg-amber-500/15 dark:border-amber-400/40 dark:text-amber-300'
                : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            <span>{t.dailyChallengeTitle}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('gauntlet')}
            className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors border ${
              tab === 'gauntlet'
                ? 'bg-rose-50 border-rose-300 text-rose-800 dark:bg-rose-500/15 dark:border-rose-400/40 dark:text-rose-300'
                : 'border-transparent text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Swords className="h-3.5 w-3.5" />
            <span>{lang === 'en' ? 'Daily Marathon' : 'Günlük Maraton'}</span>
          </button>
        </div>

        {/* Active rotation info */}
        <div className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 px-4 py-2.5 text-xs">
          {tab === 'challenge' ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2 font-semibold">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: daily.game.accent }} />
                <span>{t.games[daily.game.id].title}</span>
              </span>
              <span className="font-mono-num text-[10px] font-bold text-amber-700 dark:text-amber-300">
                🏆 #1 +300 · #2 +200 · #3 +130 GP
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-zinc-500 mr-1">
                {lang === 'en' ? 'Today’s 4 games:' : 'Bugünün 4 oyunu:'}
              </span>
              {gauntlet.stages.map((g, i) => (
                <span
                  key={g.id}
                  className="inline-flex items-center gap-1 rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-1.5 py-0.5 text-[10px] font-semibold"
                >
                  <span className="text-zinc-400">{i + 1}.</span>
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: g.accent }} />
                  <span>{t.games[g.id].title}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Entries */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-1.5">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-zinc-500 gap-2">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span className="text-xs">{t.loadingBoard}</span>
            </div>
          ) : tab === 'challenge' ? (
            challengeEntries.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center gap-2">
                <Trophy className="h-8 w-8 text-zinc-300 dark:text-zinc-700" />
                <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                  {lang === 'en' ? 'No daily runs yet today' : 'Bugün henüz günlük skor yok'}
                </p>
                <p className="text-xs text-zinc-500">
                  {lang === 'en'
                    ? 'Be the first to claim today’s #1 spot!'
                    : 'Bugünün #1 koltuğuna ilk sen otur!'}
                </p>
              </div>
            ) : (
              challengeEntries.map((entry, idx) => {
                const rank = idx + 1;
                const mine = isMe(entry);
                return (
                  <div
                    key={entry.id}
                    className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 border ${
                      mine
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
                          className="truncate text-sm font-semibold hover:underline text-left"
                        >
                          {entry.nickname}
                        </button>
                        <GlobalRankBadge
                          rank={getCachedGlobalRank(entry.userId, entry.nickname)}
                          size="xs"
                        />
                        {mine && (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                            {t.youBadge}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        {entry.maxCombo > 0 ? `${t.maxCombo}: ${entry.maxCombo} · ` : ''}
                        {formatRelativeTime(entry.timestamp, lang)}
                      </div>
                    </div>
                    <div className="font-mono-num text-base font-bold">
                      {formatNumber(entry.score, lang)}
                    </div>
                  </div>
                );
              })
            )
          ) : (
            <>
              {needsSql && (
                <div className="mb-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                  {lang === 'en'
                    ? 'Showing local daily marathon scores.'
                    : 'Şu an yerel günlük maraton skorları gösteriliyor.'}
                </div>
              )}
              {gauntletEntries.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center gap-2">
                  <Swords className="h-8 w-8 text-zinc-300 dark:text-zinc-700" />
                  <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">
                    {lang === 'en' ? 'No marathon runs yet today' : 'Bugün henüz maraton skoru yok'}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {lang === 'en'
                      ? 'Survive all 4 daily games and set today’s benchmark!'
                      : 'Bugünün 4 oyununda yanana kadar yarışıp ilk rekoru koy!'}
                  </p>
                </div>
              ) : (
                gauntletEntries.map((entry, idx) => {
                  const rank = idx + 1;
                  const mine = isMe(entry);
                  return (
                    <div
                      key={entry.id}
                      className={`rounded-xl px-3.5 py-2.5 border ${
                        mine
                          ? 'bg-emerald-50/70 border-emerald-300 dark:bg-emerald-500/10 dark:border-emerald-500/40'
                          : 'bg-white dark:bg-[#141417] border-zinc-100 dark:border-zinc-800/80'
                      }`}
                    >
                      <div className="flex items-center gap-3">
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
                              className="truncate text-sm font-semibold hover:underline text-left"
                            >
                              {entry.nickname}
                            </button>
                            <GlobalRankBadge
                              rank={getCachedGlobalRank(entry.userId, entry.nickname)}
                              size="xs"
                            />
                            {mine && (
                              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                                {t.youBadge}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            {formatRelativeTime(entry.timestamp, lang)}
                          </div>
                        </div>
                        <div className="font-mono-num text-base font-bold">
                          {formatNumber(entry.totalScore, lang)}
                        </div>
                      </div>
                      {entry.stages.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          {entry.stages.map((st, sIdx) => {
                            const g = getGameById(st.gameId);
                            return (
                              <span
                                key={`${st.gameId}-${sIdx}`}
                                className="inline-flex items-center gap-1 rounded bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono-num text-[10px]"
                              >
                                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: g.accent }} />
                                <span>{formatNumber(st.score, lang)}</span>
                                <span className="text-zinc-400">({formatDurationMs(st.durationMs)})</span>
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>

        {/* Footer CTA */}
        <div className="border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0c0c0e] px-4 py-3 flex justify-end">
          <button
            type="button"
            onClick={() => {
              onClose();
              if (tab === 'challenge') onPlayDailyChallenge();
              else onPlayDailyGauntlet();
            }}
            className="min-h-[44px] w-full sm:w-auto rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-5 text-sm font-semibold"
          >
            {tab === 'challenge' ? t.dailyChallengePlay : t.gauntletPlay}
          </button>
        </div>
      </div>
    </div>

    <PlayerProfileModal target={inspectedPlayer} onClose={() => setInspectedPlayer(null)} />
    </>
  );
}
