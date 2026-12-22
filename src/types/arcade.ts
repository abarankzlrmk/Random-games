export type GameId =
  | 'bottle-streak'
  | 'razor-gap'
  | 'perfect-stack'
  | 'pulse-lock'
  | 'blade-orbit'
  | 'overcharge-gauge';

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
  factory: MiniGameFactory;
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
