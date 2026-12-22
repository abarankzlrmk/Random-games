-- ============================================================================
-- REFLEXA v2.3: Competitive Stats (Global Avg + Percentile), Public Player
-- Profiles (AVG 10 consistency), Monday 00:00 UTC Weekly League & Persistent
-- Weekly Champion Badges (W1, W2, ...).
-- Run once in Supabase Dashboard -> SQL Editor.
-- All statements are idempotent and safe on existing production data.
-- ============================================================================

-- 1. Persistent Weekly Champions table (never wiped on weekly reset)
CREATE TABLE IF NOT EXISTS public.weekly_champions (
  week_label text PRIMARY KEY,           -- e.g. 'W1', 'W2', ...
  week_start timestamptz NOT NULL UNIQUE, -- Monday 00:00 UTC
  week_end timestamptz NOT NULL,          -- Next Monday 00:00 UTC
  user_id uuid,
  nickname text NOT NULL,
  total_score bigint NOT NULL,
  games_played integer NOT NULL DEFAULT 1,
  awarded_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.weekly_champions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'weekly_champions' AND policyname = 'weekly_champions_read_all'
  ) THEN
    CREATE POLICY weekly_champions_read_all ON public.weekly_champions
      FOR SELECT USING (true);
  END IF;
END $$;

-- 2. Snapshot any completed Monday-00:00-UTC weeks into weekly_champions
CREATE OR REPLACE FUNCTION public.award_completed_weekly_champions()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_first_week timestamptz;
  v_current_week timestamptz := date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  v_wk timestamptz;
  v_wk_num integer := 0;
  v_label text;
  v_awarded integer := 0;
  v_winner record;
