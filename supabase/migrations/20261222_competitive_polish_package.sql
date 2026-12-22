-- ============================================================================
-- REFLEXA v3.2: Competitive Polish Package
--   1. Server-Side Anti-Cheat / Score Sanity Validation & Rate Limiting
--   2. Weekly Champions Archive Index
--   3. Real-Time 1v1 ELO AFK / Disconnect Protection (heartbeat + forfeit RPC)
--
-- Run once in Supabase Dashboard -> SQL Editor.
-- Idempotent & safe on existing production databases.
-- ============================================================================

-- ============================================================================
-- 1. SERVER-SIDE ANTI-CHEAT & SCORE SANITY VALIDATION (submit_verified_score)
-- ============================================================================

ALTER TABLE public.scores
  ADD COLUMN IF NOT EXISTS duration_ms integer,
  ADD COLUMN IF NOT EXISTS actions_count integer,
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS daily_date text;

CREATE INDEX IF NOT EXISTS idx_scores_user_created_desc
  ON public.scores (user_id, created_at DESC);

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

  -- Per-game maximum score sanity caps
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

  -- Minimum realistic run duration & impossible velocity checks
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
    IF p_score > 3000 AND (p_score::numeric / GREATEST(1.0, p_duration_ms::numeric / 1000.0)) > 1200.0 THEN
      RETURN QUERY SELECT false, 'impossible_score_rate', NULL::integer, NULL::integer;
      RETURN;
    END IF;
  END IF;

  -- Rate limit: block identical score duplicate within 3 seconds
  SELECT EXISTS (
    SELECT 1
    FROM public.scores s
    WHERE s.user_id = v_uid
      AND s.game_id = p_game_id
      AND s.score = p_score
      AND s.created_at >= now() - interval '3 seconds'
  ) INTO v_dup_exists;

  IF v_dup_exists THEN
    RETURN QUERY SELECT false, 'rate_limited_duplicate', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  -- Rate limit: max 4 score submissions per 5 seconds per user
  SELECT COUNT(*) INTO v_recent_burst
  FROM public.scores s
  WHERE s.user_id = v_uid
    AND s.created_at >= now() - interval '5 seconds';

  IF v_recent_burst >= 4 THEN
    RETURN QUERY SELECT false, 'rate_limited_burst', NULL::integer, NULL::integer;
    RETURN;
  END IF;

  -- Sync authoritative nickname if profile exists
  SELECT COALESCE(
    (SELECT username FROM public.profiles WHERE id = v_uid LIMIT 1),
    v_nick
  ) INTO v_nick;

  INSERT INTO public.scores (
    game_id, user_id, nickname, score, max_combo, duration_ms, actions_count, mode, daily_date
  ) VALUES (
    p_game_id,
    v_uid,
    v_nick,
    p_score,
    v_combo,
    CASE WHEN p_duration_ms IS NOT NULL THEN LEAST(3600000, GREATEST(0, p_duration_ms)) ELSE NULL END,
    CASE WHEN p_actions_count IS NOT NULL THEN LEAST(100000, GREATEST(0, p_actions_count)) ELSE NULL END,
    v_mode,
    p_daily_date
  );

  -- Compute player's current rank & top score on this game
  WITH best_per_player AS (
    SELECT
      COALESCE(s.user_id::text, 'nick:' || lower(trim(s.nickname))) AS pkey,
      MAX(s.score) AS best_score
    FROM public.scores s
    WHERE s.game_id = p_game_id AND s.score > 0
    GROUP BY 1
  ),
  ranked AS (
    SELECT
      pkey,
      best_score,
      ROW_NUMBER() OVER (ORDER BY best_score DESC) AS rn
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
-- 2. WEEKLY CHAMPIONS TABLE, ARCHIVE INDEX & RPCs (Self-Contained)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.weekly_champions (
  week_label text PRIMARY KEY,
  week_start timestamptz NOT NULL UNIQUE,
  week_end timestamptz NOT NULL,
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

CREATE INDEX IF NOT EXISTS idx_weekly_champions_week_start_desc
  ON public.weekly_champions (week_start DESC);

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

GRANT EXECUTE ON FUNCTION public.get_weekly_champions() TO anon, authenticated;

-- ============================================================================
-- 3. REAL-TIME 1v1 ELO AFK / DISCONNECT PROTECTION (HEARTBEAT + FORFEIT RPC)
-- ============================================================================

ALTER TABLE public.duel_matches
  ADD COLUMN IF NOT EXISTS player1_last_seen_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS player2_last_seen_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS player1_finished_at timestamptz,
  ADD COLUMN IF NOT EXISTS player2_finished_at timestamptz,
  ADD COLUMN IF NOT EXISTS end_reason text NOT NULL DEFAULT 'normal';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'duel_matches_end_reason_check'
  ) THEN
    ALTER TABLE public.duel_matches
      ADD CONSTRAINT duel_matches_end_reason_check
      CHECK (end_reason IN ('normal', 'forfeit', 'abandoned'));
  END IF;
END $$;

-- Heartbeat RPC: keeps active player's last_seen_at fresh during live 1v1 ELO match
CREATE OR REPLACE FUNCTION public.duel_heartbeat(p_match_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_m public.duel_matches;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth_required');
  END IF;

  UPDATE public.duel_matches
  SET
    player1_last_seen_at = CASE WHEN player1_id = v_uid THEN now() ELSE player1_last_seen_at END,
    player2_last_seen_at = CASE WHEN player2_id = v_uid THEN now() ELSE player2_last_seen_at END
  WHERE id = p_match_id
    AND status = 'active'
    AND (player1_id = v_uid OR player2_id = v_uid)
  RETURNING * INTO v_m;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'not_active');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'player1_last_seen_at', v_m.player1_last_seen_at,
    'player2_last_seen_at', v_m.player2_last_seen_at
  );
