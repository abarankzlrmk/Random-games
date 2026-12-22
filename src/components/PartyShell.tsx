import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  Copy,
  Crown,
  Loader2,
  Play,
  Timer,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { GAMES, getGameById } from '../games/gamesRegistry';
import type { GameId, MiniGameInstance } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import {
  generateRoomCode,
  PartyRoomClient,
  type PartyMatchConfig,
  type PartyPlayer,
} from '../services/partyRoom';
import { installScopedSeed } from '../utils/prng';
import { buildPartyShareUrl } from '../utils/router';
import { arcadeAudio } from '../utils/audio';
import { formatNumber } from '../utils/format';
import { recordSpecialMilestone } from '../utils/progression';

interface PartyShellProps {
  initialRoomCode?: string;
  muted: boolean;
  onToggleMute: () => void;
  onBackToHub: () => void;
}

const ROUND_SECONDS = 20;

export function PartyShell({
  initialRoomCode,
  muted,
  onToggleMute,
  onBackToHub,
}: PartyShellProps) {
  const { t, lang } = useLanguage();
  const { username } = useAuth();

  const selfId = useMemo(
    () => `p-${Math.random().toString(36).slice(2, 9)}`,
    []
  );
  const [playerName, setPlayerName] = useState(
    () => username || (lang === 'en' ? 'Racer' : 'Yarışçı')
  );
  const [roomCode, setRoomCode] = useState(initialRoomCode ?? '');
  const [joinInput, setJoinInput] = useState(initialRoomCode ?? '');
  const [isHost, setIsHost] = useState(false);
  const [screen, setScreen] = useState<'entry' | 'lobby' | 'playing' | 'intermission' | 'podium'>(
    'entry'
  );
  const [connecting, setConnecting] = useState(false);
  const [onlineRoom, setOnlineRoom] = useState(false);
  const [players, setPlayers] = useState<PartyPlayer[]>([]);
  const [selectedGames, setSelectedGames] = useState<GameId[]>([
    'razor-gap',
    'twin-lane',
    'signal-snap',
  ]);
  const [matchConfig, setMatchConfig] = useState<PartyMatchConfig | null>(null);
  const [roundIdx, setRoundIdx] = useState(0);
  const [timeLeft, setTimeLeft] = useState(ROUND_SECONDS);
  const [myTotal, setMyTotal] = useState(0);
  const [myRoundScore, setMyRoundScore] = useState(0);
  const [copied, setCopied] = useState(false);

  const clientRef = useRef<PartyRoomClient | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const myTotalRef = useRef(0);
  myTotalRef.current = myTotal;
  const myRoundScoreRef = useRef(0);
  myRoundScoreRef.current = myRoundScore;
  const screenRef = useRef(screen);
  screenRef.current = screen;

  const connectRoom = useCallback(
    async (code: string, hostFlag: boolean) => {
      const cleanCode = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      if (cleanCode.length < 3) return;
      setConnecting(true);
      clientRef.current?.disconnect();

      const client = new PartyRoomClient(
        cleanCode,
        selfId,
        playerName || 'Player',
        hostFlag,
        (ev) => {
          if (ev.type === 'players') {
            setPlayers(ev.players);
          } else if (ev.type === 'start') {
            setMatchConfig(ev.config);
            setRoundIdx(0);
            setMyTotal(0);
            setMyRoundScore(0);
            setTimeLeft(ev.config.roundSeconds);
            setScreen('playing');
          }
        }
      );

      clientRef.current = client;
      const res = await client.connect();
      setOnlineRoom(res.online);
      setRoomCode(cleanCode);
      setIsHost(hostFlag);
      setConnecting(false);
      setScreen('lobby');
    },
    [playerName, selfId]
  );

  useEffect(() => {
    if (initialRoomCode && screen === 'entry') {
      void connectRoom(initialRoomCode, false);
    }
  }, [initialRoomCode, screen, connectRoom]);

  useEffect(() => {
    return () => {
      clientRef.current?.disconnect();
      instanceRef.current?.destroy();
    };
  }, []);

  const finishRound = useCallback(
    (earned: number) => {
      if (screenRef.current !== 'playing' || !matchConfig) return;
      instanceRef.current?.destroy();
      instanceRef.current = null;

      const nextTotal = myTotalRef.current + earned;
      setMyTotal(nextTotal);
      setMyRoundScore(0);
      clientRef.current?.updateLocalPlayerScore(selfId, roundIdx, earned, nextTotal, true);

      if (roundIdx + 1 >= matchConfig.games.length) {
        recordSpecialMilestone('party', nextTotal);
        arcadeAudio.playNewRecord();
        setScreen('podium');
      } else {
        arcadeAudio.playStageClear();
        setRoundIdx((i) => i + 1);
        setScreen('intermission');
      }
    },
    [matchConfig, roundIdx, selfId]
  );

  // Intermission between rounds
  useEffect(() => {
    if (screen !== 'intermission' || !matchConfig) return;
    const id = window.setTimeout(() => {
      setTimeLeft(matchConfig.roundSeconds);
      setScreen('playing');
    }, 2000);
    return () => window.clearTimeout(id);
  }, [screen, matchConfig]);

  // Round countdown + Bot simulation tick
  useEffect(() => {
    if (screen !== 'playing' || !matchConfig) return;
    const interval = window.setInterval(() => {
      // Simulate any bot rivals cleanly
      const client = clientRef.current;
      if (client) {
        for (const p of client.getPlayers()) {
          if (p.isBot && !p.finishedRound) {
            const gain = Math.floor(80 + Math.random() * 140);
            client.updateLocalPlayerScore(
              p.id,
              roundIdx,
              p.roundScore + gain,
              p.totalScore + gain,
              false
            );
          }
        }
      }

      setTimeLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(interval);
          finishRound(myRoundScoreRef.current);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [screen, matchConfig, roundIdx, finishRound]);

  // Mount current round's seeded mini-game
  useEffect(() => {
    if (screen !== 'playing' || !matchConfig) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const gid = matchConfig.games[roundIdx] ?? 'razor-gap';
    const game = getGameById(gid);
    const restoreSeed = installScopedSeed(`${matchConfig.seed}-r${roundIdx}`);
    let cancelled = false;
    let lastBroadcast = 0;

    game.loadFactory().then((factory) => {
      if (cancelled) return;
      const inst = factory(canvas, {
        onScoreChange: (sc) => {
          setMyRoundScore(sc);
          const now = performance.now();
          if (now - lastBroadcast > 450) {
            lastBroadcast = now;
            clientRef.current?.updateLocalPlayerScore(
              selfId,
              roundIdx,
              sc,
              myTotalRef.current + sc,
              false
            );
          }
        },
        onGameOver: (summary) => {
          finishRound(summary.score);
        },
      });
      instanceRef.current = inst;
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) inst.resize(rect.width, rect.height);
      inst.triggerAction();
    });

    return () => {
      cancelled = true;
      restoreSeed();
      instanceRef.current?.destroy();
      instanceRef.current = null;
    };
  }, [screen, matchConfig, roundIdx, selfId, finishRound]);

  // Keyboard support
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onBackToHub();
        return;
      }
      if ((e.code === 'Space' || e.code === 'ArrowUp') && screenRef.current === 'playing') {
        if (e.repeat) return;
        e.preventDefault();
        instanceRef.current?.triggerAction();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBackToHub]);

  const toggleGameSelection = (gid: GameId) => {
    setSelectedGames((prev) => {
      if (prev.includes(gid)) {
        return prev.length > 1 ? prev.filter((id) => id !== gid) : prev;
      }
      return prev.length >= 3 ? [...prev.slice(1), gid] : [...prev, gid];
    });
  };

  const handleStartMatch = () => {
    if (!clientRef.current) return;
    arcadeAudio.unlock();
    const config: PartyMatchConfig = {
      roomCode,
      seed: `party-${roomCode}-${Date.now()}`,
      games: selectedGames.length > 0 ? selectedGames : ['razor-gap', 'twin-lane', 'signal-snap'],
      roundSeconds: ROUND_SECONDS,
    };
    clientRef.current.broadcastStart(config);
  };

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(buildPartyShareUrl(roomCode));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const sortedPlayers = [...players].sort((a, b) => b.totalScore - a.totalScore);
  const currentRoundGame =
    matchConfig ? getGameById(matchConfig.games[roundIdx] ?? 'razor-gap') : null;

  return (
    <div className="flex h-[100dvh] w-full flex-col bg-[#D8DCE2] dark:bg-[#0D0F14] text-zinc-900 dark:text-zinc-50 overflow-hidden select-none">
      {/* Header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-300/80 dark:border-white/[0.07] bg-[#E2E5EA]/90 dark:bg-[#0D0F14]/90 backdrop-blur-md px-3 sm:px-4 min-h-[58px] z-20">
        <button
          type="button"
          onClick={onBackToHub}
          aria-label={t.backToHub}
          title={t.backToHub}
          className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800 px-2.5 text-xs font-medium"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden sm:inline">{t.backToHub}</span>
        </button>

        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-1.5 font-display text-sm sm:text-base font-bold">
            <Users className="h-4 w-4 text-indigo-500" />
            <span>{t.partyTitle}</span>
            {roomCode && (
              <span className="rounded-md bg-indigo-500/15 border border-indigo-400/40 px-2 py-0.5 font-mono-num text-xs text-indigo-600 dark:text-indigo-300">
                {roomCode}
              </span>
            )}
          </div>
          {screen === 'playing' && (
            <div className="flex items-center gap-1 rounded-full border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-0.5 font-mono-num text-xs font-bold">
              <Timer className="h-3.5 w-3.5" />
              <span>{timeLeft}s</span>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleMute}
          className="flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-300/60 dark:border-zinc-800"
          aria-label={muted ? t.unmute : t.mute}
        >
          {muted ? <VolumeX className="w-4 h-4 text-rose-500" /> : <Volume2 className="w-4 h-4" />}
        </button>
      </header>

      {/* Live Rival Score Strip during match */}
      {screen === 'playing' && (
        <div className="flex items-center justify-center gap-2 overflow-x-auto no-scrollbar border-b border-zinc-300/50 dark:border-zinc-800 bg-white/80 dark:bg-[#111319] px-3 py-1.5 text-xs">
          {sortedPlayers.map((p, idx) => (
            <div
              key={p.id}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 shrink-0 ${
                p.id === selfId
                  ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold'
                  : 'border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
              }`}
            >
              <span className="font-mono-num opacity-70">#{idx + 1}</span>
              <span className="truncate max-w-[85px]">{p.name}</span>
              <span className="font-mono-num font-bold">
                {formatNumber(p.id === selfId ? myTotal + myRoundScore : p.totalScore, lang)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Body */}
      <div className="relative flex-1 w-full overflow-y-auto">
        {screen === 'entry' && (
          <div className="mx-auto flex min-h-full max-w-md flex-col items-center justify-center p-4">
            <div className="w-full rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] p-6 shadow-xl">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/15 border border-indigo-400/35 text-indigo-500">
                <Users className="h-6 w-6" />
              </div>
              <h1 className="text-center font-display text-xl font-bold">{t.partyTitle}</h1>
              <p className="mt-1 text-center text-xs text-zinc-500 dark:text-zinc-400">
                {t.partySub}
              </p>

              <div className="mt-5">
                <label className="block text-xs font-semibold mb-1">
                  {lang === 'en' ? 'Display Name' : 'Oda Adın'}
                </label>
                <input
                  type="text"
                  maxLength={14}
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value.slice(0, 14))}
                  className="min-h-[44px] w-full rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 text-sm"
                />
              </div>

              <button
                type="button"
                disabled={connecting}
                onClick={() => void connectRoom(generateRoomCode(), true)}
                className="mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Crown className="h-4 w-4" />}
                <span>{lang === 'en' ? 'Create New Room' : 'Yeni Oda Kur'}</span>
              </button>

              <div className="my-4 flex items-center gap-3">
                <div className="h-px flex-1 bg-zinc-400/40 dark:bg-zinc-800" />
                <span className="text-[10px] font-semibold uppercase text-zinc-500">
                  {lang === 'en' ? 'or join with code' : 'veya kod ile katıl'}
                </span>
                <div className="h-px flex-1 bg-zinc-400/40 dark:bg-zinc-800" />
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={6}
                  placeholder="K7QM"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value.toUpperCase())}
                  className="min-h-[44px] flex-1 rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 font-mono-num text-sm uppercase tracking-widest"
                />
                <button
                  type="button"
                  disabled={connecting || joinInput.trim().length < 3}
                  onClick={() => void connectRoom(joinInput, false)}
                  className="min-h-[44px] rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 px-4 text-xs font-semibold disabled:opacity-50"
                >
                  {lang === 'en' ? 'Join' : 'Katıl'}
                </button>
              </div>
            </div>
          </div>
        )}

        {screen === 'lobby' && (
          <div className="mx-auto max-w-2xl p-4 sm:p-6 space-y-4">
            <div className="rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    {lang === 'en' ? 'Room Code' : 'Oda Kodu'} · {onlineRoom ? 'Live Realtime' : 'Local Bot Mode'}
                  </div>
                  <div className="font-mono-num text-3xl font-extrabold tracking-widest text-indigo-600 dark:text-indigo-400">
                    {roomCode}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyInvite()}
                    className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-semibold"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copied ? t.copiedLink : lang === 'en' ? 'Copy Invite Link' : 'Davet Linkini Kopyala'}</span>
                  </button>
                  {isHost && (
                    <button
                      type="button"
                      onClick={() => clientRef.current?.addBotPlayer(`ReflexBot_${players.length}`)}
                      className="flex min-h-[40px] items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 text-xs font-semibold text-amber-700 dark:text-amber-300"
                    >
                      <Bot className="h-3.5 w-3.5" />
                      <span>{lang === 'en' ? '+ Add Bot' : '+ Bot Ekle'}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Players list */}
              <div className="mt-4">
                <div className="text-xs font-semibold text-zinc-500 mb-2">
                  {lang === 'en' ? `Players (${players.length})` : `Oyuncular (${players.length})`}
                </div>
                <div className="flex flex-wrap gap-2">
                  {players.map((p) => (
                    <div
                      key={p.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-1.5 text-xs font-semibold"
                    >
                      {p.isHost && <Crown className="h-3.5 w-3.5 text-amber-500" />}
                      {p.isBot && <Bot className="h-3.5 w-3.5 text-indigo-500" />}
                      <span>{p.name}</span>
                      {p.id === selfId && (
                        <span className="text-[10px] text-emerald-600 dark:text-emerald-400">
                          ({t.youBadge})
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Host game selector (3 rounds) */}
              {isHost && (
                <div className="mt-5">
                  <div className="text-xs font-semibold text-zinc-500 mb-2">
                    {lang === 'en'
                      ? `Select 3 Games (${selectedGames.length}/3)`
                      : `3 Oyun Seç (${selectedGames.length}/3)`}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {GAMES.map((g) => {
                      const active = selectedGames.includes(g.id);
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => toggleGameSelection(g.id)}
                          className={`flex min-h-[38px] items-center gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                            active
                              ? 'border-indigo-500 bg-indigo-500/15 text-indigo-700 dark:text-indigo-200 font-semibold'
                              : 'border-zinc-300 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/50 text-zinc-600 dark:text-zinc-400'
                          }`}
                        >
                          <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: g.accent }} />
                          <span className="truncate">{t.games[g.id].title}</span>
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={handleStartMatch}
                    className="mt-5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-sm font-semibold"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    <span>{lang === 'en' ? 'Start 3-Round Match' : '3 Turluk Maçı Başlat'}</span>
                  </button>
                </div>
              )}

              {!isHost && (
                <div className="mt-5 rounded-xl bg-zinc-200/70 dark:bg-zinc-900 p-4 text-center text-xs text-zinc-600 dark:text-zinc-400">
                  {lang === 'en'
                    ? 'Waiting for the room host to start the match…'
                    : 'Oda sahibinin maçı başlatması bekleniyor…'}
                </div>
              )}
            </div>
          </div>
        )}

        {(screen === 'playing' || screen === 'intermission') && (
          <div ref={containerRef} className="relative h-full w-full bg-[#0D0F14]">
            <canvas
              ref={canvasRef}
              onPointerDown={(e) => {
                if (!e.isPrimary) return;
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                e.preventDefault();
                if (screenRef.current === 'playing') {
                  instanceRef.current?.triggerAction();
                }
              }}
              className="block h-full w-full touch-canvas cursor-pointer"
            />
            {screen === 'intermission' && currentRoundGame && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/75 p-4">
                <div className="rounded-2xl border border-zinc-700 bg-[#111113] px-8 py-6 text-center text-white animate-modal-in">
                  <div className="font-mono-num text-xs font-bold uppercase text-indigo-400">
                    {lang === 'en'
                      ? `ROUND ${roundIdx + 1}/${matchConfig?.games.length}`
                      : `TUR ${roundIdx + 1}/${matchConfig?.games.length}`}
                  </div>
                  <div className="mt-2 font-display text-3xl font-bold">
                    {t.games[currentRoundGame.id].title}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {screen === 'podium' && (
          <div className="mx-auto flex min-h-full max-w-md flex-col items-center justify-center p-4">
            <div className="w-full rounded-2xl border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#111113] p-6 text-center shadow-2xl animate-modal-in">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
                <Crown className="h-6 w-6" />
              </div>
              <h2 className="font-display text-2xl font-bold">
                {lang === 'en' ? 'Match Podium' : 'Maç Sonucu'}
              </h2>
              <div className="mt-4 space-y-2 text-left">
                {sortedPlayers.map((p, idx) => (
                  <div
                    key={p.id}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 ${
                      idx === 0
                        ? 'border-amber-400/60 bg-amber-500/15'
                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900'
                    }`}
                  >
                    <span className="flex items-center gap-2 text-sm font-semibold">
                      <span className="font-mono-num w-6">#{idx + 1}</span>
                      <span>{p.name}</span>
                    </span>
                    <span className="font-mono-num text-base font-bold">
                      {formatNumber(p.totalScore, lang)}
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-5 flex gap-2">
                {isHost && (
                  <button
                    type="button"
                    onClick={() => setScreen('lobby')}
                    className="flex-1 min-h-[44px] rounded-xl bg-indigo-600 text-white text-xs font-semibold"
                  >
                    {lang === 'en' ? 'Rematch Lobby' : 'Tekrar Oyna'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onBackToHub}
                  className="flex-1 min-h-[44px] rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
                >
                  {t.backToHub}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
