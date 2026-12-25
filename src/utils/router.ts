import type { GameId, GameMode } from '../types/arcade';

export interface ChallengeTarget {
  gameId: GameId;
  targetScore: number;
  challengerName: string;
}

export type AppRoute =
  | { view: 'hub' }
  | {
      view: 'game';
      gameId: GameId;
      mode: GameMode;
      challenge?: ChallengeTarget | null;
    }
  | { view: 'gauntlet' }
  | { view: 'party'; roomCode?: string }
  | { view: 'ranked' }
  | { view: 'cup' }
  | { view: 'live' }
  | { view: 'koth' };

const ALL_GAME_IDS = new Set<string>([
  'bottle-streak',
  'razor-gap',
  'perfect-stack',
  'pulse-lock',
  'blade-orbit',
  'overcharge-gauge',
  'signal-snap',
  'color-clash',
  'twin-lane',
  'echo-grid',
  'memory-flash',
  'quick-split',
  'split-mind',
  'power-leap',
]);

export function isValidGameId(id: string | null | undefined): id is GameId {
  return Boolean(id && ALL_GAME_IDS.has(id));
}

function isFileProtocol(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:';
}

export function parseCurrentRoute(): AppRoute {
  if (typeof window === 'undefined') return { view: 'hub' };

  let pathname = window.location.pathname;
  let search = window.location.search;

  if (isFileProtocol() && window.location.hash.startsWith('#/')) {
    const raw = window.location.hash.slice(1);
    const qIdx = raw.indexOf('?');
    pathname = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
    search = qIdx >= 0 ? raw.slice(qIdx) : '';
  }

  const params = new URLSearchParams(search);
  const segments = pathname.split('/').filter(Boolean);

  if (segments[0] === 'gauntlet') {
    return { view: 'gauntlet' };
  }

  if (segments[0] === 'ranked') {
    return { view: 'ranked' };
  }

  if (segments[0] === 'cup') {
    return { view: 'cup' };
  }

  if (segments[0] === 'live') {
    return { view: 'live' };
  }

  if (segments[0] === 'koth') {
    return { view: 'koth' };
  }

  if (segments[0] === 'party') {
    const code = (segments[1] || params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    return { view: 'party', roomCode: code || undefined };
  }

  if (segments[0] === 'game' && isValidGameId(segments[1])) {
    const rawMode = params.get('mode');
    const mode: GameMode =
      rawMode === 'daily' || rawMode === 'practice' ? rawMode : 'normal';
    const rawTarget = Number(params.get('target') || 0);
    const from = (params.get('from') || '').trim().slice(0, 14);
    const challenge: ChallengeTarget | null =
      params.get('challenge') === '1' && Number.isFinite(rawTarget) && rawTarget > 0
        ? {
            gameId: segments[1],
            targetScore: Math.floor(rawTarget),
            challengerName: from || 'Challenger',
          }
        : null;
    return { view: 'game', gameId: segments[1], mode, challenge };
  }

  // Also support legacy/query challenge link at root: /?challenge=razor-gap&target=4250&from=Bara
  const qChallenge = params.get('challenge');
  if (isValidGameId(qChallenge)) {
    const rawTarget = Number(params.get('target') || 0);
    const from = (params.get('from') || '').trim().slice(0, 14);
    return {
      view: 'game',
      gameId: qChallenge,
      mode: 'normal',
      challenge:
        Number.isFinite(rawTarget) && rawTarget > 0
          ? {
              gameId: qChallenge,
              targetScore: Math.floor(rawTarget),
              challengerName: from || 'Challenger',
            }
          : null,
    };
  }

  return { view: 'hub' };
}

export function buildRouteUrl(route: AppRoute): string {
  if (route.view === 'hub') return '/';
  if (route.view === 'gauntlet') return '/gauntlet';
  if (route.view === 'ranked') return '/ranked';
  if (route.view === 'cup') return '/cup';
  if (route.view === 'live') return '/live';
  if (route.view === 'koth') return '/koth';
  if (route.view === 'party') {
    return route.roomCode ? `/party/${encodeURIComponent(route.roomCode)}` : '/party';
  }
  const params = new URLSearchParams();
  if (route.mode && route.mode !== 'normal') {
    params.set('mode', route.mode);
  }
  if (route.challenge) {
    params.set('challenge', '1');
    params.set('target', String(Math.floor(route.challenge.targetScore)));
    if (route.challenge.challengerName) {
      params.set('from', route.challenge.challengerName.slice(0, 14));
    }
  }
  const qs = params.toString();
  return `/game/${route.gameId}${qs ? `?${qs}` : ''}`;
}

export function navigateToRoute(route: AppRoute, replace = false): void {
  if (typeof window === 'undefined') return;
  const url = buildRouteUrl(route);
  if (isFileProtocol()) {
    const hashUrl = `#${url}`;
    if (replace) {
      window.history.replaceState(null, '', hashUrl);
    } else {
      window.history.pushState(null, '', hashUrl);
    }
    return;
  }
  if (window.location.pathname + window.location.search === url) return;
  if (replace) {
    window.history.replaceState(null, '', url);
  } else {
    window.history.pushState(null, '', url);
  }
}

export function buildChallengeShareUrl(
  gameId: GameId,
  score: number,
  playerName: string
): string {
  const origin =
    typeof window !== 'undefined' && window.location.origin !== 'null'
      ? window.location.origin
      : 'https://reflexa.app';
  const path = buildRouteUrl({
    view: 'game',
    gameId,
    mode: 'normal',
    challenge: {
      gameId,
      targetScore: Math.max(1, Math.floor(score)),
      challengerName: (playerName || 'Player').slice(0, 14),
    },
  });
  return `${origin}${path}`;
}

export function buildPartyShareUrl(roomCode: string): string {
  const origin =
    typeof window !== 'undefined' && window.location.origin !== 'null'
      ? window.location.origin
      : 'https://reflexa.app';
  return `${origin}/party/${encodeURIComponent(roomCode.toUpperCase())}`;
}