END;
$$;

-- Update submit_duel_result to also stamp finished_at and last_seen_at
CREATE OR REPLACE FUNCTION public.submit_duel_result(
  p_match_id uuid,
  p_score integer,
  p_stats_json jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_m public.duel_matches;
  v_clean_score integer := GREATEST(0, LEAST(500000, COALESCE(p_score, 0)));
  v_p1_row public.player_elos;
  v_p2_row public.player_elos;
  v_r1 numeric;
  v_r2 numeric;
  v_e1 numeric;
  v_e2 numeric;
  v_s1 numeric;
  v_s2 numeric;
  v_k1 numeric;
  v_k2 numeric;
  v_g1 integer;
  v_g2 integer;
  v_d1 integer;
  v_d2 integer;
  v_winner uuid := NULL;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'auth_required');
  END IF;

  SELECT * INTO v_m
  FROM public.duel_matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'match_not_found');
  END IF;

  IF v_uid <> v_m.player1_id AND v_uid <> v_m.player2_id THEN
    RETURN jsonb_build_object('error', 'not_participant');
  END IF;

  IF v_m.status = 'completed' THEN
    RETURN to_jsonb(v_m);
  END IF;

  IF v_uid = v_m.player1_id AND NOT v_m.player1_finished THEN
    UPDATE public.duel_matches
    SET player1_score = v_clean_score,
        player1_stats_json = COALESCE(p_stats_json, '{}'::jsonb),
        player1_finished = true,
        player1_finished_at = now(),
        player1_last_seen_at = now()
    WHERE id = p_match_id
    RETURNING * INTO v_m;
  ELSIF v_uid = v_m.player2_id AND NOT v_m.player2_finished THEN
    UPDATE public.duel_matches
    SET player2_score = v_clean_score,
        player2_stats_json = COALESCE(p_stats_json, '{}'::jsonb),
        player2_finished = true,
        player2_finished_at = now(),
        player2_last_seen_at = now()
    WHERE id = p_match_id
    RETURNING * INTO v_m;
  END IF;

  IF v_m.player1_finished AND v_m.player2_finished AND v_m.status = 'active' THEN
    v_p1_row := public.ensure_player_elo_row(v_m.player1_id, v_m.player1_name);
    v_p2_row := public.ensure_player_elo_row(v_m.player2_id, v_m.player2_name);

    IF v_m.mode = 'marathon' THEN
      v_r1 := v_p1_row.elo_marathon;
      v_r2 := v_p2_row.elo_marathon;
      v_g1 := v_p1_row.wins_marathon + v_p1_row.losses_marathon + v_p1_row.draws_marathon;
      v_g2 := v_p2_row.wins_marathon + v_p2_row.losses_marathon + v_p2_row.draws_marathon;
    ELSIF v_m.mode = 'single' THEN
      v_r1 := v_p1_row.elo_single;
      v_r2 := v_p2_row.elo_single;
      v_g1 := v_p1_row.wins_single + v_p1_row.losses_single + v_p1_row.draws_single;
      v_g2 := v_p2_row.wins_single + v_p2_row.losses_single + v_p2_row.draws_single;
    ELSE
      v_r1 := v_p1_row.elo_sprint;
      v_r2 := v_p2_row.elo_sprint;
      v_g1 := v_p1_row.wins_sprint + v_p1_row.losses_sprint + v_p1_row.draws_sprint;
      v_g2 := v_p2_row.wins_sprint + v_p2_row.losses_sprint + v_p2_row.draws_sprint;
    END IF;

    v_e1 := 1.0 / (1.0 + power(10.0, (v_r2 - v_r1) / 400.0));
    v_e2 := 1.0 - v_e1;

    IF COALESCE(v_m.player1_score, 0) > COALESCE(v_m.player2_score, 0) THEN
      v_s1 := 1.0; v_s2 := 0.0; v_winner := v_m.player1_id;
    ELSIF COALESCE(v_m.player2_score, 0) > COALESCE(v_m.player1_score, 0) THEN
      v_s1 := 0.0; v_s2 := 1.0; v_winner := v_m.player2_id;
    ELSE
      v_s1 := 0.5; v_s2 := 0.5; v_winner := NULL;
    END IF;

    v_k1 := CASE WHEN v_g1 < 20 THEN 32.0 ELSE 24.0 END;
    v_k2 := CASE WHEN v_g2 < 20 THEN 32.0 ELSE 24.0 END;

    v_d1 := ROUND(v_k1 * (v_s1 - v_e1))::integer;
    v_d2 := ROUND(v_k2 * (v_s2 - v_e2))::integer;

    IF v_winner = v_m.player1_id THEN
      v_d1 := GREATEST(1, v_d1);
      v_d2 := LEAST(-1, v_d2);
    ELSIF v_winner = v_m.player2_id THEN
      v_d2 := GREATEST(1, v_d2);
      v_d1 := LEAST(-1, v_d1);
    END IF;

    IF v_m.mode = 'marathon' THEN
      UPDATE public.player_elos
      SET elo_marathon = GREATEST(100, elo_marathon + v_d1),
          wins_marathon = wins_marathon + CASE WHEN v_s1 = 1.0 THEN 1 ELSE 0 END,
          losses_marathon = losses_marathon + CASE WHEN v_s1 = 0.0 THEN 1 ELSE 0 END,
          draws_marathon = draws_marathon + CASE WHEN v_s1 = 0.5 THEN 1 ELSE 0 END,
          updated_at = now()
      WHERE user_id = v_m.player1_id;

      UPDATE public.player_elos
      SET elo_marathon = GREATEST(100, elo_marathon + v_d2),
          wins_marathon = wins_marathon + CASE WHEN v_s2 = 1.0 THEN 1 ELSE 0 END,
          losses_marathon = losses_marathon + CASE WHEN v_s2 = 0.0 THEN 1 ELSE 0 END,
          draws_marathon = draws_marathon + CASE WHEN v_s2 = 0.5 THEN 1 ELSE 0 END,
          updated_at = now()
      WHERE user_id = v_m.player2_id;
    ELSIF v_m.mode = 'single' THEN
      UPDATE public.player_elos
      SET elo_single = GREATEST(100, elo_single + v_d1),
          wins_single = wins_single + CASE WHEN v_s1 = 1.0 THEN 1 ELSE 0 END,
          losses_single = losses_single + CASE WHEN v_s1 = 0.0 THEN 1 ELSE 0 END,
          draws_single = draws_single + CASE WHEN v_s1 = 0.5 THEN 1 ELSE 0 END,
          updated_at = now()
      WHERE user_id = v_m.player1_id;

      UPDATE public.player_elos
      SET elo_single = GREATEST(100, elo_single + v_d2),
          wins_single = wins_single + CASE WHEN v_s2 = 1.0 THEN 1 ELSE 0 END,
          losses_single = losses_single + CASE WHEN v_s2 = 0.0 THEN 1 ELSE 0 END,
          draws_single = draws_single + CASE WHEN v_s2 = 0.5 THEN 1 ELSE 0 END,
          updated_at = now()
      WHERE user_id = v_m.player2_id;
    ELSE
      UPDATE public.player_elos
      SET elo_sprint = GREATEST(100, elo_sprint + v_d1),
          wins_sprint = wins_sprint + CASE WHEN v_s1 = 1.0 THEN 1 ELSE 0 END,
          losses_sprint = losses_sprint + CASE WHEN v_s1 = 0.0 THEN 1 ELSE 0 END,
          draws_sprint = draws_sprint + CASE WHEN v_s1 = 0.5 THEN 1 ELSE 0 END,
          updated_at = now()
      WHERE user_id = v_m.player1_id;

      UPDATE public.player_elos
      SET elo_sprint = GREATEST(100, elo_sprint + v_d2),
          wins_sprint = wins_sprint + CASE WHEN v_s2 = 1.0 THEN 1 ELSE 0 END,
          losses_sprint = losses_sprint + CASE WHEN v_s2 = 0.0 THEN 1 ELSE 0 END,
          draws_sprint = draws_sprint + CASE WHEN v_s2 = 0.5 THEN 1 ELSE 0 END,
          updated_at = now()
      WHERE user_id = v_m.player2_id;
    END IF;

    UPDATE public.duel_matches
    SET status = 'completed',
        end_reason = 'normal',
        winner_id = v_winner,
        player1_elo_delta = v_d1,
        player2_elo_delta = v_d2,
        completed_at = now()
    WHERE id = p_match_id
    RETURNING * INTO v_m;
  END IF;

  RETURN to_jsonb(v_m);
