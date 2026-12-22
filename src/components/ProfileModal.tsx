import { useEffect, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Crown,
  Flame,
  Palette,
  Sliders,
  Sparkles,
  Trophy,
  Volume2,
  X,
} from 'lucide-react';
import {
  fetchPublicPlayerProfile,
  type PlayerGameMetric,
  type WeeklyChampionBadge,
} from '../services/playerStats';
import { GAMES } from '../games/gamesRegistry';
import type { GameId, SkillCategory } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { getGuestBestScores, getRatingFromScores } from '../utils/storage';
import { getRankInfo } from '../utils/ranks';
import {
  ACHIEVEMENTS,
  getAchievementText,
  getDailyQuests,
  getProgression,
} from '../utils/progression';
import {
  getUserPreferences,
  saveUserPreferences,
  type CosmeticTheme,
  type SoundPack,
} from '../utils/haptics';
import { arcadeAudio } from '../utils/audio';
import { formatNumber } from '../utils/format';

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
}

function ReflexRadarSvg({
  scores,
  labels,
}: {
  scores: Record<SkillCategory, number>;
  labels: Record<SkillCategory, string>;
}) {
  // 4 axes: Top (speed), Right (precision), Bottom (rhythm), Left (composure)
  const cx = 110;
  const cy = 96;
  const r = 62;
  const dirs: Array<{ key: SkillCategory; dx: number; dy: number; lx: number; ly: number }> = [
    { key: 'speed', dx: 0, dy: -1, lx: cx, ly: cy - r - 12 },
    { key: 'precision', dx: 1, dy: 0, lx: cx + r + 10, ly: cy + 4 },
    { key: 'rhythm', dx: 0, dy: 1, lx: cx, ly: cy + r + 18 },
    { key: 'composure', dx: -1, dy: 0, lx: cx - r - 10, ly: cy + 4 },
  ];

  const points = dirs
    .map((d) => {
      const val = Math.max(0.14, Math.min(1, scores[d.key]));
      return `${(cx + d.dx * r * val).toFixed(1)},${(cy + d.dy * r * val).toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg viewBox="0 0 220 194" className="w-full max-w-[230px] mx-auto overflow-visible">
      {[0.33, 0.66, 1].map((scale) => (
        <polygon
          key={scale}
          points={dirs
            .map((d) => `${cx + d.dx * r * scale},${cy + d.dy * r * scale}`)
            .join(' ')}
          fill="none"
          stroke="currentColor"
          className="text-zinc-300 dark:text-zinc-800"
          strokeWidth="1"
        />
      ))}
      <line x1={cx} y1={cy - r} x2={cx} y2={cy + r} stroke="currentColor" className="text-zinc-300 dark:text-zinc-800" strokeWidth="1" />
      <line x1={cx - r} y1={cy} x2={cx + r} y2={cy} stroke="currentColor" className="text-zinc-300 dark:text-zinc-800" strokeWidth="1" />
      <polygon
        points={points}
        fill="rgba(16, 185, 129, 0.24)"
        stroke="#10b981"
        strokeWidth="2.2"
      />
      {dirs.map((d) => {
        const val = Math.max(0.14, Math.min(1, scores[d.key]));
        const px = cx + d.dx * r * val;
        const py = cy + d.dy * r * val;
        return (
          <g key={d.key}>
            <circle cx={px} cy={py} r="3.5" fill="#10b981" />
            <text
              x={d.lx}
              y={d.ly}
              textAnchor={d.dx === 0 ? 'middle' : d.dx > 0 ? 'start' : 'end'}
              className="fill-zinc-600 dark:fill-zinc-400 text-[10px] font-semibold"
            >
              {labels[d.key]}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function ProfileModal({ open, onClose }: ProfileModalProps) {
  const { t, lang } = useLanguage();
  const { user, username, userBestScores, openAuthModal, openAccountModal } = useAuth();
  const isSignedIn = Boolean(user && username);

  const [tab, setTab] = useState<'overview' | 'quests' | 'settings'>('overview');
  const [prefs, setPrefs] = useState(() => getUserPreferences());
  const [metricsByGame, setMetricsByGame] = useState<Map<GameId, PlayerGameMetric>>(new Map());
  const [weeklyBadges, setWeeklyBadges] = useState<WeeklyChampionBadge[]>([]);

  useEffect(() => {
    if (!open || !isSignedIn || !user) return;
    let cancelled = false;
    fetchPublicPlayerProfile({ userId: user.id, nickname: username || '' }).then((res) => {
      if (cancelled) return;
      setMetricsByGame(new Map(res.games.map((g) => [g.gameId, g])));
      setWeeklyBadges(res.weeklyBadges);
    });
    return () => {
      cancelled = true;
    };
  }, [open, isSignedIn, user, username]);

  if (!open) return null;

  const gameIds = GAMES.map((g) => g.id);
  const scoresByGame: Partial<Record<GameId, number>> = {};
  if (isSignedIn) {
    for (const id of gameIds) scoresByGame[id] = userBestScores[id] ?? 0;
  } else {
    const guest = getGuestBestScores(gameIds);
    for (const id of gameIds) scoresByGame[id] = guest[id]?.score ?? 0;
  }

  const rating = getRatingFromScores(scoresByGame, gameIds);
  const rankInfo = getRankInfo(rating.total, lang);
  const prog = getProgression();
  const quests = getDailyQuests(prog);

  // Compute 4-axis skill radar normalized to 5000 pts avg per category
  const radarScores: Record<SkillCategory, number> = {
    speed: 0,
    precision: 0,
    rhythm: 0,
    composure: 0,
  };
  (['speed', 'precision', 'rhythm', 'composure'] as SkillCategory[]).forEach((cat) => {
    const catGames = GAMES.filter((g) => g.category === cat);
    const sum = catGames.reduce((acc, g) => acc + (scoresByGame[g.id] ?? 0), 0);
    const avg = catGames.length > 0 ? sum / catGames.length : 0;
    radarScores[cat] = Math.min(1, avg / 4500);
  });

  const updatePref = (patch: Partial<typeof prefs>) => {
    const next = saveUserPreferences(patch);
    setPrefs(next);
    if (patch.soundPack) {
      arcadeAudio.unlock();
      arcadeAudio.playComboChime(4, 1);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[88dvh] w-full max-w-xl flex-col rounded-2xl bg-[#EAEDF1] dark:bg-[#111113] border border-zinc-400/50 dark:border-zinc-800 shadow-2xl overflow-hidden animate-modal-in"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-zinc-400/40 dark:border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 font-display font-bold">
              {(username || t.guestBadge).slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base sm:text-lg font-bold truncate text-[#18181B] dark:text-zinc-50">
                  {isSignedIn ? username : t.guestBadge}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${rankInfo.tier.pillClass}`}
                >
                  {rankInfo.rankTitle}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#52525B] dark:text-zinc-400">
                <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-semibold">
                  <Flame className="h-3 w-3" />
                  {t.streakDays(prog.streakDays)}
                </span>
                <span>·</span>
                <span>
                  {prog.unlockedAchievements.length}/{ACHIEVEMENTS.length} {t.achievementsTitle}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {isSignedIn ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openAccountModal();
                }}
                className="rounded-lg border border-zinc-400/50 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-xs font-semibold text-[#18181B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                {t.accountTitle}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  openAuthModal('signup');
                }}
                className="rounded-lg bg-[#18181B] dark:bg-zinc-100 px-2.5 py-1.5 text-xs font-semibold text-white dark:text-zinc-950"
              >
                {t.authSignInSignUp}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t.close}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-300/60 dark:hover:bg-zinc-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="grid grid-cols-3 gap-1 border-b border-zinc-400/40 dark:border-zinc-800 bg-[#D5D9E0]/60 dark:bg-[#0c0c0e] p-2">
          <button
            type="button"
            onClick={() => setTab('overview')}
            className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
              tab === 'overview'
                ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                : 'text-[#52525B] dark:text-zinc-400'
            }`}
          >
            <Trophy className="h-3.5 w-3.5" />
            <span>{lang === 'en' ? 'Reflex Radar' : 'Refleks Karnesi'}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('quests')}
            className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
              tab === 'quests'
                ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                : 'text-[#52525B] dark:text-zinc-400'
            }`}
          >
            <Award className="h-3.5 w-3.5" />
            <span>{t.questsTitle}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
              tab === 'settings'
                ? 'bg-white dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                : 'text-[#52525B] dark:text-zinc-400'
            }`}
          >
            <Sliders className="h-3.5 w-3.5" />
            <span>{lang === 'en' ? 'Style & Feel' : 'Stil & His'}</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {tab === 'overview' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-4">
                <ReflexRadarSvg scores={radarScores} labels={t.categoryLabels} />
                <div className="space-y-3">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                      {t.totalPoints}
                    </div>
                    <div className="font-mono-num text-3xl font-bold text-[#18181B] dark:text-zinc-50">
                      {formatNumber(rating.total, lang)}
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] text-zinc-500 mb-1">
                      <span>Lv. {rankInfo.tier.level}/10</span>
                      <span className="font-mono-num">
                        {rankInfo.nextRankTitle && rankInfo.nextThreshold
                          ? `${rankInfo.nextRankTitle} · ${formatNumber(rankInfo.nextThreshold, lang)}`
                          : 'MAX'}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${rankInfo.progressPct}%`,
                          backgroundColor: rankInfo.tier.barColor,
                        }}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-zinc-100 dark:bg-zinc-900 p-2">
                      <div className="text-[10px] text-zinc-500 uppercase">
                        {lang === 'en' ? 'Total Runs' : 'Toplam Tur'}
                      </div>
                      <div className="font-mono-num font-bold text-zinc-900 dark:text-zinc-100">
                        {formatNumber(prog.totalRuns, lang)}
                      </div>
                    </div>
                    <div className="rounded-lg bg-zinc-100 dark:bg-zinc-900 p-2">
                      <div className="text-[10px] text-zinc-500 uppercase">
                        {lang === 'en' ? 'Marathon PB' : 'Maraton Rekoru'}
                      </div>
                      <div className="font-mono-num font-bold text-zinc-900 dark:text-zinc-100">
                        {prog.gauntletBest > 0 ? formatNumber(prog.gauntletBest, lang) : '—'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {weeklyBadges.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {weeklyBadges.map((b) => (
                    <span
                      key={b.weekLabel}
                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/45 bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-800 dark:text-amber-300"
                    >
                      <Crown className="h-3.5 w-3.5" />
                      <span>
                        {lang === 'en' ? `${b.weekLabel} Champion` : `${b.weekLabel} Şampiyonu`}
                      </span>
                    </span>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-500 px-1 gap-2">
                  <span className="truncate">
                    {lang === 'en' ? 'Records & AVG 10' : 'Rekorlar & Son 10 Ort.'}
                  </span>
                  <div className="flex items-center gap-3 shrink-0 whitespace-nowrap">
                    <span className="w-[74px] text-right">
                      {lang === 'en' ? 'AVG 10' : 'Son 10 Ort.'}
                    </span>
                    <span className="w-14 text-right">{lang === 'en' ? 'PB' : 'Rekor'}</span>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {GAMES.map((g) => {
                    const sc = scoresByGame[g.id] ?? 0;
                    const remoteAvg10 = metricsByGame.get(g.id)?.avg10;
                    const localRuns = prog.recentRuns
                      .filter((r) => r.gameId === g.id && r.score > 0)
                      .slice(0, 10);
                    const avg10 =
                      remoteAvg10 && remoteAvg10 > 0
                        ? remoteAvg10
                        : localRuns.length > 0
                          ? Math.round(localRuns.reduce((a, b) => a + b.score, 0) / localRuns.length)
                          : 0;
                    return (
                      <div
                        key={g.id}
                        className="flex items-center justify-between rounded-lg border border-zinc-400/35 dark:border-zinc-800 bg-white/75 dark:bg-zinc-900/50 px-3 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{ backgroundColor: g.accent }}
                          />
                          <span className="truncate text-xs font-medium text-[#18181B] dark:text-zinc-200">
                            {t.games[g.id].title}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 font-mono-num text-xs shrink-0">
                          <span className="w-[74px] text-right text-[#52525B] dark:text-zinc-400">
                            {avg10 > 0 ? formatNumber(avg10, lang) : '—'}
                          </span>
                          <span className="w-14 text-right font-bold text-[#18181B] dark:text-zinc-50">
                            {sc > 0 ? formatNumber(sc, lang) : '—'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {tab === 'quests' && (
            <>
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  {lang === 'en' ? 'Today’s Quests' : 'Günün Görevleri'}
                </h3>
                {quests.map((q) => {
                  const pct = Math.min(100, Math.round((q.current / q.target) * 100));
                  return (
                    <div
                      key={q.id}
                      className={`rounded-xl border p-3 ${
                        q.completed
                          ? 'border-emerald-400/50 bg-emerald-500/10'
                          : 'border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                        <span className="flex items-center gap-1.5 text-[#18181B] dark:text-zinc-100">
                          {q.completed && <CheckCircle2 className="h-4 w-4 text-emerald-500" />}
                          {lang === 'en' ? q.en : q.tr}
                        </span>
                        <span className="font-mono-num text-[11px] text-zinc-500">
                          {formatNumber(q.current, lang)} / {formatNumber(q.target, lang)}
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 w-full rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${q.completed ? 'bg-emerald-500' : 'bg-amber-500'}`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  {t.achievementsTitle} ({prog.unlockedAchievements.length}/{ACHIEVEMENTS.length})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {ACHIEVEMENTS.map((ach) => {
                    const unlocked = prog.unlockedAchievements.includes(ach.id);
                    const text = getAchievementText(ach, lang);
                    return (
                      <div
                        key={ach.id}
                        className={`flex items-start gap-2.5 rounded-xl border p-3 transition-opacity ${
                          unlocked
                            ? 'border-amber-400/45 bg-amber-500/10'
                            : 'border-zinc-400/35 dark:border-zinc-800 bg-white/50 dark:bg-zinc-900/40 opacity-55'
                        }`}
                      >
                        <span className="text-lg leading-none">{ach.icon}</span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#18181B] dark:text-zinc-100">
                            {text.title}
                          </div>
                          <div className="text-[11px] text-[#52525B] dark:text-zinc-400">
                            {text.desc}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {tab === 'settings' && (
            <div className="space-y-4">
              {/* Sound Pack */}
              <div className="rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-[#18181B] dark:text-zinc-100 mb-2.5">
                  <Volume2 className="h-4 w-4 text-emerald-500" />
                  <span>{lang === 'en' ? 'Audio Synthesizer Pack' : 'Ses Paketi'}</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'synth', label: 'Neon Synth' },
                      { id: 'arcade', label: '8-Bit Arcade' },
                      { id: 'minimal', label: 'Minimal' },
                    ] as Array<{ id: SoundPack; label: string }>
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => updatePref({ soundPack: p.id })}
                      className={`min-h-[40px] rounded-lg border text-xs font-semibold transition-colors ${
                        prefs.soundPack === p.id
                          ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                          : 'border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Cosmetic Canvas Accent */}
              <div className="rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-4">
                <div className="flex items-center gap-2 text-xs font-bold text-[#18181B] dark:text-zinc-100 mb-2.5">
                  <Palette className="h-4 w-4 text-amber-500" />
                  <span>{lang === 'en' ? 'Arena Glow Cosmetic' : 'Arena Işık Teması'}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'default', label: lang === 'en' ? 'Per-Game' : 'Oyuna Özel', dot: '#10b981' },
                      { id: 'cyber', label: 'Cyber Cyan', dot: '#06b6d4' },
                      { id: 'gold', label: 'Solar Gold', dot: '#f59e0b' },
                      { id: 'crimson', label: 'Crimson', dot: '#f43f5e' },
                    ] as Array<{ id: CosmeticTheme; label: string; dot: string }>
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => updatePref({ cosmeticTheme: c.id })}
                      className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                        prefs.cosmeticTheme === c.id
                          ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-950'
                          : 'border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300'
                      }`}
                    >
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.dot }} />
                      <span>{c.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Haptics & Reduced Motion */}
              <div className="space-y-2 rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-white/80 dark:bg-zinc-900/50 p-4">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-[#18181B] dark:text-zinc-100">
                      {lang === 'en' ? 'Mobile Haptic Vibration' : 'Mobil Dokunsal Titreşim'}
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {lang === 'en'
                        ? 'Subtle vibration on hits, criticals, and game over.'
                        : 'İsabet, kritik ve oyun sonunda hafif titreşim.'}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.hapticsEnabled}
                    onChange={(e) => updatePref({ hapticsEnabled: e.target.checked })}
                    className="h-5 w-5 accent-emerald-600"
                  />
                </label>

                <div className="h-px bg-zinc-200 dark:bg-zinc-800 my-2" />

                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-xs font-semibold text-[#18181B] dark:text-zinc-100 flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-indigo-500" />
                      <span>{lang === 'en' ? 'Reduced Motion' : 'Azaltılmış Hareket'}</span>
                    </div>
                    <div className="text-[11px] text-zinc-500">
                      {lang === 'en'
                        ? 'Disables screen shake, phase flashes, and background drift.'
                        : 'Ekran sarsıntısı, flaş ve arka plan kaymasını kapatır.'}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.reducedMotion}
                    onChange={(e) => updatePref({ reducedMotion: e.target.checked })}
                    className="h-5 w-5 accent-emerald-600"
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
