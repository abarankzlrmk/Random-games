import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { GAMES } from '../games/gamesRegistry';
import type { GameId, RunTelemetry } from '../types/arcade';
import {
  fetchGlobalRankSnapshot,
  fetchUserBestScores,
  invalidateGlobalRankCache,
  submitScoreOnline,
  syncGuestScoresToAccount,
  type GlobalRankSnapshot,
  type SubmitScoreOnlineResult,
} from '../services/leaderboard';
import { computeTotalMasteryGp, type GlobalPointsBreakdown } from '../utils/scoringSystem';
import { arcadeAudio } from '../utils/audio';
import { saveProfile, getProfile } from '../utils/storage';
import { clearLegacyDuelHistory } from '../utils/duelHistory';

export type AuthModalTab = 'login' | 'signup';

export type AuthErrorCode =
  | 'supabase_missing'
  | 'username_short'
  | 'username_long'
  | 'username_taken'
  | 'email_invalid'
  | 'email_taken'
  | 'password_short'
  | 'invalid_credentials'
  | 'unknown';

export interface AuthActionResult {
  ok: boolean;
  errorCode?: AuthErrorCode;
  errorMessage?: string;
}

export interface GlobalRivalTarget {
  rank: number;
  nickname: string;
  points: number;
  gap: number;
}

export interface RankUpNotice {
  fromRank: number | null;
  toRank: number;
  gpDelta: number;
}

interface AuthContextValue {
  user: User | null;
  username: string | null;
  loading: boolean;
  needsUsername: boolean;
  userBestScores: Partial<Record<GameId, number>>;
  globalRank: number | null;
  globalPoints: number;
  globalBreakdown: GlobalPointsBreakdown | null;
  globalNextRival: GlobalRivalTarget | null;
  globalLeadOverNext: GlobalRivalTarget | null;
  globalRankSnapshot: GlobalRankSnapshot | null;
  rankUpNotice: RankUpNotice | null;
  dismissRankUpNotice: () => void;
  refreshGlobalStanding: (force?: boolean) => Promise<void>;
  authModalOpen: boolean;
  authModalTab: AuthModalTab;
  accountModalOpen: boolean;
  openAuthModal: (tab?: AuthModalTab) => void;
  closeAuthModal: () => void;
  setAuthModalTab: (tab: AuthModalTab) => void;
  openAccountModal: () => void;
  closeAccountModal: () => void;
  isUsernameAvailable: (candidate: string, excludeUserId?: string) => Promise<boolean>;
  signInWithGoogle: () => Promise<AuthActionResult>;
  signUpWithEmail: (
    username: string,
    email: string,
    password: string
  ) => Promise<AuthActionResult>;
  signInWithEmail: (email: string, password: string) => Promise<AuthActionResult>;
  sendPasswordReset: (email: string) => Promise<AuthActionResult>;
  claimOrRenameUsername: (newUsername: string) => Promise<AuthActionResult>;
  signOut: () => Promise<void>;
  refreshUserScores: () => Promise<void>;
  recordSignedInRun: (
    gameId: GameId,
    score: number,
    maxCombo: number,
    telemetry?: RunTelemetry
  ) => Promise<SubmitScoreOnlineResult>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ALL_GAME_IDS: GameId[] = GAMES.map((g) => g.id);

function normalizeUsername(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 14);
}

function validateUsername(raw: string): { clean: string; errorCode?: AuthErrorCode } {
  const clean = normalizeUsername(raw);
  if (clean.length < 2) return { clean, errorCode: 'username_short' };
  if (clean.length > 14) return { clean, errorCode: 'username_long' };
  return { clean };
}

