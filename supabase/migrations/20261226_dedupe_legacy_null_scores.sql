-- ============================================================================
-- REFLEXA: Prevent & clean up duplicate legacy anonymous (user_id IS NULL)
-- leaderboard entries that share a nickname with a registered profile (e.g. 'squ').
-- Run once in Supabase Dashboard -> SQL Editor. Safe & idempotent.
-- ============================================================================

-- 1. Enforce case-insensitive unique usernames on profiles (only if no duplicates exist)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'idx_profiles_username_lower_unique'
  ) THEN
    IF NOT EXISTS (
      SELECT lower(trim(username))
      FROM public.profiles
      GROUP BY 1
      HAVING COUNT(*) > 1
    ) THEN
      CREATE UNIQUE INDEX idx_profiles_username_lower_unique
        ON public.profiles (lower(trim(username)));
    END IF;
  END IF;
END $$;

-- 2. Exclude legacy anonymous (user_id IS NULL) rows whose nickname belongs to a real profile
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
      AND s.score > 0
      AND (
        s.user_id IS NOT NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE lower(trim(p.username)) = lower(trim(s.nickname))
        )
      )
      AND (
        p_period = 'all'
        OR (p_period = 'weekly' AND s.created_at >= (date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'))
        OR (p_period = 'daily' AND s.created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'))
      )
  ),
  dedup AS (
    SELECT DISTINCT ON (COALESCE(user_id::text, 'nick:' || lower(trim(nickname))))
      id::text AS id,
      user_id,
      nickname,
      score,
      COALESCE(max_combo, 0) AS max_combo,
      created_at
    FROM filtered
    ORDER BY COALESCE(user_id::text, 'nick:' || lower(trim(nickname))), score DESC, created_at ASC
  )
  SELECT id, user_id, nickname, score, max_combo, created_at
  FROM dedup
  ORDER BY score DESC, created_at ASC
  LIMIT GREATEST(1, LEAST(100, p_limit));
$$;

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
        s.user_id IS NOT NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE lower(trim(p.username)) = lower(trim(s.nickname))
        )
      )
      AND (
        p_period = 'all'
        OR (p_period = 'weekly' AND s.created_at >= (date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'))
        OR (p_period = 'daily' AND s.created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'))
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

GRANT EXECUTE ON FUNCTION public.get_game_leaderboard_v2(text, text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_global_leaderboard_v2(text, integer, uuid) TO anon, authenticated;

-- Optional one-time cleanup (uncomment ONE of these in Supabase SQL Editor if desired):
-- A) Delete all 32 legacy anonymous/pre-auth rows (squ, asd, TestPro, Deniz, aaaaaaaaaaaaaaaaaa):
-- DELETE FROM public.scores WHERE user_id IS NULL;
--
-- B) Or attach the 12 old 'squ' rows (24,220 pts) into the registered 'squ' account:
-- UPDATE public.scores SET user_id = '5888d777-1056-41e5-9941-1e61cb190b8b' WHERE user_id IS NULL AND lower(trim(nickname)) = 'squ';
