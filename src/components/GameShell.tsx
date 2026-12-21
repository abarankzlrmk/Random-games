import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  Flame,
  Loader2,
  RotateCcw,
  Sparkles,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  GameDefinition,
  GameOverSummary,
  MiniGameInstance,
  RecordScoreResult,
} from '../types/arcade';
import { getPersonalBest, recordScore } from '../utils/storage';
import { getGameOverCommentary } from '../utils/commentary';
import { arcadeAudio } from '../utils/audio';
import { submitScoreOnline } from '../services/leaderboard';
import { isSupabaseConfigured } from '../lib/supabase';

interface GameShellProps {
  game: GameDefinition;
  nickname: string;
  muted: boolean;
  onBackToHub: () => void;
  onOpenLeaderboard: () => void;
  onToggleMute: () => void;
}

type SyncState = 'idle' | 'syncing' | 'online' | 'local';

interface GameOverState {
  summary: GameOverSummary;
  result: RecordScoreResult;
  commentary: string;
  syncState: SyncState;
  onlineRank: number | null;
}

export function GameShell({
  game,
  nickname,
  muted,
  onBackToHub,
  onOpenLeaderboard,
  onToggleMute,
}: GameShellProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const restartReadyAtRef = useRef<number>(0);
  const runIdRef = useRef<number>(0);

  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [multiplier, setMultiplier] = useState(1);
  const [personalBest, setPersonalBest] = useState(() => getPersonalBest(game.id, nickname));
  const [gameOver, setGameOver] = useState<GameOverState | null>(null);

  const gameOverRef = useRef<GameOverState | null>(null);
  gameOverRef.current = gameOver;

  const nicknameRef = useRef(nickname);
  nicknameRef.current = nickname;

  const handleRestart = useCallback(() => {
    runIdRef.current += 1;
    setGameOver(null);
    setScore(0);
    setCombo(0);
    setMultiplier(1);
    setPersonalBest(getPersonalBest(game.id, nicknameRef.current));
    instanceRef.current?.restart();
  }, [game.id]);

  // Mount canvas game instance
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    runIdRef.current += 1;
    setGameOver(null);
    setScore(0);
    setCombo(0);
    setMultiplier(1);
    setPersonalBest(getPersonalBest(game.id, nicknameRef.current));

    const instance = game.factory(canvas, {
      onScoreChange: (newScore, newCombo, newMult) => {
        setScore(newScore);
        setCombo(newCombo);
        setMultiplier(newMult);
      },
      onGameOver: (summary) => {
        const currentRunId = ++runIdRef.current;
        const res = recordScore(game.id, nicknameRef.current, summary.score, summary.maxCombo);
        const commentary = getGameOverCommentary({
          score: summary.score,
          maxCombo: summary.maxCombo,
          previousPB: res.previousPB,
          topScore: res.topScore,
          isNewPB: res.isNewPB,
          beatRank1: res.beatRank1,
        });
        if (res.beatRank1 || (res.isNewPB && summary.score > 100)) {
          arcadeAudio.playNewRecord();
        }
        setPersonalBest(Math.max(res.previousPB, summary.score));
        restartReadyAtRef.current = performance.now() + 260;

        const shouldSync = summary.score > 0 && isSupabaseConfigured;
        setGameOver({
          summary,
          result: res,
          commentary,
          syncState: shouldSync ? 'syncing' : 'local',
          onlineRank: null,
        });

        if (shouldSync) {
          submitScoreOnline(game.id, nicknameRef.current, summary.score, summary.maxCombo).then(
            (onlineRes) => {
              if (runIdRef.current !== currentRunId) return;
              setGameOver((prev) => {
                if (!prev) return prev;
                return {
                  ...prev,
                  syncState: onlineRes.synced ? 'online' : 'local',
                  onlineRank: onlineRes.onlineRank,
                  result: {
                    ...prev.result,
                    rank: onlineRes.synced ? onlineRes.onlineRank : prev.result.rank,
                    topScore: onlineRes.onlineTopScore ?? prev.result.topScore,
                  },
                };
              });
            }
          );
        }
      },
    });

    instanceRef.current = instance;

    const applySize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        instance.resize(rect.width, rect.height);
      }
    };
    applySize();

    const ro = new ResizeObserver(applySize);
    ro.observe(container);

    return () => {
      runIdRef.current += 1;
      ro.disconnect();
      instance.destroy();
      instanceRef.current = null;
    };
  }, [game]);

  // Keyboard bindings: Space / Enter for action or instant restart, Escape for Hub
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onBackToHub();
        return;
      }
      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'Enter') {
        if (e.repeat) return;
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        if (gameOverRef.current) {
          if (performance.now() >= restartReadyAtRef.current) {
            handleRestart();
          }
        } else {
          instanceRef.current?.triggerAction();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRestart, onBackToHub]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (gameOverRef.current) return;
    instanceRef.current?.triggerAction();
  };

  const surpassedPB = score > 0 && score > personalBest && !gameOver;

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#0b0d12] overflow-hidden select-none">
      {/* Unified Minimal Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#131722]/95 px-3 sm:px-5 z-20">
        {/* Left: Back to hub */}
        <button
          type="button"
          onClick={onBackToHub}
          className="flex items-center gap-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-200 hover:text-white transition"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden xs:inline">Hub'a Dön</span>
        </button>

        {/* Center: Score + Combo + PB */}
        <div className="flex items-center gap-2.5 sm:gap-4">
          <div className="flex flex-col items-center leading-none">
            <span className="text-[9px] font-semibold uppercase tracking-widest text-slate-400">
              Skor
            </span>
            <span className="font-mono-num text-xl sm:text-2xl font-extrabold text-white">
              {score.toLocaleString('tr-TR')}
            </span>
          </div>

          {multiplier >= 2 && (
            <div
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 font-mono-num text-xs font-extrabold border ${
                combo >= 5
                  ? 'animate-fever bg-amber-500/20 border-amber-400 text-amber-300 shadow-[0_0_16px_rgba(250,204,21,0.35)]'
                  : 'bg-white/10 border-white/20 text-white'
              }`}
            >
              <Flame className="w-3.5 h-3.5" />
              <span>x{multiplier}</span>
            </div>
          )}

          <div className="hidden sm:flex flex-col items-center leading-none pl-2 border-l border-white/10">
            <span className="text-[9px] font-semibold uppercase tracking-widest text-slate-400">
              {surpassedPB ? 'YENİ REKOR!' : 'Rekorun'}
            </span>
            <span
              className={`font-mono-num text-sm font-bold ${
                surpassedPB ? 'text-amber-300' : 'text-slate-300'
              }`}
            >
              {(surpassedPB ? score : personalBest).toLocaleString('tr-TR')}
            </span>
          </div>
        </div>

        {/* Right: Leaderboard + Mute */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenLeaderboard}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-amber-300 transition"
            title="Skor Tablosu"
            aria-label="Skor Tablosu"
          >
            <Trophy className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white transition"
            title={muted ? 'Sesi aç' : 'Sesi kapat'}
            aria-label={muted ? 'Sesi aç' : 'Sesi kapat'}
          >
            {muted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Canvas Playfield */}
      <div ref={containerRef} className="relative flex-1 w-full overflow-hidden">
        <canvas
          ref={canvasRef}
          onPointerDown={handleCanvasPointerDown}
          className="block w-full h-full touch-canvas cursor-pointer"
        />

        {/* Game Over Overlay */}
        {gameOver && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/68 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-2xl bg-[#131722] border border-white/15 p-6 text-center shadow-2xl animate-modal-in">
              {/* Record Badge */}
              {gameOver.result.beatRank1 ? (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 border border-amber-400/50 px-3 py-1 text-xs font-bold text-amber-300 mb-3">
                  <Crown className="w-3.5 h-3.5" />
                  <span>YENİ #1 LİDER!</span>
                </div>
              ) : gameOver.result.isNewPB && gameOver.summary.score > 0 ? (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 px-3 py-1 text-xs font-bold text-emerald-300 mb-3">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>YENİ KİŞİSEL REKOR!</span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 border border-rose-400/35 px-3 py-1 text-xs font-bold text-rose-300 mb-3">
                  <span>{gameOver.summary.reason || 'OYUN BİTTİ'}</span>
                </div>
              )}

              {/* Final Score */}
              <div className="font-mono-num text-5xl font-extrabold text-white tracking-tight">
                {gameOver.summary.score.toLocaleString('tr-TR')}
              </div>

              {/* Witty Turkish Commentary */}
              <p className="mt-3 text-sm leading-relaxed text-slate-300 font-medium">
                “{gameOver.commentary}”
              </p>

              {/* Stats Grid */}
              <div className="mt-5 grid grid-cols-3 gap-2 rounded-xl bg-[#0b0d12]/80 border border-white/5 p-3">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Rekor
                  </div>
                  <div className="font-mono-num text-sm font-bold text-amber-300 mt-0.5">
                    {Math.max(gameOver.result.previousPB, gameOver.summary.score).toLocaleString('tr-TR')}
                  </div>
                </div>
                <div className="border-x border-white/10">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Kombo
                  </div>
                  <div className="font-mono-num text-sm font-bold text-emerald-300 mt-0.5">
                    {gameOver.summary.maxCombo}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Sıra
                  </div>
                  <div className="font-mono-num text-sm font-bold text-slate-100 mt-0.5">
                    {gameOver.onlineRank
                      ? `#${gameOver.onlineRank}`
                      : gameOver.result.rank
                        ? `#${gameOver.result.rank}`
                        : '—'}
                  </div>
                </div>
              </div>

              {/* Online Sync Status Chip */}
              {gameOver.summary.score > 0 && (
                <div className="mt-3 flex items-center justify-center">
                  {gameOver.syncState === 'syncing' && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Canlı sıralamaya gönderiliyor…
                    </span>
                  )}
                  {gameOver.syncState === 'online' && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-400">
                      <Wifi className="w-3.5 h-3.5" />
                      Canlı Sıralamaya Kaydedildi
                    </span>
                  )}
                  {gameOver.syncState === 'local' && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-400">
                      <WifiOff className="w-3 h-3" />
                      Çevrimdışı / Yerel Kayıt
                    </span>
                  )}
                </div>
              )}

              {/* Instant Restart CTA */}
              <button
                type="button"
                onClick={handleRestart}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl py-3.5 text-sm font-display font-bold text-[#0b0d12] transition hover:brightness-110 active:scale-[0.98] shadow-lg"
                style={{
                  backgroundColor: game.accent,
                  boxShadow: `0 8px 24px -6px ${game.accent}66`,
                }}
              >
                <RotateCcw className="w-4 h-4" />
                <span>Tekrar Oyna (Space)</span>
              </button>

              <div className="mt-3 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={onOpenLeaderboard}
                  className="text-xs font-semibold text-amber-300 hover:text-amber-200 transition flex items-center gap-1"
                >
                  <Trophy className="w-3.5 h-3.5" />
                  <span>Skor Tablosu</span>
                </button>
                <span className="text-slate-600">•</span>
                <button
                  type="button"
                  onClick={onBackToHub}
                  className="text-xs font-semibold text-slate-400 hover:text-white transition"
                >
                  Hub'a Dön
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
