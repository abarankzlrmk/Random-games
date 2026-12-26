import type { GameId, GameMode } from '../types/arcade';
import type { Lang } from '../i18n/translations';
import { getTodayUtcDateKey } from './dailyChallenge';
import { hashStringToSeed } from './prng';

const PROGRESSION_KEY = 'reflexa_progression_v1';

export type AchievementId =
  | 'first_run'
  | 'combo_5'
  | 'combo_12'
  | 'score_2500'
  | 'score_6000'
  | 'all_rounder_5'
  | 'all_rounder_10'
  | 'daily_player'
  | 'streak_3'
  | 'streak_7'
  | 'gauntlet_finisher'
  | 'party_racer'
  | 'challenge_breaker'
  | 'dedicated_25';

export interface AchievementDef {
  id: AchievementId;
  icon: string;
  tr: { title: string; desc: string };
  en: { title: string; desc: string };
}

export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: 'first_run',
    icon: '⚡',
    tr: { title: 'İlk Kıvılcım', desc: 'İlk refleks oyununu tamamla' },
    en: { title: 'First Spark', desc: 'Complete your first reflex run' },
  },
  {
    id: 'combo_5',
    icon: '🔥',
    tr: { title: 'Ateş Hattı', desc: 'Herhangi bir oyunda 5+ kombo yap' },
    en: { title: 'Heating Up', desc: 'Reach a 5+ combo in any game' },
  },
  {
    id: 'combo_12',
    icon: '💥',
    tr: { title: 'Kombo Makinesi', desc: 'Tek turda 12+ komboya ulaş' },
    en: { title: 'Combo Machine', desc: 'Hit a 12+ combo in a single run' },
  },
  {
    id: 'score_2500',
    icon: '🎯',
    tr: { title: 'Keskin Refleks', desc: 'Tek bir turda 2.500+ puan al' },
    en: { title: 'Sharp Reflex', desc: 'Score 2,500+ in a single run' },
  },
  {
    id: 'score_6000',
    icon: '👑',
    tr: { title: 'Efsane Skor', desc: 'Tek bir turda 6.000+ puan al' },
    en: { title: 'Legendary Run', desc: 'Score 6,000+ in a single run' },
  },
  {
    id: 'all_rounder_5',
    icon: '🕹️',
    tr: { title: 'Çok Yönlü', desc: '5 farklı mini oyunda skor yap' },
    en: { title: 'All-Rounder', desc: 'Post a score in 5 different games' },
  },
  {
    id: 'all_rounder_10',
    icon: '🌟',
    tr: { title: '10 Oyun Ustası', desc: '10 farklı mini oyunda skor yap' },
    en: { title: '10-Game Master', desc: 'Post a score in 10 different games' },
  },
  {
    id: 'daily_player',
    icon: '📅',
    tr: { title: 'Günlük Yarışçı', desc: 'Bir Günlük Mücadele turu tamamla' },
    en: { title: 'Daily Competitor', desc: 'Complete a Daily Challenge run' },
  },
  {
    id: 'streak_3',
    icon: '🕯️',
    tr: { title: '3 Günlük Seri', desc: '3 gün üst üste oyna' },
    en: { title: '3-Day Streak', desc: 'Play 3 days in a row' },
  },
  {
    id: 'streak_7',
    icon: '🏆',
    tr: { title: 'Haftalık Disiplin', desc: '7 gün üst üste oyna' },
    en: { title: '7-Day Discipline', desc: 'Play 7 days in a row' },
  },
  {
    id: 'gauntlet_finisher',
    icon: '⚔️',
    tr: { title: 'Maraton Savaşçısı', desc: 'Günlük Maratonu tamamla' },
    en: { title: 'Marathon Survivor', desc: 'Complete a Daily Marathon run' },
  },
  {
    id: 'party_racer',
    icon: '🎉',
    tr: { title: 'Parti Yıldızı', desc: 'Bir 1v1 / Parti Odası maçı oyna' },
    en: { title: 'Party Star', desc: 'Finish a 1v1 / Party Room match' },
  },
  {
    id: 'challenge_breaker',
    icon: '🥊',
    tr: { title: 'Rekor Avcısı', desc: 'Bir arkadaşının meydan okumasını yen' },
    en: { title: 'Challenge Breaker', desc: 'Beat a friend’s challenge link' },
  },
  {
    id: 'dedicated_25',
    icon: '🚀',
    tr: { title: 'Refleks Bağımlısı', desc: 'Toplam 25 tur oyna' },
    en: { title: 'Reflex Addict', desc: 'Play 25 total runs' },
  },
];

