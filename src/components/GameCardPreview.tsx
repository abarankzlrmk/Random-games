import type { GameId } from '../types/arcade';

interface Props {
  gameId: GameId;
  accent: string;
}

export function GameCardPreview({ gameId, accent }: Props) {
  switch (gameId) {
    case 'bottle-streak':
      return (
        <div className="relative h-28 w-full overflow-hidden rounded-xl bg-[#0e121b] border border-white/5 flex items-center justify-center">
          {/* Conveyor */}
          <div className="absolute bottom-5 left-0 right-0 h-2.5 bg-slate-800 border-t border-slate-600/40" />
          {/* Laser crosshair */}
          <div
            className="absolute top-2 bottom-5 w-[2px] opacity-85"
            style={{ backgroundColor: accent, boxShadow: `0 0 12px ${accent}` }}
          />
          <div
            className="absolute bottom-8 w-8 h-8 rounded-full border-2 opacity-60"
            style={{ borderColor: accent }}
          />
          {/* Moving bottles */}
          <div
            className="absolute bottom-7 flex items-end gap-10"
            style={{ animation: 'previewScrollLeft 3.6s linear infinite' }}
          >
            <svg width="16" height="36" viewBox="0 0 16 36">
              <path d="M3 35V16c0-4 2-6 3-8V2h4v6c1 2 3 4 3 8v19H3z" fill="#10b981" fillOpacity="0.9" />
              <rect x="5" y="18" width="2" height="12" fill="#fff" fillOpacity="0.4" />
            </svg>
            <svg width="20" height="24" viewBox="0 0 20 24">
              <circle cx="10" cy="14" r="8" fill="#1f2937" stroke="#ef4444" strokeWidth="2" />
              <path d="M7 11l6 6M13 11l-6 6" stroke="#ef4444" strokeWidth="2" />
              <circle cx="14" cy="4" r="2" fill="#facc15" />
            </svg>
            <svg width="16" height="36" viewBox="0 0 16 36">
              <path d="M3 35V16c0-4 2-6 3-8V2h4v6c1 2 3 4 3 8v19H3z" fill="#facc15" fillOpacity="0.95" />
              <rect x="5" y="18" width="2" height="12" fill="#fff" fillOpacity="0.45" />
            </svg>
            <svg width="16" height="36" viewBox="0 0 16 36">
              <path d="M3 35V16c0-4 2-6 3-8V2h4v6c1 2 3 4 3 8v19H3z" fill="#22d3ee" fillOpacity="0.9" />
            </svg>
          </div>
        </div>
      );

    case 'razor-gap':
      return (
        <div className="relative h-28 w-full overflow-hidden rounded-xl bg-[#0e121b] border border-white/5 flex items-center justify-center">
          {/* Laser track */}
          <div className="absolute left-0 right-0 h-[2px] border-t border-dashed border-cyan-400/35" />
          {/* Closing gate */}
          <div className="absolute top-0 h-11 w-4 bg-slate-800 border border-cyan-400/60 origin-top animate-preview-gate rounded-b-sm" />
          <div className="absolute bottom-0 h-11 w-4 bg-slate-800 border border-cyan-400/60 origin-bottom animate-preview-gate rounded-t-sm" />
          {/* Glowing orb */}
          <div
            className="w-5 h-5 rounded-full animate-preview-orb"
            style={{
              background: 'radial-gradient(circle at 35% 35%, #fff, #22d3ee 60%, #0284c7)',
              boxShadow: '0 0 16px #06b6d4',
            }}
          />
        </div>
      );

    case 'perfect-stack':
      return (
        <div className="relative h-28 w-full overflow-hidden rounded-xl bg-[#0e121b] border border-white/5 flex flex-col items-center justify-end pb-4 gap-1">
          <div className="w-16 h-4 rounded-sm bg-gradient-to-b from-amber-300 to-amber-500 animate-preview-slide shadow-md shadow-amber-500/30" />
          <div className="w-16 h-4 rounded-sm bg-gradient-to-b from-orange-400 to-orange-600" />
          <div className="w-20 h-4 rounded-sm bg-gradient-to-b from-amber-400 to-amber-600" />
          <div className="w-24 h-4 rounded-sm bg-gradient-to-b from-yellow-400 to-amber-700" />
        </div>
      );

    case 'pulse-lock':
      return (
        <div className="relative h-28 w-full overflow-hidden rounded-xl bg-[#0e121b] border border-white/5 flex items-center justify-center">
          <svg width="88" height="88" viewBox="0 0 88 88" className="overflow-visible">
            <circle cx="44" cy="44" r="32" fill="none" stroke="rgba(148,163,184,0.2)" strokeWidth="9" />
            <circle
              cx="44"
              cy="44"
              r="32"
              fill="none"
              stroke="#a855f7"
              strokeWidth="9"
              strokeDasharray="48 200"
              strokeDashoffset="-22"
            />
            <circle
              cx="44"
              cy="44"
              r="32"
              fill="none"
              stroke="#facc15"
              strokeWidth="10"
              strokeDasharray="12 200"
              strokeDashoffset="-40"
            />
            <g className="animate-preview-spin" style={{ transformOrigin: '44px 44px' }}>
              <rect x="38" y="8" width="12" height="6" rx="3" fill="#f8fafc" />
            </g>
          </svg>
        </div>
      );

    case 'blade-orbit':
      return (
        <div className="relative h-28 w-full overflow-hidden rounded-xl bg-[#0e121b] border border-white/5 flex items-center justify-center">
          <div className="relative -mt-2 animate-preview-spin-irregular">
            {/* Stuck pins */}
            <div className="absolute left-1/2 -top-5 -translate-x-1/2 w-1 h-6 bg-slate-200 rounded-full" />
            <div className="absolute left-1/2 -bottom-5 -translate-x-1/2 w-1 h-6 bg-slate-200 rounded-full" />
            <div className="absolute -left-5 top-1/2 -translate-y-1/2 h-1 w-6 bg-slate-200 rounded-full" />
            <div className="absolute -right-4 top-1/4 h-2.5 w-2.5 rotate-45 bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
            {/* Disc */}
            <div
              className="w-12 h-12 rounded-full bg-slate-800 border-4 flex items-center justify-center"
              style={{ borderColor: accent, boxShadow: `0 0 14px ${accent}55` }}
            >
              <div className="w-4 h-4 rounded-full bg-slate-950" />
            </div>
          </div>
          {/* Waiting blade */}
          <div className="absolute bottom-2.5 w-1 h-4 bg-rose-400 rounded-full" />
        </div>
      );

    case 'overcharge-gauge':
      return (
        <div className="relative h-28 w-full overflow-hidden rounded-xl bg-[#0e121b] border border-white/5 flex items-center justify-center">
          <svg width="126" height="84" viewBox="0 0 126 84">
            <path
              d="M 18 68 A 46 46 0 1 1 108 68"
              fill="none"
              stroke="rgba(148,163,184,0.22)"
              strokeWidth="12"
              strokeLinecap="round"
            />
            <path
              d="M 42 27 A 46 46 0 0 1 78 24"
              fill="none"
              stroke="#10b981"
              strokeWidth="12"
            />
            <path
              d="M 55 23 A 46 46 0 0 1 67 22"
              fill="none"
              stroke="#facc15"
              strokeWidth="13"
            />
            <path
              d="M 101 44 A 46 46 0 0 1 108 68"
              fill="none"
              stroke="#ef4444"
              strokeWidth="12"
            />
            <g className="animate-preview-gauge" style={{ transformOrigin: '63px 68px' }}>
              <line x1="63" y1="68" x2="63" y2="20" stroke="#f8fafc" strokeWidth="3.5" strokeLinecap="round" />
            </g>
            <circle cx="63" cy="68" r="7" fill="#3b82f6" stroke="#f8fafc" strokeWidth="2" />
          </svg>
        </div>
      );
  }
}
