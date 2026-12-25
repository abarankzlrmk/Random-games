import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Crown,
  Gamepad2,
  Radio,
  Shield,
  Swords,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { formatNumber } from '../utils/format';
import {
  formatCountdown,
  getDailyGauntletLocalRecord,
  getTodayDailyGauntlet,
} from '../utils/dailyChallenge';
import { getCurrentHourlyRushSlot, getCurrentKothSession } from '../services/liveArena';

interface ModePickerModalProps {
  onClose: () => void;
  onOpenRanked: (tab?: 'modes' | 'ladder' | 'history') => void;
  onOpenParty: (tab?: 'play' | 'history', preset?: 'battle-royale') => void;
  onOpenLive: () => void;
  onOpenKoth: () => void;
  onOpenGauntlet: () => void;
  onOpenCup: () => void;
}

function formatMinSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function ModePickerModal({
  onClose,
  onOpenRanked,
  onOpenParty,
  onOpenLive,
  onOpenKoth,
  onOpenGauntlet,
  onOpenCup,
}: ModePickerModalProps) {
  const { t, lang } = useLanguage();
  const [rushSlot, setRushSlot] = useState(() => getCurrentHourlyRushSlot());
  const [kothSession, setKothSession] = useState(() => getCurrentKothSession());

  useEffect(() => {
    const id = window.setInterval(() => {
      setRushSlot(getCurrentHourlyRushSlot());
      setKothSession(getCurrentKothSession());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const dailyGauntlet = getTodayDailyGauntlet();
  const dailyGauntletRec = getDailyGauntletLocalRecord(dailyGauntlet.dateKey);

  const pick = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={lang === 'en' ? 'Select Mode' : 'Mod Seç'}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-zinc-400/40 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] text-[#18181B] dark:text-zinc-50 shadow-2xl animate-modal-in"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-400/35 dark:border-zinc-800 px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950">
              <Gamepad2 className="h-4 w-4" />
            </div>
            <h2 className="font-display text-base sm:text-lg font-bold">
              {lang === 'en' ? 'Select Mode' : 'Mod Seç'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-300/60 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Mode Grid */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-5">
          {/* Online & Competitive */}
          <div>
            <div className="mb-2.5 px-0.5 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              {lang === 'en' ? 'Online & Versus' : 'Online & Kapışma'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Ranked 1v1 */}
              <button
                type="button"
                onClick={() => pick(() => onOpenRanked('modes'))}
                className="group flex items-center justify-between gap-3 rounded-xl border border-emerald-500/35 hover:border-emerald-500/70 bg-white/80 dark:bg-zinc-900/75 p-3.5 text-left transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                    <Shield className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display text-sm font-bold truncate">
                        {lang === 'en' ? 'Ranked 1v1' : 'Dereceli 1v1'}
                      </span>
                      <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        ELO
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {lang === 'en' ? 'Find live opponent' : 'Canlı rakip bul'}
                    </p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-emerald-500 transition-colors" />
              </button>

              {/* Private Room */}
              <button
                type="button"
                onClick={() => pick(() => onOpenParty('play'))}
                className="group flex items-center justify-between gap-3 rounded-xl border border-indigo-500/35 hover:border-indigo-500/70 bg-white/80 dark:bg-zinc-900/75 p-3.5 text-left transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-700 dark:text-indigo-300">
                    <Users className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display text-sm font-bold truncate">
                        {lang === 'en' ? 'Private Room' : 'Özel Oda'}
                      </span>
                      <span className="rounded-full bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                        VS
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {lang === 'en' ? 'Play with a friend' : 'Arkadaşınla kapış'}
                    </p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-indigo-500 transition-colors" />
              </button>

              {/* Battle Royale */}
              <button
                type="button"
                onClick={() => pick(() => onOpenParty('play', 'battle-royale'))}
                className="group sm:col-span-2 flex items-center justify-between gap-3 rounded-xl border border-rose-500/35 hover:border-rose-500/70 bg-white/80 dark:bg-zinc-900/75 p-3.5 text-left transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-700 dark:text-rose-300">
                    <Crown className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display text-sm font-bold truncate">
                        Battle Royale
                      </span>
                      <span className="rounded-full bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                        {lang === 'en' ? 'Knockout' : 'Eleme'}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {lang === 'en' ? '6 players · 5 elimination rounds' : '6 kişi · 5 turlu eleme'}
                    </p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-rose-500 transition-colors" />
              </button>
            </div>
          </div>

          {/* Live & Timed Events */}
          <div>
            <div className="mb-2.5 px-0.5 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              {lang === 'en' ? 'Live & Events' : 'Canlı & Etkinlikler'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {/* Skor Yarışı (1H Cumulative) */}
              <button
                type="button"
                onClick={() => pick(onOpenLive)}
                className="group flex items-center justify-between gap-3 rounded-xl border border-amber-500/35 hover:border-amber-500/70 bg-white/80 dark:bg-zinc-900/75 p-3.5 text-left transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
                    <Radio className="h-5 w-5 animate-pulse" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display text-sm font-bold truncate">
                        {lang === 'en' ? 'Score Rush' : 'Skor Yarışı'}
                      </span>
                      <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-amber-700 dark:text-amber-300">
                        {formatCountdown(rushSlot.msRemaining)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {t.games[rushSlot.game.id].title} · {lang === 'en' ? 'Hourly total' : 'Saatlik toplam'}
                    </p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-amber-500 transition-colors" />
              </button>

              {/* Tepenin Kralı (1H Best Run) */}
              <button
                type="button"
                onClick={() => pick(onOpenKoth)}
                className="group flex items-center justify-between gap-3 rounded-xl border border-amber-500/35 hover:border-amber-500/70 bg-white/80 dark:bg-zinc-900/75 p-3.5 text-left transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
                    <Crown className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display text-sm font-bold truncate">
                        {lang === 'en' ? 'King of the Hill' : 'Tepenin Kralı'}
                      </span>
                      <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-amber-700 dark:text-amber-300">
                        {formatMinSec(kothSession.secRemaining)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {t.games[kothSession.game.id].title} · {lang === 'en' ? 'Best run' : 'En iyi tur'}
                    </p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-amber-500 transition-colors" />
              </button>

              {/* Günlük Maraton */}
              <button
                type="button"
                onClick={() => pick(onOpenGauntlet)}
                className="group flex items-center justify-between gap-3 rounded-xl border border-zinc-400/40 dark:border-zinc-800 hover:border-zinc-500 dark:hover:border-zinc-600 bg-white/80 dark:bg-zinc-900/75 p-3.5 text-left transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-700 dark:text-rose-300">
                    <Swords className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <span className="font-display text-sm font-bold truncate block">
                      {t.gauntletTitle}
                    </span>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {dailyGauntletRec && dailyGauntletRec.bestScore > 0
                        ? `${lang === 'en' ? 'Best' : 'En iyi'}: ${formatNumber(dailyGauntletRec.bestScore, lang)}`
                        : t.gauntletSub}
                    </p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-rose-500 transition-colors" />
              </button>

              {/* Haftalık Kupa */}
              <button
                type="button"
                onClick={() => pick(onOpenCup)}
                className="group flex items-center justify-between gap-3 rounded-xl border border-zinc-400/40 dark:border-zinc-800 hover:border-zinc-500 dark:hover:border-zinc-600 bg-white/80 dark:bg-zinc-900/75 p-3.5 text-left transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
                    <Trophy className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-display text-sm font-bold truncate">
                        {lang === 'en' ? 'Weekly Cup' : 'Haftalık Kupa'}
                      </span>
                      <span className="rounded-full bg-zinc-200 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold text-zinc-600 dark:text-zinc-300">
                        {lang === 'en' ? '3 Tries' : '3 Hak'}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                      {lang === 'en' ? '5-game weekly tournament' : '5 oyunluk haftalık turnuva'}
                    </p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-amber-500 transition-colors" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
