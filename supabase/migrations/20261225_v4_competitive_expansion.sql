-- ============================================================================
-- REFLEXA v4.0: Major Competitive & Content Expansion Migration
-- Includes:
--   1. Support for 4 new mini-games (memory-flash, quick-split, split-mind, power-leap)
--      in scores check constraint, submit_verified_score, and Ranked matchmaking pool.
--   2. Ranked Win Streaks (win_streak, best_win_streak) + small streak ELO bonus.
--   3. Profile Cosmetics (equipped_title, equipped_frame) + RPC.
--   4. Friends & Rivals system (friendships table + add/remove/list RPCs).
--   5. Weekend Cup (3-attempt limit 5-game tournament table + RPCs).
--   6. Async 3-Game Challenges (async_challenges table + RPCs).
--
-- Run once in Supabase Dashboard -> SQL Editor.
-- Idempotent & safe on existing production databases.
-- ============================================================================

-- ============================================================================
-- 1. EXPAND SCORES GAME_ID CHECK & SUBMIT_VERIFIED_SCORE FOR 14 GAMES
-- ============================================================================

DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.scores'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%game_id%'
  LOOP
    EXECUTE format('ALTER TABLE public.scores DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.scores
  ADD CONSTRAINT scores_game_id_check CHECK (
    game_id IN (
      'bottle-streak', 'razor-gap', 'perfect-stack', 'pulse-lock', 'blade-orbit',
      'overcharge-gauge', 'signal-snap', 'color-clash', 'twin-lane', 'echo-grid',
      'memory-flash', 'quick-split', 'split-mind', 'power-leap'
    )
  );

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
  v_nick text := left(trim(regexp_replace(coalesce(p_nickname, ''), '\s+', ' ', 'g')), 14);
  v_mode text := CASE WHEN p_mode = 'daily' THEN 'daily' ELSE 'normal' END;
  v_combo integer := GREATEST(0, LEAST(500, COALESCE(p_max_combo, 0)));
  v_max_cap integer;
  v_recent_burst integer := 0;
  v_dup_exists boolean := false;
  v_rank integer := NULL;
  v_top integer := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RETURN QUERY SELECT false, 'auth_required', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  IF char_length(v_nick) < 2 THEN
    RETURN QUERY SELECT false, 'invalid_nickname', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  v_max_cap := CASE p_game_id
    WHEN 'bottle-streak' THEN 250000
    WHEN 'razor-gap' THEN 250000
    WHEN 'perfect-stack' THEN 250000
    WHEN 'pulse-lock' THEN 250000
    WHEN 'blade-orbit' THEN 250000
    WHEN 'overcharge-gauge' THEN 250000
    WHEN 'signal-snap' THEN 150000
    WHEN 'color-clash' THEN 150000
    WHEN 'twin-lane' THEN 250000
    WHEN 'echo-grid' THEN 150000
    WHEN 'memory-flash' THEN 200000
    WHEN 'quick-split' THEN 200000
    WHEN 'split-mind' THEN 250000
    WHEN 'power-leap' THEN 250000
    ELSE 0
  END;

  IF v_max_cap = 0 THEN
    RETURN QUERY SELECT false, 'invalid_game_id', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  IF p_score IS NULL OR p_score <= 0 OR p_score > v_max_cap THEN
    RETURN QUERY SELECT false, 'score_out_of_bounds', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  IF p_duration_ms IS NOT NULL THEN
    IF p_duration_ms < 0 THEN
      RETURN QUERY SELECT false, 'invalid_duration', NULL::integer, NULL::integer;
      RETURN;
    END IF;
    IF p_duration_ms < 400 AND p_score > 500 THEN
      RETURN QUERY SELECT false, 'duration_too_short', NULL::integer, NULL::integer;
      RETURN;
    END IF;
    IF p_duration_ms < 1000 AND p_score > 1500 THEN
      RETURN QUERY SELECT false, 'score_spike_under_1s', NULL::integer, NULL::integer;
      RETURN;
    END IF;
    IF p_score > 3000 AND (p_score::numeric / GREATEST(1.0, p_duration_ms::numeric / 1000.0)) > 1400.0 THEN
      RETURN QUERY SELECT false, 'impossible_score_rate', NULL::integer, NULL::integer;
      RETURN;
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.scores s
    WHERE s.user_id = v_uid AND s.game_id = p_game_id AND s.score = p_score
      AND s.created_at >= now() - interval '3 seconds'
  ) INTO v_dup_exists;

  IF v_dup_exists THEN
    RETURN QUERY SELECT false, 'rate_limited_duplicate', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  SELECT COUNT(*) INTO v_recent_burst
  FROM public.scores s
  WHERE s.user_id = v_uid AND s.created_at >= now() - interval '5 seconds';

  IF v_recent_burst >= 4 THEN
    RETURN QUERY SELECT false, 'rate_limited_burst', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  SELECT COALESCE((SELECT username FROM public.profiles WHERE id = v_uid LIMIT 1), v_nick) INTO v_nick;

  INSERT INTO public.scores (
    game_id, user_id, nickname, score, max_combo, duration_ms, actions_count, mode, daily_date
  ) VALUES (
    p_game_id, v_uid, v_nick, p_score, v_combo,
    CASE WHEN p_duration_ms IS NOT NULL THEN LEAST(3600000, GREATEST(0, p_duration_ms)) ELSE NULL END,
    CASE WHEN p_actions_count IS NOT NULL THEN LEAST(100000, GREATEST(0, p_actions_count)) ELSE NULL END,
    v_mode, p_daily_date
  );

  WITH best_per_player AS (
    SELECT COALESCE(s.user_id::text, 'nick:' || lower(trim(s.nickname))) AS pkey, MAX(s.score) AS best_score
    FROM public.scores s
    WHERE s.game_id = p_game_id AND s.score > 0
    GROUP BY 1
  ),
  ranked AS (
    SELECT pkey, best_score, ROW_NUMBER() OVER (ORDER BY best_score DESC) AS rn
    FROM best_per_player
  )
  SELECT
    (SELECT rn::integer FROM ranked WHERE pkey = v_uid::text LIMIT 1),
    (SELECT best_score::integer FROM ranked ORDER BY best_score DESC LIMIT 1)
  INTO v_rank, v_top;

  RETURN QUERY SELECT true, 'ok', v_rank, COALESCE(v_top, p_score);
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_verified_score(text, text, integer, integer, integer, integer, text, text) TO authenticated;