function mapAuthError(message: string): AuthErrorCode {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials') || m.includes('invalid credentials')) {
    return 'invalid_credentials';
  }
  if (m.includes('already registered') || m.includes('user already exists')) {
    return 'email_taken';
  }
  if (m.includes('password') && (m.includes('short') || m.includes('characters') || m.includes('6'))) {
    return 'password_short';
  }
  if (m.includes('invalid email') || m.includes('unable to validate email')) {
    return 'email_invalid';
  }
  if (m.includes('duplicate') || m.includes('unique')) {
    return 'username_taken';
  }
  return 'unknown';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(supabase));
  const [needsUsername, setNeedsUsername] = useState<boolean>(false);
  const [userBestScores, setUserBestScores] = useState<Partial<Record<GameId, number>>>({});
  const [globalRank, setGlobalRank] = useState<number | null>(null);
  const [globalPoints, setGlobalPoints] = useState<number>(0);
  const [globalBreakdown, setGlobalBreakdown] = useState<GlobalPointsBreakdown | null>(null);
  const [globalNextRival, setGlobalNextRival] = useState<GlobalRivalTarget | null>(null);
  const [globalLeadOverNext, setGlobalLeadOverNext] = useState<GlobalRivalTarget | null>(null);
  const [globalRankSnapshot, setGlobalRankSnapshot] = useState<GlobalRankSnapshot | null>(null);
  const [rankUpNotice, setRankUpNotice] = useState<RankUpNotice | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [authModalTab, setAuthModalTab] = useState<AuthModalTab>('signup');
  const [accountModalOpen, setAccountModalOpen] = useState<boolean>(false);

  const syncedUserRef = useRef<string | null>(null);
  const isSigningUpWithEmailRef = useRef<boolean>(false);
  const prevRankRef = useRef<number | null>(null);
  const prevPointsRef = useRef<number>(0);

  const dismissRankUpNotice = useCallback(() => {
    setRankUpNotice(null);
  }, []);

  const refreshGlobalStanding = useCallback(
    async (force = false, explicitUserId?: string | null, explicitNick?: string | null) => {
      const uid = explicitUserId !== undefined ? explicitUserId : user?.id ?? null;
      const nick = explicitNick !== undefined ? explicitNick : username;
      try {
        if (force) invalidateGlobalRankCache();
        const snap = await fetchGlobalRankSnapshot(ALL_GAME_IDS, uid, force);
        setGlobalRankSnapshot(snap);

        if (!uid) {
          setGlobalRank(null);
          setGlobalPoints(0);
          setGlobalBreakdown(null);
          setGlobalNextRival(null);
          setGlobalLeadOverNext(null);
          prevRankRef.current = null;
          prevPointsRef.current = 0;
          return;
        }

        const mine =
          snap.byUserId.get(uid) ??
          (nick ? snap.byNick.get(nick.trim().toLowerCase()) : undefined) ??
          null;

        if (!mine) {
          setGlobalRank(null);
          setGlobalBreakdown(null);
          setGlobalNextRival(null);
          setGlobalLeadOverNext(null);
          return;
        }

        const nextRank = mine.rank ?? null;
        const nextPts = mine.totalScore;

        if (
          force &&
          nextRank !== null &&
          prevRankRef.current !== null &&
          nextRank < prevRankRef.current
        ) {
          const delta = Math.max(0, nextPts - prevPointsRef.current);
          setRankUpNotice({
            fromRank: prevRankRef.current,
            toRank: nextRank,
            gpDelta: delta,
          });
          arcadeAudio.playNewRecord();
        }

        prevRankRef.current = nextRank;
        prevPointsRef.current = nextPts;
        setGlobalRank(nextRank);
        setGlobalPoints(nextPts);
        setGlobalBreakdown(mine.breakdown ?? null);

        // Find player directly ahead (#rank - 1) OR #2 if we are #1
        const myIdx = snap.entries.findIndex(
          (e) => (e.userId && e.userId === uid) || e.id === mine.id
        );
        if (myIdx > 0) {
          const above = snap.entries[myIdx - 1];
          setGlobalNextRival({
            rank: above.rank ?? myIdx,
            nickname: above.nickname,
            points: above.totalScore,
            gap: Math.max(1, above.totalScore - nextPts + 1),
          });
          setGlobalLeadOverNext(null);
        } else if (myIdx === 0 && snap.entries.length > 1) {
          const runnerUp = snap.entries[1];
          setGlobalNextRival(null);
          setGlobalLeadOverNext({
            rank: runnerUp.rank ?? 2,
            nickname: runnerUp.nickname,
            points: runnerUp.totalScore,
            gap: Math.max(0, nextPts - runnerUp.totalScore),
          });
        } else {
          setGlobalNextRival(null);
          setGlobalLeadOverNext(null);
        }
      } catch {
        // non-fatal
      }
    },
    [user?.id, username]
  );

  // Hydrate global standings on mount, auth changes, and whenever any mode submits a score
  useEffect(() => {
    void refreshGlobalStanding(false);
    const onDirty = () => {
      void refreshGlobalStanding(true);
    };
    window.addEventListener('reflexa-global-rank-dirty', onDirty);
    return () => {
      window.removeEventListener('reflexa-global-rank-dirty', onDirty);
    };
  }, [refreshGlobalStanding]);

  // Auto-dismiss Rank-Up toast after 7s
  useEffect(() => {
    if (!rankUpNotice) return;
    const tid = window.setTimeout(() => setRankUpNotice(null), 7000);
    return () => window.clearTimeout(tid);
  }, [rankUpNotice]);

  const hydrateUser = useCallback(async (nextUser: User | null) => {
    // Prevent onAuthStateChange from racing with an active Email signup flow
    if (nextUser && isSigningUpWithEmailRef.current) {
      return;
    }

    setUser(nextUser);
    if (!supabase || !nextUser) {
      setUsername(null);
      setNeedsUsername(false);
      setUserBestScores({});
      syncedUserRef.current = null;
      return;
    }

    try {
      const { data: profileRow, error } = await supabase
        .from('profiles')
        .select('username')
        .eq('id', nextUser.id)
        .maybeSingle();

      if (!error && profileRow?.username) {
        const clean = normalizeUsername(profileRow.username);
        setUsername(clean);
        setNeedsUsername(false);
        saveProfile({ ...getProfile(), nickname: clean });

        if (syncedUserRef.current !== nextUser.id) {
          syncedUserRef.current = nextUser.id;
          const merged = await syncGuestScoresToAccount(nextUser.id, clean, ALL_GAME_IDS);
          setUserBestScores(merged);
        } else {
          const bests = await fetchUserBestScores(nextUser.id);
          setUserBestScores(bests);
        }
      } else {
        // Fallback: if user_metadata already carries a valid username (e.g. Email signup),
        // persist it immediately instead of prompting for a nickname again.
        const rawMeta =
          typeof nextUser.user_metadata?.username === 'string'
            ? nextUser.user_metadata.username
            : '';
        const metaUsername = normalizeUsername(rawMeta);

        if (metaUsername.length >= 2) {
          const { error: upsertError } = await supabase
            .from('profiles')
            .upsert({ id: nextUser.id, username: metaUsername }, { onConflict: 'id' });

          if (!upsertError) {
            setUsername(metaUsername);
            setNeedsUsername(false);
            saveProfile({ ...getProfile(), nickname: metaUsername });

            if (syncedUserRef.current !== nextUser.id) {
              syncedUserRef.current = nextUser.id;
              const merged = await syncGuestScoresToAccount(
                nextUser.id,
                metaUsername,
                ALL_GAME_IDS
              );
              setUserBestScores(merged);
            } else {
              const bests = await fetchUserBestScores(nextUser.id);
              setUserBestScores(bests);
            }
            return;
          }
        }

        // Only open ChooseUsernameModal when genuinely missing a username
        // in both profiles and user_metadata (e.g. first-time Google OAuth)
        setUsername(null);
        setNeedsUsername(true);
        const bests = await fetchUserBestScores(nextUser.id);
        setUserBestScores(bests);
      }
    } catch {
      const bests = await fetchUserBestScores(nextUser.id);
      setUserBestScores(bests);
    }
  }, []);

  useEffect(() => {
    // Strip leftover OAuth cancellation/error params from URL so returning from Google OAuth stays clean
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      const hashStr = window.location.hash || '';
      const hasOAuthError =
        searchParams.has('error') ||
        searchParams.has('error_code') ||
        hashStr.includes('error=');
      if (hasOAuthError) {
        searchParams.delete('error');
        searchParams.delete('error_code');
        searchParams.delete('error_description');
        const nextSearch = searchParams.toString();
        const nextHash = hashStr.includes('error=') ? '' : hashStr;
        const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${nextHash}`;
        window.history.replaceState(null, '', cleanUrl);
      }
    }

    if (!supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;
    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!mounted) return;
        await hydrateUser(data.session?.user ?? null);
        if (mounted) setLoading(false);
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      void hydrateUser(session?.user ?? null);
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [hydrateUser]);

  const isUsernameAvailable = useCallback(
    async (candidate: string, excludeUserId?: string): Promise<boolean> => {
      if (!supabase) return false;
      const clean = normalizeUsername(candidate);
      if (clean.length < 2) return false;
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('id, username')
          .ilike('username', clean)
          .limit(2);

        if (error) return false;
        const rows = (data ?? []) as Array<{ id: string; username: string }>;
        return !rows.some((r) => r.id !== excludeUserId);
      } catch {
        return false;
      }
    },
    []
  );

  const openAuthModal = useCallback((tab: AuthModalTab = 'signup') => {
    setAuthModalTab(tab);
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const openAccountModal = useCallback(() => {
    setAccountModalOpen(true);
  }, []);

  const closeAccountModal = useCallback(() => {
    setAccountModalOpen(false);
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<AuthActionResult> => {
    if (!supabase) return { ok: false, errorCode: 'supabase_missing' };
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
        },
      });
      if (error) {
        return { ok: false, errorCode: mapAuthError(error.message), errorMessage: error.message };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'unknown',
        errorMessage: err instanceof Error ? err.message : undefined,
      };
    }
  }, []);

  const signUpWithEmail = useCallback(
    async (rawUsername: string, rawEmail: string, password: string): Promise<AuthActionResult> => {
      if (!supabase) return { ok: false, errorCode: 'supabase_missing' };

      const { clean, errorCode } = validateUsername(rawUsername);
      if (errorCode) return { ok: false, errorCode };

      const email = rawEmail.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { ok: false, errorCode: 'email_invalid' };
      }
      if (password.length < 6) {
        return { ok: false, errorCode: 'password_short' };
      }

      const available = await isUsernameAvailable(clean);
      if (!available) {
        return { ok: false, errorCode: 'username_taken' };
      }

      isSigningUpWithEmailRef.current = true;
      try {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { username: clean },
          },
        });

        if (error) {
          return { ok: false, errorCode: mapAuthError(error.message), errorMessage: error.message };
        }

        const newUser = data.user;
        if (!newUser) {
          return { ok: false, errorCode: 'unknown' };
        }

        const { error: profileError } = await supabase
          .from('profiles')
          .upsert({ id: newUser.id, username: clean }, { onConflict: 'id' });

        if (profileError) {
          return {
            ok: false,
            errorCode: mapAuthError(profileError.message),
            errorMessage: profileError.message,
          };
        }

        setUser(newUser);
        setUsername(clean);
        setNeedsUsername(false);
        saveProfile({ ...getProfile(), nickname: clean });
        syncedUserRef.current = newUser.id;
        const merged = await syncGuestScoresToAccount(newUser.id, clean, ALL_GAME_IDS);
        setUserBestScores(merged);
        invalidateGlobalRankCache();
        setAuthModalOpen(false);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          errorCode: 'unknown',
          errorMessage: err instanceof Error ? err.message : undefined,
        };
      } finally {
        isSigningUpWithEmailRef.current = false;
      }
    },
    [isUsernameAvailable]
  );

  const signInWithEmail = useCallback(
    async (rawEmail: string, password: string): Promise<AuthActionResult> => {
      if (!supabase) return { ok: false, errorCode: 'supabase_missing' };
      const email = rawEmail.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { ok: false, errorCode: 'email_invalid' };
      }
      if (!password) {
        return { ok: false, errorCode: 'invalid_credentials' };
      }

      try {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) {
          return { ok: false, errorCode: mapAuthError(error.message), errorMessage: error.message };
        }
        if (data.user) {
          await hydrateUser(data.user);
        }
        setAuthModalOpen(false);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          errorCode: 'unknown',
          errorMessage: err instanceof Error ? err.message : undefined,
        };
      }
    },
    [hydrateUser]
  );

  const sendPasswordReset = useCallback(async (rawEmail: string): Promise<AuthActionResult> => {
    if (!supabase) return { ok: false, errorCode: 'supabase_missing' };
    const email = rawEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, errorCode: 'email_invalid' };
    }
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: window.location.origin,
      });
      if (error) {
        return { ok: false, errorCode: mapAuthError(error.message), errorMessage: error.message };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'unknown',
        errorMessage: err instanceof Error ? err.message : undefined,
      };
    }
  }, []);

  const claimOrRenameUsername = useCallback(
    async (rawUsername: string): Promise<AuthActionResult> => {
      if (!supabase || !user) return { ok: false, errorCode: 'supabase_missing' };

      const { clean, errorCode } = validateUsername(rawUsername);
      if (errorCode) return { ok: false, errorCode };

      const available = await isUsernameAvailable(clean, user.id);
      if (!available) {
        return { ok: false, errorCode: 'username_taken' };
      }

      try {
        const { error } = await supabase
          .from('profiles')
          .upsert({ id: user.id, username: clean }, { onConflict: 'id' });

        if (error) {
          return { ok: false, errorCode: mapAuthError(error.message), errorMessage: error.message };
        }

        // Also update displayed nickname on the user's past score rows (allowed by RLS)
        await supabase.from('scores').update({ nickname: clean }).eq('user_id', user.id);

        setUsername(clean);
        setNeedsUsername(false);
        saveProfile({ ...getProfile(), nickname: clean });

        const merged = await syncGuestScoresToAccount(user.id, clean, ALL_GAME_IDS);
        setUserBestScores(merged);
        syncedUserRef.current = user.id;
        invalidateGlobalRankCache();
        void refreshGlobalStanding(true, user.id, clean);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          errorCode: 'unknown',
          errorMessage: err instanceof Error ? err.message : undefined,
        };
      }
    },
    [isUsernameAvailable, user]
  );

  const signOut = useCallback(async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    clearLegacyDuelHistory();
    invalidateGlobalRankCache();
    setUser(null);
    setUsername(null);
    setNeedsUsername(false);
    setUserBestScores({});
    setGlobalRank(null);
    setGlobalPoints(0);
    setGlobalBreakdown(null);
    setGlobalNextRival(null);
    setGlobalLeadOverNext(null);
    setRankUpNotice(null);
    prevRankRef.current = null;
    prevPointsRef.current = 0;
    syncedUserRef.current = null;
    setAccountModalOpen(false);
  }, []);

  const refreshUserScores = useCallback(async () => {
    if (!user) return;
    const bests = await fetchUserBestScores(user.id);
    setUserBestScores(bests);
  }, [user]);

  const recordSignedInRun = useCallback(
    async (
      gameId: GameId,
      score: number,
      maxCombo: number,
      telemetry?: RunTelemetry
    ): Promise<SubmitScoreOnlineResult> => {
      if (!user || !username) {
        return {
          synced: false,
          source: 'local',
          onlineRank: null,
          onlineTopScore: null,
        };
      }

      const cleanScore = Math.max(0, Math.floor(score));
      const res = await submitScoreOnline(
        gameId,
        user.id,
        username,
        cleanScore,
        maxCombo,
        telemetry
      );

      // Only update cached bests when the online submission actually succeeded
      if (res.synced && cleanScore > 0) {
        setUserBestScores((prev) => {
          const prevBest = prev[gameId] ?? 0;
          if (cleanScore <= prevBest) return prev;
          const updated = { ...prev, [gameId]: cleanScore };
          const masteryEst = computeTotalMasteryGp(updated, ALL_GAME_IDS);
          setGlobalPoints((cur) => Math.max(cur, masteryEst));
          return updated;
        });
        void refreshGlobalStanding(true);
      }

      return res;
    },
    [refreshGlobalStanding, user, username]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      username,
      loading,
      needsUsername,
      userBestScores,
      globalRank,
      globalPoints,
      globalBreakdown,
      globalNextRival,
      globalLeadOverNext,
      globalRankSnapshot,
      rankUpNotice,
      dismissRankUpNotice,
      refreshGlobalStanding,
      authModalOpen,
      authModalTab,
      accountModalOpen,
      openAuthModal,
      closeAuthModal,
      setAuthModalTab,
      openAccountModal,
      closeAccountModal,
      isUsernameAvailable,
      signInWithGoogle,
      signUpWithEmail,
      signInWithEmail,
      sendPasswordReset,
      claimOrRenameUsername,
      signOut,
      refreshUserScores,
      recordSignedInRun,
    }),
    [
      user,
      username,
      loading,
      needsUsername,
      userBestScores,
      globalRank,
      globalPoints,
      globalBreakdown,
      globalNextRival,
      globalLeadOverNext,
      globalRankSnapshot,
      rankUpNotice,
      dismissRankUpNotice,
      refreshGlobalStanding,
      authModalOpen,
      authModalTab,
      accountModalOpen,
      openAuthModal,
      closeAuthModal,
      openAccountModal,
      closeAccountModal,
      isUsernameAvailable,
      signInWithGoogle,
      signUpWithEmail,
      signInWithEmail,
      sendPasswordReset,
      claimOrRenameUsername,
      signOut,
      refreshUserScores,
      recordSignedInRun,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
