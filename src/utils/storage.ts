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

export function recordScore(
  gameId: GameId,
  nickname: string,
  score: number,
  maxCombo: number
): RecordScoreResult {
  const cleanNick = (nickname.trim() || 'Oyuncu').slice(0, 14);
  const store = readScoreStore();
  const existing = store[gameId] ? [...store[gameId]!] : [];

  const previousTop = existing.reduce((max, e) => Math.max(max, e.score), 0);
  const previousPB = existing
    .filter((e) => !e.isSeeded && e.nickname.trim().toLowerCase() === cleanNick.toLowerCase())
    .reduce((max, e) => Math.max(max, e.score), 0);

  let rank: number | null = null;
  let sorted = [...existing].sort((a, b) => b.score - a.score || b.timestamp - a.timestamp);

  if (score > 0) {
    const newEntry: ScoreEntry = {
      id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      nickname: cleanNick,
      score,
      maxCombo,
      timestamp: Date.now(),
      isSeeded: false,
    };
    sorted = [...existing, newEntry].sort((a, b) => b.score - a.score || b.timestamp - a.timestamp);
    const idx = sorted.findIndex((e) => e.id === newEntry.id);
    if (idx >= 0 && idx < 10) {
      rank = idx + 1;
    }
    store[gameId] = sorted.slice(0, 50);
    writeScoreStore(store);
  }

  const isNewPB = score > previousPB;
  const beatRank1 = score > previousTop && score > 0;
  const topScore = sorted.length > 0 ? sorted[0].score : score;

  return {
    rank,
    isNewPB,
    beatRank1,
    previousPB,
    topScore,
    entries: sorted.slice(0, 10),
  };
}

import { getCurrentLang, TRANSLATIONS, type Lang, type RankKey } from '../i18n/translations';

export function getTotalArcadeRating(
  gameIds: GameId[],
  nickname: string
): { total: number; rankKey: RankKey; rankTitle: string; nextThreshold: number | null } {
  const total = gameIds.reduce((sum, id) => sum + getPersonalBest(id, nickname), 0);
  const lang = getCurrentLang();
  const ranks = TRANSLATIONS[lang].ranks;

  if (total >= 18000) return { total, rankKey: 'legend', rankTitle: ranks.legend, nextThreshold: null };
  if (total >= 12000) return { total, rankKey: 'master', rankTitle: ranks.master, nextThreshold: 18000 };
  if (total >= 6500) return { total, rankKey: 'sharp', rankTitle: ranks.sharp, nextThreshold: 12000 };
  if (total >= 2500) return { total, rankKey: 'quick', rankTitle: ranks.quick, nextThreshold: 6500 };
  return { total, rankKey: 'rookie', rankTitle: ranks.rookie, nextThreshold: 2500 };
}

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

export function getRatingFromScores(
  scoresByGame: Partial<Record<GameId, number>>,
  gameIds: GameId[]
): { total: number; rankKey: RankKey; rankTitle: string; nextThreshold: number | null } {
  const total = gameIds.reduce((sum, id) => sum + Math.max(0, Math.floor(scoresByGame[id] ?? 0)), 0);
  const lang = getCurrentLang();
  const ranks = TRANSLATIONS[lang].ranks;

  if (total >= 18000) return { total, rankKey: 'legend', rankTitle: ranks.legend, nextThreshold: null };
  if (total >= 12000) return { total, rankKey: 'master', rankTitle: ranks.master, nextThreshold: 18000 };
  if (total >= 6500) return { total, rankKey: 'sharp', rankTitle: ranks.sharp, nextThreshold: 12000 };
  if (total >= 2500) return { total, rankKey: 'quick', rankTitle: ranks.quick, nextThreshold: 6500 };
  return { total, rankKey: 'rookie', rankTitle: ranks.rookie, nextThreshold: 2500 };
}