BEGIN
  SELECT (date_trunc('week', MIN(created_at) AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
    INTO v_first_week
  FROM public.scores
  WHERE score > 0;

  IF v_first_week IS NULL OR v_first_week >= v_current_week THEN
    RETURN 0;
  END IF;

  v_wk := v_first_week;
  WHILE v_wk < v_current_week LOOP
    v_wk_num := v_wk_num + 1;
    v_label := 'W' || v_wk_num;

    IF NOT EXISTS (SELECT 1 FROM public.weekly_champions WHERE week_start = v_wk) THEN
      WITH per_game AS (
        SELECT
          COALESCE(user_id::text, 'nick:' || lower(trim(nickname))) AS pkey,
          MAX(user_id::text)::uuid AS uid,
          (ARRAY_AGG(nickname ORDER BY created_at DESC))[1] AS nick,
          game_id,
          MAX(score) AS best_score
        FROM public.scores
        WHERE score > 0
          AND created_at >= v_wk
          AND created_at < (v_wk + interval '7 days')
        GROUP BY 1, game_id
      ),
      totals AS (
        SELECT
          MAX(uid::text)::uuid AS user_id,
          (ARRAY_AGG(nick ORDER BY best_score DESC))[1] AS nickname,
          SUM(best_score)::bigint AS total_score,
          COUNT(*)::integer AS games_played
        FROM per_game
        GROUP BY pkey
        ORDER BY total_score DESC, games_played DESC
        LIMIT 1
      )
      SELECT * INTO v_winner FROM totals;

      IF FOUND THEN
        INSERT INTO public.weekly_champions (
          week_label, week_start, week_end, user_id, nickname, total_score, games_played
        ) VALUES (
          v_label, v_wk, v_wk + interval '7 days',
          v_winner.user_id, v_winner.nickname, v_winner.total_score, v_winner.games_played
        )
        ON CONFLICT DO NOTHING;
        v_awarded := v_awarded + 1;
      END IF;
    END IF;

    v_wk := v_wk + interval '7 days';
  END LOOP;

  RETURN v_awarded;
END;
$$;

-- 3. Public getter for all awarded weekly champions (auto-snapshots completed weeks)
CREATE OR REPLACE FUNCTION public.get_weekly_champions()
RETURNS TABLE (
  week_label text,
  week_start timestamptz,
  week_end timestamptz,
  user_id uuid,
  nickname text,
  total_score bigint,
  games_played integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.award_completed_weekly_champions();
  RETURN QUERY
  SELECT
    wc.week_label,
    wc.week_start,
    wc.week_end,
    wc.user_id,
    wc.nickname,
    wc.total_score,
    wc.games_played
  FROM public.weekly_champions wc
  ORDER BY wc.week_start DESC;
END;
$$;

-- 4. Update Weekly filtering on existing v2 Leaderboard RPCs to STRICT Monday 00:00 UTC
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
        OR (p_period = 'weekly' AND s.created_at >= (date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'))
        OR (p_period = 'daily' AND s.created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'))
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

-- 5. Game Run Comparative Stats RPC (Global Average + Percentile vs all players' PBs)
CREATE OR REPLACE FUNCTION public.get_game_run_stats(
  p_game_id text,
  p_score integer
)
RETURNS TABLE (
  avg_score integer,
  total_players integer,
  total_runs integer,
  percentile integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH player_bests AS (
    SELECT
      COALESCE(user_id::text, 'nick:' || lower(trim(nickname))) AS pkey,
      MAX(score) AS best_score
    FROM public.scores
    WHERE game_id = p_game_id AND score > 0
    GROUP BY 1
  ),
  run_counts AS (
    SELECT COUNT(*)::integer AS runs
    FROM public.scores
    WHERE game_id = p_game_id AND score > 0
  )
  SELECT
    COALESCE(ROUND(AVG(pb.best_score))::integer, 0) AS avg_score,
    COUNT(pb.best_score)::integer AS total_players,
    COALESCE((SELECT runs FROM run_counts), 0) AS total_runs,
    CASE
      WHEN COUNT(pb.best_score) = 0 THEN 50
      ELSE GREATEST(
        0,
        LEAST(
          99,
          ROUND(
            (COUNT(*) FILTER (WHERE pb.best_score < GREATEST(0, COALESCE(p_score, 0)))::numeric
              / COUNT(pb.best_score)::numeric) * 100
          )::integer
        )
      )
    END AS percentile
  FROM player_bests pb;
$$;

-- 6. Public Player Profile RPC (PB + Rolling AVG 10 per game + Total Rating + Weekly Badges)
CREATE OR REPLACE FUNCTION public.get_public_player_profile(
  p_user_id uuid DEFAULT NULL,
  p_nickname text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_nick text := lower(trim(coalesce(p_nickname, '')));
  v_resolved_nick text;
  v_games jsonb;
  v_total bigint := 0;
  v_badges jsonb;
BEGIN
  PERFORM public.award_completed_weekly_champions();

  SELECT COALESCE(
    (SELECT username FROM public.profiles WHERE id = p_user_id LIMIT 1),
    (SELECT nickname FROM public.scores
      WHERE (p_user_id IS NOT NULL AND user_id = p_user_id)
         OR (p_user_id IS NULL AND lower(trim(nickname)) = v_clean_nick)
      ORDER BY created_at DESC LIMIT 1),
    p_nickname
  ) INTO v_resolved_nick;

  WITH matching AS (
    SELECT
      game_id,
      score,
      created_at,
      ROW_NUMBER() OVER (PARTITION BY game_id ORDER BY created_at DESC) AS rn
    FROM public.scores
    WHERE score > 0
      AND (
        (p_user_id IS NOT NULL AND user_id = p_user_id)
        OR (p_user_id IS NULL AND v_clean_nick <> '' AND lower(trim(nickname)) = v_clean_nick)
      )
  ),
  per_game AS (
    SELECT
      game_id,
      MAX(score)::integer AS best_score,
      ROUND(AVG(score) FILTER (WHERE rn <= 10))::integer AS avg_10,
      COUNT(*)::integer AS runs_count
    FROM matching
    GROUP BY game_id
  )
  SELECT
    COALESCE(SUM(best_score), 0)::bigint,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'gameId', game_id,
          'bestScore', best_score,
          'avg10', COALESCE(avg_10, 0),
          'runsCount', runs_count
        )
        ORDER BY best_score DESC
      ),
      '[]'::jsonb
    )
    INTO v_total, v_games
  FROM per_game;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'weekLabel', wc.week_label,
        'weekStart', wc.week_start,
        'weekEnd', wc.week_end,
        'totalScore', wc.total_score
      )
      ORDER BY wc.week_start DESC
    ),
    '[]'::jsonb
  )
  INTO v_badges
  FROM public.weekly_champions wc
  WHERE (p_user_id IS NOT NULL AND wc.user_id = p_user_id)
     OR (p_user_id IS NULL AND v_clean_nick <> '' AND lower(trim(wc.nickname)) = v_clean_nick);

  RETURN jsonb_build_object(
    'userId', p_user_id,
    'nickname', COALESCE(v_resolved_nick, 'Player'),
    'totalRating', v_total,
    'games', v_games,
    'weeklyBadges', v_badges
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.award_completed_weekly_champions() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_weekly_champions() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_game_run_stats(text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_player_profile(uuid, text) TO anon, authenticated;