export interface DailyQuestState {
  id: string;
  tr: string;
  en: string;
  current: number;
  target: number;
  completed: boolean;
}

export interface ProgressionData {
  totalRuns: number;
  playedGames: GameId[];
  streakDays: number;
  lastPlayedDate: string | null;
  unlockedAchievements: AchievementId[];
  dailyDate: string;
  dailyRunsCount: number;
  dailyGamesPlayed: GameId[];
  dailyBestSingleScore: number;
  dailyBestCombo: number;
  dailyChallengeDone: boolean;
  gauntletBest: number;
  recentRuns: Array<{ gameId: GameId; score: number; maxCombo: number; timestamp: number }>;
}

function createEmptyProgression(): ProgressionData {
  return {
    totalRuns: 0,
    playedGames: [],
    streakDays: 0,
    lastPlayedDate: null,
    unlockedAchievements: [],
    dailyDate: getTodayUtcDateKey(),
    dailyRunsCount: 0,
    dailyGamesPlayed: [],
    dailyBestSingleScore: 0,
    dailyBestCombo: 0,
    dailyChallengeDone: false,
    gauntletBest: 0,
    recentRuns: [],
  };
}

export function getProgression(): ProgressionData {
  const today = getTodayUtcDateKey();
  try {
    const raw = localStorage.getItem(PROGRESSION_KEY);
    if (!raw) return createEmptyProgression();
    const parsed = JSON.parse(raw) as Partial<ProgressionData>;
    const base: ProgressionData = {
      ...createEmptyProgression(),
      ...parsed,
      playedGames: Array.isArray(parsed.playedGames) ? parsed.playedGames : [],
      unlockedAchievements: Array.isArray(parsed.unlockedAchievements)
        ? parsed.unlockedAchievements
        : [],
      dailyGamesPlayed: Array.isArray(parsed.dailyGamesPlayed) ? parsed.dailyGamesPlayed : [],
      recentRuns: Array.isArray(parsed.recentRuns) ? parsed.recentRuns : [],
    };
    if (base.dailyDate !== today) {
      base.dailyDate = today;
      base.dailyRunsCount = 0;
      base.dailyGamesPlayed = [];
      base.dailyBestSingleScore = 0;
      base.dailyBestCombo = 0;
      base.dailyChallengeDone = false;
    }
    return base;
  } catch {
    return createEmptyProgression();
  }
}

