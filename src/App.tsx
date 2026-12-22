import { useCallback, useEffect, useState } from 'react';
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
import { GauntletShell } from './components/GauntletShell';
import { PartyShell } from './components/PartyShell';
import { RankedArenaShell } from './components/RankedArenaShell';
import { LeaderboardModal } from './components/LeaderboardModal';
import { DailyBoardModal, type DailyBoardTab } from './components/DailyBoardModal';
import { AuthModal } from './components/AuthModal';
import { ChooseUsernameModal } from './components/ChooseUsernameModal';
import { AccountModal } from './components/AccountModal';
import { ProfileModal } from './components/ProfileModal';
import { GuestSignupNudge } from './components/GuestSignupNudge';
import { useAuth } from './context/AuthContext';
import { getTodayDailyChallenge } from './utils/dailyChallenge';
import {
  navigateToRoute,
  parseCurrentRoute,
  type AppRoute,
} from './utils/router';

export default function App() {
  const { user, openAuthModal } = useAuth();
  const [profile, setProfile] = useState<PlayerProfile>(() => getProfile());
  const [route, setRoute] = useState<AppRoute>(() => parseCurrentRoute());
  const [leaderboardTarget, setLeaderboardTarget] = useState<GameId | 'overall' | null>(null);
  const [dailyBoardTab, setDailyBoardTab] = useState<DailyBoardTab | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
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
        <GauntletShell
          muted={profile.muted}
          onToggleMute={handleToggleMute}
          onBackToHub={() => goTo({ view: 'hub' })}
          onOpenDailyBoard={() => setDailyBoardTab('gauntlet')}
        />
      ) : route.view === 'party' ? (
        <PartyShell
          initialRoomCode={route.roomCode}
          muted={profile.muted}
          onToggleMute={handleToggleMute}
          onBackToHub={() => goTo({ view: 'hub' })}
        />
      ) : route.view === 'ranked' ? (
        <RankedArenaShell
          muted={profile.muted}
          onToggleMute={handleToggleMute}
          onBackToHub={() => goTo({ view: 'hub' })}
        />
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
          onOpenParty={() => {
            arcadeAudio.unlock();
            goTo({ view: 'party' });
          }}
          onOpenRanked={() => {
            arcadeAudio.unlock();
            goTo({ view: 'ranked' });
          }}
          onToggleMute={handleToggleMute}
        />
      )}

      {leaderboardTarget && (
        <LeaderboardModal
          games={GAMES}
          initialGameId={leaderboardTarget}
          onClose={() => setLeaderboardTarget(null)}
          onPlayGame={(id) => handlePlayGame(id, 'normal')}
          onOpenRanked={() => {
            arcadeAudio.unlock();
            goTo({ view: 'ranked' });
          }}
        />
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

      <ProfileModal open={profileModalOpen} onClose={() => setProfileModalOpen(false)} />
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
