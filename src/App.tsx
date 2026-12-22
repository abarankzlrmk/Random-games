import { useEffect, useState } from 'react';
import { GAMES, getGameById } from './games/gamesRegistry';
import type { GameId, PlayerProfile } from './types/arcade';
import {
  ensureSeededScores,
  getProfile,
  incrementGuestRunCount,
  saveProfile,
} from './utils/storage';
import { arcadeAudio } from './utils/audio';
import { HubScreen } from './components/HubScreen';
import { GameShell } from './components/GameShell';
import { LeaderboardModal } from './components/LeaderboardModal';
import { AuthModal } from './components/AuthModal';
import { ChooseUsernameModal } from './components/ChooseUsernameModal';
import { AccountModal } from './components/AccountModal';
import { GuestSignupNudge } from './components/GuestSignupNudge';
import { useAuth } from './context/AuthContext';

export default function App() {
  const { user, openAuthModal } = useAuth();
  const [profile, setProfile] = useState<PlayerProfile>(() => getProfile());
  const [activeGameId, setActiveGameId] = useState<GameId | null>(null);
  const [leaderboardTarget, setLeaderboardTarget] = useState<GameId | 'overall' | null>(null);
  const [showNudge, setShowNudge] = useState(false);
  const [nudgeDismissed, setNudgeDismissed] = useState(false);

  useEffect(() => {
    ensureSeededScores(GAMES);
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

  const activeGame = activeGameId ? getGameById(activeGameId) : null;

  return (
    <>
      {activeGame ? (
        <GameShell
          game={activeGame}
          muted={profile.muted}
          onBackToHub={() => setActiveGameId(null)}
          onOpenLeaderboard={() => setLeaderboardTarget(activeGame.id)}
          onToggleMute={handleToggleMute}
          onGuestRunFinished={handleGuestRunFinished}
        />
      ) : (
        <HubScreen
          games={GAMES}
          muted={profile.muted}
          onPlayGame={(id) => {
            arcadeAudio.unlock();
            setActiveGameId(id);
          }}
          onOpenLeaderboard={(id) => setLeaderboardTarget(id)}
          onToggleMute={handleToggleMute}
        />
      )}

      {leaderboardTarget && (
        <LeaderboardModal
          games={GAMES}
          initialGameId={leaderboardTarget}
          onClose={() => setLeaderboardTarget(null)}
          onPlayGame={(id) => {
            arcadeAudio.unlock();
            setActiveGameId(id);
          }}
        />
      )}

      <AuthModal />
      <ChooseUsernameModal />
      <AccountModal />
      <GuestSignupNudge
        open={showNudge && !user && !activeGameId}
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
