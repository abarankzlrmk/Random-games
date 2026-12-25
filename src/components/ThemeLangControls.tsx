import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';

interface ThemeLangControlsProps {
  compact?: boolean;
}

export function ThemeLangControls({ compact = false }: ThemeLangControlsProps) {
  const { theme, toggleTheme } = useTheme();
  const { lang, setLang, t } = useLanguage();

  return (
    <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
      {/* Mobile single-tap TR/EN toggle (saves 38px on narrow phones!) */}
      <button
        type="button"
        onClick={() => setLang(lang === 'tr' ? 'en' : 'tr')}
        aria-label={lang === 'tr' ? 'Switch to English' : 'Türkçeye geç'}
        title={lang === 'tr' ? 'Switch to English' : 'Türkçeye geç'}
        className={`sm:hidden flex items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-300/70 dark:border-zinc-800 font-mono-num text-[11px] font-bold text-zinc-800 dark:text-zinc-100 transition-colors ${
          compact ? 'h-9 w-9' : 'h-10 w-10'
        }`}
      >
        {lang.toUpperCase()}
      </button>

      {/* Tablet/Desktop Segmented TR | EN Toggle */}
      <div
        role="group"
        aria-label="Language"
        className={`hidden sm:inline-flex items-center rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-0.5 ${
          compact ? 'h-10' : 'h-11'
        }`}
      >
        <button
          type="button"
          onClick={() => setLang('tr')}
          aria-pressed={lang === 'tr'}
          className={`h-full rounded-md font-mono-num text-[11px] font-semibold transition-colors ${
            compact ? 'min-w-[34px] px-2' : 'min-w-[36px] px-2.5'
          } ${
            lang === 'tr'
              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs'
              : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
          }`}
        >
          TR
        </button>
        <button
          type="button"
          onClick={() => setLang('en')}
          aria-pressed={lang === 'en'}
          className={`h-full rounded-md font-mono-num text-[11px] font-semibold transition-colors ${
            compact ? 'min-w-[34px] px-2' : 'min-w-[36px] px-2.5'
          } ${
            lang === 'en'
              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-50 shadow-xs'
              : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
          }`}
        >
          EN
        </button>
      </div>

      {/* Sun / Moon Theme Toggle */}
      <button
        type="button"
        onClick={toggleTheme}
        title={theme === 'dark' ? t.toggleThemeLight : t.toggleThemeDark}
        aria-label={theme === 'dark' ? t.toggleThemeLight : t.toggleThemeDark}
        className={`flex items-center justify-center rounded-lg bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 border border-zinc-300/70 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-50 transition-colors ${
          compact ? 'h-9 w-9 sm:h-10 sm:w-10' : 'h-10 w-10 sm:h-11 sm:w-11'
        }`}
      >
        {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>
    </div>
  );
}
