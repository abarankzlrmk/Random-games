-- ============================================================================
-- REFLEXA v2 Database Upgrade Migration
-- Run this script once in your Supabase SQL Editor.
-- All statements are idempotent and safe on existing production data.
-- ============================================================================

-- 1. Enforce strict username length (2..14) on all future writes without
--    failing on any legacy rows that exceeded 14 chars.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_username_len_chk'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_username_len_chk
      CHECK (char_length(trim(username)) BETWEEN 2 AND 14) NOT VALID;
  END IF;
END $$;

-- 2. Add optional telemetry & daily-mode metadata columns to scores
ALTER TABLE public.scores
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS daily_date text,
  ADD COLUMN IF NOT EXISTS duration_ms integer,
  ADD COLUMN IF NOT EXISTS actions_count integer;

CREATE INDEX IF NOT EXISTS idx_scores_game_score
  ON public.scores (game_id, score DESC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_scores_game_created
  ON public.scores (game_id, created_at DESC, score DESC);

CREATE INDEX IF NOT EXISTS idx_scores_user_game
  ON public.scores (user_id, game_id, score DESC);

CREATE INDEX IF NOT EXISTS idx_scores_daily_date
  ON public.scores (daily_date, game_id, score DESC)
  WHERE daily_date IS NOT NULL;

-- 3. Server-side verified score submission RPC (basic anti-cheat & sanity guards)
CREATE OR REPLACE FUNCTION public.submit_verified_score(
  p_game_id text,
  p_nickname text,
  p_score integer,
  p_max_combo integer DEFAULT 0,
  p_duration_ms integer DEFAULT NULL,
  p_actions_count integer DEFAULT NULL,
  p_mode text DEFAULT 'normal',
  p_daily_date text DEFAULT NULL
)
RETURNS TABLE (
  accepted boolean,
  reason text,
  online_rank integer,
  online_top_score integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_nick text := left(trim(regexp_replace(coalesce(p_nickname, ''), '\s+', ' ', 'g')), 14);
  v_max_score integer := 250000;
  v_rank integer;
  v_top integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN QUERY SELECT false, 'auth_required', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  IF p_game_id NOT IN (
    'bottle-streak','razor-gap','perfect-stack','pulse-lock','blade-orbit',
    'overcharge-gauge','signal-snap','color-clash','twin-lane','echo-grid'
  ) THEN
    RETURN QUERY SELECT false, 'invalid_game', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  IF char_length(v_clean_nick) < 2 THEN
    RETURN QUERY SELECT false, 'invalid_nickname', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  IF p_score IS NULL OR p_score <= 0 OR p_score > v_max_score THEN
    RETURN QUERY SELECT false, 'invalid_score', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  -- Sanity rate check: reject impossible points-per-second bursts when telemetry is present
  IF p_duration_ms IS NOT NULL AND p_duration_ms > 0 THEN
    IF p_score > 1500 AND p_duration_ms < 2500 THEN
      RETURN QUERY SELECT false, 'implausible_duration', NULL::integer, NULL::integer;
      RETURN;
    END IF;
    IF (p_score::numeric / GREATEST(p_duration_ms::numeric / 1000.0, 1.0)) > 2200 THEN
      RETURN QUERY SELECT false, 'implausible_rate', NULL::integer, NULL::integer;
      RETURN;
    END IF;
  END IF;

  INSERT INTO public.scores (
    game_id, user_id, nickname, score, max_combo, mode, daily_date, duration_ms, actions_count
  ) VALUES (
    p_game_id,
    v_uid,
    v_clean_nick,
    p_score,
    GREATEST(0, LEAST(500, COALESCE(p_max_combo, 0))),
    CASE WHEN p_mode IN ('normal', 'daily') THEN p_mode ELSE 'normal' END,
    CASE WHEN p_mode = 'daily' THEN p_daily_date ELSE NULL END,
    p_duration_ms,
    p_actions_count
  );

  WITH ranked AS (
    SELECT
      COALESCE(user_id::text, lower(trim(nickname))) AS player_key,
      MAX(score) AS best_score,
      MIN(created_at) AS first_at
    FROM public.scores
    WHERE game_id = p_game_id
    GROUP BY 1
  ),
  ordered AS (
    SELECT
      player_key,
      best_score,
      ROW_NUMBER() OVER (ORDER BY best_score DESC, first_at ASC) AS rk
    FROM ranked
  )
  SELECT
    (SELECT rk::integer FROM ordered WHERE player_key = v_uid::text LIMIT 1),
    (SELECT best_score::integer FROM ordered ORDER BY best_score DESC LIMIT 1)
  INTO v_rank, v_top;

  RETURN QUERY SELECT true, 'ok', v_rank, COALESCE(v_top, p_score);
END;
$$;

-- 4. Scalable Per-Game Leaderboard RPC (supports 'all' | 'weekly' | 'daily')
CREATE OR REPLACE FUNCTION public.get_game_leaderboard_v2(
  p_game_id text,
  p_period text DEFAULT 'all',
  p_limit integer DEFAULT 15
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
  WITH filtered AS (
    SELECT s.*
    FROM public.scores s
    WHERE s.game_id = p_game_id
      AND (
        p_period = 'all'
        OR (p_period = 'weekly' AND s.created_at >= now() - interval '7 days')
        OR (p_period = 'daily' AND s.created_at >= date_trunc('day', now() AT TIME ZONE 'UTC'))
      )
  ),
  dedup AS (
    SELECT DISTINCT ON (COALESCE(user_id::text, lower(trim(nickname))))
      id::text AS id,
      user_id,
      nickname,
      score,
      COALESCE(max_combo, 0) AS max_combo,
      created_at
    FROM filtered
    ORDER BY COALESCE(user_id::text, lower(trim(nickname))), score DESC, created_at ASC
  )
  SELECT id, user_id, nickname, score, max_combo, created_at
  FROM dedup
  ORDER BY score DESC, created_at ASC
  LIMIT GREATEST(1, LEAST(100, p_limit));
$$;

-- 5. Scalable Global Overall Leaderboard RPC (aggregates in Postgres instead of pulling 10,000 rows!)
CREATE OR REPLACE FUNCTION public.get_global_leaderboard_v2(
  p_period text DEFAULT 'all',
  p_limit integer DEFAULT 20,
  p_user_id uuid DEFAULT NULL
)
RETURNS TABLE (
  rank_num integer,
  user_id uuid,
  nickname text,
  total_score bigint,
  games_played integer,
  latest_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH filtered AS (
    SELECT s.*
    FROM public.scores s
    WHERE s.score > 0
      AND (
        p_period = 'all'
        OR (p_period = 'weekly' AND s.created_at >= now() - interval '7 days')
        OR (p_period = 'daily' AND s.created_at >= date_trunc('day', now() AT TIME ZONE 'UTC'))
      )
  ),
  per_game_best AS (
    SELECT
      COALESCE(user_id::text, 'nick:' || lower(trim(nickname))) AS player_key,
      MAX(user_id::text)::uuid AS uid,
      (ARRAY_AGG(nickname ORDER BY created_at DESC))[1] AS nick,
      game_id,
      MAX(score) AS best_score,
      MAX(created_at) AS latest_at
    FROM filtered
    GROUP BY 1, game_id
  ),
  totals AS (
    SELECT
      player_key,
      MAX(uid::text)::uuid AS user_id,
      (ARRAY_AGG(nick ORDER BY latest_at DESC))[1] AS nickname,
      SUM(best_score)::bigint AS total_score,
      COUNT(*)::integer AS games_played,
      MAX(latest_at) AS latest_at
    FROM per_game_best
    GROUP BY player_key
  ),
  ranked AS (
    SELECT
      ROW_NUMBER() OVER (ORDER BY total_score DESC, games_played DESC, latest_at ASC)::integer AS rank_num,
      user_id,
      nickname,
      total_score,
      games_played,
      latest_at
    FROM totals
  )
  SELECT rank_num, user_id, nickname, total_score, games_played, latest_at
  FROM ranked
  WHERE rank_num <= GREATEST(1, LEAST(100, p_limit))
     OR (p_user_id IS NOT NULL AND user_id = p_user_id)
  ORDER BY rank_num ASC;
$$;

-- 6. Single-Query Top #1 Score Per Game RPC (replaces 10 parallel queries on Hub mount)
CREATE OR REPLACE FUNCTION public.get_all_top_scores_v2()
RETURNS TABLE (
  id text,
  game_id text,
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
  SELECT DISTINCT ON (s.game_id)
    s.id::text AS id,
    s.game_id,
    s.user_id,
    s.nickname,
    s.score,
    COALESCE(s.max_combo, 0) AS max_combo,
    s.created_at
  FROM public.scores s
  ORDER BY s.game_id, s.score DESC, s.created_at ASC;
$$;

GRANT EXECUTE ON FUNCTION public.submit_verified_score(text, text, integer, integer, integer, integer, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_game_leaderboard_v2(text, text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_global_leaderboard_v2(text, integer, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_all_top_scores_v2() TO anon, authenticated;
