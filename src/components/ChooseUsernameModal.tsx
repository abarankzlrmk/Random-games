import { useState, type FormEvent } from 'react';
import { AlertCircle, Loader2, Sparkles, User } from 'lucide-react';
import { useAuth, type AuthErrorCode } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';

export function ChooseUsernameModal() {
  const { t } = useLanguage();
  const { needsUsername, claimOrRenameUsername, signOut } = useAuth();

  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!needsUsername) return null;

  const getErrorText = (code?: AuthErrorCode, fallback?: string): string => {
    switch (code) {
      case 'username_short':
        return t.authErrUsernameShort;
      case 'username_long':
        return t.authErrUsernameLong;
      case 'username_taken':
        return t.authErrUsernameTaken;
      case 'supabase_missing':
        return t.authErrSupabaseMissing;
      default:
        return fallback || t.authErrUnknown;
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const res = await claimOrRenameUsername(value);
    setBusy(false);
    if (!res.ok) {
      setError(getErrorText(res.errorCode, res.errorMessage));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-3 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-sm rounded-2xl bg-[#EAEDF1] dark:bg-[#111113] border border-zinc-400/50 dark:border-zinc-800 p-5 sm:p-6 shadow-2xl animate-modal-in"
      >
        <div className="mb-3 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#D5D9E0] dark:bg-zinc-900 border border-zinc-400/50 dark:border-zinc-800 text-[#18181B] dark:text-zinc-100">
          <Sparkles className="h-5 w-5" />
        </div>

        <h2 className="font-display text-xl font-bold tracking-tight text-[#18181B] dark:text-zinc-50">
          {t.chooseUsernameTitle}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-[#52525B] dark:text-zinc-400">
          {t.chooseUsernameSubtitle}
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5" noValidate>
          <div>
            <label
              htmlFor="choose-username-input"
              className="mb-1 block text-xs font-medium text-[#18181B] dark:text-zinc-300"
            >
              {t.authUsernameLabel}
            </label>
            <div className="relative">
              <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B] dark:text-zinc-500" />
              <input
                id="choose-username-input"
                type="text"
                autoFocus
                maxLength={14}
                value={value}
                onChange={(e) => setValue(e.target.value.slice(0, 14))}
                placeholder={t.authUsernamePlaceholder}
                className="min-h-[44px] w-full rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white/90 dark:bg-zinc-950 pl-9 pr-3 text-sm text-[#18181B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:border-zinc-900 dark:focus:border-zinc-400 focus:outline-none"
              />
            </div>
            <p className="mt-1 text-[11px] text-[#52525B] dark:text-zinc-500">
              {t.authUsernameHint} ({value.length}/14)
            </p>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#18181B] hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-sm font-semibold transition-colors disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{t.chooseUsernameBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => void signOut()}
            className="min-h-[38px] w-full rounded-lg text-xs font-medium text-[#52525B] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-zinc-200 transition-colors"
          >
            {t.accountSignOut}
          </button>
        </form>
      </div>
    </div>
  );
}
