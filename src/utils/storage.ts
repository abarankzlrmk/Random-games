import type {
  GameDefinition,
  GameId,
  PlayerProfile,
  RecordScoreResult,
  ScoreEntry,
} from '../types/arcade';

const PROFILE_KEY = 'anlik_arcade_profile_v1';
const SCORES_KEY = 'anlik_arcade_scores_v1';
const GUEST_SCORES_KEY = 'anlik_arcade_guest_scores_v1';
const GUEST_RUNS_KEY = 'anlik_arcade_guest_runs_v1';

export interface GuestBestEntry {
  score: number;
  maxCombo: number;
  timestamp: number;
}

type GuestBestStore = Partial<Record<GameId, GuestBestEntry>>;

const DEFAULT_PROFILE: PlayerProfile = {
  nickname: '',
  muted: false,
};

type ScoreStore = Partial<Record<GameId, ScoreEntry[]>>;

export function getProfile(): PlayerProfile {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return { ...DEFAULT_PROFILE };
    const parsed = JSON.parse(raw) as Partial<PlayerProfile>;
    return {
      nickname: typeof parsed.nickname === 'string' ? parsed.nickname.trim().slice(0, 14) : '',
      muted: Boolean(parsed.muted),
    };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export function saveProfile(profile: PlayerProfile): PlayerProfile {
  const clean: PlayerProfile = {
    nickname: profile.nickname.trim().slice(0, 14),
    muted: Boolean(profile.muted),
  };
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
  return clean;
}

function readScoreStore(): ScoreStore {
  try {
    const raw = localStorage.getItem(SCORES_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as ScoreStore;
  } catch {
    return {};
  }
}

function writeScoreStore(store: ScoreStore): void {
  try {
    localStorage.setItem(SCORES_KEY, JSON.stringify(store));
  } catch {
    // ignore storage errors
  }
}

export function ensureSeededScores(games: GameDefinition[]): void {
  const store = readScoreStore();
  let changed = false;
  const now = Date.now();

  for (const game of games) {
    if (!store[game.id] || store[game.id]!.length === 0) {
      store[game.id] = game.seededScores
        .map((s, idx) => ({
          id: `seed-${game.id}-${idx}`,
          nickname: s.nickname,
          score: s.score,
          maxCombo: s.maxCombo,
          timestamp: now - s.hoursAgo * 3600 * 1000,
          isSeeded: true,
        }))
        .sort((a, b) => b.score - a.score || a.timestamp - b.timestamp);
      changed = true;
    }
  }

  if (changed) {
    writeScoreStore(store);
  }
}

export function getLeaderboard(gameId: GameId): ScoreEntry[] {
  const store = readScoreStore();
  const entries = store[gameId] ? [...store[gameId]!] : [];
  entries.sort((a, b) => b.score - a.score || b.timestamp - a.timestamp);
  return entries.slice(0, 10);
}

export function getAllEntries(gameId: GameId): ScoreEntry[] {
  const store = readScoreStore();
  const entries = store[gameId] ? [...store[gameId]!] : [];
  entries.sort((a, b) => b.score - a.score || b.timestamp - a.timestamp);
  return entries;
}

export function getPersonalBest(gameId: GameId, nickname: string): number {
  const target = nickname.trim().toLowerCase();
  if (!target) return 0;
  const entries = getAllEntries(gameId);
  let best = 0;
  for (const e of entries) {
    if (!e.isSeeded && e.nickname.trim().toLowerCase() === target && e.score > best) {
      best = e.score;
    }
  }
  return best;
}

export function getTopScore(gameId: GameId): ScoreEntry | null {
  const entries = getLeaderboard(gameId);
  return entries.length > 0 ? entries[0] : null;
}

import { getCurrentLang, type Lang, type RankKey } from '../i18n/translations';
import { getRankInfo } from './ranks';
import { computeTotalMasteryGp } from './scoringSystem';

export function formatRelativeTime(timestamp: number, lang: Lang = getCurrentLang()): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (lang === 'en') {
    if (diffSec < 45) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDay = Math.floor(diffHr / 24);
    if (diffDay < 30) return `${diffDay}d ago`;
    const diffMonth = Math.floor(diffDay / 30);
    return `${diffMonth}mo ago`;
  }
  if (diffSec < 45) return 'Az önce';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} dk önce`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} sa önce`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} gün önce`;
  const diffMonth = Math.floor(diffDay / 30);
  return `${diffMonth} ay önce`;
}

function readGuestBestStore(): GuestBestStore {
  try {
    const raw = localStorage.getItem(GUEST_SCORES_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as GuestBestStore;
  } catch {
    return {};
  }
}

function writeGuestBestStore(store: GuestBestStore): void {
  try {
    localStorage.setItem(GUEST_SCORES_KEY, JSON.stringify(store));
  } catch {
    // ignore storage errors
  }
}

export function getGuestBestScores(gameIds?: GameId[]): Partial<Record<GameId, GuestBestEntry>> {
  const store = readGuestBestStore();
  if (!gameIds) return { ...store };
  const filtered: Partial<Record<GameId, GuestBestEntry>> = {};
  for (const id of gameIds) {
    const entry = store[id];
    if (entry && entry.score > 0) {
      filtered[id] = entry;
    }
  }
  return filtered;
}

export function getGuestPersonalBest(gameId: GameId): number {
  const store = readGuestBestStore();
  return store[gameId]?.score ?? 0;
}

export function recordGuestScore(
  gameId: GameId,
  score: number,
  maxCombo: number
): RecordScoreResult {
  const cleanScore = Math.max(0, Math.floor(score));
  const cleanCombo = Math.max(0, Math.floor(maxCombo));
  const store = readGuestBestStore();
  const previousPB = store[gameId]?.score ?? 0;

  const localBoard = getLeaderboard(gameId);
  const previousTop = localBoard.reduce((max, e) => Math.max(max, e.score), 0);

  if (cleanScore > previousPB) {
    store[gameId] = {
      score: cleanScore,
      maxCombo: cleanCombo,
      timestamp: Date.now(),
    };
    writeGuestBestStore(store);
  }

  return {
    rank: null,
    isNewPB: cleanScore > previousPB,
    beatRank1: cleanScore > previousTop && cleanScore > 0,
    previousPB,
    topScore: Math.max(previousTop, cleanScore),
    entries: localBoard,
  };
}

export function getGuestRunCount(): number {
  try {
    const raw = localStorage.getItem(GUEST_RUNS_KEY);
    const num = raw ? Number(raw) : 0;
    return Number.isFinite(num) && num >= 0 ? Math.floor(num) : 0;
  } catch {
    return 0;
  }
}

export function incrementGuestRunCount(): number {
  const next = getGuestRunCount() + 1;
  try {
    localStorage.setItem(GUEST_RUNS_KEY, String(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function clearGuestScores(): void {
  try {
    localStorage.removeItem(GUEST_SCORES_KEY);
  } catch {
    // ignore storage errors
  }
}

const GUEST_TAG_KEY = 'reflexa_guest_tag_v1';
const GUEST_SESSION_ID_KEY = 'reflexa_guest_sid_v1';

export function getOrCreateGuestTag(): string {
  try {
    const existing = localStorage.getItem(GUEST_TAG_KEY);
    if (existing && /^\d{3,4}$/.test(existing)) return existing;
    const tag = String(1000 + Math.floor(Math.random() * 9000));
    localStorage.setItem(GUEST_TAG_KEY, tag);
    return tag;
  } catch {
    return String(1000 + Math.floor(Math.random() * 9000));
  }
}

export function getOrCreateGuestDisplayName(
  kind: 'racer' | 'guest',
  lang: Lang = getCurrentLang()
): string {
  const tag = getOrCreateGuestTag();
  if (kind === 'racer') {
    return (lang === 'en' ? `Racer-${tag}` : `Yarışçı-${tag}`).slice(0, 14);
  }
  return (lang === 'en' ? `Guest-${tag}` : `Misafir-${tag}`).slice(0, 14);
}

export function getOrCreateGuestSessionId(prefix = 'p'): string {
  try {
    const key = `${GUEST_SESSION_ID_KEY}_${prefix}`;
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const id = `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem(key, id);
    return id;
  } catch {
    return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
  }
}

export function getRatingFromScores(
  scoresByGame: Partial<Record<GameId, number>>,
  gameIds: GameId[]
): { total: number; rankKey: RankKey; rankTitle: string; nextThreshold: number | null } {
  const total = computeTotalMasteryGp(scoresByGame, gameIds);
  const info = getRankInfo(total, getCurrentLang());
  return {
    total,
    rankKey: info.rankKey,
    rankTitle: info.rankTitle,
    nextThreshold: info.nextThreshold,
  };
}