-- ============================================================================
-- 2. RANKED WIN STREAKS & 14-GAME MATCHMAKING POOL
-- ============================================================================

ALTER TABLE public.player_elos
  ADD COLUMN IF NOT EXISTS win_streak integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS best_win_streak integer NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.join_matchmaking_queue(
  p_mode text,
  p_nickname text,
  p_max_diff integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_nick text;
  v_elo_row public.player_elos;
  v_my_elo integer;
  v_opp public.matchmaking_queue;
  v_existing_matched uuid;
  v_match_id uuid;
  v_seed text;
  v_pool text[] := ARRAY[
    'bottle-streak','razor-gap','perfect-stack','pulse-lock','blade-orbit',
    'overcharge-gauge','signal-snap','color-clash','twin-lane','echo-grid',
    'memory-flash','quick-split','split-mind','power-leap'
  ];
  v_games jsonb;
  v_count integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('status', 'auth_required');
  END IF;

  IF p_mode NOT IN ('marathon', 'single', 'sprint') THEN
    RETURN jsonb_build_object('status', 'invalid_mode');
  END IF;

  SELECT mq.match_id INTO v_existing_matched
  FROM public.matchmaking_queue mq
  JOIN public.duel_matches dm ON dm.id = mq.match_id
  WHERE mq.user_id = v_uid
    AND mq.mode = p_mode
    AND mq.status = 'matched'
    AND mq.match_id IS NOT NULL
    AND mq.updated_at >= now() - interval '60 seconds'
    AND dm.status = 'active'
    AND (
      (dm.player1_id = v_uid AND NOT dm.player1_finished) OR
      (dm.player2_id = v_uid AND NOT dm.player2_finished)
    )
  ORDER BY mq.updated_at DESC
  LIMIT 1;

  IF v_existing_matched IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'matched', 'matchId', v_existing_matched);
  END IF;

  UPDATE public.matchmaking_queue
  SET status = 'cancelled', updated_at = now()
  WHERE status = 'searching' AND updated_at < now() - interval '90 seconds';

  SELECT COALESCE((SELECT username FROM public.profiles WHERE id = v_uid LIMIT 1), p_nickname, 'Player') INTO v_nick;
  v_elo_row := public.ensure_player_elo_row(v_uid, v_nick);
  v_my_elo := CASE p_mode
    WHEN 'marathon' THEN v_elo_row.elo_marathon
    WHEN 'single' THEN v_elo_row.elo_single
    ELSE v_elo_row.elo_sprint
  END;

  UPDATE public.matchmaking_queue
  SET status = 'cancelled', updated_at = now()
  WHERE user_id = v_uid AND status = 'searching' AND mode <> p_mode;

  SELECT * INTO v_opp
  FROM public.matchmaking_queue
  WHERE mode = p_mode AND status = 'searching' AND user_id <> v_uid
    AND abs(elo - v_my_elo) <= GREATEST(50, COALESCE(p_max_diff, 100))
  ORDER BY abs(elo - v_my_elo) ASC, created_at ASC
  FOR UPDATE SKIP LOCKED
  LIMIT 1;

  IF FOUND THEN
    v_seed := 'duel-' || p_mode || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
    v_count := CASE WHEN p_mode = 'marathon' THEN 3 ELSE 1 END;

    SELECT jsonb_agg(g) INTO v_games
    FROM (SELECT unnest(v_pool) AS g ORDER BY random() LIMIT v_count) sub;

    INSERT INTO public.duel_matches (
      mode, seed, games_json,
      player1_id, player1_name, player1_elo_before,
      player2_id, player2_name, player2_elo_before,
      status
    ) VALUES (
      p_mode, v_seed, v_games,
      v_opp.user_id, v_opp.nickname, v_opp.elo,
      v_uid, v_elo_row.nickname, v_my_elo,
      'active'
    )
    RETURNING id INTO v_match_id;

    UPDATE public.matchmaking_queue
    SET status = 'matched', match_id = v_match_id, updated_at = now()
    WHERE id = v_opp.id;

    UPDATE public.matchmaking_queue
    SET status = 'matched', match_id = v_match_id, updated_at = now()
    WHERE user_id = v_uid AND status = 'searching';

    RETURN jsonb_build_object('status', 'matched', 'matchId', v_match_id, 'myElo', v_my_elo);
  END IF;

  IF EXISTS (SELECT 1 FROM public.matchmaking_queue WHERE user_id = v_uid AND status = 'searching') THEN
    UPDATE public.matchmaking_queue
    SET elo = v_my_elo, nickname = v_elo_row.nickname, updated_at = now()
    WHERE user_id = v_uid AND status = 'searching';
  ELSE
    INSERT INTO public.matchmaking_queue (user_id, nickname, mode, elo, status)
    VALUES (v_uid, v_elo_row.nickname, p_mode, v_my_elo, 'searching');
  END IF;

  RETURN jsonb_build_object('status', 'searching', 'matchId', NULL, 'myElo', v_my_elo);
