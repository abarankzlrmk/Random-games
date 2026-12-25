import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Loader2,
  Mail,
  Lock,
  User,
  X,
  AlertCircle,
  Eye,
  EyeOff,
  CheckCircle2,
  ArrowLeft,
} from 'lucide-react';
import { useAuth, type AuthErrorCode } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export function AuthModal() {
  const { t } = useLanguage();
  const {
    authModalOpen,
    authModalTab,
    setAuthModalTab,
    closeAuthModal,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    sendPasswordReset,
  } = useAuth();

  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const googleTimeoutRef = useRef<number | null>(null);

  const clearGoogleBusy = () => {
    if (googleTimeoutRef.current !== null) {
      window.clearTimeout(googleTimeoutRef.current);
      googleTimeoutRef.current = null;
    }
    setGoogleBusy(false);
  };

  // Reset OAuth loading state if user cancels Google login, hits browser Back (bfcache),
  // returns to this tab, or reopens the modal.
  useEffect(() => {
    if (!authModalOpen) {
      clearGoogleBusy();
      setBusy(false);
      return;
    }
    const resetIfReturning = () => {
      clearGoogleBusy();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        clearGoogleBusy();
      }
    };
    window.addEventListener('pageshow', resetIfReturning);
    window.addEventListener('focus', resetIfReturning);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pageshow', resetIfReturning);
      window.removeEventListener('focus', resetIfReturning);
      document.removeEventListener('visibilitychange', onVisibility);
      if (googleTimeoutRef.current !== null) {
        window.clearTimeout(googleTimeoutRef.current);
        googleTimeoutRef.current = null;
      }
    };
  }, [authModalOpen]);

  if (!authModalOpen) return null;

  const getErrorText = (code?: AuthErrorCode, fallback?: string): string => {
    switch (code) {
      case 'supabase_missing':
        return t.authErrSupabaseMissing;
      case 'username_short':
        return t.authErrUsernameShort;
      case 'username_long':
        return t.authErrUsernameLong;
      case 'username_taken':
        return t.authErrUsernameTaken;
      case 'email_invalid':
        return t.authErrEmailInvalid;
      case 'email_taken':
        return t.authErrEmailTaken;
      case 'password_short':
        return t.authErrPasswordShort;
      case 'invalid_credentials':
        return t.authErrInvalidCreds;
      default:
        return fallback || t.authErrUnknown;
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setGoogleBusy(true);
    if (googleTimeoutRef.current !== null) {
      window.clearTimeout(googleTimeoutRef.current);
    }
    // Safety net: if redirect doesn't happen or is blocked/cancelled, unlock UI automatically
    googleTimeoutRef.current = window.setTimeout(() => {
      googleTimeoutRef.current = null;
      setGoogleBusy(false);
    }, 8000);

    const res = await signInWithGoogle();
    if (!res.ok) {
      setError(getErrorText(res.errorCode, res.errorMessage));
      clearGoogleBusy();
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    clearGoogleBusy();
    setError(null);
    setResetSent(false);
    setBusy(true);

    if (resetMode) {
      const res = await sendPasswordReset(email);
      setBusy(false);
      if (!res.ok) {
        setError(getErrorText(res.errorCode, res.errorMessage));
      } else {
        setResetSent(true);
      }
      return;
    }

    const res =
      authModalTab === 'signup'
        ? await signUpWithEmail(username, email, password)
        : await signInWithEmail(email, password);
    setBusy(false);
    if (!res.ok) {
      setError(getErrorText(res.errorCode, res.errorMessage));
    } else {
      setPassword('');
    }
  };

  const switchTab = (tab: 'login' | 'signup') => {
    clearGoogleBusy();
    setError(null);
    setResetMode(false);
    setResetSent(false);
    setAuthModalTab(tab);
  };

  const handleClose = () => {
    clearGoogleBusy();
    setBusy(false);
    setResetMode(false);
    setResetSent(false);
    setError(null);
    closeAuthModal();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md max-h-[92dvh] overflow-y-auto rounded-2xl bg-[#EAEDF1] dark:bg-[#111113] border border-zinc-400/50 dark:border-zinc-800 p-5 sm:p-6 shadow-2xl animate-modal-in"
      >
        <button
          type="button"
          onClick={handleClose}
          aria-label={t.close}
          className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-lg text-[#52525B] dark:text-zinc-400 hover:bg-[#D5D9E0] dark:hover:bg-zinc-800 hover:text-[#18181B] dark:hover:text-zinc-100 transition-colors"
        >
          <X className="h-4 w-4" />
        </button>

        {resetMode ? (
          <div>
            <button
              type="button"
              onClick={() => {
                setResetMode(false);
                setError(null);
                setResetSent(false);
              }}
              className="mb-3 inline-flex items-center gap-1 text-xs font-medium text-[#52525B] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-zinc-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t.backToLogin}</span>
            </button>
            <h2 className="font-display text-xl font-bold tracking-tight text-[#18181B] dark:text-zinc-50">
              {t.forgotPassword}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#52525B] dark:text-zinc-400">
              {t.authEmailNote}
            </p>

            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5" noValidate>
              <div>
                <label
                  htmlFor="auth-reset-email"
                  className="mb-1 block text-xs font-medium text-[#18181B] dark:text-zinc-300"
                >
                  {t.authEmailLabel}
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B] dark:text-zinc-500" />
                  <input
                    id="auth-reset-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t.authEmailPlaceholder}
                    className="min-h-[44px] w-full rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white/90 dark:bg-zinc-950 pl-9 pr-3 text-sm text-[#18181B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:border-zinc-900 dark:focus:border-zinc-400 focus:outline-none"
                  />
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {resetSent && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{t.resetEmailSent}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#18181B] hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>{t.sendResetLink}</span>
              </button>
            </form>
          </div>
        ) : (
          <>
            <div className="pr-10">
              <h2 className="font-display text-xl font-bold tracking-tight text-[#18181B] dark:text-zinc-50">
                {authModalTab === 'signup' ? t.authTitleSignup : t.authTitleLogin}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[#52525B] dark:text-zinc-400">
                {t.authSubtitle}
              </p>
            </div>

            {/* Google 1-Click OAuth */}
            <button
              type="button"
              onClick={handleGoogle}
              disabled={googleBusy || busy}
              className="mt-5 flex min-h-[46px] w-full items-center justify-center gap-2.5 rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 px-4 text-sm font-medium text-[#18181B] dark:text-zinc-100 transition-colors disabled:opacity-60"
            >
              {googleBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <GoogleIcon />}
              <span>{t.authContinueGoogle}</span>
            </button>

            {/* Divider */}
            <div className="my-4 flex items-center gap-3">
              <div className="h-px flex-1 bg-zinc-400/40 dark:bg-zinc-800" />
              <span className="text-[11px] font-medium uppercase tracking-wider text-[#52525B] dark:text-zinc-500">
                {t.authOrEmail}
              </span>
              <div className="h-px flex-1 bg-zinc-400/40 dark:bg-zinc-800" />
            </div>

            {/* Tabs */}
            <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#D5D9E0] dark:bg-zinc-900 border border-zinc-400/40 dark:border-zinc-800 p-1">
              <button
                type="button"
                onClick={() => switchTab('signup')}
                className={`min-h-[38px] rounded-md text-xs font-semibold transition-colors ${
                  authModalTab === 'signup'
                    ? 'bg-[#EAEDF1] dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                    : 'text-[#52525B] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-zinc-200'
                }`}
              >
                {t.authTabSignup}
              </button>
              <button
                type="button"
                onClick={() => switchTab('login')}
                className={`min-h-[38px] rounded-md text-xs font-semibold transition-colors ${
                  authModalTab === 'login'
                    ? 'bg-[#EAEDF1] dark:bg-zinc-800 text-[#18181B] dark:text-zinc-50 shadow-xs'
                    : 'text-[#52525B] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-zinc-200'
                }`}
              >
                {t.authTabLogin}
              </button>
            </div>

            {/* Form */}
            <form onSubmit={handleSubmit} className="mt-4 space-y-3.5" noValidate>
              {authModalTab === 'signup' && (
                <div>
                  <label
                    htmlFor="auth-username"
                    className="mb-1 block text-xs font-medium text-[#18181B] dark:text-zinc-300"
                  >
                    {t.authUsernameLabel}
                  </label>
                  <div className="relative">
                    <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B] dark:text-zinc-500" />
                    <input
                      id="auth-username"
                      type="text"
                      maxLength={14}
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value.slice(0, 14))}
                      placeholder={t.authUsernamePlaceholder}
                      className="min-h-[44px] w-full rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white/90 dark:bg-zinc-950 pl-9 pr-3 text-sm text-[#18181B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:border-zinc-900 dark:focus:border-zinc-400 focus:outline-none"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-[#52525B] dark:text-zinc-500">
                    {t.authUsernameHint} ({username.length}/14)
                  </p>
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email"
                  className="mb-1 block text-xs font-medium text-[#18181B] dark:text-zinc-300"
                >
                  {t.authEmailLabel}
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B] dark:text-zinc-500" />
                  <input
                    id="auth-email"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t.authEmailPlaceholder}
                    className="min-h-[44px] w-full rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white/90 dark:bg-zinc-950 pl-9 pr-3 text-sm text-[#18181B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:border-zinc-900 dark:focus:border-zinc-400 focus:outline-none"
                  />
                </div>
                {authModalTab === 'signup' && (
                  <p className="mt-1 text-[11px] text-[#52525B] dark:text-zinc-500">
                    {t.authEmailNote}
                  </p>
                )}
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-medium text-[#18181B] dark:text-zinc-300"
                  >
                    {t.authPasswordLabel}
                  </label>
                  {authModalTab === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setResetMode(true);
                      }}
                      className="text-[11px] font-medium text-amber-700 dark:text-amber-400 hover:underline"
                    >
                      {t.forgotPassword}
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B] dark:text-zinc-500" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={authModalTab === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t.authPasswordPlaceholder}
                    className="min-h-[44px] w-full rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white/90 dark:bg-zinc-950 pl-9 pr-10 text-sm text-[#18181B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:border-zinc-900 dark:focus:border-zinc-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? t.hidePassword : t.showPassword}
                    className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-[#52525B] dark:text-zinc-400 hover:text-[#18181B] dark:hover:text-zinc-200"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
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
                <span>{authModalTab === 'signup' ? t.authSubmitSignup : t.authSubmitLogin}</span>
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
