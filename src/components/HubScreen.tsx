import { useEffect, useState } from 'react';
import {
  Crown,
  Edit3,
  Flame,
  Play,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { GameDefinition, GameId, ScoreEntry } from '../types/arcade';
import { getPersonalBest, getTopScore, getTotalArcadeRating } from '../utils/storage';
import { fetchAllTopScores, type LeaderboardSource } from '../services/leaderboard';
import { GameCardPreview } from './GameCardPreview';

interface HubScreenProps {
  games: GameDefinition[];
  nickname: string;
  muted: boolean;
  onPlayGame: (id: GameId) => void;
  onOpenLeaderboard: (id: GameId) => void;
  onEditNickname: () => void;
  onToggleMute: () => void;
}

export function HubScreen({
  games,
  nickname,
  muted,
  onPlayGame,
  onOpenLeaderboard,
  onEditNickname,
  onToggleMute,
}: HubScreenProps) {
  const [topByGame, setTopByGame] = useState<Partial<Record<GameId, ScoreEntry | null>>>(() => {
    const initial: Partial<Record<GameId, ScoreEntry | null>> = {};
    for (const g of games) {
      initial[g.id] = getTopScore(g.id);
    }
    return initial;
  });
  const [boardSource, setBoardSource] = useState<LeaderboardSource>('local');

  useEffect(() => {
    let cancelled = false;
    fetchAllTopScores(games.map((g) => g.id)).then((res) => {
      if (cancelled) return;
      setTopByGame(res.topByGame);
      setBoardSource(res.source);
    });
    return () => {
      cancelled = true;
    };
  }, [games]);

  const rating = getTotalArcadeRating(
    games.map((g) => g.id),
    nickname
  );

  return (
    <div className="min-h-screen arcade-grid-bg text-slate-100">
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Top Arcade Header */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-8">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-cyan-500 text-[#0b0d12] shadow-lg shadow-emerald-500/25">
              <Zap className="w-6 h-6 fill-current" />
            </div>
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                ANLIK <span className="text-emerald-400">ARCADE</span>
              </h1>
              <p className="text-xs sm:text-sm text-slate-400">
                Tek dokunuş. Sıfır hata. 6 viral refleks oyunu.
              </p>
            </div>
          </div>

          {/* Right stats & profile bar */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Total Arcade Rating */}
            <div className="flex items-center gap-2.5 rounded-xl bg-[#131722] border border-white/10 px-3.5 py-2">
              <Flame className="w-4 h-4 text-amber-400 shrink-0" />
              <div className="leading-tight">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Toplam Puan • {rating.rankTitle}
                </div>
                <div className="font-mono-num text-sm font-extrabold text-amber-300">
                  {rating.total.toLocaleString('tr-TR')}
                </div>
              </div>
            </div>

            {/* Nickname pill */}
            <button
              type="button"
              onClick={onEditNickname}
              className="flex items-center gap-2 rounded-xl bg-[#131722] hover:bg-[#1a2030] border border-white/10 hover:border-emerald-400/40 px-3.5 py-2.5 text-sm font-semibold text-slate-100 transition"
              title="Takma adı düzenle"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <span>{nickname || 'Oyuncu'}</span>
              <Edit3 className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {/* Audio toggle */}
            <button
              type="button"
              onClick={onToggleMute}
              className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#131722] hover:bg-[#1a2030] border border-white/10 text-slate-300 hover:text-white transition"
              title={muted ? 'Sesi aç' : 'Sesi kapat'}
              aria-label={muted ? 'Sesi aç' : 'Sesi kapat'}
            >
              {muted ? (
                <VolumeX className="w-4.5 h-4.5 text-rose-400" />
              ) : (
                <Volume2 className="w-4.5 h-4.5" />
              )}
            </button>
          </div>
        </header>

        {/* 6 Mini-Game Cards Grid */}
        <main className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {games.map((game) => {
            const pb = getPersonalBest(game.id, nickname);
            const top = topByGame[game.id] ?? getTopScore(game.id);

            return (
              <article
                key={game.id}
                onClick={() => onPlayGame(game.id)}
                className="group relative flex flex-col rounded-2xl bg-[#131722]/95 border border-white/10 p-4 transition-all duration-200 hover:-translate-y-1 hover:border-white/25 hover:bg-[#171c29] cursor-pointer shadow-lg shadow-black/30"
                style={{
                  boxShadow: `0 12px 32px -18px ${game.accent}44`,
                }}
              >
                {/* Top badge row */}
                <div className="flex items-center justify-between mb-3">
                  <span
                    className="rounded-md px-2 py-0.5 font-mono-num text-[10px] font-bold tracking-wider uppercase border"
                    style={{
                      backgroundColor: `${game.accent}18`,
                      borderColor: `${game.accent}45`,
                      color: game.accentSecondary,
                    }}
                  >
                    {game.badge}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenLeaderboard(game.id);
                    }}
                    className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-slate-400 hover:bg-white/10 hover:text-amber-300 transition"
                    title="Skor tablosunu aç"
                  >
                    <Trophy className="w-3.5 h-3.5" />
                    <span>Skorlar</span>
                  </button>
                </div>

                {/* Animated Preview */}
                <GameCardPreview gameId={game.id} accent={game.accent} />

                {/* Title & Tagline */}
                <div className="mt-3.5 flex-1">
                  <h2 className="font-display text-lg font-bold text-white group-hover:text-white transition">
                    {game.title}
                  </h2>
                  <p
                    className="text-[11px] font-semibold uppercase tracking-wider mt-0.5"
                    style={{ color: game.accentSecondary }}
                  >
                    {game.subtitle}
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    {game.tagline}
                  </p>
                </div>

                {/* Scores Row */}
                <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-[#0b0d12]/80 border border-white/5 p-2.5">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Kişisel Rekor
                    </div>
                    <div className="font-mono-num text-sm font-bold text-slate-100 mt-0.5">
                      {pb > 0 ? pb.toLocaleString('tr-TR') : '—'}
                    </div>
                  </div>
                  <div className="border-l border-white/10 pl-2.5">
                    <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-400/90">
                      <Crown className="w-3 h-3" />
                      <span>#1 Rekor</span>
                    </div>
                    <div className="font-mono-num text-sm font-bold text-amber-300 mt-0.5 truncate">
                      {top ? top.score.toLocaleString('tr-TR') : '—'}
                    </div>
                    {top && (
                      <div className="text-[10px] text-slate-500 truncate">{top.nickname}</div>
                    )}
                  </div>
                </div>

                {/* Play Button */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayGame(game.id);
                  }}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-display font-bold text-[#0b0d12] transition group-hover:brightness-110 active:scale-[0.98]"
                  style={{ backgroundColor: game.accent }}
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Oyna</span>
                </button>
              </article>
            );
          })}
        </main>

        {/* Minimal Footer */}
        <footer className="mt-8 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 border-t border-white/5 pt-4">
          <span>Kontroller: Fare Tıklaması • Dokunmatik • Boşluk (Space)</span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
              boardSource === 'online'
                ? 'bg-emerald-500/10 border-emerald-400/30 text-emerald-300'
                : 'bg-slate-500/10 border-white/10 text-slate-400'
            }`}
          >
            {boardSource === 'online' ? (
              <Wifi className="w-3 h-3" />
            ) : (
              <WifiOff className="w-3 h-3" />
            )}
            <span>{boardSource === 'online' ? 'Canlı Sıralama' : 'Çevrimdışı / Yerel'}</span>
          </span>
        </footer>
      </div>
    </div>
  );
}