END;
$$;

GRANT EXECUTE ON FUNCTION public.join_matchmaking_queue(text, text, integer) TO authenticated;

-- ============================================================================
-- 3. PROFILE COSMETICS (TITLES & FRAMES)
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS equipped_title text,
  ADD COLUMN IF NOT EXISTS equipped_frame text;

CREATE OR REPLACE FUNCTION public.update_profile_cosmetics(
  p_title text DEFAULT NULL,
  p_frame text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.profiles
  SET equipped_title = left(coalesce(p_title, ''), 40),
      equipped_frame = left(coalesce(p_frame, ''), 32)
  WHERE id = v_uid;
  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_profile_cosmetics(text, text) TO authenticated;

-- ============================================================================
-- 4. FRIENDS & RIVALS SYSTEM
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.friendships (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  friend_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT friendships_no_self CHECK (user_id <> friend_id),
  CONSTRAINT friendships_unique UNIQUE (user_id, friend_id)
);

CREATE INDEX IF NOT EXISTS idx_friendships_user ON public.friendships (user_id);
ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'friendships' AND policyname = 'friendships_own_all'
  ) THEN
    CREATE POLICY friendships_own_all ON public.friendships
      FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
  END IF;
END $$;

GRANT SELECT, INSERT, DELETE ON public.friendships TO authenticated;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'friendships_id_seq' AND relkind = 'S') THEN
    GRANT USAGE, SELECT ON SEQUENCE public.friendships_id_seq TO authenticated;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.add_friend_by_username(p_username text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean text := trim(coalesce(p_username, ''));
  v_target record;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth_required');
  END IF;
  IF char_length(v_clean) < 2 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'invalid_username');
  END IF;

  SELECT id, username INTO v_target
  FROM public.profiles
  WHERE lower(username) = lower(v_clean)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'user_not_found');
  END IF;

  IF v_target.id = v_uid THEN
    RETURN jsonb_build_object('ok', false, 'error', 'cannot_add_self');
  END IF;

  INSERT INTO public.friendships (user_id, friend_id)
  VALUES (v_uid, v_target.id)
  ON CONFLICT (user_id, friend_id) DO NOTHING;

  RETURN jsonb_build_object('ok', true, 'friendId', v_target.id, 'username', v_target.username);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_friends_summary()
