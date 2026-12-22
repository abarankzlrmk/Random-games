import { useState, type FormEvent } from 'react';
import { Dices, User, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

interface NicknameModalProps {
  initialNickname: string;
  canClose: boolean;
  onSave: (nickname: string) => void;
  onClose?: () => void;
}

export function NicknameModal({
  initialNickname,
  canClose,
  onSave,
  onClose,
}: NicknameModalProps) {
  const { t } = useLanguage();
  const [value, setValue] = useState(initialNickname);
  const [error, setError] = useState('');

  const handleRandom = () => {
    const pool = t.randomNicks;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const num = Math.floor(10 + Math.random() * 89);
    setValue(`${pick}${num}`.slice(0, 14));
    setError('');
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (trimmed.length < 2) {
      setError(t.nickError);
      return;
    }
    onSave(trimmed.slice(0, 14));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 backdrop-blur-[2px] p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div
        role="dialog"
        aria-modal="true"
        className="relative my-auto w-full max-w-md rounded-2xl bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800 p-5 sm:p-6 shadow-2xl animate-modal-in"
      >
        {canClose && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="absolute right-2.5 top-2.5 flex h-11 w-11 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
            aria-label={t.close}
          >
            <X className="w-5 h-5" />
          </button>
        )}

        <div className="flex items-center gap-3 mb-5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-100">
            <User className="w-5 h-5" />
          </div>
          <div className="min-w-0 pr-6">
            <h2 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              {canClose ? t.nickEditTitle : t.nickWelcomeTitle}
            </h2>
            <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
              {t.nickSubtitle}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="nickname-input"
              className="block text-[11px] font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mb-1.5"
            >
              {t.nickLabel}
            </label>
            <div className="flex gap-2">
              <input
                id="nickname-input"
                type="text"
                autoFocus
                maxLength={14}
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setError('');
                }}
                placeholder={t.nickPlaceholder}
                className="flex-1 min-w-0 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-3.5 py-2.5 text-base font-medium text-zinc-900 dark:text-zinc-50 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:border-zinc-900 dark:focus:border-zinc-400 focus:outline-none transition-colors"
              />
              <button
                type="button"
                onClick={handleRandom}
                title={t.nickRandomTitle}
                aria-label={t.nickRandomTitle}
                className="flex min-h-[46px] min-w-[46px] shrink-0 items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-50 transition-colors"
              >
                <Dices className="w-5 h-5" />
              </button>
            </div>
            {error && <p className="mt-1.5 text-xs font-medium text-rose-500">{error}</p>}
          </div>

          <button
            type="submit"
            className="min-h-[46px] w-full rounded-lg bg-zinc-900 hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-4 py-2.5 font-medium transition-colors active:scale-[0.99]"
          >
            {canClose ? t.nickSave : t.nickEnter}
          </button>
        </form>
      </div>
    </div>
  );
}
