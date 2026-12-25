import { useEffect, useState } from 'react';
import { Check, Copy, Download, Share2, X } from 'lucide-react';
import type { GameId } from '../types/arcade';
import { useLanguage } from '../context/LanguageContext';
import { renderShareCardDataUrl } from '../utils/shareCard';
import { buildChallengeShareUrl } from '../utils/router';
import { formatNumber } from '../utils/format';

interface ShareCardModalProps {
  open: boolean;
  onClose: () => void;
  gameId: GameId;
  gameTitle: string;
  accent: string;
  score: number;
  maxCombo: number;
  rankTitle: string;
  playerName: string;
  extraStat?: string;
  modeLabel?: string;
}

export function ShareCardModal({
  open,
  onClose,
  gameId,
  gameTitle,
  accent,
  score,
  maxCombo,
  rankTitle,
  playerName,
  extraStat,
  modeLabel,
}: ShareCardModalProps) {
  const { t, lang } = useLanguage();
  const [dataUrl, setDataUrl] = useState<string>('');
  const [cardFormat, setCardFormat] = useState<'post' | 'story'>('story');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    setCopied(false);
    const url = renderShareCardDataUrl({
      gameTitle,
      accent,
      score,
      maxCombo,
      rankTitle,
      playerName,
      extraStat,
      modeLabel,
      format: cardFormat,
      lang,
    });
    setDataUrl(url);
  }, [open, gameTitle, accent, score, maxCombo, rankTitle, playerName, extraStat, modeLabel, cardFormat, lang]);

  if (!open) return null;

  const challengeUrl = buildChallengeShareUrl(gameId, score, playerName);

  const handleDownload = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `reflexa-${gameId}-${score}.png`;
    a.click();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(challengeUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator === 'undefined' || !navigator.share) {
      void handleCopy();
      return;
    }
    try {
      await navigator.share({
        title: `REFLEXA — ${gameTitle}`,
        text:
          lang === 'en'
            ? `I scored ${formatNumber(score, lang)} in ${gameTitle}! Can you beat my reflex score?`
            : `${gameTitle} oyununda ${formatNumber(score, lang)} puan yaptım! Rekorumu kırabilir misin?`,
        url: challengeUrl,
      });
    } catch {
      // user cancelled share
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-[2px] p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-sm rounded-2xl bg-[#EAEDF1] dark:bg-[#111113] border border-zinc-400/50 dark:border-zinc-800 p-4 sm:p-5 shadow-2xl animate-modal-in max-h-[92dvh] overflow-y-auto"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label={t.close}
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800"
        >
          <X className="h-4 w-4" />
        </button>

        <h3 className="font-display text-base font-bold text-[#18181B] dark:text-zinc-50">
          {t.shareScoreBtn} & {t.challengeFriendBtn}
        </h3>

        <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-lg bg-[#D5D9E0] dark:bg-zinc-900 p-1">
          <button
            type="button"
            onClick={() => setCardFormat('story')}
            className={`min-h-[32px] rounded-md text-[11px] font-bold transition-colors ${
              cardFormat === 'story'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs'
                : 'text-zinc-500'
            }`}
          >
            {lang === 'en' ? '9:16 Story / WhatsApp' : '9:16 Hikaye / WhatsApp'}
          </button>
          <button
            type="button"
            onClick={() => setCardFormat('post')}
            className={`min-h-[32px] rounded-md text-[11px] font-bold transition-colors ${
              cardFormat === 'post'
                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs'
                : 'text-zinc-500'
            }`}
          >
            {lang === 'en' ? '4:5 Post' : '4:5 Gönderi'}
          </button>
        </div>

        {dataUrl && (
          <div className="mt-3 overflow-hidden rounded-xl border border-zinc-300 dark:border-zinc-800 bg-zinc-950">
            <img
              src={dataUrl}
              alt={`${gameTitle} score card`}
              className="w-full h-auto max-h-[340px] object-contain mx-auto"
            />
          </div>
        )}

        <div className="mt-4 space-y-2">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#18181B] hover:bg-zinc-800 text-white dark:bg-zinc-100 dark:hover:bg-white dark:text-zinc-950 text-xs font-semibold transition-colors"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-400 dark:text-emerald-600" /> : <Copy className="h-4 w-4" />}
            <span>{copied ? t.copiedLink : t.copyChallengeLink}</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-[#18181B] dark:text-zinc-100 transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{t.downloadCard}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleNativeShare()}
              className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg border border-zinc-400/60 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-xs font-semibold text-[#18181B] dark:text-zinc-100 transition-colors"
            >
              <Share2 className="h-3.5 w-3.5" />
              <span>{lang === 'en' ? 'Share' : 'Paylaş'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