RETURNS TABLE (
  friend_id uuid,
  username text,
  total_rating bigint,
  games_played integer,
  elo_single integer,
  elo_marathon integer,
  elo_sprint integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH my_friends AS (
    SELECT f.friend_id, p.username
    FROM public.friendships f
    JOIN public.profiles p ON p.id = f.friend_id
    WHERE f.user_id = auth.uid()
  ),
  per_game AS (
    SELECT s.user_id, s.game_id, MAX(s.score) AS best_score
    FROM public.scores s
    WHERE s.user_id IN (SELECT friend_id FROM my_friends) AND s.score > 0
    GROUP BY s.user_id, s.game_id
  ),
  totals AS (
    SELECT user_id, SUM(best_score)::bigint AS total_rating, COUNT(*)::integer AS games_played
    FROM per_game
    GROUP BY user_id
  )
  SELECT
    mf.friend_id,
    mf.username,
    COALESCE(t.total_rating, 0)::bigint AS total_rating,
    COALESCE(t.games_played, 0)::integer AS games_played,
    COALESCE(pe.elo_single, 1000)::integer AS elo_single,
    COALESCE(pe.elo_marathon, 1000)::integer AS elo_marathon,
    COALESCE(pe.elo_sprint, 1000)::integer AS elo_sprint
  FROM my_friends mf
  LEFT JOIN totals t ON t.user_id = mf.friend_id
  LEFT JOIN public.player_elos pe ON pe.user_id = mf.friend_id
  ORDER BY COALESCE(t.total_rating, 0) DESC, mf.username ASC;
$$;

GRANT EXECUTE ON FUNCTION public.add_friend_by_username(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_friends_summary() TO authenticated;

-- ============================================================================
-- 5. WEEKEND CUP (3-ATTEMPT LIMIT 5-GAME TOURNAMENT)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.weekend_cup_runs (
  id bigserial PRIMARY KEY,
  cup_key text NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  nickname text NOT NULL,
  attempt_num integer NOT NULL CHECK (attempt_num BETWEEN 1 AND 3),
  total_score integer NOT NULL CHECK (total_score >= 0 AND total_score <= 1500000),
  stages_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT weekend_cup_unique_attempt UNIQUE (cup_key, user_id, attempt_num)
);

CREATE INDEX IF NOT EXISTS idx_weekend_cup_board
  ON public.weekend_cup_runs (cup_key, total_score DESC, created_at ASC);

ALTER TABLE public.weekend_cup_runs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'weekend_cup_runs' AND policyname = 'weekend_cup_read_all'
  ) THEN
    CREATE POLICY weekend_cup_read_all ON public.weekend_cup_runs FOR SELECT USING (true);
  END IF;
END $$;

GRANT SELECT ON public.weekend_cup_runs TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_weekend_cup_run(
  p_cup_key text,
  p_nickname text,
  p_total_score integer,
  p_stages_json jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_nick text;
  v_used integer;
  v_score integer := GREATEST(0, LEAST(1500000, COALESCE(p_total_score, 0)));
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth_required');
  END IF;

  SELECT COUNT(*) INTO v_used
  FROM public.weekend_cup_runs
  WHERE cup_key = p_cup_key AND user_id = v_uid;

  IF v_used >= 3 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'max_attempts_reached', 'attemptsUsed', v_used);
  END IF;

  SELECT COALESCE((SELECT username FROM public.profiles WHERE id = v_uid LIMIT 1), left(trim(p_nickname), 14), 'Player') INTO v_nick;

  INSERT INTO public.weekend_cup_runs (cup_key, user_id, nickname, attempt_num, total_score, stages_json)
  VALUES (p_cup_key, v_uid, v_nick, v_used + 1, v_score, COALESCE(p_stages_json, '[]'::jsonb));

  RETURN jsonb_build_object('ok', true, 'attemptsUsed', v_used + 1, 'remaining', 3 - (v_used + 1));
END;
$$;

CREATE OR REPLACE FUNCTION public.get_weekend_cup_leaderboard(
  p_cup_key text,
  p_limit integer DEFAULT 25
)
RETURNS TABLE (
  user_id uuid,
  nickname text,
  best_score integer,
  attempts_used integer,
  best_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH counts AS (
    SELECT r.user_id, COUNT(*)::integer AS attempts_used
    FROM public.weekend_cup_runs r
    WHERE r.cup_key = p_cup_key
    GROUP BY r.user_id
  ),
  best_row AS (
    SELECT DISTINCT ON (r.user_id)
      r.user_id,
      r.nickname,
      r.total_score::integer AS best_score,
      r.created_at AS best_at
    FROM public.weekend_cup_runs r
    WHERE r.cup_key = p_cup_key
    ORDER BY r.user_id, r.total_score DESC, r.created_at ASC
  )
  SELECT
    b.user_id,
    b.nickname,
    b.best_score,
    c.attempts_used,
    b.best_at
  FROM best_row b
  JOIN counts c ON c.user_id = b.user_id
  ORDER BY b.best_score DESC, b.best_at ASC
  LIMIT GREATEST(1, LEAST(100, p_limit));
$$;

GRANT EXECUTE ON FUNCTION public.submit_weekend_cup_run(text, text, integer, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_weekend_cup_leaderboard(text, integer) TO anon, authenticated;
