import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Crown,
  History,
  Loader2,
  Play,
  Swords,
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
import { formatDurationMs, formatNumber } from '../utils/format';
import { recordSpecialMilestone } from '../utils/progression';
import {
  fetchDuelHistory,
  saveDuelMatch,
  type DuelMatchRecord,
  type DuelPlayerGameStat,
  type DuelPlayerRecord,
} from '../utils/duelHistory';
import { formatRelativeTime } from '../utils/storage';

interface PartyShellProps {
  initialRoomCode?: string;
  muted: boolean;
  onToggleMute: () => void;
  onBackToHub: () => void;
}

export function PartyShell({
  initialRoomCode,
  muted,
  onToggleMute,
  onBackToHub,
}: PartyShellProps) {
  const { t, lang } = useLanguage();
  const { user, username } = useAuth();

  const selfId = useMemo(() => `p-${Math.random().toString(36).slice(2, 9)}`, []);
  const [playerName, setPlayerName] = useState(
    () => username || (lang === 'en' ? 'Racer' : 'Yarışçı')
  );
  const [roomCode, setRoomCode] = useState(initialRoomCode ?? '');
  const [joinInput, setJoinInput] = useState(initialRoomCode ?? '');
  const [isHost, setIsHost] = useState(false);
  const [entryTab, setEntryTab] = useState<'play' | 'history'>('play');
  const [screen, setScreen] = useState<
    'entry' | 'lobby' | 'playing' | 'round-wait' | 'podium' | 'history'
  >('entry');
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
  const [elapsedMs, setElapsedMs] = useState(0);
  const [roundStarted, setRoundStarted] = useState(false);
  const [myTotal, setMyTotal] = useState(0);
  const [myRoundScore, setMyRoundScore] = useState(0);
  const [myRoundCombo, setMyRoundCombo] = useState(0);
  const [copied, setCopied] = useState(false);
  const [duelHistory, setDuelHistory] = useState<DuelMatchRecord[]>([]);
  const [expandedMatchId, setExpandedMatchId] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const clientRef = useRef<PartyRoomClient | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const instanceRef = useRef<MiniGameInstance | null>(null);
  const roundStartRef = useRef<number>(0);
  const myTotalRef = useRef(0);
  myTotalRef.current = myTotal;
  const myRoundScoreRef = useRef(0);
  myRoundScoreRef.current = myRoundScore;
  const myRoundComboRef = useRef(0);
  myRoundComboRef.current = myRoundCombo;
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const myPerGameRef = useRef<Partial<Record<GameId, DuelPlayerGameStat>>>({});
  const matchSavedRef = useRef(false);
  const finishRoundRef = useRef<(earned: number, reportedMaxCombo: number) => void>(() => {});
  const botTargetsRef = useRef<Map<string, number>>(new Map());

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    const items = await fetchDuelHistory(user?.id ?? null);
    setDuelHistory(items);
    setHistoryLoading(false);
  }, [user?.id]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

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
            setMyRoundCombo(0);
            setElapsedMs(0);
            myPerGameRef.current = {};
            matchSavedRef.current = false;
            botTargetsRef.current.clear();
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

  const persistMatchToHistory = useCallback(
    (config: PartyMatchConfig, finalPlayers: PartyPlayer[]) => {
      const sorted = [...finalPlayers].sort((a, b) => b.totalScore - a.totalScore);
      const mapped: DuelPlayerRecord[] = sorted.map((p, idx) => ({
        id: p.id,
        name: p.name,
        isBot: p.isBot,
        isSelf: p.id === selfId,
        totalScore: p.id === selfId ? myTotalRef.current : p.totalScore,
        rank: idx + 1,
        finishedMatch: p.id === selfId || Boolean(p.isBot) ? true : Boolean(p.finishedMatch),
        perGame: p.id === selfId ? { ...myPerGameRef.current } : { ...p.perGame },
      }));
      mapped.sort((a, b) => b.totalScore - a.totalScore);
      mapped.forEach((p, idx) => {
        p.rank = idx + 1;
      });

      const isComplete = mapped.every((p) => p.isBot || p.finishedMatch);
      const selfRec = mapped.find((p) => p.isSelf);
      const topScore = mapped[0]?.totalScore ?? 0;
      const selfScore = selfRec?.totalScore ?? myTotalRef.current;
      const tiedTopCount = mapped.filter((p) => p.totalScore === topScore).length;
      const outcome: 'win' | 'loss' | 'draw' =
        mapped.length <= 1
          ? 'win'
          : selfScore === topScore
            ? tiedTopCount > 1
              ? 'draw'
              : 'win'
            : 'loss';

      const matchRecord: DuelMatchRecord = {
        id: config.matchId,
        matchId: config.matchId,
        roomCode: config.roomCode,
        playedAt: Date.now(),
        mode: mapped.length <= 2 ? '1v1' : 'party',
        outcome,
        selfScore,
        selfPlayerId: selfId,
        games: [...config.games],
        players: mapped,
        isComplete,
      };

      matchSavedRef.current = true;
      void saveDuelMatch(matchRecord, user?.id ?? null).then(() => loadHistory());
    },
    [loadHistory, selfId, user?.id]
  );

  // While staying on podium, auto-update saved duel record whenever a still-playing rival updates/finishes!
  useEffect(() => {
    if (screen !== 'podium' || !matchConfig || !matchSavedRef.current) return;
    if (!players.length) return;
    const tId = window.setTimeout(() => {
      persistMatchToHistory(matchConfig, players);
    }, 350);
    return () => window.clearTimeout(tId);
  }, [screen, matchConfig, players, persistMatchToHistory]);

  const finishRound = useCallback(
    (earned: number, reportedMaxCombo: number) => {
      if (screenRef.current !== 'playing' || !matchConfig) return;
      instanceRef.current?.destroy();
      instanceRef.current = null;

      const gameId = matchConfig.games[roundIdx] ?? 'razor-gap';
      const durationMs =
        roundStartRef.current > 0
          ? Math.max(250, Math.round(performance.now() - roundStartRef.current))
          : 1000;
      const combo = Math.max(myRoundComboRef.current, reportedMaxCombo);
      const nextTotal = myTotalRef.current + Math.max(0, Math.floor(earned));
      const isLastRound = roundIdx + 1 >= matchConfig.games.length;

      myPerGameRef.current = {
        ...myPerGameRef.current,
        [gameId]: { score: Math.max(0, Math.floor(earned)), maxCombo: combo, durationMs },
      };

      setMyTotal(nextTotal);
      setMyRoundScore(0);
      setMyRoundCombo(0);
      setRoundStarted(false);

      clientRef.current?.updatePlayerProgress({
        playerId: selfId,
        roundIndex: roundIdx,
        gameId,
        roundScore: Math.max(0, Math.floor(earned)),
        maxCombo: combo,
        durationMs,
        totalScore: nextTotal,
        finishedRound: true,
        finishedMatch: isLastRound,
      });

      if (isLastRound) {
        recordSpecialMilestone('party', nextTotal);
        arcadeAudio.playNewRecord();
        if (clientRef.current) {
          // Ensure bots finish their final round so podium stats are complete
          for (const p of clientRef.current.getPlayers()) {
            if (p.isBot && !p.finishedMatch) {
              const botGame = gameId;
              const finalBotScore = Math.max(
                p.roundScore,
                botTargetsRef.current.get(`${p.id}-${roundIdx}`) ?? p.roundScore + 250
              );
              const delta = finalBotScore - p.roundScore;
              clientRef.current.updatePlayerProgress({
                playerId: p.id,
                roundIndex: roundIdx,
                gameId: botGame,
                roundScore: finalBotScore,
                maxCombo: Math.max(2, Math.floor(finalBotScore / 260)),
                durationMs: Math.max(4000, Math.floor(finalBotScore * 9)),
                totalScore: p.totalScore + delta,
                finishedRound: true,
                finishedMatch: true,
              });
            }
          }
          persistMatchToHistory(matchConfig, clientRef.current.getPlayers());
        }
        setScreen('podium');
      } else {
        arcadeAudio.playStageClear();
        setScreen('round-wait');
      }
    },
    [matchConfig, persistMatchToHistory, roundIdx, selfId]
  );
  finishRoundRef.current = finishRound;

  const startNextRound = useCallback(() => {
    if (!matchConfig) return;
    if (roundIdx + 1 >= matchConfig.games.length) {
      setScreen('podium');
      return;
    }
    setRoundIdx((i) => i + 1);
    setMyRoundScore(0);
    setMyRoundCombo(0);
    setElapsedMs(0);
    setScreen('playing');
  }, [matchConfig, roundIdx]);

  // Live elapsed stopwatch starts only once the player taps to begin the round
  useEffect(() => {
    if (screen !== 'playing' || !roundStarted) return;
    const started = performance.now();
    roundStartRef.current = started;
    setElapsedMs(0);
    const id = window.setInterval(() => {
      setElapsedMs(performance.now() - started);
    }, 250);
    return () => window.clearInterval(id);
  }, [screen, roundIdx, roundStarted]);

  // Realistic Bot simulation during playing & round-wait (bots fail at a realistic score!)
  useEffect(() => {
    if ((screen !== 'playing' && screen !== 'round-wait') || !matchConfig) return;
    const gameId = matchConfig.games[roundIdx] ?? 'razor-gap';

    const interval = window.setInterval(() => {
      const client = clientRef.current;
      if (!client) return;
      for (const p of client.getPlayers()) {
        if (!p.isBot) continue;
        const botKey = `${p.id}-${roundIdx}`;
        let target = botTargetsRef.current.get(botKey);
        if (target === undefined) {
          target = Math.floor(650 + Math.random() * 2100);
          botTargetsRef.current.set(botKey, target);
        }
        const alreadyDone = p.roundIndex === roundIdx && p.finishedRound;
        if (alreadyDone) continue;

        const baseRoundScore = p.roundIndex === roundIdx ? p.roundScore : 0;
        const gain = Math.floor(90 + Math.random() * 165);
        const nextRound = Math.min(target, baseRoundScore + gain);
        const delta = nextRound - baseRoundScore;
        const doneNow = nextRound >= target;
        const dur = p.perGame[gameId]?.durationMs ?? 0;

        client.updatePlayerProgress({
          playerId: p.id,
          roundIndex: roundIdx,
          gameId,
          roundScore: nextRound,
          maxCombo: Math.max(1, Math.floor(nextRound / 240)),
          durationMs: dur + 1000,
          totalScore: p.totalScore + delta,
          finishedRound: doneNow,
          finishedMatch: doneNow && roundIdx + 1 >= matchConfig.games.length,
        });
      }
    }, 900);

    return () => window.clearInterval(interval);
  }, [screen, matchConfig, roundIdx]);

  // Mount current round's seeded mini-game (endless until fail!)
  useEffect(() => {
    if (screen !== 'playing' || !matchConfig) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const gid = matchConfig.games[roundIdx] ?? 'razor-gap';
    const game = getGameById(gid);
    const restoreSeed = installScopedSeed(`${matchConfig.seed}-r${roundIdx}`);
    let cancelled = false;
    let activeInstance: MiniGameInstance | null = null;
    let lastBroadcast = 0;
    let ro: ResizeObserver | null = null;

    const clearCtx = canvas.getContext('2d');
    clearCtx?.clearRect(0, 0, canvas.width, canvas.height);
    instanceRef.current?.destroy();
    instanceRef.current = null;

    game.loadFactory().then((factory) => {
      if (cancelled || screenRef.current !== 'playing') return;
      const inst = factory(canvas, {
        onStarted: () => {
          if (cancelled) return;
          roundStartRef.current = performance.now();
          setRoundStarted(true);
        },
        onScoreChange: (sc, c) => {
          if (cancelled) return;
          setMyRoundScore(sc);
          if (c > myRoundComboRef.current) setMyRoundCombo(c);
          const now = performance.now();
          if (now - lastBroadcast > 450) {
            lastBroadcast = now;
            clientRef.current?.updatePlayerProgress({
              playerId: selfId,
              roundIndex: roundIdx,
              gameId: gid,
              roundScore: sc,
              maxCombo: Math.max(myRoundComboRef.current, c),
              durationMs: Math.max(250, Math.round(now - roundStartRef.current)),
              totalScore: myTotalRef.current + sc,
              finishedRound: false,
              finishedMatch: false,
            });
          }
        },
        onGameOver: (summary) => {
          if (cancelled) return;
          finishRoundRef.current(summary.score, summary.maxCombo);
        },
      });
      activeInstance = inst;
      instanceRef.current = inst;
      const rect = container.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) inst.resize(rect.width, rect.height);
      // Wait for player's first tap/Space so they never lose immediately during round transition

      ro = new ResizeObserver(() => {
        if (cancelled) return;
        const r = container.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) inst.resize(r.width, r.height);
      });
      ro.observe(container);
    });

    return () => {
      cancelled = true;
      ro?.disconnect();
      if (activeInstance) {
        activeInstance.destroy();
        activeInstance = null;
      }
      if (instanceRef.current) {
        instanceRef.current.destroy();
        instanceRef.current = null;
      }
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      restoreSeed();
    };
  }, [screen, matchConfig, roundIdx, selfId]);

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
      matchId: `${roomCode}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      roomCode,
      seed: `party-${roomCode}-${Date.now()}`,
      games: selectedGames.length > 0 ? selectedGames : ['razor-gap', 'twin-lane', 'signal-snap'],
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
  const currentRoundGame = matchConfig ? getGameById(matchConfig.games[roundIdx] ?? 'razor-gap') : null;
  const nextRoundGame =
    matchConfig && roundIdx + 1 < matchConfig.games.length
      ? getGameById(matchConfig.games[roundIdx + 1])
      : null;

  const renderHistoryList = () => (
    <div className="space-y-3">
      {historyLoading && duelHistory.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 text-zinc-500 gap-2">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span className="text-xs">{lang === 'en' ? 'Loading history…' : 'Geçmiş yükleniyor…'}</span>
        </div>
      ) : duelHistory.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-400/50 dark:border-zinc-700 py-10 px-4 text-center text-xs text-zinc-500">
          {lang === 'en'
            ? 'No duels played yet. Finish a 1v1 or Party match to track detailed round stats!'
            : 'Henüz düello oynamadın. Bir 1v1 veya Parti maçı bitirdiğinde tüm skor ve istatistikler burada görünecek!'}
        </div>
      ) : (
        duelHistory.map((match) => {
          const isOpen = expandedMatchId === match.id;
          const selfRec = match.players.find((p) => p.isSelf) ?? match.players[0];
          const rivals = match.players.filter((p) => p.id !== selfRec?.id);
          const rivalNames =
            rivals.length > 0
              ? rivals.map((r) => r.name).join(', ')
              : lang === 'en'
                ? 'Solo Run'
                : 'Tekli Maç';

          return (
            <div
              key={match.id}
              className="rounded-xl border border-zinc-400/45 dark:border-zinc-800 bg-white/85 dark:bg-zinc-900/70 overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setExpandedMatchId(isOpen ? null : match.id)}
                className="flex w-full items-center justify-between gap-3 p-3.5 text-left hover:bg-zinc-100/70 dark:hover:bg-zinc-800/50 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                        match.isComplete === false
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/35'
                          : match.outcome === 'win'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35'
                            : match.outcome === 'draw'
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35'
                      }`}
                    >
                      {match.isComplete === false
                        ? lang === 'en'
                          ? 'IN PROGRESS'
                          : 'DEVAM EDİYOR'
                        : match.outcome === 'win'
                          ? lang === 'en'
                            ? 'WIN'
                            : 'KAZANDIN'
                          : match.outcome === 'draw'
                            ? lang === 'en'
                              ? 'DRAW'
                              : 'BERABERE'
                            : lang === 'en'
                              ? 'LOSS'
                              : 'KAYBETTİN'}
                    </span>
                    <span className="truncate text-xs font-bold text-[#18181B] dark:text-zinc-100">
                      vs {rivalNames}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-500">
                    <span className="font-mono-num uppercase">#{match.roomCode}</span>
                    <span>·</span>
                    <span>{match.games.length} {lang === 'en' ? 'games' : 'oyun'}</span>
                    <span>·</span>
                    <span>{formatRelativeTime(match.playedAt, lang)}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="text-right">
                    <div className="font-mono-num text-sm font-bold text-[#18181B] dark:text-zinc-50">
                      {formatNumber(selfRec?.totalScore ?? match.selfScore, lang)}
                      {rivals[0] && (
                        <span className="text-zinc-400 font-medium">
                          {' '}
                          / {formatNumber(rivals[0].totalScore, lang)}
                        </span>
                      )}
                    </div>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="h-4 w-4 text-zinc-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-zinc-400" />
                  )}
                </div>
              </button>

              {isOpen && (
                <div className="border-t border-zinc-300/60 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#0d0d11] p-3 space-y-2">
                  {/* Overall podium inside match */}
                  <div className="flex flex-wrap gap-1.5 mb-2">
                    {match.players.map((p) => (
                      <span
                        key={p.id}
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                          p.isSelf
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300'
                        }`}
                      >
                        <span className="font-mono-num opacity-70">#{p.rank}</span>
                        <span>{p.name}</span>
                        <span className="font-mono-num font-bold">
                          {formatNumber(p.totalScore, lang)}
                        </span>
                      </span>
                    ))}
                  </div>

                  {/* Per-game side-by-side breakdown */}
                  <div className="space-y-1.5">
                    {match.games.map((gid) => {
                      const gameTitle = t.games[gid]?.title ?? gid;
                      const bestInRound = Math.max(
                        0,
                        ...match.players.map((p) => p.perGame[gid]?.score ?? 0)
                      );
                      return (
                        <div
                          key={gid}
                          className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/60 p-2.5"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#18181B] dark:text-zinc-200 mb-1.5">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: getGameById(gid).accent }}
                            />
                            <span>{gameTitle}</span>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            {match.players.map((p) => {
                              const st = p.perGame[gid];
                              const isRoundWinner = (st?.score ?? 0) === bestInRound && bestInRound > 0;
                              return (
                                <div
                                  key={p.id}
                                  className={`flex items-center justify-between rounded-md px-2 py-1 text-[11px] ${
                                    isRoundWinner
                                      ? 'bg-emerald-500/10 border border-emerald-500/30'
                                      : 'bg-zinc-100/80 dark:bg-zinc-800/50'
                                  }`}
                                >
                                  <span className="truncate font-medium">
                                    {p.name}
                                    {p.isSelf ? ` (${t.youBadge})` : ''}
                                  </span>
                                  <span className="font-mono-num flex items-center gap-1.5 shrink-0">
                                    {st ? (
                                      <>
                                        <span className="text-[10px] text-zinc-500">
                                          x{st.maxCombo} · {formatDurationMs(st.durationMs)}
                                        </span>
                                        <strong className={isRoundWinner ? 'text-emerald-600 dark:text-emerald-400' : ''}>
                                          {formatNumber(st.score, lang)}
                                        </strong>
                                      </>
                                    ) : (
                                      <span className="text-zinc-400">—</span>
                                    )}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );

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
              <Clock className="h-3.5 w-3.5 text-emerald-500" />
              <span>{formatDurationMs(elapsedMs)}</span>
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
          <div className="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center p-4">
            <div className="w-full rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] p-5 sm:p-6 shadow-xl">
              {/* Entry tabs: Play vs History */}
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#D5D9E0] dark:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 p-1 mb-5">
                <button
                  type="button"
                  onClick={() => setEntryTab('play')}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    entryTab === 'play'
                      ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                      : 'text-[#52525B] dark:text-zinc-400'
                  }`}
                >
                  <Swords className="h-3.5 w-3.5" />
                  <span>{lang === 'en' ? 'Play Duel' : 'Düello Oyna'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryTab('history');
                    void loadHistory();
                  }}
                  className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    entryTab === 'history'
                      ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                      : 'text-[#52525B] dark:text-zinc-400'
                  }`}
                >
                  <History className="h-3.5 w-3.5" />
                  <span>
                    {lang === 'en' ? `Past Duels (${duelHistory.length})` : `Geçmiş Düellolar (${duelHistory.length})`}
                  </span>
                </button>
              </div>

              {entryTab === 'play' ? (
                <>
                  <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/15 border border-indigo-400/35 text-indigo-500">
                    <Users className="h-6 w-6" />
                  </div>
                  <h1 className="text-center font-display text-xl font-bold">{t.partyTitle}</h1>
                  <p className="mt-1 text-center text-xs text-zinc-500 dark:text-zinc-400">
                    {lang === 'en'
                      ? '3 rounds • Play each game until you fail! No time limit.'
                      : '3 tur • Her oyunda yanana kadar oyna! Süre kısıtlaması yok.'}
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
                    {connecting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Crown className="h-4 w-4" />
                    )}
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
                </>
              ) : (
                renderHistoryList()
              )}
            </div>
          </div>
        )}

        {screen === 'lobby' && (
          <div className="mx-auto max-w-2xl p-4 sm:p-6 space-y-4">
            <div className="rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    {lang === 'en' ? 'Room Code' : 'Oda Kodu'} ·{' '}
                    {onlineRoom
                      ? lang === 'en'
                        ? 'Online'
                        : 'Çevrimiçi'
                      : lang === 'en'
                        ? 'Bot Mode'
                        : 'Bot Modu'}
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
                    {copied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {copied
                        ? t.copiedLink
                        : lang === 'en'
                          ? 'Copy Invite Link'
                          : 'Davet Linkini Kopyala'}
                    </span>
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

              {isHost ? (
                <div className="mt-5">
                  <div className="text-xs font-semibold text-zinc-500 mb-2">
                    {lang === 'en'
                      ? `Select 3 Games (${selectedGames.length}/3) — Each played until fail`
                      : `3 Oyun Seç (${selectedGames.length}/3) — Her biri yanana kadar`}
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
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{ backgroundColor: g.accent }}
                          />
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
              ) : (
                <div className="mt-5 rounded-xl bg-zinc-200/70 dark:bg-zinc-900 p-4 text-center text-xs text-zinc-600 dark:text-zinc-400">
                  {lang === 'en'
                    ? 'Waiting for the room host to start the match…'
                    : 'Oda sahibinin maçı başlatması bekleniyor…'}
                </div>
              )}
            </div>
          </div>
        )}

        {screen === 'playing' && (
          <div ref={containerRef} className="relative h-full w-full bg-[#0D0F14]">
            <canvas
              key={`party-${roundIdx}-${currentRoundGame?.id ?? 'game'}`}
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
          </div>
        )}

        {/* Between rounds: Player finished current game (failed) & sees live rival scores + Next Round CTA */}
        {screen === 'round-wait' && currentRoundGame && nextRoundGame && (
          <div className="mx-auto flex min-h-full max-w-md flex-col items-center justify-center p-4">
            <div className="w-full rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-white dark:bg-[#111113] p-6 text-center shadow-2xl animate-modal-in">
              <div className="font-mono-num text-[11px] font-bold uppercase tracking-widest text-indigo-500">
                {lang === 'en'
                  ? `ROUND ${roundIdx + 1}/${matchConfig?.games.length} DONE`
                  : `TUR ${roundIdx + 1}/${matchConfig?.games.length} BİTTİ`}
              </div>
              <h2 className="mt-1 font-display text-xl font-bold">
                {t.games[currentRoundGame.id].title}
              </h2>

              <div className="mt-4 space-y-2 text-left">
                {sortedPlayers.map((p) => {
                  const st =
                    p.id === selfId
                      ? myPerGameRef.current[currentRoundGame.id]
                      : p.perGame[currentRoundGame.id];
                  const stillPlaying = p.id !== selfId && !(p.roundIndex === roundIdx && p.finishedRound);
                  return (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-xs"
                    >
                      <span className="flex items-center gap-2 font-semibold">
                        <span>{p.name}</span>
                        {stillPlaying && (
                          <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                            {lang === 'en' ? 'LIVE' : 'OYNUYOR'}
                          </span>
                        )}
                      </span>
                      <span className="font-mono-num font-bold">
                        {formatNumber(st?.score ?? p.roundScore, lang)}
                      </span>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={startNextRound}
                className="mt-5 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold"
              >
                <Play className="h-4 w-4 fill-current" />
                <span>
                  {lang === 'en'
                    ? `Next: ${t.games[nextRoundGame.id].title}`
                    : `Sıradaki: ${t.games[nextRoundGame.id].title}`}
                </span>
              </button>
            </div>
          </div>
        )}

        {screen === 'podium' && (
          <div className="mx-auto flex min-h-full max-w-lg flex-col items-center justify-center p-4">
            <div className="w-full rounded-2xl border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-[#111113] p-6 text-center shadow-2xl animate-modal-in">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-500">
                <Crown className="h-6 w-6" />
              </div>
              <h2 className="font-display text-2xl font-bold">
                {lang === 'en' ? 'Match Podium' : 'Maç Sonucu'}
              </h2>

              {sortedPlayers.some((p) => p.id !== selfId && !p.isBot && !p.finishedMatch) && (
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/10 px-3 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>
                    {lang === 'en'
                      ? 'Rival still playing — you can leave, final scores sync automatically!'
                      : 'Rakip hâlâ oynuyor — çıksan da bitirdiğinde geçmişe işlenir!'}
                  </span>
                </div>
              )}

              <div className="mt-4 space-y-2 text-left">
                {sortedPlayers.map((p, idx) => (
                  <div
                    key={p.id}
                    className={`rounded-xl border px-3.5 py-2.5 ${
                      idx === 0
                        ? 'border-amber-400/60 bg-amber-500/15'
                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-semibold">
                        <span className="font-mono-num w-6">#{idx + 1}</span>
                        <span>{p.name}</span>
                      </span>
                      <span className="font-mono-num text-base font-bold">
                        {formatNumber(p.id === selfId ? myTotal : p.totalScore, lang)}
                      </span>
                    </div>
                    {matchConfig && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {matchConfig.games.map((gid) => {
                          const st = p.id === selfId ? myPerGameRef.current[gid] : p.perGame[gid];
                          return (
                            <span
                              key={gid}
                              className="rounded bg-zinc-200/70 dark:bg-zinc-800 px-2 py-0.5 font-mono-num text-[10px]"
                            >
                              {t.games[gid].title}: {formatNumber(st?.score ?? 0, lang)}
                              {st ? ` (x${st.maxCombo})` : ''}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="mt-5 grid grid-cols-2 gap-2">
                {isHost && (
                  <button
                    type="button"
                    onClick={() => setScreen('lobby')}
                    className="min-h-[44px] rounded-xl bg-indigo-600 text-white text-xs font-semibold"
                  >
                    {lang === 'en' ? 'Rematch Lobby' : 'Tekrar Oyna'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void loadHistory();
                    setScreen('history');
                  }}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-semibold"
                >
                  <History className="h-3.5 w-3.5" />
                  <span>{lang === 'en' ? 'Duel History' : 'Düello Geçmişi'}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={onBackToHub}
                className="mt-2 min-h-[40px] w-full rounded-xl text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200"
              >
                {t.backToHub}
              </button>
            </div>
          </div>
        )}

        {screen === 'history' && (
          <div className="mx-auto max-w-xl p-4 sm:p-6">
            <div className="rounded-2xl border border-zinc-400/50 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] p-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-display text-lg font-bold flex items-center gap-2">
                  <History className="h-5 w-5 text-indigo-500" />
                  <span>{lang === 'en' ? 'Past Duels' : 'Geçmiş Düellolar'}</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setScreen('entry')}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-semibold"
                >
                  {lang === 'en' ? 'New Room' : 'Yeni Oda'}
                </button>
              </div>
              {renderHistoryList()}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
