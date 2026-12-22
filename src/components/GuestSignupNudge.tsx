import { Trophy, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface GuestSignupNudgeProps {
  open: boolean;
  onSignUp: () => void;
  onDismiss: () => void;
}

export function GuestSignupNudge({ open, onSignUp, onDismiss }: GuestSignupNudgeProps) {
  const { t } = useLanguage();
  if (!open) return null;

  return (
    <div className="fixed bottom-4 left-1/2 z-40 w-[calc(100%-1.5rem)] max-w-md -translate-x-1/2 pb-[env(safe-area-inset-bottom)] animate-modal-in">
      <div className="relative rounded-2xl border border-zinc-400/60 dark:border-zinc-700 bg-[#EAEDF1]/95 dark:bg-[#141417]/95 backdrop-blur-md p-4 shadow-2xl">
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t.close}
          className="absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-lg text-[#52525B] dark:text-zinc-400 hover:bg-[#D5D9E0] dark:hover:bg-zinc-800 transition-colors"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-start gap-3 pr-7">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-400">
            <Trophy className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h3 className="font-display text-sm font-bold text-[#18181B] dark:text-zinc-50">
              {t.nudgeTitle}
            </h3>
            <p className="mt-0.5 text-xs text-[#52525B] dark:text-zinc-400">
              {t.nudgeSubtitle}
            </p>
          </div>
        </div>

        <div className="mt-3.5 flex items-center gap-2">
          <button
            type="button"
            onClick={onSignUp}
            className="flex min-h-[40px] flex-1 items-center justify-center rounded-lg bg-[#18181B] hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-3 text-xs font-semibold transition-colors"
          >
            {t.nudgeCta}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="flex min-h-[40px] items-center justify-center rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-[#D5D9E0] dark:bg-zinc-900 hover:bg-zinc-300 dark:hover:bg-zinc-800 px-3 text-xs font-medium text-[#18181B] dark:text-zinc-300 transition-colors"
          >
            {t.nudgeLater}
          </button>
        </div>
      </div>
    </div>
  );
}