END;
$$;

-- Claim Forfeit Win RPC: allows active player to claim ELO win if opponent disconnects (>=20s silent)
-- or fails to finish within 45s after caller finished.
CREATE OR REPLACE FUNCTION public.claim_duel_forfeit(p_match_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_m public.duel_matches;
  v_is_p1 boolean;
  v_caller_finished boolean;
  v_caller_finished_at timestamptz;
  v_opp_finished boolean;
  v_opp_last_seen timestamptz;
  v_eligible boolean := false;
  v_p1_row public.player_elos;
  v_p2_row public.player_elos;
  v_r1 numeric;
  v_r2 numeric;
  v_e1 numeric;
  v_e2 numeric;
  v_s1 numeric;
  v_s2 numeric;
  v_k1 numeric;
  v_k2 numeric;
  v_g1 integer;
  v_g2 integer;
  v_d1 integer;
  v_d2 integer;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('error', 'auth_required');
  END IF;

  SELECT * INTO v_m
  FROM public.duel_matches
  WHERE id = p_match_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'match_not_found');
  END IF;

  IF v_uid <> v_m.player1_id AND v_uid <> v_m.player2_id THEN
    RETURN jsonb_build_object('error', 'not_participant');
  END IF;

  IF v_m.status = 'completed' THEN
    RETURN to_jsonb(v_m);
  END IF;

  v_is_p1 := (v_uid = v_m.player1_id);
  v_caller_finished := CASE WHEN v_is_p1 THEN v_m.player1_finished ELSE v_m.player2_finished END;
  v_caller_finished_at := CASE WHEN v_is_p1 THEN v_m.player1_finished_at ELSE v_m.player2_finished_at END;
  v_opp_finished := CASE WHEN v_is_p1 THEN v_m.player2_finished ELSE v_m.player1_finished END;
  v_opp_last_seen := CASE WHEN v_is_p1 THEN v_m.player2_last_seen_at ELSE v_m.player1_last_seen_at END;

  IF v_opp_finished THEN
    RETURN jsonb_build_object('error', 'opponent_already_finished');
  END IF;

  -- Condition A: Opponent silent for >= 20 seconds (disconnected / closed tab)
  IF now() - COALESCE(v_opp_last_seen, v_m.created_at) >= interval '20 seconds' THEN
    v_eligible := true;
  END IF;

  -- Condition B: Caller finished >= 45 seconds ago and opponent still hasn't finished
  IF v_caller_finished AND v_caller_finished_at IS NOT NULL AND (now() - v_caller_finished_at >= interval '45 seconds') THEN
    v_eligible := true;
  END IF;

  IF NOT v_eligible THEN
    RETURN jsonb_build_object('error', 'grace_period_active');
  END IF;

  v_p1_row := public.ensure_player_elo_row(v_m.player1_id, v_m.player1_name);
  v_p2_row := public.ensure_player_elo_row(v_m.player2_id, v_m.player2_name);

  IF v_m.mode = 'marathon' THEN
    v_r1 := v_p1_row.elo_marathon;
    v_r2 := v_p2_row.elo_marathon;
    v_g1 := v_p1_row.wins_marathon + v_p1_row.losses_marathon + v_p1_row.draws_marathon;
    v_g2 := v_p2_row.wins_marathon + v_p2_row.losses_marathon + v_p2_row.draws_marathon;
  ELSIF v_m.mode = 'single' THEN
    v_r1 := v_p1_row.elo_single;
    v_r2 := v_p2_row.elo_single;
    v_g1 := v_p1_row.wins_single + v_p1_row.losses_single + v_p1_row.draws_single;
    v_g2 := v_p2_row.wins_single + v_p2_row.losses_single + v_p2_row.draws_single;
  ELSE
    v_r1 := v_p1_row.elo_sprint;
    v_r2 := v_p2_row.elo_sprint;
    v_g1 := v_p1_row.wins_sprint + v_p1_row.losses_sprint + v_p1_row.draws_sprint;
    v_g2 := v_p2_row.wins_sprint + v_p2_row.losses_sprint + v_p2_row.draws_sprint;
  END IF;

  v_e1 := 1.0 / (1.0 + power(10.0, (v_r2 - v_r1) / 400.0));
  v_e2 := 1.0 - v_e1;

  IF v_is_p1 THEN
    v_s1 := 1.0; v_s2 := 0.0;
  ELSE
    v_s1 := 0.0; v_s2 := 1.0;
  END IF;

  v_k1 := CASE WHEN v_g1 < 20 THEN 32.0 ELSE 24.0 END;
  v_k2 := CASE WHEN v_g2 < 20 THEN 32.0 ELSE 24.0 END;

  v_d1 := ROUND(v_k1 * (v_s1 - v_e1))::integer;
  v_d2 := ROUND(v_k2 * (v_s2 - v_e2))::integer;

  IF v_is_p1 THEN
    v_d1 := GREATEST(1, v_d1);
    v_d2 := LEAST(-1, v_d2);
  ELSE
    v_d2 := GREATEST(1, v_d2);
    v_d1 := LEAST(-1, v_d1);
  END IF;

  IF v_m.mode = 'marathon' THEN
    UPDATE public.player_elos
    SET elo_marathon = GREATEST(100, elo_marathon + v_d1),
        wins_marathon = wins_marathon + CASE WHEN v_s1 = 1.0 THEN 1 ELSE 0 END,
        losses_marathon = losses_marathon + CASE WHEN v_s1 = 0.0 THEN 1 ELSE 0 END,
        updated_at = now()
    WHERE user_id = v_m.player1_id;

    UPDATE public.player_elos
    SET elo_marathon = GREATEST(100, elo_marathon + v_d2),
        wins_marathon = wins_marathon + CASE WHEN v_s2 = 1.0 THEN 1 ELSE 0 END,
        losses_marathon = losses_marathon + CASE WHEN v_s2 = 0.0 THEN 1 ELSE 0 END,
        updated_at = now()
    WHERE user_id = v_m.player2_id;
  ELSIF v_m.mode = 'single' THEN
    UPDATE public.player_elos
    SET elo_single = GREATEST(100, elo_single + v_d1),
        wins_single = wins_single + CASE WHEN v_s1 = 1.0 THEN 1 ELSE 0 END,
        losses_single = losses_single + CASE WHEN v_s1 = 0.0 THEN 1 ELSE 0 END,
        updated_at = now()
    WHERE user_id = v_m.player1_id;

    UPDATE public.player_elos
    SET elo_single = GREATEST(100, elo_single + v_d2),
        wins_single = wins_single + CASE WHEN v_s2 = 1.0 THEN 1 ELSE 0 END,
        losses_single = losses_single + CASE WHEN v_s2 = 0.0 THEN 1 ELSE 0 END,
        updated_at = now()
    WHERE user_id = v_m.player2_id;
  ELSE
    UPDATE public.player_elos
    SET elo_sprint = GREATEST(100, elo_sprint + v_d1),
        wins_sprint = wins_sprint + CASE WHEN v_s1 = 1.0 THEN 1 ELSE 0 END,
        losses_sprint = losses_sprint + CASE WHEN v_s1 = 0.0 THEN 1 ELSE 0 END,
        updated_at = now()
    WHERE user_id = v_m.player1_id;

    UPDATE public.player_elos
    SET elo_sprint = GREATEST(100, elo_sprint + v_d2),
        wins_sprint = wins_sprint + CASE WHEN v_s2 = 1.0 THEN 1 ELSE 0 END,
        losses_sprint = losses_sprint + CASE WHEN v_s2 = 0.0 THEN 1 ELSE 0 END,
        updated_at = now()
    WHERE user_id = v_m.player2_id;
  END IF;

  UPDATE public.duel_matches
  SET status = 'completed',
      end_reason = 'forfeit',
      winner_id = v_uid,
      player1_elo_delta = v_d1,
      player2_elo_delta = v_d2,
      completed_at = now()
  WHERE id = p_match_id
  RETURNING * INTO v_m;

  RETURN to_jsonb(v_m);
END;
$$;

GRANT EXECUTE ON FUNCTION public.duel_heartbeat(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_duel_result(uuid, integer, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_duel_forfeit(uuid) TO authenticated;
