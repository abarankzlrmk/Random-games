import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Crown,
  Info,
  LayoutGrid,
  Radio,
  Swords,
  Trophy,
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
  onOpenLive: () => void;
  onOpenKoth: () => void;
  onOpenGauntlet: () => void;
  onOpenCup: () => void;
}

type ModeInfoId = 'rush' | 'koth' | 'gauntlet' | 'cup';

export function ModePickerModal({
  onClose,
  onOpenLive,
  onOpenKoth,
  onOpenGauntlet,
  onOpenCup,
}: ModePickerModalProps) {
  const { t, lang } = useLanguage();
  const [rushSlot, setRushSlot] = useState(() => getCurrentHourlyRushSlot(Date.now()));
  const [kothSession, setKothSession] = useState(() => getCurrentKothSession(Date.now()));
  const [openInfo, setOpenInfo] = useState<ModeInfoId | null>(null);

  useEffect(() => {
    const sync = () => {
      const now = Date.now();
      setRushSlot(getCurrentHourlyRushSlot(now));
      setKothSession(getCurrentKothSession(now));
    };
    sync();
    const id = window.setInterval(sync, 1000);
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

  const toggleInfo = (id: ModeInfoId) => {
    setOpenInfo((prev) => (prev === id ? null : id));
  };

  const infoTexts: Record<ModeInfoId, string> = {
    rush:
      lang === 'en'
        ? 'A shared game rotates every hour. Every run adds to your cumulative hourly total on the live scoreboard.'
        : 'Her saat başı ortak bir oyun seçilir. Yandıkça tur skorun saatlik toplamına eklenir; canlı tabloda zirve için durmadan puan kas.',
    koth:
      lang === 'en'
        ? 'Everyone competes on the same 1-hour game. Your single highest run claims the crown before the hour resets.'
        : 'Herkes 1 saat boyunca aynı oyunda yarışır. Süre bitmeden en yüksek tek tur skorunu yapan tacı alır; istediğin kadar tekrar dene.',
    gauntlet:
      lang === 'en'
        ? 'Play today’s 4 shared games back-to-back until you fail each stage. Combined score ranks on the daily board.'
        : 'Günün 4 ortak oyununu art arda oyna. Her oyunda yanana kadar topladığın puanlar birleşir ve günlük sıralamaya yazılır.',
    cup:
      lang === 'en'
        ? 'A fixed 5-game weekly tournament. You only get 3 total attempts — your highest run counts on the cup standings.'
        : 'Haftanın sabit 5 oyunluk turnuvası. Toplam sadece 3 deneme hakkın var; en yüksek toplam skorun kupa tablosuna işlenir.',
  };

  const renderInfoButton = (id: ModeInfoId) => {
    const active = openInfo === id;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          toggleInfo(id);
        }}
        aria-label={lang === 'en' ? 'Mode info' : 'Mod bilgisi'}
        title={lang === 'en' ? 'How to play' : 'Nasıl oynanır?'}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition-colors ${
          active
            ? 'border-amber-500/60 bg-amber-500/20 text-amber-700 dark:text-amber-300'
            : 'border-zinc-300/80 dark:border-zinc-700 bg-zinc-100/80 dark:bg-zinc-800/80 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
        }`}
      >
        <Info className="h-3.5 w-3.5" />
      </button>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={lang === 'en' ? 'Game Modes' : 'Oyun Modları'}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl border border-zinc-400/40 dark:border-zinc-800 bg-[#EAEDF1] dark:bg-[#111113] text-[#18181B] dark:text-zinc-50 shadow-2xl animate-modal-in"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-400/35 dark:border-zinc-800 px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300">
              <LayoutGrid className="h-4 w-4" />
            </div>
            <h2 className="font-display text-base sm:text-lg font-bold">
              {lang === 'en' ? 'Game Modes' : 'Oyun Modları'}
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
          {/* Canlı Arenalar */}
          <div>
            <div className="mb-2.5 px-0.5 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              {lang === 'en' ? 'Live Arenas' : 'Canlı Arenalar'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-start">
              {/* Skor Yarışı (1H Cumulative) */}
              <div className="rounded-xl border border-amber-500/35 hover:border-amber-500/70 bg-white/80 dark:bg-zinc-900/75 transition-all overflow-hidden">
                <div className="flex items-center gap-2 p-3.5">
                  <button
                    type="button"
                    onClick={() => pick(onOpenLive)}
                    className="group flex flex-1 items-center justify-between gap-2.5 min-w-0 text-left"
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
                          <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-amber-700 dark:text-amber-300 shrink-0">
                            {formatCountdown(rushSlot.msRemaining)}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                          {t.games[rushSlot.game.id].title} ·{' '}
                          <span className="font-mono-num font-bold text-amber-700 dark:text-amber-300">
                            #1 +110 GP
                          </span>
                        </p>
                      </div>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-amber-500 transition-colors" />
                  </button>
                  {renderInfoButton('rush')}
                </div>
                {openInfo === 'rush' && (
                  <div className="border-t border-amber-500/20 bg-amber-500/8 px-3.5 py-2.5 text-[11px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                    {infoTexts.rush}
                  </div>
                )}
              </div>

              {/* Tepenin Kralı (1H Best Run) */}
              <div className="rounded-xl border border-amber-500/35 hover:border-amber-500/70 bg-white/80 dark:bg-zinc-900/75 transition-all overflow-hidden">
                <div className="flex items-center gap-2 p-3.5">
                  <button
                    type="button"
                    onClick={() => pick(onOpenKoth)}
                    className="group flex flex-1 items-center justify-between gap-2.5 min-w-0 text-left"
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
                          <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 font-mono-num text-[10px] font-bold text-amber-700 dark:text-amber-300 shrink-0">
                            {formatCountdown(kothSession.msRemaining)}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                          {t.games[kothSession.game.id].title} ·{' '}
                          <span className="font-mono-num font-bold text-amber-700 dark:text-amber-300">
                            #1 +120 GP
                          </span>
                        </p>
                      </div>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-amber-500 transition-colors" />
                  </button>
                  {renderInfoButton('koth')}
                </div>
                {openInfo === 'koth' && (
                  <div className="border-t border-amber-500/20 bg-amber-500/8 px-3.5 py-2.5 text-[11px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                    {infoTexts.koth}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Turnuvalar & Seriler */}
          <div>
            <div className="mb-2.5 px-0.5 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
              {lang === 'en' ? 'Tournaments & Series' : 'Turnuva & Seriler'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-start">
              {/* Günlük Maraton */}
              <div className="rounded-xl border border-zinc-400/40 dark:border-zinc-800 hover:border-zinc-500 dark:hover:border-zinc-600 bg-white/80 dark:bg-zinc-900/75 transition-all overflow-hidden">
                <div className="flex items-center gap-2 p-3.5">
                  <button
                    type="button"
                    onClick={() => pick(onOpenGauntlet)}
                    className="group flex flex-1 items-center justify-between gap-2.5 min-w-0 text-left"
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
                            ? `${lang === 'en' ? 'Best' : 'En iyi'}: ${formatNumber(dailyGauntletRec.bestScore, lang)} · `
                            : ''}
                          <span className="font-mono-num font-bold text-rose-600 dark:text-rose-300">
                            #1 +400 GP
                          </span>
                        </p>
                      </div>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-rose-500 transition-colors" />
                  </button>
                  {renderInfoButton('gauntlet')}
                </div>
                {openInfo === 'gauntlet' && (
                  <div className="border-t border-rose-500/20 bg-rose-500/8 px-3.5 py-2.5 text-[11px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                    {infoTexts.gauntlet}
                  </div>
                )}
              </div>

              {/* Haftalık Kupa */}
              <div className="rounded-xl border border-zinc-400/40 dark:border-zinc-800 hover:border-zinc-500 dark:hover:border-zinc-600 bg-white/80 dark:bg-zinc-900/75 transition-all overflow-hidden">
                <div className="flex items-center gap-2 p-3.5">
                  <button
                    type="button"
                    onClick={() => pick(onOpenCup)}
                    className="group flex flex-1 items-center justify-between gap-2.5 min-w-0 text-left"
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
                          <span className="rounded-full bg-zinc-200 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-bold text-zinc-600 dark:text-zinc-300 shrink-0">
                            {lang === 'en' ? '3 Tries' : '3 Hak'}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                          {lang === 'en' ? '5-game cup' : '5 oyunluk kupa'} ·{' '}
                          <span className="font-mono-num font-bold text-amber-700 dark:text-amber-300">
                            #1 +850 GP
                          </span>
                        </p>
                      </div>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400 group-hover:text-amber-500 transition-colors" />
                  </button>
                  {renderInfoButton('cup')}
                </div>
                {openInfo === 'cup' && (
                  <div className="border-t border-amber-500/20 bg-amber-500/8 px-3.5 py-2.5 text-[11px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                    {infoTexts.cup}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
