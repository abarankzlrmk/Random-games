import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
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
  const { user, openAuthModal } = useAuth();
  const [profile, setProfile] = useState<PlayerProfile>(() => getProfile());
  const [route, setRoute] = useState<AppRoute>(() => parseCurrentRoute());
  const [leaderboardTarget, setLeaderboardTarget] = useState<GameId | 'overall' | null>(null);
  const [dailyBoardTab, setDailyBoardTab] = useState<DailyBoardTab | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [rankedInitialTab, setRankedInitialTab] = useState<'modes' | 'ladder' | 'history'>('modes');
  const [partyInitialTab, setPartyInitialTab] = useState<'play' | 'history'>('play');
  const [partyInitialPreset, setPartyInitialPreset] = useState<'battle-royale' | undefined>(undefined);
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
            initialRoomCode={route.roomCode}
            initialTab={partyInitialTab}
            initialPreset={partyInitialPreset}
            muted={profile.muted}
            onToggleMute={handleToggleMute}
            onBackToHub={() => goTo({ view: 'hub' })}
          />
        </Suspense>
      ) : route.view === 'ranked' ? (
        <Suspense fallback={<RouteLoadingFallback />}>
          <RankedArenaShell
            initialTab={rankedInitialTab}
            muted={profile.muted}
            onToggleMute={handleToggleMute}
            onBackToHub={() => goTo({ view: 'hub' })}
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
          onPlayGame={handlePlayGame}
          onOpenLeaderboard={(id) => setLeaderboardTarget(id)}
          onOpenDailyBoard={(tab) => setDailyBoardTab(tab)}
          onOpenProfile={() => setProfileModalOpen(true)}
          onOpenGauntlet={() => {
            arcadeAudio.unlock();
            goTo({ view: 'gauntlet' });
          }}
          onOpenParty={(tab = 'play', preset) => {
            arcadeAudio.unlock();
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
          <ProfileModal open={profileModalOpen} onClose={() => setProfileModalOpen(false)} />
        </Suspense>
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
