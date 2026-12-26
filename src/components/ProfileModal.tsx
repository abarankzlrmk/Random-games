import { useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Crown,
  Flame,
  Lock,
  MoreVertical,
  Palette,
  Pin,
  PinOff,
  Sliders,
  Sparkles,
  Swords,
  Trash2,
  Trophy,
  User,
  UserPlus,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { PlayerProfileModal, type PlayerProfileTarget } from './PlayerProfileModal';
import {
  cancelFriendRequest,
  fetchFriendRequests,
  fetchMyFriends,
  removeFriend,
  respondFriendRequest,
  sendFriendRequest,
  type FriendRequestItem,
  type FriendSummary,
} from '../services/friends';
import { sendFriendRequestPing, subscribeToOnlineUsers } from '../services/invites';
import {
  COSMETIC_FRAMES,
  COSMETIC_TITLES,
  getEquippedCosmetics,
  isFrameUnlocked,
  isTitleUnlocked,
  saveEquippedCosmetics,
} from '../utils/cosmetics';
import {
  fetchPublicPlayerProfile,
  type PlayerGameMetric,
  type WeeklyChampionBadge,
} from '../services/playerStats';
import { fetchHourlyCrownCounts } from '../services/liveArena';
import { GAMES } from '../games/gamesRegistry';
import type { GameId, SkillCategory } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { getGuestBestScores, getRatingFromScores } from '../utils/storage';
import { getCachedGlobalEntry, getCachedGlobalRank } from '../services/leaderboard';
import {
  computeGameMasteryGp,
  getGlobalRankStyle,
} from '../utils/scoringSystem';
import { GlobalRankBadge } from './GlobalRankBadge';
import { GpBreakdownCard } from './GpBreakdownCard';
import {
  ACHIEVEMENTS,
  getAchievementText,
  getDailyQuests,
  getProgression,
} from '../utils/progression';
import {
  getUserPreferences,
  saveUserPreferences,
  type CosmeticTheme,
  type SoundPack,
} from '../utils/haptics';
import { arcadeAudio } from '../utils/audio';
import { formatNumber } from '../utils/format';

export type ProfileTab = 'overview' | 'quests' | 'friends' | 'settings';

interface ProfileModalProps {
  open: boolean;
  initialTab?: ProfileTab;
  onClose: () => void;
  onPendingCountChange?: (count: number) => void;
  onInviteFriend?: (friendId: string, friendName: string) => void;
}

function ReflexRadarSvg({
  scores,
  labels,
}: {
  scores: Record<SkillCategory, number>;
  labels: Record<SkillCategory, string>;
}) {
  // 4 axes: Top (speed), Right (precision), Bottom (rhythm), Left (composure)
  const cx = 110;
  const cy = 96;
  const r = 62;
  const dirs: Array<{ key: SkillCategory; dx: number; dy: number; lx: number; ly: number }> = [
    { key: 'speed', dx: 0, dy: -1, lx: cx, ly: cy - r - 12 },
    { key: 'precision', dx: 1, dy: 0, lx: cx + r + 10, ly: cy + 4 },
    { key: 'rhythm', dx: 0, dy: 1, lx: cx, ly: cy + r + 18 },
    { key: 'composure', dx: -1, dy: 0, lx: cx - r - 10, ly: cy + 4 },
  ];

  const points = dirs
    .map((d) => {
      const val = Math.max(0.14, Math.min(1, scores[d.key]));
      return `${(cx + d.dx * r * val).toFixed(1)},${(cy + d.dy * r * val).toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox="0 0 220 194" className="w-full max-w-[230px] mx-auto overflow-visible">
      {[0.33, 0.66, 1].map((scale) => (
        <polygon
          key={scale}
          points={dirs
            .map((d) => `${cx + d.dx * r * scale},${cy + d.dy * r * scale}`)
            .join(' ')}
          fill="none"
          stroke="currentColor"
          className="text-zinc-300 dark:text-zinc-800"
          strokeWidth="1"
        />
      ))}
      <line x1={cx} y1={cy - r} x2={cx} y2={cy + r} stroke="currentColor" className="text-zinc-300 dark:text-zinc-800" strokeWidth="1" />
      <line x1={cx - r} y1={cy} x2={cx + r} y2={cy} stroke="currentColor" className="text-zinc-300 dark:text-zinc-800" strokeWidth="1" />
      <polygon
        points={points}
        fill="rgba(16, 185, 129, 0.24)"
        stroke="#10b981"
        strokeWidth="2.2"
      />
      {dirs.map((d) => {
        const val = Math.max(0.14, Math.min(1, scores[d.key]));
        const px = cx + d.dx * r * val;
        const py = cy + d.dy * r * val;
        return (
          <g key={d.key}>
            <circle cx={px} cy={py} r="3.5" fill="#10b981" />
            <text
              x={d.lx}
              y={d.ly}
              textAnchor={d.dx === 0 ? 'middle' : d.dx > 0 ? 'start' : 'end'}
              className="fill-zinc-600 dark:fill-zinc-400 text-[10px] font-semibold"
            >
              {labels[d.key]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function ProfileModal({
  open,
  initialTab = 'overview',
  onClose,
  onPendingCountChange,
  onInviteFriend,
}: ProfileModalProps) {
  const { t, lang } = useLanguage();
  const {
    user,
    username,
    userBestScores,
    globalRank,
    globalPoints,
    globalBreakdown,
    globalNextRival,
    globalLeadOverNext,
    openAuthModal,
    openAccountModal,
  } = useAuth();
  const isSignedIn = Boolean(user && username);

  const [tab, setTab] = useState<ProfileTab>(initialTab);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setOpenMenuFriendId(null);
      setConfirmRemoveId(null);
    }
  }, [open, initialTab]);
  const [prefs, setPrefs] = useState(() => getUserPreferences());
  const [cosmetics, setCosmetics] = useState(() => getEquippedCosmetics());
  const [friends, setFriends] = useState<FriendSummary[]>([]);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => new Set());
  const [presenceSynced, setPresenceSynced] = useState(false);
  const [pinnedFriendIds, setPinnedFriendIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('reflexa_pinned_friends_v1');
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  const [openMenuFriendId, setOpenMenuFriendId] = useState<string | null>(null);
  const [inspectedFriend, setInspectedFriend] = useState<PlayerProfileTarget | null>(null);
  const [incomingReqs, setIncomingReqs] = useState<FriendRequestItem[]>([]);
  const [outgoingReqs, setOutgoingReqs] = useState<FriendRequestItem[]>([]);
  const [reqsNeedsSql, setReqsNeedsSql] = useState(false);
  const [friendInput, setFriendInput] = useState('');
  const [friendMsg, setFriendMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [friendBusy, setFriendBusy] = useState(false);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [metricsByGame, setMetricsByGame] = useState<Map<GameId, PlayerGameMetric>>(new Map());
  const [weeklyBadges, setWeeklyBadges] = useState<WeeklyChampionBadge[]>([]);
  const [hourlyCrowns, setHourlyCrowns] = useState({ rushCrowns: 0, kothCrowns: 0 });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !isSignedIn || !user) return;
    let cancelled = false;
    fetchPublicPlayerProfile({ userId: user.id, nickname: username || '' }).then((res) => {
      if (cancelled) return;
      setMetricsByGame(new Map(res.games.map((g) => [g.gameId, g])));
      setWeeklyBadges(res.weeklyBadges);
    });
    fetchMyFriends().then((list) => {
      if (!cancelled) setFriends(list);
    });
    fetchFriendRequests().then((reqData) => {
      if (cancelled) return;
      setIncomingReqs(reqData.incoming);
      setOutgoingReqs(reqData.outgoing);
      setReqsNeedsSql(Boolean(reqData.needsSql));
      onPendingCountChange?.(reqData.incoming.length);
    });
    fetchHourlyCrownCounts(user.id).then((c) => {
      if (!cancelled) setHourlyCrowns(c);
    });
    const onFriendsUpdated = () => {
      if (cancelled) return;
      void fetchMyFriends().then((list) => {
        if (!cancelled) setFriends(list);
      });
      void fetchFriendRequests().then((reqData) => {
        if (cancelled) return;
        setIncomingReqs(reqData.incoming);
        setOutgoingReqs(reqData.outgoing);
        onPendingCountChange?.(reqData.incoming.length);
      });
    };
    window.addEventListener('reflexa-friends-updated', onFriendsUpdated);
    const unsubOnline = subscribeToOnlineUsers((ids, synced) => {
      if (cancelled) return;
      setOnlineIds(ids);
      setPresenceSynced(synced);
    });
    return () => {
      cancelled = true;
      unsubOnline();
      window.removeEventListener('reflexa-friends-updated', onFriendsUpdated);
    };
  }, [open, isSignedIn, user, username, onPendingCountChange]);

  if (!open) return null;

  const gameIds = GAMES.map((g) => g.id);
  const scoresByGame: Partial<Record<GameId, number>> = {};
  if (isSignedIn) {
    for (const id of gameIds) scoresByGame[id] = userBestScores[id] ?? 0;
  } else {
    const guest = getGuestBestScores(gameIds);
    for (const id of gameIds) scoresByGame[id] = guest[id]?.score ?? 0;
  }

  const rating = getRatingFromScores(scoresByGame, gameIds);
  const displayGp = isSignedIn ? Math.max(globalPoints, rating.total) : rating.total;
  const rankStyle = getGlobalRankStyle(globalRank);
  const chasePct = globalNextRival
    ? Math.max(10, Math.min(99, Math.round((displayGp / Math.max(1, globalNextRival.points)) * 100)))
    : globalRank === 1
      ? 100
      : 0;
  const prog = getProgression();
  const quests = getDailyQuests(prog);

  // Compute 4-axis skill radar normalized using calibrated Mastery GP (0..800 GP avg per category)
  const radarScores: Record<SkillCategory, number> = {
    speed: 0,
    precision: 0,
    rhythm: 0,
    composure: 0,
  };
  (['speed', 'precision', 'rhythm', 'composure'] as SkillCategory[]).forEach((cat) => {
    const catGames = GAMES.filter((g) => g.category === cat);
    const sum = catGames.reduce(
      (acc, g) => acc + computeGameMasteryGp(g.id, scoresByGame[g.id] ?? 0),
      0
    );
    const avg = catGames.length > 0 ? sum / catGames.length : 0;
    radarScores[cat] = Math.min(1, avg / 750);
  });

  const updatePref = (patch: Partial<typeof prefs>) => {
    const next = saveUserPreferences(patch);
    setPrefs(next);
    if (patch.soundPack) {
      arcadeAudio.unlock();
      arcadeAudio.playComboChime(4, 1);
    }
  };

  const activeFrame =
    COSMETIC_FRAMES.find((f) => f.id === cosmetics.frameId) ?? COSMETIC_FRAMES[0];
  const activeTitle =
    COSMETIC_TITLES.find((ct) => ct.id === cosmetics.titleId) ?? COSMETIC_TITLES[0];

  const refreshSocialLists = async () => {
    const [updatedFriends, reqData] = await Promise.all([
      fetchMyFriends(),
      fetchFriendRequests(),
    ]);
    setFriends(updatedFriends);
    setIncomingReqs(reqData.incoming);
    setOutgoingReqs(reqData.outgoing);
    setReqsNeedsSql(Boolean(reqData.needsSql));
    onPendingCountChange?.(reqData.incoming.length);
  };

  const handleAddFriend = async () => {
    if (!friendInput.trim() || friendBusy) return;
    setFriendBusy(true);
    setFriendMsg(null);
    const res = await sendFriendRequest(friendInput.trim());
    setFriendBusy(false);
    if (res.ok) {
      setFriendInput('');
      if (res.status === 'accepted') {
        setFriendMsg({
          ok: true,
          text:
            lang === 'en'
              ? `You and ${res.username} are now friends!`
              : `${res.username} ile artık arkadaşsınız!`,
        });
      } else {
        if (res.friendId && username) {
          void sendFriendRequestPing(res.friendId, username);
        }
        setFriendMsg({
          ok: true,
          text:
            lang === 'en'
              ? `Friend request sent to ${res.username}!`
              : `${res.username} kişisine arkadaşlık isteği gönderildi!`,
        });
      }
      await refreshSocialLists();
    } else {
      setFriendMsg({
        ok: false,
        text:
          res.error === 'user_not_found'
            ? lang === 'en'
              ? 'User not found.'
              : 'Kullanıcı bulunamadı.'
            : res.error === 'cannot_add_self'
              ? lang === 'en'
                ? 'You cannot add yourself.'
                : 'Kendini ekleyemezsin.'
              : res.error === 'already_friends'
                ? lang === 'en'
                  ? 'You are already friends.'
                  : 'Bu oyuncu zaten arkadaş listende.'
                : res.error === 'already_sent'
                  ? lang === 'en'
                    ? 'Request already sent, waiting for approval.'
                    : 'İstek zaten gönderildi, onay bekleniyor.'
                  : res.needsSql
                    ? lang === 'en'
                      ? 'Friend requests require updating the database (v6 migration).'
                      : 'Arkadaşlık istekleri için veritabanı güncellemesi (v6 SQL) gerekli.'
                    : lang === 'en'
                      ? 'Could not send request.'
                      : 'İstek gönderilemedi.',
      });
    }
  };

  const handleRespondRequest = async (requesterId: string, accept: boolean) => {
    const res = await respondFriendRequest(requesterId, accept);
    if (res.ok) {
      if (accept && username) {
        void sendFriendRequestPing(requesterId, username);
      }
      setFriendMsg({
        ok: true,
        text: accept
          ? lang === 'en'
            ? `${res.username || 'Player'} added to both friends lists!`
            : `${res.username || 'Oyuncu'} ile artık karşılıklı arkadaşsınız!`
          : lang === 'en'
            ? 'Request declined.'
            : 'İstek reddedildi.',
      });
      await refreshSocialLists();
    }
  };

  const handleCancelRequest = async (targetId: string) => {
    const ok = await cancelFriendRequest(targetId);
    if (ok) {
      await refreshSocialLists();
    }
  };

  const togglePinFriend = (friendId: string) => {
    setOpenMenuFriendId(null);
    setPinnedFriendIds((prev) => {
      const next = prev.includes(friendId)
        ? prev.filter((id) => id !== friendId)
        : [friendId, ...prev];
      try {
        localStorage.setItem('reflexa_pinned_friends_v1', JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleRemoveFriend = async (friendId: string) => {
    if (!user?.id) return;
    setOpenMenuFriendId(null);
    setConfirmRemoveId(null);
    const ok = await removeFriend(friendId, user.id);
    if (ok) {
      setFriends((prev) => prev.filter((f) => f.friendId !== friendId));
      setPinnedFriendIds((prev) => {
        const next = prev.filter((id) => id !== friendId);
        try {
          localStorage.setItem('reflexa_pinned_friends_v1', JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
    }
  };

  const sortedFriends = [...friends].sort((a, b) => {
    const aPin = pinnedFriendIds.includes(a.friendId) ? 1 : 0;
    const bPin = pinnedFriendIds.includes(b.friendId) ? 1 : 0;
    if (aPin !== bPin) return bPin - aPin;
    const aOnline = onlineIds.has(a.friendId) ? 1 : 0;
    const bOnline = onlineIds.has(b.friendId) ? 1 : 0;
    if (aOnline !== bOnline) return bOnline - aOnline;
    return 0;
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[88dvh] w-full max-w-xl flex-col rounded-2xl bg-[#EAEDF1] dark:bg-[#111113] border border-zinc-400/50 dark:border-zinc-800 shadow-2xl overflow-hidden animate-modal-in"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-400/40 dark:border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 font-display font-bold ${activeFrame.ringClass}`}
            >
              {(username || t.guestBadge).slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="font-display text-base sm:text-lg font-bold truncate text-[#18181B] dark:text-zinc-50">
                  {isSignedIn ? username : t.guestBadge}
                </h2>
                <GlobalRankBadge rank={globalRank} size="sm" showUnranked={isSignedIn} />
                <span className="rounded-md bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                  {lang === 'en' ? activeTitle.en : activeTitle.tr}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#52525B] dark:text-zinc-400">
                <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold">
                  <Flame className="h-3 w-3" />
                  {t.streakDays(prog.streakDays)}
                </span>
                <span>·</span>
                <span>
                  {prog.unlockedAchievements.length}/{ACHIEVEMENTS.length} {t.achievementsTitle}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {isSignedIn ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openAccountModal();
                }}
                className="rounded-lg border border-zinc-400/50 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-[#18181B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                {t.accountTitle}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openAuthModal('signup');
                }}
                className="rounded-lg bg-[#18181B] dark:bg-zinc-100 px-2.5 py-1.5 text-xs font-semibold text-white dark:text-zinc-950"
              >
                {t.authSignInSignUp}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t.close}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-300/60 dark:hover:bg-zinc-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="grid grid-cols-4 gap-1 border-b border-zinc-400/40 dark:border-zinc-800 bg-[#D5D9E0]/60 dark:bg-[#0c0c0e] p-2">
          <button
            type="button"
            onClick={() => setTab('overview')}
            className={`min-h-[36px] rounded-lg px-1 text-[11px] sm:text-xs font-semibold transition-colors flex items-center justify-center gap-1 ${
              tab === 'overview'
                ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                : 'text-[#52525B] dark:text-zinc-400'
            }`}
          >
            <Trophy className="hidden sm:block h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{lang === 'en' ? 'Radar' : 'Karne'}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('quests')}
            className={`min-h-[36px] rounded-lg px-1 text-[11px] sm:text-xs font-semibold transition-colors flex items-center justify-center gap-1 ${
              tab === 'quests'
                ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                : 'text-[#52525B] dark:text-zinc-400'
            }`}
          >
            <Award className="hidden sm:block h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{t.questsTitle}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('friends')}
            className={`min-h-[36px] rounded-lg px-1 text-[11px] sm:text-xs font-semibold transition-colors flex items-center justify-center gap-1 ${
              tab === 'friends'
                ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                : 'text-[#52525B] dark:text-zinc-400'
            }`}
          >
            <Users className="hidden sm:block h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {lang === 'en' ? `Friends (${friends.length})` : `Arkadaş (${friends.length})`}
            </span>
            {incomingReqs.length > 0 && (
              <span className="h-2 w-2 rounded-full bg-rose-500 shrink-0" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            className={`min-h-[36px] rounded-lg px-1 text-[11px] sm:text-xs font-semibold transition-colors flex items-center justify-center gap-1 ${
              tab === 'settings'
                ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                : 'text-[#52525B] dark:text-zinc-400'
            }`}
          >
            <Sliders className="hidden sm:block h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{lang === 'en' ? 'Style' : 'Stil'}</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {tab === 'overview' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-4">
                <ReflexRadarSvg scores={radarScores} labels={t.categoryLabels} />
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      <span>{lang === 'en' ? 'Global Points (GP)' : 'Genel Puan (GP)'}</span>
                      <GlobalRankBadge rank={globalRank} size="xs" showUnranked={isSignedIn} />
                    </div>
                    <div className="font-mono-num text-3xl font-bold text-[#18181B] dark:text-zinc-50">
                      {formatNumber(displayGp, lang)}
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between gap-2 text-[11px] text-zinc-500 mb-1">
                      <span>
                        {globalRank
                          ? lang === 'en'
                            ? `Global #${globalRank}`
                            : `Genel #${globalRank}`
                          : lang === 'en'
                            ? 'Unranked'
                            : 'Sıralamasız'}
                      </span>
                      <span className="font-mono-num truncate">
                        {globalNextRival
                          ? `#${globalNextRival.rank} ${globalNextRival.nickname} · +${formatNumber(globalNextRival.gap, lang)} GP`
                          : globalRank === 1 && globalLeadOverNext
                            ? `👑 +${formatNumber(globalLeadOverNext.gap, lang)} GP`
                            : globalRank === 1
                              ? '👑 #1'
                              : '—'}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${chasePct}%`,
                          backgroundColor: rankStyle.barColor,
                        }}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-zinc-100 dark:bg-zinc-900 p-2">
                      <div className="text-[10px] text-zinc-500 uppercase">
                        {lang === 'en' ? 'Total Runs' : 'Toplam Tur'}
                      </div>
                      <div className="font-mono-num font-bold text-zinc-900 dark:text-zinc-100">
                        {formatNumber(prog.totalRuns, lang)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-zinc-100 dark:bg-zinc-900 p-2">
                      <div className="text-[10px] text-zinc-500 uppercase">
                        {lang === 'en' ? 'Marathon PB' : 'Maraton Rekoru'}
                      </div>
                      <div className="font-mono-num font-bold text-zinc-900 dark:text-zinc-100">
                        {prog.gauntletBest > 0 ? formatNumber(prog.gauntletBest, lang) : '—'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {globalBreakdown && (
                <GpBreakdownCard breakdown={globalBreakdown} lang={lang} />
              )}

              {(weeklyBadges.length > 0 || hourlyCrowns.rushCrowns > 0 || hourlyCrowns.kothCrowns > 0) && (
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
                  {weeklyBadges.map((b) => (
                    <span
                      key={b.weekLabel}
                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/45 bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-800 dark:text-amber-300"
                    >
                      <Crown className="h-3.5 w-3.5" />
                      <span>
                        {lang === 'en' ? `${b.weekLabel} Champion` : `${b.weekLabel} Şampiyonu`}
                      </span>
                    </span>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-500 px-1 gap-2">
                  <span className="truncate">
                    {lang === 'en' ? 'Records & AVG 10' : 'Rekorlar & Son 10 Ort.'}
                  </span>
                  <div className="flex items-center gap-3 shrink-0 whitespace-nowrap">
                    <span className="w-[74px] text-right">
                      {lang === 'en' ? 'AVG 10' : 'Son 10 Ort.'}
                    </span>
                    <span className="w-14 text-right">{lang === 'en' ? 'PB' : 'Rekor'}</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {GAMES.map((g) => {
                    const sc = scoresByGame[g.id] ?? 0;
                    const remoteAvg10 = metricsByGame.get(g.id)?.avg10;
                    const localRuns = prog.recentRuns
                      .filter((r) => r.gameId === g.id && r.score > 0)
                      .slice(0, 10);
                    const avg10 =
                      remoteAvg10 && remoteAvg10 > 0
                        ? remoteAvg10
                        : localRuns.length > 0
                          ? Math.round(localRuns.reduce((a, b) => a + b.score, 0) / localRuns.length)
                          : 0;
                    return (
                      <div
                        key={g.id}
                        className="flex items-center justify-between rounded-lg border border-zinc-400/35 dark:border-zinc-800 bg-white/75 dark:bg-zinc-900/50 px-3 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{ backgroundColor: g.accent }}
                          />
                          <span className="truncate text-xs font-medium text-[#18181B] dark:text-zinc-200">
                            {t.games[g.id].title}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 font-mono-num text-xs shrink-0">
                          <span className="w-[74px] text-right text-[#52525B] dark:text-zinc-400">
                            {avg10 > 0 ? formatNumber(avg10, lang) : '—'}
                          </span>
                          <span className="w-14 text-right font-bold text-[#18181B] dark:text-zinc-50">
                            {sc > 0 ? formatNumber(sc, lang) : '—'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {tab === 'quests' && (
            <>
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  {lang === 'en' ? 'Today’s Quests' : 'Günün Görevleri'}
                </h3>
                {quests.map((q) => {
                  const pct = Math.min(100, Math.round((q.current / q.target) * 100));
                  return (
                    <div
                      key={q.id}
                      className={`rounded-xl border p-3 ${
                        q.completed
                          ? 'border-emerald-400/50 bg-emerald-500/10'
                          : 'border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                        <span className="flex items-center gap-1.5 text-[#18181B] dark:text-zinc-100">
                          {q.completed && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                          {lang === 'en' ? q.en : q.tr}
                        </span>
                        <span className="font-mono-num text-[11px] text-zinc-500">
                          {formatNumber(q.current, lang)} / {formatNumber(q.target, lang)}
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${q.completed ? 'bg-emerald-500' : 'bg-amber-500'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  {t.achievementsTitle} ({prog.unlockedAchievements.length}/{ACHIEVEMENTS.length})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {ACHIEVEMENTS.map((ach) => {
                    const unlocked = prog.unlockedAchievements.includes(ach.id);
                    const text = getAchievementText(ach, lang);
                    return (
                      <div
                        key={ach.id}
                        className={`flex items-start gap-2.5 rounded-xl border p-3 transition-opacity ${
                          unlocked
                            ? 'border-amber-400/45 bg-amber-500/10'
                            : 'border-zinc-400/35 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/40 opacity-55'
                        }`}
                      >
                        <span className="text-lg leading-none">{ach.icon}</span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#18181B] dark:text-zinc-100">
                            {text.title}
                          </div>
                          <div className="text-[11px] text-[#52525B] dark:text-zinc-400">
                            {text.desc}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {tab === 'settings' && (
            <div className="space-y-4">
              {/* Sound Pack */}
              <div className="rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-[#18181B] dark:text-zinc-100 mb-2.5">
                  <Volume2 className="h-4 w-4 text-emerald-500" />
                  <span>{lang === 'en' ? 'Audio Synthesizer Pack' : 'Ses Paketi'}</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'synth', label: 'Neon Synth' },
                      { id: 'arcade', label: '8-Bit Arcade' },
                      { id: 'minimal', label: 'Minimal' },
                    ] as Array<{ id: SoundPack; label: string }>
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => updatePref({ soundPack: p.id })}
                      className={`min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
                        prefs.soundPack === p.id
                          ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                          : 'border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Cosmetic Canvas Accent */}
              <div className="rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-[#18181B] dark:text-zinc-100 mb-2.5">
                  <Palette className="h-4 w-4 text-amber-500" />
                  <span>{lang === 'en' ? 'Arena Glow Cosmetic' : 'Arena Işık Teması'}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'default', label: lang === 'en' ? 'Per-Game' : 'Oyuna Özel', dot: '#10b981' },
                      { id: 'cyber', label: 'Cyber Cyan', dot: '#06b6d4' },
                      { id: 'gold', label: 'Solar Gold', dot: '#f59e0b' },
                      { id: 'crimson', label: 'Crimson', dot: '#f43f5e' },
                    ] as Array<{ id: CosmeticTheme; label: string; dot: string }>
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => updatePref({ cosmeticTheme: c.id })}
                      className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                        prefs.cosmeticTheme === c.id
                          ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                          : 'border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.dot }} />
                      <span>{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Unlockable Profile Titles & Frames */}
              <div className="rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-4 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">
                  {lang === 'en' ? 'Player Title' : 'Oyuncu Ünvanı'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {COSMETIC_TITLES.map((ct) => {
                    const unlocked = isTitleUnlocked(ct, prog);
                    const active = cosmetics.titleId === ct.id;
                    return (
                      <button
                        key={ct.id}
                        type="button"
                        disabled={!unlocked}
                        onClick={() => {
                          const next = { ...cosmetics, titleId: ct.id };
                          setCosmetics(next);
                          void saveEquippedCosmetics(next, user?.id);
                        }}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                          active
                            ? 'border-indigo-500 bg-indigo-600 text-white'
                            : unlocked
                              ? 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200'
                              : 'border-zinc-200 dark:border-zinc-800 opacity-45 cursor-not-allowed text-zinc-400'
                        }`}
                      >
                        {!unlocked && <Lock className="h-3 w-3" />}
                        <span>{lang === 'en' ? ct.en : ct.tr}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="text-xs font-bold uppercase tracking-wider text-zinc-500 pt-2">
                  {lang === 'en' ? 'Avatar Frame' : 'Profil Çerçevesi'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {COSMETIC_FRAMES.map((cf) => {
                    const unlocked = isFrameUnlocked(cf, prog);
                    const active = cosmetics.frameId === cf.id;
                    return (
                      <button
                        key={cf.id}
                        type="button"
                        disabled={!unlocked}
                        onClick={() => {
                          const next = { ...cosmetics, frameId: cf.id };
                          setCosmetics(next);
                          void saveEquippedCosmetics(next, user?.id);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                          active
                            ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                            : unlocked
                              ? 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200'
                              : 'border-zinc-200 dark:border-zinc-800 opacity-45 cursor-not-allowed text-zinc-400'
                        }`}
                      >
                        {!unlocked && <Lock className="h-3 w-3" />}
                        <span>{lang === 'en' ? cf.en : cf.tr}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Haptics & Reduced Motion */}
              <div className="space-y-2 rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-4">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-[#18181B] dark:text-zinc-100">
                      {lang === 'en' ? 'Mobile Haptic Vibration' : 'Mobil Dokunsal Titreşim'}
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {lang === 'en'
                        ? 'Subtle vibration on hits, criticals, and game over.'
                        : 'İsabet, kritik ve oyun sonunda hafif titreşim.'}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.hapticsEnabled}
                    onChange={(e) => updatePref({ hapticsEnabled: e.target.checked })}
                    className="h-5 w-5 accent-emerald-600"
                  />
                </label>

                <div className="h-px bg-zinc-200 dark:bg-zinc-800 my-2" />

                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-[#18181B] dark:text-zinc-100 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                      <span>{lang === 'en' ? 'Reduced Motion' : 'Azaltılmış Hareket'}</span>
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {lang === 'en'
                        ? 'Disables screen shake, phase flashes, and background drift.'
                        : 'Ekran sarsıntısı, flaş ve arka plan kaymasını kapatır.'}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.reducedMotion}
                    onChange={(e) => updatePref({ reducedMotion: e.target.checked })}
                    className="h-5 w-5 accent-emerald-600"
                  />
                </label>

                <div className="h-px bg-zinc-200 dark:bg-zinc-800 my-2" />

                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-[#18181B] dark:text-zinc-100 flex items-center gap-1.5">
                      <Volume2 className="h-3.5 w-3.5 text-rose-500" />
                      <span>
                        {lang === 'en' ? 'Dynamic Tension Pulse' : 'Dinamik Nabız Sesi'}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {lang === 'en'
                        ? 'Subtle heartbeat pulse that builds intensity at Phase 3+.'
                        : 'Faz 3 ve üstünde tempoyu artıran hafif gerilim nabzı.'}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.pulseAudioEnabled}
                    onChange={(e) => updatePref({ pulseAudioEnabled: e.target.checked })}
                    className="h-5 w-5 accent-emerald-600"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === 'friends' && (
            <div className="space-y-3">
              {!isSignedIn ? (
                <div className="rounded-xl border border-dashed border-zinc-400/50 dark:border-zinc-800 p-6 text-center space-y-2">
                  <p className="text-xs text-zinc-500">
                    {lang === 'en'
                      ? 'Sign in to add friends and compare scores & ELO!'
                      : 'Arkadaş eklemek ve skor/ELO karşılaştırmak için giriş yap!'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      openAuthModal('signup');
                    }}
                    className="rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 px-4 py-2 text-xs font-bold"
                  >
                    {t.authSignInSignUp}
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={14}
                      value={friendInput}
                      onChange={(e) => setFriendInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleAddFriend();
                      }}
                      placeholder={lang === 'en' ? 'Friend nickname…' : 'Arkadaş kullanıcı adı…'}
                      className="min-h-[42px] flex-1 rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 text-xs"
                    />
                    <button
                      type="button"
                      disabled={friendBusy || friendInput.trim().length < 2}
                      onClick={() => void handleAddFriend()}
                      className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3.5 text-xs font-bold disabled:opacity-50"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>{lang === 'en' ? 'Send' : 'İstek At'}</span>
                    </button>
                  </div>

                  {reqsNeedsSql && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                      {lang === 'en'
                        ? 'Run the v6_friend_requests SQL migration in Supabase to enable mutual requests.'
                        : 'Karşılıklı arkadaşlık isteklerini açmak için Supabase SQL Editor’de v6 migration dosyasını çalıştır.'}
                    </div>
                  )}

                  {friendMsg && (
                    <div
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                        friendMsg.ok
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {friendMsg.text}
                    </div>
                  )}

                  {/* Incoming Requests */}
                  {incomingReqs.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 px-1">
                        {lang === 'en'
                          ? `Incoming Requests (${incomingReqs.length})`
                          : `Gelen İstekler (${incomingReqs.length})`}
                      </div>
                      {incomingReqs.map((req) => (
                        <div
                          key={req.userId}
                          className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/8 px-3.5 py-2"
                        >
                          <span className="truncate text-xs font-bold">{req.username}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleRespondRequest(req.userId, true)}
                              className="inline-flex h-7 items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-2.5 text-[11px] font-bold"
                            >
                              <CheckCircle2 className="h-3 w-3" />
                              <span>{lang === 'en' ? 'Accept' : 'Kabul Et'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRespondRequest(req.userId, false)}
                              aria-label={lang === 'en' ? 'Decline' : 'Reddet'}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-zinc-300 dark:border-zinc-700 text-zinc-500 hover:bg-rose-500/10 hover:text-rose-500"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Outgoing Pending Requests */}
                  {outgoingReqs.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 px-1">
                        {lang === 'en'
                          ? `Sent Requests (${outgoingReqs.length})`
                          : `Gönderilen İstekler (${outgoingReqs.length})`}
                      </div>
                      {outgoingReqs.map((req) => (
                        <div
                          key={req.userId}
                          className="flex items-center justify-between gap-2 rounded-xl border border-zinc-300/60 dark:border-zinc-800 bg-white/60 dark:bg-zinc-900/40 px-3.5 py-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="truncate text-xs font-semibold">{req.username}</span>
                            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 dark:text-amber-300 shrink-0">
                              {lang === 'en' ? 'Pending' : 'Bekliyor'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCancelRequest(req.userId)}
                            className="text-[11px] font-semibold text-zinc-500 hover:text-rose-500 px-2 py-1"
                          >
                            {lang === 'en' ? 'Cancel' : 'İptal'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {friends.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zinc-400/40 dark:border-zinc-800 py-8 text-center text-xs text-zinc-500">
                      {lang === 'en'
                        ? 'No friends added yet. Add a rival by their nickname!'
                        : 'Henüz arkadaş eklemedin. Kullanıcı adıyla rakip ekle!'}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {sortedFriends.map((f, idx) => {
                        const isPinned = pinnedFriendIds.includes(f.friendId);
                        const isOnline = onlineIds.has(f.friendId);
                        const canDuel = presenceSynced && isOnline;
                        const menuOpenFor = openMenuFriendId === f.friendId;
                        const confirming = confirmRemoveId === f.friendId;
                        return (
                          <div
                            key={f.friendId}
                            className={`rounded-xl border transition-colors ${
                              confirming
                                ? 'border-rose-500/45 bg-rose-500/6 dark:bg-rose-500/10'
                                : isPinned
                                  ? 'border-amber-500/40 bg-amber-500/[0.04] dark:bg-amber-500/[0.06]'
                                  : isOnline
                                    ? 'border-emerald-500/35 bg-white/90 dark:bg-zinc-900/70'
                                    : 'border-zinc-300/70 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/60'
                            } px-3.5 py-2.5`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono-num text-[11px] font-bold text-zinc-400">
                                    #{idx + 1}
                                  </span>
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${
                                      isOnline
                                        ? 'bg-emerald-500 shadow-[0_0_6px_rgba(16,185,129,0.8)]'
                                        : 'bg-zinc-400/70 dark:bg-zinc-600'
                                    }`}
                                    title={
                                      isOnline
                                        ? lang === 'en'
                                          ? 'Online'
                                          : 'Çevrimiçi'
                                        : lang === 'en'
                                          ? 'Offline'
                                          : 'Çevrimdışı'
                                    }
                                  />
                                  {isPinned && (
                                    <Pin className="h-3 w-3 text-amber-500 shrink-0 fill-amber-500/30" />
                                  )}
                                  <span className="truncate text-xs font-bold">{f.username}</span>
                                  <GlobalRankBadge
                                    rank={getCachedGlobalRank(f.friendId, f.username)}
                                    size="xs"
                                  />
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono-num text-[10px] text-zinc-500">
                                  <span
                                    className={`font-sans font-semibold ${
                                      isOnline
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-zinc-400 dark:text-zinc-500'
                                    }`}
                                  >
                                    {isOnline
                                      ? lang === 'en'
                                        ? 'Online'
                                        : 'Çevrimiçi'
                                      : lang === 'en'
                                        ? 'Offline'
                                        : 'Çevrimdışı'}
                                  </span>
                                  <span>·</span>
                                  <span>
                                    GP:{' '}
                                    <strong className="text-zinc-800 dark:text-zinc-200">
                                      {formatNumber(
                                        getCachedGlobalEntry(f.friendId, f.username)?.totalScore ?? f.totalRating,
                                        lang
                                      )}
                                    </strong>
                                  </span>
                                  <span>·</span>
                                  <span>ELO {f.eloSingle} / {f.eloMarathon} / {f.eloSprint}</span>
                                </div>
                              </div>
                              {!confirming && (
                                <div className="flex items-center gap-2 shrink-0">
                                  {onInviteFriend && (
                                    <button
                                      type="button"
                                      disabled={!canDuel}
                                      onClick={() => {
                                        if (!canDuel) return;
                                        onInviteFriend(f.friendId, f.username);
                                      }}
                                      title={
                                        canDuel
                                          ? lang === 'en'
                                            ? 'Send duel invite'
                                            : 'Düello daveti gönder'
                                          : lang === 'en'
                                            ? 'Player is currently offline'
                                            : 'Oyuncu şu an çevrimdışı'
                                      }
                                      className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[11px] font-bold transition-colors ${
                                        canDuel
                                          ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                          : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-400 dark:text-zinc-500 cursor-not-allowed'
                                      }`}
                                    >
                                      <Swords className="h-3.5 w-3.5" />
                                      <span>
                                        {canDuel
                                          ? lang === 'en'
                                            ? 'Duel'
                                            : 'Düello'
                                          : lang === 'en'
                                            ? 'Offline'
                                            : 'Çevrimdışı'}
                                      </span>
                                    </button>
                                  )}
                                  <span className="h-5 w-px bg-zinc-300/80 dark:bg-zinc-700/80" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmRemoveId(null);
                                      setOpenMenuFriendId(menuOpenFor ? null : f.friendId);
                                    }}
                                    aria-label={lang === 'en' ? 'Friend options' : 'Arkadaş seçenekleri'}
                                    className={`flex h-8 w-7 items-center justify-center rounded-lg transition-colors ${
                                      menuOpenFor
                                        ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100'
                                        : 'text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 hover:text-zinc-700 dark:hover:text-zinc-200'
                                    }`}
                                  >
                                    <MoreVertical className="h-4 w-4" />
                                  </button>
                                </div>
                              )}
                            </div>

                            {menuOpenFor && !confirming && (
                              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-zinc-200/80 dark:border-zinc-800 pt-2.5">
                                <button
                                  type="button"
                                  onClick={() => togglePinFriend(f.friendId)}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:border-amber-400 transition-colors"
                                >
                                  {isPinned ? (
                                    <>
                                      <PinOff className="h-3.5 w-3.5 text-amber-500" />
                                      <span>{lang === 'en' ? 'Unpin' : 'Sabitlemeyi Kaldır'}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Pin className="h-3.5 w-3.5 text-amber-500" />
                                      <span>{lang === 'en' ? 'Pin to Top' : 'Başa Sabitle'}</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuFriendId(null);
                                    setInspectedFriend({ userId: f.friendId, nickname: f.username });
                                  }}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:border-indigo-400 transition-colors"
                                >
                                  <User className="h-3.5 w-3.5 text-indigo-500" />
                                  <span>{lang === 'en' ? 'View Profile' : 'Profili Gör'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenuFriendId(null);
                                    setConfirmRemoveId(f.friendId);
                                  }}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/8 px-2.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 transition-colors ml-auto"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  <span>{lang === 'en' ? 'Remove Friend' : 'Arkadaştan Çıkar'}</span>
                                </button>
                              </div>
                            )}

                            {confirming && (
                              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-rose-500/25 pt-2.5">
                                <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                                  {lang === 'en'
                                    ? `Are you sure you want to remove ${f.username}?`
                                    : `${f.username} arkadaşlıktan çıkarılsın mı? Emin misin?`}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveId(null)}
                                    className="h-7 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                                  >
                                    {lang === 'en' ? 'Cancel' : 'Vazgeç'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleRemoveFriend(f.friendId)}
                                    className="inline-flex h-7 items-center gap-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white px-2.5 text-[11px] font-bold"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    <span>{lang === 'en' ? 'Yes, Remove' : 'Evet, Çıkar'}</span>
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
      <PlayerProfileModal
        target={inspectedFriend}
        onClose={() => setInspectedFriend(null)}
      />
    </div>
  );
}
