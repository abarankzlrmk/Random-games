import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { GAMES, getGameById } from './games/gamesRegistry';
import type { GameId, GameMode, PlayerProfile } from './types/arcade';
import {
  ensureSeededScores,
  getProfile,
  incrementGuestRunCount,
  saveProfile,
} from './utils/storage';
import { arcadeAudio } from './utils/audio';
import { installAutoAudioUnlock } from './utils/sound';
import { HubScreen } from './components/HubScreen';
import { GameShell } from './components/GameShell';
import { DailyBoardModal, type DailyBoardTab } from './components/DailyBoardModal';
import { AuthModal } from './components/AuthModal';
import { ChooseUsernameModal } from './components/ChooseUsernameModal';
import { AccountModal } from './components/AccountModal';
import { GuestSignupNudge } from './components/GuestSignupNudge';
import { useAuth } from './context/AuthContext';
import { useLanguage } from './context/LanguageContext';
import { Swords, TrendingUp, X } from 'lucide-react';
import {
  generateInviteRoomCode,
  isUserOnline,
  sendDuelInvite,
  sendDuelInviteCancel,
  sendDuelInviteResponse,
  subscribeToDuelInvites,
  subscribeToOnlineUsers,
  type DuelInvitePayload,
} from './services/invites';
import { fetchFriendRequests } from './services/friends';
import { getTodayDailyChallenge } from './utils/dailyChallenge';
import {
  navigateToRoute,
  parseCurrentRoute,
  type AppRoute,
} from './utils/router';

const GauntletShell = lazy(() =>
  import('./components/GauntletShell').then((m) => ({ default: m.GauntletShell }))
);
const PartyShell = lazy(() =>
  import('./components/PartyShell').then((m) => ({ default: m.PartyShell }))
);
const RankedArenaShell = lazy(() =>
  import('./components/RankedArenaShell').then((m) => ({ default: m.RankedArenaShell }))
);
const WeekendCupShell = lazy(() =>
  import('./components/WeekendCupShell').then((m) => ({ default: m.WeekendCupShell }))
);
const LiveArenaShell = lazy(() =>
  import('./components/LiveArenaShell').then((m) => ({ default: m.LiveArenaShell }))
);
const KingOfTheHillShell = lazy(() =>
  import('./components/KingOfTheHillShell').then((m) => ({ default: m.KingOfTheHillShell }))
);
const LeaderboardModal = lazy(() =>
  import('./components/LeaderboardModal').then((m) => ({ default: m.LeaderboardModal }))
);
const ProfileModal = lazy(() =>
  import('./components/ProfileModal').then((m) => ({ default: m.ProfileModal }))
);

function RouteLoadingFallback() {
  return (
    <div className="flex h-[100dvh] w-full items-center justify-center bg-[#D8DCE2] dark:bg-[#0D0F14]">
      <div className="h-7 w-7 animate-spin rounded-full border-2 border-zinc-400/40 border-t-zinc-900 dark:border-zinc-700 dark:border-t-zinc-100" />
    </div>
  );
}