function saveProgression(data: ProgressionData): void {
  try {
    localStorage.setItem(PROGRESSION_KEY, JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

function getYesterdayUtcKey(): string {
  const d = new Date(Date.now() - 24 * 3600 * 1000);
  return getTodayUtcDateKey(d);
}

export function getDailyQuests(data: ProgressionData = getProgression()): DailyQuestState[] {
  const seed = hashStringToSeed(`quests-${data.dailyDate}`);
  const scoreTarget = [1200, 1500, 2000][seed % 3];
  const comboTarget = [4, 5, 6][(seed >> 3) % 3];

  return [
    {
      id: 'q_games',
      tr: '3 farklı oyunda oyna',
      en: 'Play 3 different games',
      current: Math.min(3, data.dailyGamesPlayed.length),
      target: 3,
      completed: data.dailyGamesPlayed.length >= 3,
    },
    {
      id: 'q_score',
      tr: `Tek turda ${scoreTarget.toLocaleString('tr-TR')}+ puan yap`,
      en: `Score ${scoreTarget.toLocaleString('en-US')}+ in one run`,
      current: Math.min(scoreTarget, data.dailyBestSingleScore),
      target: scoreTarget,
      completed: data.dailyBestSingleScore >= scoreTarget,
    },
    {
      id: 'q_combo',
      tr: `x${comboTarget} kombo serisine ulaş`,
      en: `Reach a ${comboTarget}x combo streak`,
      current: Math.min(comboTarget, data.dailyBestCombo),
      target: comboTarget,
      completed: data.dailyBestCombo >= comboTarget,
    },
  ];
}

export interface RecordRunProgressionInput {
  gameId: GameId;
  score: number;
  maxCombo: number;
  mode: GameMode;
  beatChallenge?: boolean;
}

export function recordRunProgression(input: RecordRunProgressionInput): {
  data: ProgressionData;
  newlyUnlocked: AchievementDef[];
} {
  const data = getProgression();
  const today = getTodayUtcDateKey();

  // Update streak
  if (data.lastPlayedDate !== today) {
    if (data.lastPlayedDate === getYesterdayUtcKey()) {
      data.streakDays += 1;
    } else {
      data.streakDays = 1;
    }
    data.lastPlayedDate = today;
  }

  data.totalRuns += 1;
  data.dailyRunsCount += 1;
  if (!data.dailyGamesPlayed.includes(input.gameId)) {
    data.dailyGamesPlayed.push(input.gameId);
  }
  if (input.score > 0 && !data.playedGames.includes(input.gameId)) {
    data.playedGames.push(input.gameId);
  }
  if (input.score > data.dailyBestSingleScore) {
    data.dailyBestSingleScore = input.score;
  }
  if (input.maxCombo > data.dailyBestCombo) {
    data.dailyBestCombo = input.maxCombo;
  }
  if (input.mode === 'daily') {
    data.dailyChallengeDone = true;
  }

  data.recentRuns = [
    {
      gameId: input.gameId,
      score: Math.floor(input.score),
      maxCombo: input.maxCombo,
      timestamp: Date.now(),
    },
    ...data.recentRuns,
  ].slice(0, 20);

  const newlyUnlocked: AchievementDef[] = [];
  const grant = (id: AchievementId) => {
    if (!data.unlockedAchievements.includes(id)) {
      data.unlockedAchievements.push(id);
      const def = ACHIEVEMENTS.find((a) => a.id === id);
      if (def) newlyUnlocked.push(def);
    }
  };

  grant('first_run');
  if (input.maxCombo >= 5) grant('combo_5');
  if (input.maxCombo >= 12) grant('combo_12');
  if (input.score >= 2500) grant('score_2500');
  if (input.score >= 6000) grant('score_6000');
  if (data.playedGames.length >= 5) grant('all_rounder_5');
  if (data.playedGames.length >= 10) grant('all_rounder_10');
  if (input.mode === 'daily') grant('daily_player');
  if (data.streakDays >= 3) grant('streak_3');
  if (data.streakDays >= 7) grant('streak_7');
  if (input.beatChallenge) grant('challenge_breaker');
  if (data.totalRuns >= 25) grant('dedicated_25');

  saveProgression(data);
  return { data, newlyUnlocked };
}

export function recordSpecialMilestone(
  kind: 'gauntlet' | 'party',
  score = 0
): AchievementDef[] {
  const data = getProgression();
  const newlyUnlocked: AchievementDef[] = [];
  const grant = (id: AchievementId) => {
    if (!data.unlockedAchievements.includes(id)) {
      data.unlockedAchievements.push(id);
      const def = ACHIEVEMENTS.find((a) => a.id === id);
      if (def) newlyUnlocked.push(def);
    }
  };
  if (kind === 'gauntlet') {
    if (score > data.gauntletBest) data.gauntletBest = Math.floor(score);
    grant('gauntlet_finisher');
  } else {
    grant('party_racer');
  }
  saveProgression(data);
  return newlyUnlocked;
}

export function getAchievementText(def: AchievementDef, lang: Lang) {
  return lang === 'en' ? def.en : def.tr;
}
