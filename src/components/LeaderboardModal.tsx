import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, Loader2, Medal, RefreshCw, Trophy, Wifi, WifiOff, X } from 'lucide-react';
import type { GameDefinition, GameId, ScoreEntry } from '../types/arcade';
import { formatRelativeTime, getLeaderboard, getPersonalBest } from '../utils/storage';
import { fetchLeaderboard, type LeaderboardSource } from '../services/leaderboard';

interface LeaderboardModalProps {
  games: GameDefinition[];
  initialGameId: GameId;
  nickname: string;
  onClose: () => void;
  onPlayGame?: (gameId: GameId) => void;
}

export function LeaderboardModal({
  games,
  initialGameId,
  nickname,
  onClose,
  onPlayGame,
}: LeaderboardModalProps) {
  const [selectedId, setSelectedId] = useState<GameId>(initialGameId);
  const [entries, setEntries] = useState<ScoreEntry[]>(() => getLeaderboard(initialGameId));
  const [source, setSource] = useState<LeaderboardSource>('local');
  const [loading, setLoading] = useState(true);
  const [refreshTick, setRefreshTick] = useState(0);

  const selectedGame = games.find((g) => g.id === selectedId) ?? games[0];

  const loadBoard = useCallback(async (gameId: GameId, cancelledRef?: { cancelled: boolean }) => {
    setLoading(true);
    const result = await fetchLeaderboard(gameId, 15);
    if (cancelledRef?.cancelled) return;
    setEntries(result.entries);
    setSource(result.source);
    setLoading(false);
  }, []);

  useEffect(() => {
    const ref = { cancelled: false };
    // Immediately display local entries to prevent flash while online request runs
    setEntries(getLeaderboard(selectedId));
    loadBoard(selectedId, ref);
    return () => {
      ref.cancelled = true;
    };
  }, [selectedId, refreshTick, loadBoard]);

  const localPB = useMemo(() => getPersonalBest(selectedId, nickname), [selectedId, nickname]);

  const onlinePlayerBest = useMemo(() => {
    const clean = nickname.trim().toLowerCase();
    if (!clean) return 0;
    let best = 0;
    for (const e of entries) {
      if (!e.isSeeded && e.nickname.trim().toLowerCase() === clean && e.score > best) {
        best = e.score;
      }
    }
    return best;
  }, [entries, nickname]);

  const personalBest = Math.max(localPB, onlinePlayerBest);

  const playerRank = useMemo(() => {
    const clean = nickname.trim().toLowerCase();
    if (!clean) return -1;
    return entries.findIndex((e) => !e.isSeeded && e.nickname.trim().toLowerCase() === clean);
  }, [entries, nickname]);

  const isOnline = source === 'online';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl bg-[#131722] border border-white/10 shadow-2xl overflow-hidden animate-modal-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 sm:px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: `${selectedGame.accent}1f`,
                borderColor: `${selectedGame.accent}55`,
                color: selectedGame.accent,
              }}
            >
              <Trophy className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-white">Skor Tablosu</h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                    isOnline
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                      : 'bg-slate-500/15 border-slate-400/25 text-slate-300'
                  }`}
                >
                  {isOnline ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                  <span>{isOnline ? 'Canlı Sıralama' : 'Çevrimdışı / Yerel'}</span>
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate">
                {selectedGame.title} • {isOnline ? 'Küresel En İyi 15' : 'Yerel En İyi 10'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              disabled={loading}
              className="flex items-center gap-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:text-white transition disabled:opacity-50"
              title="Sıralamayı yenile"
              aria-label="Yenile"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Yenile</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition"
              aria-label="Kapat"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Game tabs */}
        <div className="flex gap-1.5 overflow-x-auto border-b border-white/10 bg-[#0b0d12]/60 px-4 py-2.5">
          {games.map((game) => {
            const active = game.id === selectedId;
            return (
              <button
                key={game.id}
                type="button"
                onClick={() => setSelectedId(game.id)}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition border ${
                  active
                    ? 'text-white border-white/25 bg-[#1a2030]'
                    : 'text-slate-400 border-transparent hover:text-slate-200 hover:bg-white/5'
                }`}
                style={
                  active
                    ? { borderColor: `${game.accent}70`, color: game.accentSecondary }
                    : undefined
                }
              >
                {game.title}
              </button>
            );
          })}
        </div>

        {/* Player summary strip */}
        <div className="flex items-center justify-between gap-3 bg-[#0e121b] border-b border-white/5 px-5 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <Award className="w-4 h-4 text-amber-400" />
            <span>
              En İyi Skorun:{' '}
              <strong className="font-mono-num text-white">
                {personalBest.toLocaleString('tr-TR')}
              </strong>
            </span>
          </div>
          <div className="text-slate-400">
            {playerRank >= 0 ? (
              <span className="font-semibold text-emerald-400">Sıralaman: #{playerRank + 1}</span>
            ) : (
              <span>{isOnline ? 'İlk 15’e girmeye çalış' : 'Henüz İlk 10’da değilsin'}</span>
            )}
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-1.5">
          {loading && entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-slate-400 gap-2">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              <span className="text-xs font-medium">Sıralama yükleniyor…</span>
            </div>
          ) : entries.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-center gap-2">
              <Trophy className="w-8 h-8 text-slate-600" />
              <p className="text-sm font-semibold text-slate-300">
                Henüz küresel skor yok
              </p>
              <p className="text-xs text-slate-500">
                İlk rekoru sen kır ve zirveye otur!
              </p>
            </div>
          ) : (
            <>
              {loading && (
                <div className="flex items-center justify-center gap-1.5 pb-1 text-[11px] text-slate-400">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Güncelleniyor…</span>
                </div>
              )}
              {entries.map((entry, idx) => {
                const rank = idx + 1;
                const isPlayer =
                  !entry.isSeeded &&
                  nickname.trim().length > 0 &&
                  entry.nickname.trim().toLowerCase() === nickname.trim().toLowerCase();

                const rankStyle =
                  rank === 1
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-300'
                    : rank === 2
                      ? 'bg-slate-300/10 border-slate-300/30 text-slate-200'
                      : rank === 3
                        ? 'bg-orange-500/15 border-orange-400/35 text-orange-300'
                        : 'bg-white/5 border-white/10 text-slate-400';

                return (
                  <div
                    key={entry.id}
                    className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 border transition ${
                      isPlayer
                        ? 'bg-emerald-500/12 border-emerald-400/45 shadow-[inset_0_0_20px_rgba(16,185,129,0.08)]'
                        : 'bg-[#0e121b]/80 border-white/5'
                    }`}
                  >
                    <div
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-mono-num text-xs font-bold ${rankStyle}`}
                    >
                      {rank <= 3 ? <Medal className="w-3.5 h-3.5" /> : rank}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`truncate text-sm font-semibold ${
                            isPlayer ? 'text-emerald-300' : 'text-slate-100'
                          }`}
                        >
                          {entry.nickname}
                        </span>
                        {isPlayer && (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                            Sen
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Maks Kombo:{' '}
                        <span className="font-mono-num text-slate-400">{entry.maxCombo}</span> •{' '}
                        {formatRelativeTime(entry.timestamp)}
                      </div>
                    </div>

                    <div className="font-mono-num text-base font-extrabold text-white">
                      {entry.score.toLocaleString('tr-TR')}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>

        {/* Footer CTA */}
        {onPlayGame && (
          <div className="border-t border-white/10 bg-[#0b0d12]/70 px-5 py-3 flex justify-end">
            <button
              type="button"
              onClick={() => {
                onClose();
                onPlayGame(selectedGame.id);
              }}
              className="rounded-xl px-5 py-2 text-sm font-display font-bold text-[#0b0d12] transition hover:brightness-110 active:scale-[0.98]"
              style={{ backgroundColor: selectedGame.accent }}
            >
              {selectedGame.title} Oyna
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
