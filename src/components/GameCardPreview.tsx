import type { GameId } from '../types/arcade';
import { useTheme } from '../context/ThemeContext';

interface Props {
  gameId: GameId;
  accent: string;
}

export function GameCardPreview({ gameId, accent }: Props) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const frameClass =
    'relative h-28 w-full overflow-hidden rounded-lg border border-zinc-400/50 dark:border-zinc-800/90 shadow-[inset_0_1px_2px_rgba(0,0,0,0.06)] dark:shadow-none flex items-center justify-center transition-colors duration-200';
  const frameStyle = {
    background: isDark
      ? 'radial-gradient(circle at 50% 45%, #161922 0%, #111318 60%, #0B0D12 100%)'
      : 'radial-gradient(circle at 50% 45%, #CFD4DC 0%, #C9CFD8 60%, #C2C8D2 100%)',
  };

  switch (gameId) {
    case 'bottle-streak':
      return (
        <div className={frameClass} style={frameStyle}>
          {/* Conveyor rail */}
          <div className="absolute bottom-5 left-0 right-0 h-2 bg-zinc-300 border-t border-zinc-400/40 dark:bg-zinc-800 dark:border-zinc-700" />
          {/* Laser crosshair */}
          <div
            className="absolute top-2 bottom-5 w-[2px] opacity-85"
            style={{
              backgroundColor: isDark ? accent : '#059669',
              boxShadow: isDark ? `0 0 10px ${accent}` : 'none',
            }}
          />
          <div
            className="absolute bottom-8 w-8 h-8 rounded-full border-2 opacity-65"
            style={{ borderColor: isDark ? accent : '#059669' }}
          />
          {/* Moving bottles */}
          <div
            className="absolute bottom-7 flex items-end gap-10"
            style={{ animation: 'previewScrollLeft 3.6s linear infinite' }}
          >
            <svg width="16" height="36" viewBox="0 0 16 36">
              <path
                d="M3 35V16c0-4 2-6 3-8V2h4v6c1 2 3 4 3 8v19H3z"
                fill={isDark ? '#10b981' : '#059669'}
                fillOpacity="0.95"
              />
              <rect x="5" y="18" width="2" height="12" fill="#fff" fillOpacity="0.45" />
            </svg>
            <svg width="20" height="24" viewBox="0 0 20 24">
              <circle
                cx="10"
                cy="14"
                r="8"
                fill={isDark ? '#1f2937' : '#27272a'}
                stroke={isDark ? '#ef4444' : '#dc2626'}
                strokeWidth="2"
              />
              <path
                d="M7 11l6 6M13 11l-6 6"
                stroke={isDark ? '#ef4444' : '#f87171'}
                strokeWidth="2"
              />
              <circle cx="14" cy="4" r="2" fill="#f59e0b" />
            </svg>
            <svg width="16" height="36" viewBox="0 0 16 36">
              <path
                d="M3 35V16c0-4 2-6 3-8V2h4v6c1 2 3 4 3 8v19H3z"
                fill={isDark ? '#facc15' : '#d97706'}
                fillOpacity="0.95"
              />
              <rect x="5" y="18" width="2" height="12" fill="#fff" fillOpacity="0.45" />
            </svg>
            <svg width="16" height="36" viewBox="0 0 16 36">
              <path
                d="M3 35V16c0-4 2-6 3-8V2h4v6c1 2 3 4 3 8v19H3z"
                fill={isDark ? '#22d3ee' : '#0284c7'}
                fillOpacity="0.95"
              />
            </svg>
          </div>
        </div>
      );

    case 'razor-gap':
      return (
        <div className={frameClass} style={frameStyle}>
          {/* Laser track */}
          <div className="absolute left-0 right-0 h-[2px] border-t border-dashed border-zinc-400/70 dark:border-cyan-400/35" />
          {/* Closing gates */}
          <div className="absolute top-0 h-11 w-4 bg-zinc-300 border border-cyan-600/60 dark:bg-zinc-800 dark:border-cyan-400/60 origin-top animate-preview-gate rounded-b-sm" />
          <div className="absolute bottom-0 h-11 w-4 bg-zinc-300 border border-cyan-600/60 dark:bg-zinc-800 dark:border-cyan-400/60 origin-bottom animate-preview-gate rounded-t-sm" />
          {/* Glowing orb */}
          <div
            className="w-5 h-5 rounded-full animate-preview-orb"
            style={{
              background: isDark
                ? 'radial-gradient(circle at 35% 35%, #fff, #22d3ee 60%, #0284c7)'
                : 'radial-gradient(circle at 35% 35%, #cffafe, #0891b2 65%, #0e7490)',
              boxShadow: isDark ? '0 0 14px #06b6d4' : '0 2px 8px rgba(8,145,178,0.35)',
            }}
          />
        </div>
      );

    case 'perfect-stack':
      return (
        <div
          className="relative h-28 w-full overflow-hidden rounded-lg border border-zinc-400/50 dark:border-zinc-800/90 shadow-[inset_0_1px_2px_rgba(0,0,0,0.06)] dark:shadow-none flex flex-col items-center justify-end pb-4 gap-1 transition-colors duration-200"
          style={frameStyle}
        >
          <div className="w-16 h-4 rounded-sm bg-gradient-to-b from-amber-300 to-amber-500 animate-preview-slide shadow-sm" />
          <div className="w-16 h-4 rounded-sm bg-gradient-to-b from-orange-400 to-orange-600" />
          <div className="w-20 h-4 rounded-sm bg-gradient-to-b from-amber-400 to-amber-600" />
          <div className="w-24 h-4 rounded-sm bg-gradient-to-b from-yellow-400 to-amber-700" />
        </div>
      );

    case 'pulse-lock':
      return (
        <div className={frameClass} style={frameStyle}>
          <svg width="88" height="88" viewBox="0 0 88 88" className="overflow-visible">
            <circle
              cx="44"
              cy="44"
              r="32"
              fill="none"
              stroke={isDark ? 'rgba(161,161,170,0.22)' : 'rgba(113,113,122,0.22)'}
              strokeWidth="9"
            />
            <circle
              cx="44"
              cy="44"
              r="32"
              fill="none"
              stroke={isDark ? '#a855f7' : '#7e22ce'}
              strokeWidth="9"
              strokeDasharray="48 200"
              strokeDashoffset="-22"
            />
            <circle
              cx="44"
              cy="44"
              r="32"
              fill="none"
              stroke={isDark ? '#facc15' : '#eab308'}
              strokeWidth="10"
              strokeDasharray="12 200"
              strokeDashoffset="-40"
            />
            <g className="animate-preview-spin" style={{ transformOrigin: '44px 44px' }}>
              <rect
                x="38"
                y="8"
                width="12"
                height="6"
                rx="3"
                fill={isDark ? '#fafafa' : '#18181b'}
              />
            </g>
          </svg>
        </div>
      );

    case 'blade-orbit':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="relative -mt-2 animate-preview-spin-irregular">
            <div className="absolute left-1/2 -top-5 -translate-x-1/2 w-1 h-6 bg-amber-500 rounded-full" />
            <div className="absolute left-1/2 -bottom-5 -translate-x-1/2 w-1 h-6 bg-amber-500 rounded-full" />
            <div className="absolute -left-5 top-1/2 -translate-y-1/2 h-1 w-6 bg-zinc-700 dark:bg-zinc-200 rounded-full" />
            <div
              className="absolute -right-4 top-1/4 h-2.5 w-2.5 rotate-45 bg-cyan-500 dark:bg-cyan-400"
              style={{ boxShadow: isDark ? '0 0 8px #22d3ee' : 'none' }}
            />
            <div
              className="w-12 h-12 rounded-full bg-zinc-200 dark:bg-zinc-800 border-4 flex items-center justify-center"
              style={{ borderColor: isDark ? accent : '#e11d48' }}
            >
              <div className="w-4 h-4 rounded-full bg-zinc-800 dark:bg-zinc-950" />
            </div>
          </div>
          <div className="absolute bottom-2.5 w-1 h-4 bg-rose-600 dark:bg-rose-400 rounded-full" />
        </div>
      );

    case 'overcharge-gauge':
      return (
        <div className={frameClass} style={frameStyle}>
          <svg width="126" height="84" viewBox="0 0 126 84">
            <path
              d="M 18 68 A 46 46 0 1 1 108 68"
              fill="none"
              stroke={isDark ? 'rgba(161,161,170,0.22)' : 'rgba(113,113,122,0.22)'}
              strokeWidth="12"
              strokeLinecap="round"
            />
            <path
              d="M 42 27 A 46 46 0 0 1 78 24"
              fill="none"
              stroke={isDark ? '#10b981' : '#059669'}
              strokeWidth="12"
            />
            <path
              d="M 55 23 A 46 46 0 0 1 67 22"
              fill="none"
              stroke={isDark ? '#facc15' : '#eab308'}
              strokeWidth="13"
            />
            <path
              d="M 101 44 A 46 46 0 0 1 108 68"
              fill="none"
              stroke={isDark ? '#ef4444' : '#dc2626'}
              strokeWidth="12"
            />
            <g className="animate-preview-gauge" style={{ transformOrigin: '63px 68px' }}>
              <line
                x1="63"
                y1="68"
                x2="63"
                y2="20"
                stroke={isDark ? '#fafafa' : '#18181b'}
                strokeWidth="3.5"
                strokeLinecap="round"
              />
            </g>
            <circle
              cx="63"
              cy="68"
              r="7"
              fill={isDark ? '#3b82f6' : '#2563eb'}
              stroke={isDark ? '#fafafa' : '#ffffff'}
              strokeWidth="2"
            />
          </svg>
        </div>
      );

    case 'signal-snap':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="flex items-center gap-2 rounded-xl border border-zinc-400/50 dark:border-zinc-700 bg-zinc-200/80 dark:bg-zinc-900 px-3.5 py-2.5">
            {[0, 1, 2, 3, 4].map((idx) => (
              <span
                key={idx}
                className="h-4 w-4 rounded-full"
                style={{
                  backgroundColor: idx < 3 ? '#ef4444' : idx === 3 ? '#10b981' : isDark ? '#27272a' : '#a1a1aa',
                  boxShadow:
                    idx === 3
                      ? '0 0 12px #10b981'
                      : idx < 3 && isDark
                        ? '0 0 8px rgba(239,68,68,0.7)'
                        : 'none',
                }}
              />
            ))}
          </div>
          <span className="absolute bottom-2 font-mono-num text-[10px] font-bold tracking-wider text-emerald-600 dark:text-emerald-400">
            184 ms
          </span>
        </div>
      );

    case 'color-clash':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="relative flex h-20 w-20 items-center justify-center rounded-full border-4 border-emerald-500/80 bg-white dark:bg-zinc-950 shadow-sm">
            <span className="font-display text-xs font-extrabold tracking-tight text-emerald-500">
              GREEN
            </span>
            <span className="absolute -right-2 -top-1 rounded-full bg-pink-500 px-1.5 py-0.5 font-mono-num text-[9px] font-bold text-white">
              =
            </span>
          </div>
        </div>
      );

    case 'twin-lane':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="relative flex h-full w-24 border-x-2 border-teal-500/50 bg-white/50 dark:bg-zinc-950/70">
            <div className="absolute inset-y-0 left-1/2 w-px border-l border-dashed border-zinc-400/60 dark:border-zinc-600" />
            <div className="absolute left-2 top-3 h-3 w-8 rounded bg-rose-500" />
            <div className="absolute right-2 top-11 h-3 w-8 rounded bg-rose-500" />
            <div className="absolute left-4 top-12 h-2.5 w-2.5 rounded-full bg-amber-400" />
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 animate-preview-slide">
              <div className="h-4 w-4 rounded-full bg-teal-400 shadow-[0_0_10px_#14b8a6]" />
            </div>
          </div>
        </div>
      );

    case 'echo-grid':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="grid grid-cols-3 gap-1.5">
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((cell) => {
              const isLit = cell === 4 || cell === 2;
              const isScan = cell === 4;
              return (
                <div
                  key={cell}
                  className={`flex h-6 w-6 items-center justify-center rounded-md border ${
                    isLit
                      ? 'border-indigo-400 bg-indigo-500/35'
                      : 'border-zinc-400/40 dark:border-zinc-700 bg-zinc-200/70 dark:bg-zinc-900'
                  }`}
                >
                  {isScan && <span className="h-2.5 w-2.5 rounded-full border-2 border-white" />}
                </div>
              );
            })}
          </div>
        </div>
      );

    case 'memory-flash':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="grid grid-cols-4 gap-1">
            {Array.from({ length: 16 }).map((_, cell) => {
              const lit = cell === 1 || cell === 5 || cell === 10 || cell === 14;
              return (
                <div
                  key={cell}
                  className={`h-4 w-4 rounded-sm border ${
                    lit
                      ? 'border-sky-400 bg-sky-500/60 shadow-[0_0_6px_rgba(14,165,233,0.6)]'
                      : 'border-zinc-400/35 dark:border-zinc-700 bg-zinc-200/70 dark:bg-zinc-900'
                  }`}
                />
              );
            })}
          </div>
        </div>
      );

    case 'quick-split':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="flex items-center gap-2">
            <div className="flex h-12 w-16 items-center justify-center rounded-lg border border-zinc-400/50 dark:border-zinc-700 bg-white/80 dark:bg-zinc-900 font-mono-num text-xs font-extrabold">
              14+9
            </div>
            <span className="font-mono-num text-xs font-black text-orange-500">VS</span>
            <div className="flex h-12 w-16 items-center justify-center rounded-lg border-2 border-orange-500 bg-orange-500/15 font-mono-num text-xs font-extrabold text-orange-600 dark:text-orange-300">
              30-5
            </div>
          </div>
        </div>
      );

    case 'split-mind':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="relative flex h-full w-32 items-end justify-around border-x border-violet-500/40 px-2 pb-3">
            <div className="absolute inset-y-0 left-1/2 w-px border-l border-dashed border-zinc-400/60 dark:border-zinc-600" />
            <div className="absolute left-3 top-4 h-2.5 w-6 rounded bg-rose-500" />
            <div className="absolute right-3 top-8 h-2.5 w-6 rounded bg-rose-500" />
            <div className="h-3.5 w-3.5 rounded-full bg-sky-400 shadow-[0_0_8px_#38bdf8]" />
            <div className="h-3.5 w-3.5 rounded-full bg-purple-400 shadow-[0_0_8px_#a855f7]" />
          </div>
        </div>
      );

    case 'power-leap':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="relative flex h-full w-36 items-end justify-between px-3 pb-2">
            <div className="h-6 w-10 rounded-t bg-zinc-500 dark:bg-zinc-700" />
            <div className="absolute left-9 bottom-12 h-3.5 w-3.5 rounded-full bg-yellow-400 shadow-[0_0_10px_#eab308]" />
            <div className="relative h-6 w-10 rounded-t bg-zinc-500 dark:bg-zinc-700">
              <div className="mx-auto h-1 w-4 bg-yellow-400" />
            </div>
          </div>
        </div>
      );

    case 'aim-trainer':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="relative flex items-center justify-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-rose-500/80 bg-rose-500/10">
              <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-emerald-400/80 bg-emerald-500/15">
                <div className="h-4 w-4 rounded-full bg-amber-400 shadow-[0_0_10px_#facc15]" />
              </div>
            </div>
            <div className="absolute -right-7 top-0 flex h-6 w-6 items-center justify-center rounded-full border border-rose-500 bg-rose-500/20 text-[10px] font-black text-rose-500">
              ✕
            </div>
          </div>
        </div>
      );

    case 'number-rush':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="grid grid-cols-3 gap-1.5">
            {[7, 1, 12, 4, 2, 16, 9, 3, 14].map((n) => (
              <div
                key={n}
                className={`flex h-7 w-7 items-center justify-center rounded-md border font-mono-num text-[11px] font-extrabold ${
                  n === 1
                    ? 'border-cyan-400 bg-cyan-500/25 text-cyan-500 dark:text-cyan-300'
                    : n === 2 || n === 3
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'border-zinc-300 dark:border-zinc-700 bg-white/70 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300'
                }`}
              >
                {n}
              </div>
            ))}
          </div>
        </div>
      );

    case 'reverse-reflex':
      return (
        <div className={frameClass} style={frameStyle}>
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-emerald-500 bg-emerald-500/15 text-xl font-black text-emerald-500">
              →
            </div>
            <div className="flex h-12 w-12 items-center justify-center rounded-full border-2 border-rose-500 bg-rose-500/15 text-xl font-black text-rose-500">
              ↑
            </div>
          </div>
        </div>
      );
  }
}