export default function App() {
  const { user, username, openAuthModal, rankUpNotice, dismissRankUpNotice } = useAuth();
  const { lang } = useLanguage();
  const [profile, setProfile] = useState<PlayerProfile>(() => getProfile());
  const [route, setRoute] = useState<AppRoute>(() => parseCurrentRoute());
  const [leaderboardTarget, setLeaderboardTarget] = useState<GameId | 'overall' | null>(null);
  const [dailyBoardTab, setDailyBoardTab] = useState<DailyBoardTab | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileInitialTab, setProfileInitialTab] = useState<'overview' | 'quests' | 'friends' | 'settings'>('overview');
  const [rankedInitialTab, setRankedInitialTab] = useState<'modes' | 'ladder' | 'history'>('modes');
  const [partyInitialTab, setPartyInitialTab] = useState<'play' | 'history'>('play');
  const [partyInitialPreset, setPartyInitialPreset] = useState<'battle-royale' | undefined>(undefined);
  const [partyInitialIsHost, setPartyInitialIsHost] = useState(false);
  const [pendingFriendRequests, setPendingFriendRequests] = useState(0);
  const [incomingInvite, setIncomingInvite] = useState<DuelInvitePayload | null>(null);
  const [outgoingInvite, setOutgoingInvite] = useState<{
    id: string;
    targetUserId: string;
    targetName: string;
    roomCode: string;
  } | null>(null);
  const [inviteNotice, setInviteNotice] = useState<{
    text: string;
    tone: 'amber' | 'rose' | 'emerald';
  } | null>(null);
  const outgoingInviteRef = useRef(outgoingInvite);
  outgoingInviteRef.current = outgoingInvite;
  const langRef = useRef(lang);
  langRef.current = lang;
  const [afkNotice, setAfkNotice] = useState<string | null>(null);
  const [showNudge, setShowNudge] = useState(false);
  const [nudgeDismissed, setNudgeDismissed] = useState(false);

  const goTo = useCallback((next: AppRoute, replace = false) => {
    navigateToRoute(next, replace);
    setRoute(next);
  }, []);

  useEffect(() => {
    ensureSeededScores(GAMES);
    installAutoAudioUnlock();
  }, []);

  useEffect(() => {
    const onPop = () => {
      setRoute(parseCurrentRoute());
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onPop);
    };
  }, []);

  useEffect(() => {
    arcadeAudio.setMuted(profile.muted);
  }, [profile.muted]);

  useEffect(() => {
    if (user) {
      setShowNudge(false);
    }
  }, [user]);

  const refreshPendingFriends = useCallback(async () => {
    if (!user?.id) {
      setPendingFriendRequests(0);
      return;
    }
    const res = await fetchFriendRequests();
    setPendingFriendRequests(res.incoming.length);
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) {
      setIncomingInvite(null);
      setOutgoingInvite(null);
      setPendingFriendRequests(0);
      return;
    }
    void refreshPendingFriends();
    const pollId = window.setInterval(() => void refreshPendingFriends(), 25000);
    const unsub = subscribeToDuelInvites(
      user.id,
      (inv) => {
        setIncomingInvite(inv);
      },
      () => {
        void refreshPendingFriends();
        window.dispatchEvent(new Event('reflexa-friends-updated'));
      },
      {
        username,
        onInviteResponse: (res) => {
          const cur = outgoingInviteRef.current;
          if (!cur || cur.id !== res.inviteId) return;
          setOutgoingInvite(null);
          if (res.accepted) {
            setProfileModalOpen(false);
            setPartyInitialTab('play');
            setPartyInitialPreset(undefined);
            setPartyInitialIsHost(true);
            goTo({ view: 'party', roomCode: cur.roomCode });
          } else {
            setInviteNotice({
              tone: 'rose',
              text:
                langRef.current === 'en'
                  ? `${res.fromName} declined your duel invite.`
                  : `${res.fromName} düello davetini reddetti.`,
            });
          }
        },
        onInviteCancel: (inviteId) => {
          setIncomingInvite((cur) => (cur?.id === inviteId ? null : cur));
        },
      }
    );
    return () => {
      window.clearInterval(pollId);
      unsub();
    };
  }, [goTo, refreshPendingFriends, user?.id, username]);

  // Cancel outgoing invite if the target goes offline
  useEffect(() => {
    if (!outgoingInvite) return;
    return subscribeToOnlineUsers((ids, synced) => {
      if (synced && !ids.has(outgoingInvite.targetUserId)) {
        setInviteNotice({
          tone: 'amber',
          text:
            lang === 'en'
              ? `${outgoingInvite.targetName} went offline.`
              : `${outgoingInvite.targetName} çevrimdışı oldu.`,
        });
        setOutgoingInvite(null);
      }
    });
  }, [lang, outgoingInvite]);

  // Auto-dismiss invite notices after 4.5s
  useEffect(() => {
    if (!inviteNotice) return;
    const tid = window.setTimeout(() => setInviteNotice(null), 4500);
    return () => window.clearTimeout(tid);
  }, [inviteNotice]);

  // Auto-expire outgoing duel invite after 30s
  useEffect(() => {
    if (!outgoingInvite) return;
    const targetName = outgoingInvite.targetName;
    const targetUserId = outgoingInvite.targetUserId;
    const inviteId = outgoingInvite.id;
    const tid = window.setTimeout(() => {
      const cur = outgoingInviteRef.current;
      if (!cur || cur.id !== inviteId) return;
      if (user?.id) {
        void sendDuelInviteCancel({ targetUserId, inviteId, fromUserId: user.id });
      }
      setOutgoingInvite(null);
      setInviteNotice({
        tone: 'amber',
        text:
          langRef.current === 'en'
            ? `${targetName} did not respond to your duel invite.`
            : `${targetName} düello davetine yanıt vermedi.`,
      });
    }, 30_000);
    return () => window.clearTimeout(tid);
  }, [outgoingInvite, user?.id]);

  // Auto-dismiss AFK notice banner after 9s
  useEffect(() => {
    if (!afkNotice) return;
    const tid = window.setTimeout(() => setAfkNotice(null), 9000);
    return () => window.clearTimeout(tid);
  }, [afkNotice]);

  const handleAfkKick = useCallback(
    (msg: string) => {
      setAfkNotice(msg);
      setPartyInitialIsHost(false);
      goTo({ view: 'hub' });
    },
    [goTo]
  );

  // Auto-dismiss stale duel invite banner after 60s
  useEffect(() => {
    if (!incomingInvite) return;
    const tid = window.setTimeout(() => {
      setIncomingInvite((cur) => (cur?.id === incomingInvite.id ? null : cur));
    }, 60_000);
    return () => window.clearTimeout(tid);
  }, [incomingInvite]);

  const handleInviteFriend = useCallback(
    async (friendId: string, friendName: string) => {
      if (!user?.id || !username) return;
      if (!isUserOnline(friendId)) {
        setInviteNotice({
          tone: 'amber',
          text:
            lang === 'en'
              ? `${friendName} is offline — duel invite cannot be sent.`
              : `${friendName} şu an çevrimdışı — düello daveti gönderilemedi.`,
        });
        return;
      }
      const roomCode = generateInviteRoomCode();
      const inviteId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setOutgoingInvite({
        id: inviteId,
        targetUserId: friendId,
        targetName: friendName,
        roomCode,
      });
      setProfileModalOpen(false);
      const sent = await sendDuelInvite({
        inviteId,
        targetUserId: friendId,
        fromUserId: user.id,
        fromName: username,
        roomCode,
      });
      if (!sent) {
        setOutgoingInvite((cur) => (cur?.id === inviteId ? null : cur));
        setInviteNotice({
          tone: 'rose',
          text:
            lang === 'en'
              ? 'Could not deliver duel invite.'
              : 'Düello daveti iletilemedi.',
        });
      }
    },
    [lang, user?.id, username]
  );

  const handleToggleMute = () => {
    const nextMuted = !profile.muted;
    const updated = saveProfile({ ...profile, muted: nextMuted });
    setProfile(updated);
    arcadeAudio.setMuted(nextMuted);
    if (!nextMuted) {
      arcadeAudio.unlock();
      arcadeAudio.playTick();
    }
  };

  const handleGuestRunFinished = () => {
    if (user || nudgeDismissed) return;
    const count = incrementGuestRunCount();
    if (count === 2 || (count >= 3 && count % 3 === 0)) {
      setShowNudge(true);
    }
  };

  const handlePlayGame = (id: GameId, mode: GameMode = 'normal') => {
    arcadeAudio.unlock();
    goTo({ view: 'game', gameId: id, mode });
  };

  const activeGame = route.view === 'game' ? getGameById(route.gameId) : null;
  const nudgeVisible = showNudge && !user && route.view === 'hub';

  return (
    <>
      {route.view === 'game' && activeGame ? (
        <GameShell
          game={activeGame}
          initialMode={route.mode}
          challenge={route.challenge}
          muted={profile.muted}
          onBackToHub={() => goTo({ view: 'hub' })}
          onOpenLeaderboard={() => {
            if (route.mode === 'daily') {
              setDailyBoardTab('challenge');
            } else {
              setLeaderboardTarget(activeGame.id);
            }
          }}
          onToggleMute={handleToggleMute}
          onGuestRunFinished={handleGuestRunFinished}
        />
      ) : route.view === 'gauntlet' ? (
        <Suspense fallback={<RouteLoadingFallback />}>
          <GauntletShell
            muted={profile.muted}
            onToggleMute={handleToggleMute}
            onBackToHub={() => goTo({ view: 'hub' })}
            onOpenDailyBoard={() => setDailyBoardTab('gauntlet')}
          />
        </Suspense>
      ) : route.view === 'party' ? (
        <Suspense fallback={<RouteLoadingFallback />}>
          <PartyShell
            key={
              route.roomCode
                ? `${route.roomCode}-${partyInitialIsHost ? 'h' : 'g'}`
                : 'party-entry'
            }
            initialRoomCode={route.roomCode}
            initialIsHost={partyInitialIsHost}
            initialTab={partyInitialTab}
            initialPreset={partyInitialPreset}
            muted={profile.muted}
            onToggleMute={handleToggleMute}
            onBackToHub={() => {
              setPartyInitialIsHost(false);
              goTo({ view: 'hub' });
            }}
            onAfkKick={handleAfkKick}
          />
        </Suspense>
      ) : route.view === 'ranked' ? (
        <Suspense fallback={<RouteLoadingFallback />}>
          <RankedArenaShell
            initialTab={rankedInitialTab}
            muted={profile.muted}
            onToggleMute={handleToggleMute}
            onBackToHub={() => goTo({ view: 'hub' })}
            onAfkKick={handleAfkKick}
          />
        </Suspense>
      ) : route.view === 'cup' ? (
        <Suspense fallback={<RouteLoadingFallback />}>
          <WeekendCupShell
            muted={profile.muted}
            onToggleMute={handleToggleMute}
            onBackToHub={() => goTo({ view: 'hub' })}
          />
        </Suspense>
      ) : route.view === 'live' ? (
        <Suspense fallback={<RouteLoadingFallback />}>
          <LiveArenaShell
            muted={profile.muted}
            onToggleMute={handleToggleMute}
            onBackToHub={() => goTo({ view: 'hub' })}
          />
        </Suspense>
      ) : route.view === 'koth' ? (
        <Suspense fallback={<RouteLoadingFallback />}>
          <KingOfTheHillShell
            muted={profile.muted}
            onToggleMute={handleToggleMute}
            onBackToHub={() => goTo({ view: 'hub' })}
          />
        </Suspense>
      ) : (
        <HubScreen
          games={GAMES}
          muted={profile.muted}
          nudgeVisible={nudgeVisible}
          pendingFriendRequests={pendingFriendRequests}
          onPlayGame={handlePlayGame}
          onOpenLeaderboard={(id) => setLeaderboardTarget(id)}
          onOpenDailyBoard={(tab) => setDailyBoardTab(tab)}
          onOpenProfile={(tab = 'overview') => {
            setProfileInitialTab(tab);
            setProfileModalOpen(true);
          }}
          onOpenGauntlet={() => {
            arcadeAudio.unlock();
            goTo({ view: 'gauntlet' });
          }}
          onOpenParty={(tab = 'play', preset) => {
            arcadeAudio.unlock();
            setPartyInitialIsHost(false);
            setPartyInitialTab(tab);
            setPartyInitialPreset(preset);
            goTo({ view: 'party' });
          }}
          onOpenRanked={(tab = 'modes') => {
            arcadeAudio.unlock();
            setRankedInitialTab(tab);
            goTo({ view: 'ranked' });
          }}
          onOpenCup={() => {
            arcadeAudio.unlock();
            goTo({ view: 'cup' });
          }}
          onOpenLive={() => {
            arcadeAudio.unlock();
            goTo({ view: 'live' });
          }}
          onOpenKoth={() => {
            arcadeAudio.unlock();
            goTo({ view: 'koth' });
          }}
          onToggleMute={handleToggleMute}
        />
      )}

      {leaderboardTarget && (
        <Suspense fallback={null}>
          <LeaderboardModal
            games={GAMES}
            initialGameId={leaderboardTarget}
            onClose={() => setLeaderboardTarget(null)}
            onPlayGame={(id) => handlePlayGame(id, 'normal')}
            onOpenRanked={() => {
              arcadeAudio.unlock();
              setRankedInitialTab('modes');
              goTo({ view: 'ranked' });
            }}
          />
        </Suspense>
      )}

      {dailyBoardTab && (
        <DailyBoardModal
          initialTab={dailyBoardTab}
          onClose={() => setDailyBoardTab(null)}
          onPlayDailyChallenge={() => handlePlayGame(getTodayDailyChallenge().game.id, 'daily')}
          onPlayDailyGauntlet={() => {
            arcadeAudio.unlock();
            goTo({ view: 'gauntlet' });
          }}
        />
      )}

      {profileModalOpen && (
        <Suspense fallback={null}>
          <ProfileModal
            open={profileModalOpen}
            initialTab={profileInitialTab}
            onClose={() => {
              setProfileModalOpen(false);
              void refreshPendingFriends();
            }}
            onPendingCountChange={setPendingFriendRequests}
            onInviteFriend={(friendId, friendName) => void handleInviteFriend(friendId, friendName)}
          />
        </Suspense>
      )}
      {rankUpNotice && !incomingInvite && !afkNotice && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[89] w-[calc(100%-1.5rem)] max-w-md rounded-2xl border border-amber-400/60 bg-white/95 dark:bg-[#14161c]/95 backdrop-blur-md shadow-2xl px-4 py-3 flex items-center justify-between gap-3 animate-modal-in">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-300">
              <TrendingUp className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-amber-700 dark:text-amber-300">
                {lang === 'en' ? 'GLOBAL RANK UP!' : 'GENEL SIRALAMA YÜKSELDİ!'}
              </div>
              <div className="font-mono-num text-xs font-bold text-zinc-900 dark:text-zinc-50 truncate">
                {rankUpNotice.fromRank ? `#${rankUpNotice.fromRank} → ` : ''}
                <span className="text-emerald-600 dark:text-emerald-400">#{rankUpNotice.toRank}</span>
                {rankUpNotice.gpDelta > 0 && (
                  <span className="ml-1.5 text-[11px] text-amber-600 dark:text-amber-300">
                    (+{rankUpNotice.gpDelta.toLocaleString(lang === 'en' ? 'en-US' : 'tr-TR')} GP)
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissRankUpNotice}
            aria-label={lang === 'en' ? 'Dismiss' : 'Kapat'}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {afkNotice && !incomingInvite && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[88] w-[calc(100%-1.5rem)] max-w-md rounded-2xl border border-rose-500/45 bg-white/95 dark:bg-[#14161c]/95 backdrop-blur-md shadow-2xl px-4 py-3 flex items-center justify-between gap-3 animate-modal-in">
          <div className="text-xs font-semibold text-rose-700 dark:text-rose-300 leading-snug">
            {afkNotice}
          </div>
          <button
            type="button"
            onClick={() => setAfkNotice(null)}
            aria-label={lang === 'en' ? 'Dismiss' : 'Kapat'}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {outgoingInvite && !incomingInvite && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[90] w-[calc(100%-1.5rem)] max-w-md rounded-2xl border border-indigo-500/45 bg-white/95 dark:bg-[#14161c]/95 backdrop-blur-md shadow-2xl px-4 py-3 flex items-center justify-between gap-3 animate-modal-in">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
              <Swords className="h-4 w-4 animate-pulse" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-zinc-900 dark:text-zinc-50">
                {lang === 'en'
                  ? `Waiting for ${outgoingInvite.targetName}…`
                  : `${outgoingInvite.targetName} yanıtı bekleniyor…`}
              </div>
              <div className="text-[10px] font-semibold text-zinc-500">
                {lang === 'en'
                  ? 'You will enter the room once accepted'
                  : 'Kabul ettiğinde odaya otomatik gireceksiniz'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              const cur = outgoingInvite;
              setOutgoingInvite(null);
              if (user?.id && cur) {
                void sendDuelInviteCancel({
                  targetUserId: cur.targetUserId,
                  inviteId: cur.id,
                  fromUserId: user.id,
                });
              }
            }}
            className="shrink-0 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 px-3 py-1.5 text-xs font-bold text-zinc-700 dark:text-zinc-200 transition-colors"
          >
            {lang === 'en' ? 'Cancel' : 'İptal'}
          </button>
        </div>
      )}
      {inviteNotice && !incomingInvite && !outgoingInvite && (
        <div
          className={`fixed top-3 left-1/2 -translate-x-1/2 z-[89] w-[calc(100%-1.5rem)] max-w-md rounded-2xl border bg-white/95 dark:bg-[#14161c]/95 backdrop-blur-md shadow-2xl px-4 py-3 flex items-center justify-between gap-3 animate-modal-in ${
            inviteNotice.tone === 'rose'
              ? 'border-rose-500/45'
              : inviteNotice.tone === 'emerald'
                ? 'border-emerald-500/45'
                : 'border-amber-500/45'
          }`}
        >
          <div
            className={`text-xs font-semibold leading-snug ${
              inviteNotice.tone === 'rose'
                ? 'text-rose-700 dark:text-rose-300'
                : inviteNotice.tone === 'emerald'
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-amber-800 dark:text-amber-300'
            }`}
          >
            {inviteNotice.text}
          </div>
          <button
            type="button"
            onClick={() => setInviteNotice(null)}
            aria-label={lang === 'en' ? 'Dismiss' : 'Kapat'}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {incomingInvite && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[90] w-[calc(100%-1.5rem)] max-w-md rounded-2xl border border-emerald-500/40 bg-white/95 dark:bg-[#14161c]/95 backdrop-blur-md shadow-2xl px-4 py-3 flex items-center justify-between gap-3 animate-modal-in">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
              <Swords className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-bold text-zinc-900 dark:text-zinc-50">
                {lang === 'en'
                  ? `${incomingInvite.fromName} invites you to a duel!`
                  : `${incomingInvite.fromName} seni düelloya çağırıyor!`}
              </div>
              <div className="font-mono-num text-[10px] font-semibold text-zinc-500">
                {lang === 'en' ? `Room: ${incomingInvite.roomCode}` : `Oda: ${incomingInvite.roomCode}`}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={async () => {
                const inv = incomingInvite;
                setIncomingInvite(null);
                setProfileModalOpen(false);
                if (user?.id && username && inv.fromUserId) {
                  // Wait briefly for the accept response to deliver so the inviter enters the room as Host right away
                  await Promise.race([
                    sendDuelInviteResponse({
                      targetUserId: inv.fromUserId,
                      inviteId: inv.id,
                      fromUserId: user.id,
                      fromName: username,
                      roomCode: inv.roomCode,
                      accepted: true,
                    }),
                    new Promise((r) => window.setTimeout(r, 350)),
                  ]);
                }
                setPartyInitialIsHost(false);
                setPartyInitialTab('play');
                setPartyInitialPreset(undefined);
                goTo({ view: 'party', roomCode: inv.roomCode });
              }}
              className="rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 text-xs font-bold transition-colors"
            >
              {lang === 'en' ? 'Join' : 'Katıl'}
            </button>
            <button
              type="button"
              onClick={() => {
                const inv = incomingInvite;
                setIncomingInvite(null);
                if (user?.id && username && inv.fromUserId) {
                  void sendDuelInviteResponse({
                    targetUserId: inv.fromUserId,
                    inviteId: inv.id,
                    fromUserId: user.id,
                    fromName: username,
                    roomCode: inv.roomCode,
                    accepted: false,
                  });
                }
              }}
              aria-label={lang === 'en' ? 'Decline' : 'Reddet'}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
      <AuthModal />
      <ChooseUsernameModal />
      <AccountModal />
      <GuestSignupNudge
        open={nudgeVisible}
        onSignUp={() => {
          setShowNudge(false);
          openAuthModal('signup');
        }}
        onDismiss={() => {
          setShowNudge(false);
          setNudgeDismissed(true);
        }}
      />
    </>
  );
}
