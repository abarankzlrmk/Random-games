-- ============================================================================
-- REFLEXA v2.1: Dedicated Daily Challenge Board, Daily Gauntlet Board &
-- Party / 1v1 Duel History Tables & RPCs.
-- Run this once in Supabase Dashboard -> SQL Editor.
-- All statements are idempotent and safe on existing data.
-- ============================================================================

-- 1. Dedicated Daily Challenge Leaderboard RPC (ONLY mode='daily' & daily_date=p_daily_date)
--    Completely isolated from the normal all-time leaderboard!
CREATE OR REPLACE FUNCTION public.get_daily_challenge_leaderboard(
  p_game_id text,
  p_daily_date text,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  id text,
  user_id uuid,
  nickname text,
  score integer,
  max_combo integer,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH dedup AS (
    SELECT DISTINCT ON (COALESCE(user_id::text, lower(trim(nickname))))
      id::text AS id,
      user_id,
      nickname,
      score,
      COALESCE(max_combo, 0) AS max_combo,
      created_at
    FROM public.scores
    WHERE game_id = p_game_id
      AND mode = 'daily'
      AND daily_date = p_daily_date
      AND score > 0
    ORDER BY COALESCE(user_id::text, lower(trim(nickname))), score DESC, created_at ASC
  )
  SELECT id, user_id, nickname, score, max_combo, created_at
  FROM dedup
  ORDER BY score DESC, created_at ASC
  LIMIT GREATEST(1, LEAST(100, p_limit));
$$;

-- 2. Daily Reflex Gauntlet (4-game marathon) runs table + RLS
CREATE TABLE IF NOT EXISTS public.gauntlet_runs (
  id bigserial PRIMARY KEY,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  nickname text NOT NULL CHECK (char_length(trim(nickname)) BETWEEN 2 AND 14),
  daily_date text NOT NULL,
  total_score integer NOT NULL CHECK (total_score > 0 AND total_score <= 1000000),
  stages_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_gauntlet_daily_score
  ON public.gauntlet_runs (daily_date, total_score DESC, created_at ASC);

ALTER TABLE public.gauntlet_runs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'gauntlet_runs' AND policyname = 'gauntlet_runs_read_all'
  ) THEN
    CREATE POLICY gauntlet_runs_read_all ON public.gauntlet_runs
      FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'gauntlet_runs' AND policyname = 'gauntlet_runs_insert_own'
  ) THEN
    CREATE POLICY gauntlet_runs_insert_own ON public.gauntlet_runs
      FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.submit_gauntlet_score(
  p_daily_date text,
  p_nickname text,
  p_total_score integer,
  p_stages_json jsonb DEFAULT '[]'::jsonb
)
RETURNS TABLE (
  accepted boolean,
  reason text,
  online_rank integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_nick text := left(trim(regexp_replace(coalesce(p_nickname, ''), '\s+', ' ', 'g')), 14);
  v_rank integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN QUERY SELECT false, 'auth_required', NULL::integer;
    RETURN;
  END IF;
  IF char_length(v_clean_nick) < 2 THEN
    RETURN QUERY SELECT false, 'invalid_nickname', NULL::integer;
    RETURN;
  END IF;
  IF p_total_score IS NULL OR p_total_score <= 0 OR p_total_score > 1000000 THEN
    RETURN QUERY SELECT false, 'invalid_score', NULL::integer;
    RETURN;
  END IF;

  INSERT INTO public.gauntlet_runs (user_id, nickname, daily_date, total_score, stages_json)
  VALUES (v_uid, v_clean_nick, p_daily_date, p_total_score, COALESCE(p_stages_json, '[]'::jsonb));

  WITH ranked AS (
    SELECT
      COALESCE(user_id::text, lower(trim(nickname))) AS pkey,
      MAX(total_score) AS best_score,
      MIN(created_at) AS first_at
    FROM public.gauntlet_runs
    WHERE daily_date = p_daily_date
    GROUP BY 1
  ),
  ordered AS (
    SELECT pkey, ROW_NUMBER() OVER (ORDER BY best_score DESC, first_at ASC)::integer AS rk
    FROM ranked
  )
  SELECT rk INTO v_rank FROM ordered WHERE pkey = v_uid::text LIMIT 1;

  RETURN QUERY SELECT true, 'ok', v_rank;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_daily_gauntlet_leaderboard(
  p_daily_date text,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  id text,
  user_id uuid,
  nickname text,
  total_score integer,
  stages_json jsonb,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH dedup AS (
    SELECT DISTINCT ON (COALESCE(user_id::text, lower(trim(nickname))))
      id::text AS id,
      user_id,
      nickname,
      total_score,
      stages_json,
      created_at
    FROM public.gauntlet_runs
    WHERE daily_date = p_daily_date
      AND total_score > 0
    ORDER BY COALESCE(user_id::text, lower(trim(nickname))), total_score DESC, created_at ASC
  )
  SELECT id, user_id, nickname, total_score, stages_json, created_at
  FROM dedup
  ORDER BY total_score DESC, created_at ASC
  LIMIT GREATEST(1, LEAST(100, p_limit));
$$;

-- 3. Party / 1v1 Duel History table (per-user synced history with full round stats)
CREATE TABLE IF NOT EXISTS public.party_matches (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  room_code text NOT NULL,
  mode text NOT NULL DEFAULT '1v1' CHECK (mode IN ('1v1', 'party')),
  outcome text NOT NULL CHECK (outcome IN ('win', 'loss', 'draw')),
  self_score integer NOT NULL DEFAULT 0,
  games_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  players_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  played_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_party_matches_user
  ON public.party_matches (user_id, played_at DESC);

ALTER TABLE public.party_matches ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'party_matches' AND policyname = 'party_matches_read_own'
  ) THEN
    CREATE POLICY party_matches_read_own ON public.party_matches
      FOR SELECT TO authenticated USING (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'party_matches' AND policyname = 'party_matches_insert_own'
  ) THEN
    CREATE POLICY party_matches_insert_own ON public.party_matches
      FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

GRANT EXECUTE ON FUNCTION public.get_daily_challenge_leaderboard(text, text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_gauntlet_score(text, text, integer, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_daily_gauntlet_leaderboard(text, integer) TO anon, authenticated;
