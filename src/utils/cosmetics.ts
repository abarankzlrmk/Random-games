import { supabase } from '../lib/supabase';
import type { AchievementId, ProgressionData } from './progression';

const COSMETICS_KEY = 'reflexa_cosmetics_v1';

export interface CosmeticTitle {
  id: string;
  tr: string;
  en: string;
  reqAchievement?: AchievementId;
  reqStreak?: number;
}

export interface CosmeticFrame {
  id: string;
  tr: string;
  en: string;
  ringClass: string;
  reqAchievement?: AchievementId;
}

export const COSMETIC_TITLES: CosmeticTitle[] = [
  { id: 'rookie', tr: 'Refleks Çaylağı', en: 'Reflex Rookie' },
  { id: 'spark', tr: 'Kıvılcım Avcısı', en: 'Spark Hunter', reqAchievement: 'first_run' },
  { id: 'combo', tr: 'Kombo Makinesi', en: 'Combo Machine', reqAchievement: 'combo_12' },
  { id: 'sharp', tr: 'Milisaniye Ustası', en: 'Millisecond Master', reqAchievement: 'score_2500' },
  { id: 'legend', tr: 'Buz Gibi Efsane', en: 'Ice-Cold Legend', reqAchievement: 'score_6000' },
  { id: 'streak', tr: 'Durdurulamaz', en: 'Unstoppable', reqStreak: 3 },
  { id: 'allrounder', tr: 'Çok Yönlü Usta', en: 'All-Rounder', reqAchievement: 'all_rounder_5' },
];

export const COSMETIC_FRAMES: CosmeticFrame[] = [
  { id: 'default', tr: 'Klasik', en: 'Classic', ringClass: 'border-zinc-400 dark:border-zinc-700' },
  {
    id: 'emerald',
    tr: 'Zümrüt Nabız',
    en: 'Emerald Pulse',
    ringClass: 'border-emerald-500 ring-2 ring-emerald-500/30',
    reqAchievement: 'first_run',
  },
  {
    id: 'amber',
    tr: 'Altın Taç',
    en: 'Golden Crown',
    ringClass: 'border-amber-400 ring-2 ring-amber-400/35',
    reqAchievement: 'score_2500',
  },
  {
    id: 'rose',
    tr: 'Ateş Hattı',
    en: 'Fireline',
    ringClass: 'border-rose-500 ring-2 ring-rose-500/35',
    reqAchievement: 'combo_12',
  },
  {
    id: 'indigo',
    tr: 'Siber Mor',
    en: 'Cyber Indigo',
    ringClass: 'border-indigo-500 ring-2 ring-indigo-500/35',
    reqAchievement: 'party_racer',
  },
];

export interface EquippedCosmetics {
  titleId: string;
  frameId: string;
}

export function getEquippedCosmetics(): EquippedCosmetics {
  try {
    const raw = localStorage.getItem(COSMETICS_KEY);
    if (!raw) return { titleId: 'rookie', frameId: 'default' };
    const parsed = JSON.parse(raw) as Partial<EquippedCosmetics>;
    return {
      titleId: parsed.titleId || 'rookie',
      frameId: parsed.frameId || 'default',
    };
  } catch {
    return { titleId: 'rookie', frameId: 'default' };
  }
}

export async function saveEquippedCosmetics(
  next: EquippedCosmetics,
  userId?: string | null
): Promise<void> {
  try {
    localStorage.setItem(COSMETICS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  if (supabase && userId) {
    try {
      await supabase.rpc('update_profile_cosmetics', {
        p_title: next.titleId,
        p_frame: next.frameId,
      });
    } catch {
      // ignore if migration not yet run
    }
  }
}

export function isTitleUnlocked(t: CosmeticTitle, prog: ProgressionData): boolean {
  if (t.reqAchievement && !prog.unlockedAchievements.includes(t.reqAchievement)) return false;
  if (t.reqStreak && prog.streakDays < t.reqStreak) return false;
  return true;
}

export function isFrameUnlocked(f: CosmeticFrame, prog: ProgressionData): boolean {
  if (f.reqAchievement && !prog.unlockedAchievements.includes(f.reqAchievement)) return false;
  return true;
}
