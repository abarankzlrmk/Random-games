import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Loader2, LogOut, Trophy, User, X } from 'lucide-react';
import { useAuth, type AuthErrorCode } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { GAMES } from '../games/gamesRegistry';
import { getRatingFromScores } from '../utils/storage';
import { formatNumber } from '../utils/format';
import { GlobalRankBadge } from './GlobalRankBadge';
import { getGlobalRankStyle } from '../utils/scoringSystem';

export function AccountModal() {
  const { t, lang } = useLanguage();
  const {
    user,
    username,
    userBestScores,
    globalRank,
    globalPoints,
    globalNextRival,
    globalLeadOverNext,
    accountModalOpen,
    closeAccountModal,
    claimOrRenameUsername,
    signOut,
  } = useAuth();

  const [newName, setNewName] = useState(username ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedOk, setSavedOk] = useState(false);

  useEffect(() => {
    if (accountModalOpen) {
      setNewName(username ?? '');
      setError(null);
      setSavedOk(false);
    }
  }, [accountModalOpen, username]);

  if (!accountModalOpen || !user) return null;

  const rating = getRatingFromScores(
    userBestScores,
    GAMES.map((g) => g.id)
  );
  const displayGp = Math.max(globalPoints, rating.total);
  const rankStyle = getGlobalRankStyle(globalRank);
  const chasePct = globalNextRival
    ? Math.max(8, Math.min(99, Math.round((displayGp / Math.max(1, globalNextRival.points)) * 100)))
    : globalRank === 1
      ? 100
      : 0;

  const getErrorText = (code?: AuthErrorCode, fallback?: string): string => {
    switch (code) {
      case 'username_short':
        return t.authErrUsernameShort;
      case 'username_long':
        return t.authErrUsernameLong;
      case 'username_taken':
        return t.authErrUsernameTaken;
      default:
        return fallback || t.authErrUnknown;
    }
  };

  const handleRename = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedOk(false);
    if (newName.trim() === (username ?? '').trim()) return;
    setBusy(true);
    const res = await claimOrRenameUsername(newName);
    setBusy(false);
    if (!res.ok) {
      setError(getErrorText(res.errorCode, res.errorMessage));
    } else {
      setSavedOk(true);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={closeAccountModal}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm rounded-2xl bg-[#EAEDF1] dark:bg-[#111113] border border-zinc-400/50 dark:border-zinc-800 p-5 sm:p-6 shadow-2xl animate-modal-in"
      >
        <button
          type="button"
          onClick={closeAccountModal}
          aria-label={t.close}
          className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-lg text-[#52525B] dark:text-zinc-400 hover:bg-[#D5D9E0] dark:hover:bg-zinc-800 hover:text-[#18181B] dark:hover:text-zinc-100 transition-colors"
        >
          <X className="h-4 w-4" />
        </button>

        <h2 className="font-display text-lg font-bold text-[#18181B] dark:text-zinc-50">
          {t.accountTitle}
        </h2>
        <p className="mt-0.5 text-xs text-[#52525B] dark:text-zinc-400 truncate">
          {user.email}
        </p>

        {/* Global Points & Live Global Rank Summary */}
        <div className="mt-4 rounded-xl border border-zinc-400/40 dark:border-zinc-800 bg-[#D5D9E0]/60 dark:bg-zinc-900/70 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-[10px] font-medium uppercase tracking-wider text-[#52525B] dark:text-zinc-400">
                {lang === 'en' ? 'Global Points (GP)' : 'Genel Puan (GP)'}
              </div>
              <div className="font-mono-num text-2xl font-bold text-[#18181B] dark:text-zinc-50">
                {formatNumber(displayGp, lang)}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1">
              <Trophy className="h-5 w-5 text-amber-600 dark:text-amber-400" />
              <GlobalRankBadge rank={globalRank} size="md" showUnranked />
            </div>
          </div>

          <div className="mt-3">
            <div className="flex items-center justify-between text-[10px] font-medium text-[#52525B] dark:text-zinc-400 mb-1">
              <span>
                {globalRank
                  ? lang === 'en'
                    ? `Global #${globalRank}`
                    : `Genel Sıra #${globalRank}`
                  : lang === 'en'
                    ? 'Unranked'
                    : 'Sıralamasız'}
              </span>
              <span className="font-mono-num truncate max-w-[190px]">
                {globalNextRival
                  ? lang === 'en'
                    ? `#${globalNextRival.rank} ${globalNextRival.nickname} · +${formatNumber(globalNextRival.gap, lang)} GP`
                    : `#${globalNextRival.rank} ${globalNextRival.nickname} · +${formatNumber(globalNextRival.gap, lang)} GP`
                  : globalRank === 1 && globalLeadOverNext
                    ? lang === 'en'
                      ? `Lead +${formatNumber(globalLeadOverNext.gap, lang)} GP`
                      : `Fark +${formatNumber(globalLeadOverNext.gap, lang)} GP`
                    : globalRank === 1
                      ? '👑 #1'
                      : '—'}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-400/35 dark:bg-zinc-800">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${chasePct}%`,
                  backgroundColor: rankStyle.barColor,
                }}
              />
            </div>
          </div>
        </div>
        <p className="mt-2 text-[11px] text-[#52525B] dark:text-zinc-500">
          {t.accountSyncedHint}
        </p>

        {/* Rename Form */}
        <form onSubmit={handleRename} className="mt-4 space-y-2.5" noValidate>
          <label
            htmlFor="account-rename-input"
            className="block text-xs font-medium text-[#18181B] dark:text-zinc-300"
          >
            {t.accountRenameLabel}
          </label>
          <div className="flex gap-2">
            <div className="relative flex-1 min-w-0">
              <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B] dark:text-zinc-500" />
              <input
                id="account-rename-input"
                type="text"
                maxLength={14}
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value.slice(0, 14));
                  setSavedOk(false);
                }}
                className="min-h-[42px] w-full rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white/90 dark:bg-zinc-950 pl-9 pr-3 text-sm text-[#18181B] dark:text-zinc-100 focus:border-zinc-900 dark:focus:border-zinc-400 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy || newName.trim() === (username ?? '').trim()}
              className="flex min-h-[42px] shrink-0 items-center justify-center rounded-lg bg-[#18181B] hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 px-3.5 text-xs font-semibold transition-colors disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : t.accountRenameBtn}
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-300 bg-rose-50 dark:border-rose-500/30 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {savedOk && (
            <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>{t.accountRenamedOk}</span>
            </div>
          )}
        </form>

        {/* Sign Out */}
        <div className="mt-5 border-t border-zinc-400/40 dark:border-zinc-800 pt-4">
          <button
            type="button"
            onClick={() => void signOut()}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-rose-300/70 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-xs font-semibold text-rose-700 dark:text-rose-300 transition-colors"
          >
            <LogOut className="h-4 w-4" />
            <span>{t.accountSignOut}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
