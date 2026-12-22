import { useEffect, useState } from 'react';
import { GAMES, getGameById } from './games/gamesRegistry';
import type { GameId, PlayerProfile } from './types/arcade';
import { ensureSeededScores, getProfile, saveProfile } from './utils/storage';
import { arcadeAudio } from './utils/audio';
import { HubScreen } from './components/HubScreen';
import { GameShell } from './components/GameShell';
import { NicknameModal } from './components/NicknameModal';
import { LeaderboardModal } from './components/LeaderboardModal';
import { useLanguage } from './context/LanguageContext';

export default function App() {
  const { t } = useLanguage();
  const [profile, setProfile] = useState<PlayerProfile>(() => getProfile());
  const [activeGameId, setActiveGameId] = useState<GameId | null>(null);
  const [showNicknameModal, setShowNicknameModal] = useState(() => !getProfile().nickname);
  const [leaderboardGameId, setLeaderboardGameId] = useState<GameId | null>(null);

  useEffect(() => {
    ensureSeededScores(GAMES);
  }, []);

  useEffect(() => {
    arcadeAudio.setMuted(profile.muted);
  }, [profile.muted]);

  const handleSaveNickname = (nickname: string) => {
    const updated = saveProfile({ ...profile, nickname });
    setProfile(updated);
    setShowNicknameModal(false);
    arcadeAudio.unlock();
  };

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

  const activeGame = activeGameId ? getGameById(activeGameId) : null;

  return (
    <>
      {activeGame ? (
        <GameShell
          game={activeGame}
          nickname={profile.nickname || t.defaultPlayer}
          muted={profile.muted}
          onBackToHub={() => setActiveGameId(null)}
          onOpenLeaderboard={() => setLeaderboardGameId(activeGame.id)}
          onToggleMute={handleToggleMute}
        />
      ) : (
        <HubScreen
          games={GAMES}
          nickname={profile.nickname || t.defaultPlayer}
          muted={profile.muted}
          onPlayGame={(id) => {
            arcadeAudio.unlock();
            setActiveGameId(id);
          }}
          onOpenLeaderboard={(id) => setLeaderboardGameId(id)}
          onEditNickname={() => setShowNicknameModal(true)}
          onToggleMute={handleToggleMute}
        />
      )}

      {showNicknameModal && (
        <NicknameModal
          initialNickname={profile.nickname}
          canClose={Boolean(profile.nickname)}
          onSave={handleSaveNickname}
          onClose={() => setShowNicknameModal(false)}
        />
      )}

      {leaderboardGameId && (
        <LeaderboardModal
          games={GAMES}
          initialGameId={leaderboardGameId}
          nickname={profile.nickname || t.defaultPlayer}
          onClose={() => setLeaderboardGameId(null)}
          onPlayGame={(id) => {
            arcadeAudio.unlock();
            setActiveGameId(id);
          }}
        />
      )}
    </>
  );
}
