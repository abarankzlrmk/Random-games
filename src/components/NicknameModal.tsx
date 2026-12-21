import { useState, type FormEvent } from 'react';
import { Dices, Sparkles, X } from 'lucide-react';

interface NicknameModalProps {
  initialNickname: string;
  canClose: boolean;
  onSave: (nickname: string) => void;
  onClose?: () => void;
}

const RANDOM_NICKS = [
  'RefleksAvcısı',
  'AnlıkEfsane',
  'KeskinGöz',
  'HızlıParmak',
  'NeonUsta',
  'KılPayıPro',
  'SıfırHata',
  'KomboKralı',
  'PikselNinja',
  'TurboTık',
];

export function NicknameModal({
  initialNickname,
  canClose,
  onSave,
  onClose,
}: NicknameModalProps) {
  const [value, setValue] = useState(initialNickname);
  const [error, setError] = useState('');

  const handleRandom = () => {
    const pick = RANDOM_NICKS[Math.floor(Math.random() * RANDOM_NICKS.length)];
    const num = Math.floor(10 + Math.random() * 89);
    setValue(`${pick}${num}`.slice(0, 18));
    setError('');
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = value.trim();
    if (trimmed.length < 2) {
      setError('En az 2 karakterli bir takma ad gir.');
      return;
    }
    onSave(trimmed.slice(0, 18));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-md rounded-2xl bg-[#131722] border border-white/10 p-6 shadow-2xl animate-modal-in">
        {canClose && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white transition"
            aria-label="Kapat"
          >
            <X className="w-5 h-5" />
          </button>
        )}

        <div className="flex items-center gap-3 mb-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-xl font-bold text-white">
              {canClose ? 'Oyuncu Adını Düzenle' : 'Hoş Geldin, Şampiyon'}
            </h2>
            <p className="text-sm text-slate-400">
              Skor tablolarında bu isimle yarışacaksın.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="nickname-input" className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
              Takma Ad (Nickname)
            </label>
            <div className="flex gap-2">
              <input
                id="nickname-input"
                type="text"
                autoFocus
                maxLength={18}
                value={value}
                onChange={(e) => {
                  setValue(e.target.value);
                  setError('');
                }}
                placeholder="Örn: RefleksBeyi"
                className="flex-1 rounded-xl bg-[#0b0d12] border border-white/15 px-4 py-3 text-base font-medium text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400/20"
              />
              <button
                type="button"
                onClick={handleRandom}
                title="Rastgele isim üret"
                className="flex items-center justify-center rounded-xl bg-[#1a2030] border border-white/10 px-3.5 text-slate-300 hover:text-emerald-300 hover:border-emerald-500/40 transition"
              >
                <Dices className="w-5 h-5" />
              </button>
            </div>
            {error && <p className="mt-1.5 text-xs font-medium text-rose-400">{error}</p>}
          </div>

          <button
            type="submit"
            className="w-full rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] px-4 py-3 font-display font-bold text-[#0b0d12] transition shadow-lg shadow-emerald-500/20"
          >
            {canClose ? 'Kaydet' : 'Arcade’e Gir'}
          </button>
        </form>
      </div>
    </div>
  );
}
