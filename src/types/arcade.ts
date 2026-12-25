export type GameId =
  | 'aim-trainer'
  | 'number-rush'
  | 'reverse-reflex'
  | 'bottle-streak'
  | 'razor-gap'
  | 'perfect-stack'
  | 'pulse-lock'
  | 'blade-orbit'
  | 'overcharge-gauge'
  | 'signal-snap'
  | 'color-clash'
  | 'twin-lane'
  | 'echo-grid'
  | 'memory-flash'
  | 'quick-split'
  | 'split-mind'
  | 'power-leap';

export type GameMode = 'normal' | 'daily' | 'practice';

export type SkillCategory = 'speed' | 'precision' | 'rhythm' | 'composure';

export type LeaderboardPeriod = 'all' | 'weekly' | 'daily';

export interface ScoreEntry {
  id: string;
  userId?: string | null;
  nickname: string;
  score: number;
  maxCombo: number;
  timestamp: number;
  isSeeded?: boolean;
}

export interface PlayerProfile {
  nickname: string;
  muted: boolean;
}

export interface GameOverSummary {
  score: number;
  maxCombo: number;
  reason?: string;
  extraStat?: string;
}

export interface GameCallbacks {
  onScoreChange: (score: number, combo: number, multiplier: number) => void;
  onGameOver: (summary: GameOverSummary) => void;
  onStarted?: () => void;
}

export interface MiniGameInstance {
  triggerAction: () => void;
  restart: () => void;
  resize: (width: number, height: number) => void;
  destroy: () => void;
  setPaused?: (paused: boolean) => void;
}

export type MiniGameFactory = (
  canvas: HTMLCanvasElement,
  callbacks: GameCallbacks
) => MiniGameInstance;

export interface SeedScoreSpec {
  nickname: string;
  score: number;
  maxCombo: number;
  hoursAgo: number;
}

export interface GameDefinition {
  id: GameId;
  title: string;
  subtitle: string;
  tagline: string;
  accent: string;
  accentSecondary: string;
  controlsHint: string;
  badge: string;
  category: SkillCategory;
  isNew?: boolean;
  loadFactory: () => Promise<MiniGameFactory>;
  seededScores: SeedScoreSpec[];
}

export interface RecordScoreResult {
  rank: number | null;
  isNewPB: boolean;
  beatRank1: boolean;
  previousPB: number;
  topScore: number;
  entries: ScoreEntry[];
}

export interface RunTelemetry {
  durationMs: number;
  actionsCount: number;
  mode: GameMode;
  dailyDate?: string;
}
