import { useEffect, useState } from 'react';
import { Award, Crown, Loader2, Swords, Trophy, X } from 'lucide-react';
import { GAMES } from '../games/gamesRegistry';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { getRankInfo } from '../utils/ranks';
import { formatNumber } from '../utils/format';
import { supabase } from '../lib/supabase';
import {
  fetchPublicPlayerProfile,
  type PublicPlayerProfileData,
} from '../services/playerStats';
import { fetchHourlyCrownCounts } from '../services/liveArena';

export interface PlayerProfileTarget {
  userId?: string | null;
  nickname: string;
}

interface PlayerProfileModalProps {
  target: PlayerProfileTarget | null;
  onClose: () => void;
}

export function PlayerProfileModal({ target, onClose }: PlayerProfileModalProps) {
  const { t, lang } = useLanguage();
  const { user, userBestScores } = useAuth();
  const [data, setData] = useState<PublicPlayerProfileData | null>(null);
  const [loading, setLoading] = useState(false);
  const [h2h, setH2h] = useState<{ wins: number; losses: number; draws: number } | null>(null);
  const [hourlyCrowns, setHourlyCrowns] = useState({ rushCrowns: 0, kothCrowns: 0 });

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  useEffect(() => {
    if (!target) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setH2h(null);
    setHourlyCrowns({ rushCrowns: 0, kothCrowns: 0 });
    fetchPublicPlayerProfile(target).then((res) => {
      if (cancelled) return;
      setData(res);
      setLoading(false);
    });
    if (target.userId) {
      fetchHourlyCrownCounts(target.userId).then((c) => {
        if (!cancelled) setHourlyCrowns(c);
      });
      if (user?.id && user.id !== target.userId && supabase) {
        supabase
          .rpc('get_head_to_head', { p_target_user_id: target.userId })
          .then(({ data: hData, error }) => {
            if (cancelled || error || !hData) return;
            const row = Array.isArray(hData) ? hData[0] : hData;
            if (row) {
              setH2h({
                wins: Number(row.wins) || 0,
                losses: Number(row.losses) || 0,
                draws: Number(row.draws) || 0,
              });
            }
          });
      }
    }
    return () => {
      cancelled = true;
    };
  }, [target, user?.id]);

  if (!target) return null;

  const displayName = data?.nickname || target.nickname;
  const totalRating = data?.totalRating ?? 0;
  const rankInfo = getRankInfo(totalRating, lang);
  const metricsByGame = new Map((data?.games ?? []).map((g) => [g.gameId, g]));
  const isOtherUser = Boolean(user?.id && target.userId && target.userId !== user.id);
  const gameLeads = isOtherUser
    ? GAMES.reduce(
        (acc, g) => {
          const mine = userBestScores[g.id] ?? 0;
          const theirs = metricsByGame.get(g.id)?.bestScore ?? 0;
          if (mine === 0 && theirs === 0) return acc;
          if (mine > theirs) acc.me += 1;
          else if (theirs > mine) acc.them += 1;
          return acc;
        },
        { me: 0, them: 0 }
      )
    : null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-lg flex-col rounded-2xl bg-[#EAEDF1] dark:bg-[#111113] border border-zinc-400/50 dark:border-zinc-800 shadow-2xl overflow-hidden animate-modal-in"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-zinc-400/40 dark:border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 font-display font-bold text-sm">
              {displayName.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base sm:text-lg font-bold truncate text-[#18181B] dark:text-zinc-50">
                  {displayName}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${rankInfo.tier.pillClass}`}
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: rankInfo.tier.dotColor }}
                  />
                  {rankInfo.rankTitle}
                </span>
              </div>
              <div className="mt-0.5 font-mono-num text-xs text-[#52525B] dark:text-zinc-400">
                {t.totalPoints}:{' '}
                <strong className="text-[#18181B] dark:text-zinc-100">
                  {formatNumber(totalRating, lang)}
                </strong>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-300/60 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-zinc-500 gap-2">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span className="text-xs font-medium">{t.loadingBoard}</span>
            </div>
          ) : (
            <>
              {/* Rank progress card */}
              <div className="rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-3.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-[#52525B] dark:text-zinc-400 mb-1.5">
                  <span className="inline-flex items-center gap-1.5">
                    <Trophy className="h-3.5 w-3.5 text-amber-500" />
                    <span>Lv. {rankInfo.tier.level}/10 · {rankInfo.rankTitle}</span>
                  </span>
                  <span className="font-mono-num">
                    {rankInfo.nextRankTitle && rankInfo.nextThreshold
                      ? `${rankInfo.nextRankTitle} · ${formatNumber(rankInfo.nextThreshold, lang)}`
                      : 'MAX'}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${rankInfo.progressPct}%`,
                      backgroundColor: rankInfo.tier.barColor,
                    }}
                  />
                </div>
              </div>

              {/* Head-to-Head Comparison (when inspecting another player) */}
              {isOtherUser && gameLeads && (gameLeads.me > 0 || gameLeads.them > 0 || (h2h && h2h.wins + h2h.losses + h2h.draws > 0)) && (
                <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/8 dark:bg-indigo-500/10 p-3.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                    <Swords className="h-3.5 w-3.5" />
                    <span>{lang === 'en' ? 'You vs Them' : 'Sen vs Rakip'}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono-num">
                    <div className="rounded-lg bg-white/75 dark:bg-zinc-900/70 px-3 py-2">
                      <div className="text-[10px] text-zinc-500 font-sans">
                        {lang === 'en' ? 'Games Ahead' : 'Oyun Üstünlüğü'}
                      </div>
                      <div className="font-bold text-sm mt-0.5">
                        <span className="text-emerald-600 dark:text-emerald-400">{gameLeads.me}</span>
                        <span className="text-zinc-400 mx-1">–</span>
                        <span className="text-rose-500">{gameLeads.them}</span>
                      </div>
                    </div>
                    <div className="rounded-lg bg-white/75 dark:bg-zinc-900/70 px-3 py-2">
                      <div className="text-[10px] text-zinc-500 font-sans">
                        {lang === 'en' ? 'Duel H2H' : 'Düello H2H'}
                      </div>
                      <div className="font-bold text-sm mt-0.5">
                        {h2h && h2h.wins + h2h.losses + h2h.draws > 0 ? (
                          <>
                            <span className="text-emerald-600 dark:text-emerald-400">
                              {h2h.wins}{lang === 'en' ? 'W' : 'G'}
                            </span>
                            <span className="text-zinc-400 mx-1">–</span>
                            <span className="text-rose-500">
                              {h2h.losses}{lang === 'en' ? 'L' : 'M'}
                            </span>
                          </>
                        ) : (
                          <span className="text-zinc-400">—</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Weekly Champion Badges & Hourly Crowns */}
              {((data && data.weeklyBadges.length > 0) || hourlyCrowns.rushCrowns > 0 || hourlyCrowns.kothCrowns > 0) && (
                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 mb-2 flex items-center gap-1.5">
                    <Crown className="h-3.5 w-3.5 text-amber-500" />
                    <span>
                      {lang === 'en' ? 'Championships & Crowns' : 'Şampiyonluklar & Taçlar'}
                    </span>
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {hourlyCrowns.kothCrowns > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/45 bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-800 dark:text-amber-300">
                        <Crown className="h-3.5 w-3.5" />
                        <span>
                          {lang === 'en'
                            ? `${hourlyCrowns.kothCrowns}× Hill King`
                            : `${hourlyCrowns.kothCrowns}× Tepenin Kralı`}
                        </span>
                      </span>
                    )}
                    {hourlyCrowns.rushCrowns > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/45 bg-emerald-500/15 px-3 py-1 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                        <Trophy className="h-3.5 w-3.5" />
                        <span>
                          {lang === 'en'
                            ? `${hourlyCrowns.rushCrowns}× Rush Winner`
                            : `${hourlyCrowns.rushCrowns}× Skor Yarışı #1`}
                        </span>
                      </span>
                    )}
                    {data?.weeklyBadges.map((b) => (
                      <span
                        key={b.weekLabel}
                        className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/45 bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-800 dark:text-amber-300"
                      >
                        <Award className="h-3.5 w-3.5" />
                        <span>
                          {lang === 'en'
                            ? `${b.weekLabel} Champion`
                            : `${b.weekLabel} Şampiyonu`}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Per-Game PB & AVG 10 Breakdown */}
              <div>
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-500 px-2 pb-1.5 gap-2">
                  <span>{lang === 'en' ? 'Game' : 'Oyun'}</span>
                  <div className="flex items-center gap-3 shrink-0 whitespace-nowrap">
                    <span className="w-[76px] text-right">
                      {lang === 'en' ? 'AVG 10' : 'Son 10 Ort.'}
                    </span>
                    <span className="w-16 text-right">{lang === 'en' ? 'PB' : 'Rekor'}</span>
                  </div>
                </div>
                <div className="space-y-1.5">
                  {GAMES.map((g) => {
                    const m = metricsByGame.get(g.id);
                    return (
                      <div
                        key={g.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-zinc-400/35 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 px-3 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{ backgroundColor: g.accent }}
                          />
                          <div className="min-w-0">
                            <div className="truncate text-xs font-semibold text-[#18181B] dark:text-zinc-100">
                              {t.games[g.id].title}
                            </div>
                            {m && (
                              <div className="text-[10px] text-zinc-500 font-mono-num">
                                {m.runsCount} {lang === 'en' ? 'runs' : 'tur'}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 font-mono-num text-xs">
                          <span className="w-[76px] text-right text-[#52525B] dark:text-zinc-400">
                            {m && m.avg10 > 0 ? formatNumber(m.avg10, lang) : '—'}
                          </span>
                          <span className="w-16 text-right font-bold text-[#18181B] dark:text-zinc-50">
                            {m && m.bestScore > 0 ? formatNumber(m.bestScore, lang) : '—'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
