-- ============================================================================
-- REFLEXA v5.0: New Games (17 total), Persistent Score Rush & KOTH, Head-to-Head
-- Includes:
--   1. Expand scores_game_id_check, submit_verified_score, and join_matchmaking_queue
--      pool to include 'aim-trainer', 'number-rush', 'reverse-reflex' (17 games).
--   2. Create live_arena_scores table + RPCs so Score Rush & King of the Hill
--      scores stay pinned after a player closes the tab, plus hourly crown counts.
--   3. Create get_head_to_head(p_target_user_id) RPC for 1v1 Duel rivalry stats.
--
-- Run once in Supabase Dashboard -> SQL Editor.
-- Idempotent & safe on existing production databases.
-- ============================================================================

-- ============================================================================
-- 1. EXPAND GAME CHECK CONSTRAINT & VERIFIED SUBMIT FOR 17 GAMES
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
      'aim-trainer', 'number-rush', 'reverse-reflex',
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
    WHEN 'aim-trainer' THEN 250000
    WHEN 'number-rush' THEN 250000
    WHEN 'reverse-reflex' THEN 250000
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

-- Expand Ranked Matchmaking game pool to all 17 games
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
    'aim-trainer','number-rush','reverse-reflex',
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
-- 2. PERSISTENT HOURLY SCORE RUSH & KING OF THE HILL LEADERBOARDS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.live_arena_scores (
  id bigserial PRIMARY KEY,
  mode text NOT NULL CHECK (mode IN ('rush', 'koth')),
  slot_key text NOT NULL,
  game_id text NOT NULL,
  player_key text NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  nickname text NOT NULL,
  primary_score integer NOT NULL DEFAULT 0 CHECK (primary_score >= 0 AND primary_score <= 5000000),
  runs integer NOT NULL DEFAULT 1 CHECK (runs >= 1 AND runs <= 10000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (mode, slot_key, game_id, player_key)
);

CREATE INDEX IF NOT EXISTS idx_live_arena_scores_lookup
  ON public.live_arena_scores (mode, slot_key, game_id, primary_score DESC, updated_at ASC);

CREATE INDEX IF NOT EXISTS idx_live_arena_scores_user
  ON public.live_arena_scores (user_id, mode, slot_key);

ALTER TABLE public.live_arena_scores ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "live_arena_scores_read_all" ON public.live_arena_scores;
CREATE POLICY "live_arena_scores_read_all"
  ON public.live_arena_scores FOR SELECT
  USING (true);

GRANT SELECT ON public.live_arena_scores TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_live_arena_score(
  p_mode text,
  p_slot_key text,
  p_game_id text,
  p_player_key text,
  p_nickname text,
  p_score integer,
  p_runs integer DEFAULT 1
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_key text;
  v_nick text := left(trim(regexp_replace(coalesce(p_nickname, 'Player'), '\s+', ' ', 'g')), 14);
BEGIN
  IF p_mode NOT IN ('rush', 'koth') OR p_score IS NULL OR p_score <= 0 OR p_score > 5000000 THEN
    RETURN false;
  END IF;
  IF coalesce(trim(p_slot_key), '') = '' OR coalesce(trim(p_game_id), '') = '' THEN
    RETURN false;
  END IF;

  IF v_uid IS NOT NULL THEN
    v_key := 'u-' || v_uid::text;
    SELECT COALESCE((SELECT username FROM public.profiles WHERE id = v_uid LIMIT 1), v_nick) INTO v_nick;
  ELSE
    v_key := left(coalesce(nullif(trim(p_player_key), ''), 'g-' || lower(v_nick)), 64);
  END IF;

  INSERT INTO public.live_arena_scores (
    mode, slot_key, game_id, player_key, user_id, nickname, primary_score, runs, updated_at
  ) VALUES (
    p_mode, p_slot_key, p_game_id, v_key, v_uid, v_nick,
    GREATEST(0, p_score), GREATEST(1, COALESCE(p_runs, 1)), now()
  )
  ON CONFLICT (mode, slot_key, game_id, player_key) DO UPDATE SET
    nickname = EXCLUDED.nickname,
    user_id = COALESCE(EXCLUDED.user_id, public.live_arena_scores.user_id),
    primary_score = GREATEST(public.live_arena_scores.primary_score, EXCLUDED.primary_score),
    runs = GREATEST(public.live_arena_scores.runs, EXCLUDED.runs),
    updated_at = now();

  RETURN true;
END;
$$;

GRANT EXECUTE ON FUNCTION public.submit_live_arena_score(text, text, text, text, text, integer, integer) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_live_arena_leaderboard(
  p_mode text,
  p_slot_key text,
  p_game_id text,
  p_limit integer DEFAULT 50
)
RETURNS TABLE (
  user_id uuid,
  player_key text,
  nickname text,
  primary_score integer,
  runs integer,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.user_id, s.player_key, s.nickname, s.primary_score, s.runs, s.updated_at
  FROM public.live_arena_scores s
  WHERE s.mode = p_mode
    AND s.slot_key = p_slot_key
    AND s.game_id = p_game_id
    AND s.primary_score > 0
  ORDER BY s.primary_score DESC, s.updated_at ASC
  LIMIT LEAST(100, GREATEST(1, COALESCE(p_limit, 50)));
$$;

GRANT EXECUTE ON FUNCTION public.get_live_arena_leaderboard(text, text, text, integer) TO anon, authenticated;

-- Counts how many completed hourly slots a user finished #1 in Score Rush / KotH
CREATE OR REPLACE FUNCTION public.get_hourly_crown_counts(p_user_id uuid)
RETURNS TABLE (
  rush_crowns integer,
  koth_crowns integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH current_slot AS (
    SELECT
      to_char(date_trunc('hour', now() AT TIME ZONE 'UTC'), 'YYYY-MM-DD"-"HH24') AS cur_rush,
      'koth-h-' || floor(extract(epoch FROM now()) / 3600)::bigint::text AS cur_koth
  ),
  ranked AS (
    SELECT
      s.mode,
      s.slot_key,
      s.game_id,
      s.user_id,
      ROW_NUMBER() OVER (
        PARTITION BY s.mode, s.slot_key, s.game_id
        ORDER BY s.primary_score DESC, s.updated_at ASC
      ) AS rn
    FROM public.live_arena_scores s, current_slot cs
    WHERE s.primary_score > 0
      AND (
        (s.mode = 'rush' AND s.updated_at < date_trunc('hour', now()))
        OR (s.mode = 'koth' AND s.slot_key <> cs.cur_koth)
      )
  )
  SELECT
    COUNT(*) FILTER (WHERE mode = 'rush' AND rn = 1 AND user_id = p_user_id)::integer AS rush_crowns,
    COUNT(*) FILTER (WHERE mode = 'koth' AND rn = 1 AND user_id = p_user_id)::integer AS koth_crowns
  FROM ranked;
$$;

GRANT EXECUTE ON FUNCTION public.get_hourly_crown_counts(uuid) TO anon, authenticated;

-- ============================================================================
-- 3. HEAD-TO-HEAD (1v1 DUEL RIVALRY STATS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_head_to_head(p_target_user_id uuid)
RETURNS TABLE (
  wins integer,
  losses integer,
  draws integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_target_user_id IS NULL OR v_uid = p_target_user_id THEN
    RETURN QUERY SELECT 0, 0, 0;
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    COUNT(*) FILTER (WHERE dm.winner_id = v_uid)::integer AS wins,
    COUNT(*) FILTER (WHERE dm.winner_id = p_target_user_id)::integer AS losses,
    COUNT(*) FILTER (WHERE dm.winner_id IS NULL)::integer AS draws
  FROM public.duel_matches dm
  WHERE dm.status = 'completed'
    AND (
      (dm.player1_id = v_uid AND dm.player2_id = p_target_user_id)
      OR (dm.player2_id = v_uid AND dm.player1_id = p_target_user_id)
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_head_to_head(uuid) TO authenticated;
