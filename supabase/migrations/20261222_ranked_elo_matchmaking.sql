-- ============================================================================
-- REFLEXA v3: Online 1v1 Ranked ELO Matchmaking System (3 Independent Ladders)
-- Modes:
--   1. marathon -> elo_marathon (3 seeded games back-to-back, highest total wins)
--   2. single   -> elo_single   (1 seeded game, sudden death / 1 life)
--   3. sprint   -> elo_sprint   (30s strict countdown, instant restart on fail,
--                                best single run score inside 30s wins)
--
-- Run once in Supabase Dashboard -> SQL Editor.
-- Idempotent & safe on existing production databases.
-- ============================================================================

-- 1. Independent 3-Mode Player ELO Ratings Table
CREATE TABLE IF NOT EXISTS public.player_elos (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nickname text NOT NULL,
  elo_marathon integer NOT NULL DEFAULT 1000 CHECK (elo_marathon >= 100),
  elo_single integer NOT NULL DEFAULT 1000 CHECK (elo_single >= 100),
  elo_sprint integer NOT NULL DEFAULT 1000 CHECK (elo_sprint >= 100),
  wins_marathon integer NOT NULL DEFAULT 0,
  losses_marathon integer NOT NULL DEFAULT 0,
  draws_marathon integer NOT NULL DEFAULT 0,
  wins_single integer NOT NULL DEFAULT 0,
  losses_single integer NOT NULL DEFAULT 0,
  draws_single integer NOT NULL DEFAULT 0,
  wins_sprint integer NOT NULL DEFAULT 0,
  losses_sprint integer NOT NULL DEFAULT 0,
  draws_sprint integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_player_elos_marathon ON public.player_elos (elo_marathon DESC);
CREATE INDEX IF NOT EXISTS idx_player_elos_single ON public.player_elos (elo_single DESC);
CREATE INDEX IF NOT EXISTS idx_player_elos_sprint ON public.player_elos (elo_sprint DESC);

ALTER TABLE public.player_elos ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'player_elos' AND policyname = 'player_elos_read_all'
  ) THEN
    CREATE POLICY player_elos_read_all ON public.player_elos
      FOR SELECT USING (true);
  END IF;
END $$;

-- 2. Skill-Based Matchmaking Queue Table
CREATE TABLE IF NOT EXISTS public.matchmaking_queue (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  nickname text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('marathon', 'single', 'sprint')),
  elo integer NOT NULL DEFAULT 1000,
  status text NOT NULL DEFAULT 'searching' CHECK (status IN ('searching', 'matched', 'cancelled')),
  match_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mm_queue_active_user
  ON public.matchmaking_queue (user_id)
  WHERE status = 'searching';

CREATE INDEX IF NOT EXISTS idx_mm_queue_search
  ON public.matchmaking_queue (mode, status, elo, created_at);

ALTER TABLE public.matchmaking_queue ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'matchmaking_queue' AND policyname = 'mm_queue_read_own'
  ) THEN
    CREATE POLICY mm_queue_read_own ON public.matchmaking_queue
      FOR SELECT TO authenticated USING (auth.uid() = user_id);
  END IF;
END $$;

-- 3. Live Ranked 1v1 Duel Matches Table
CREATE TABLE IF NOT EXISTS public.duel_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mode text NOT NULL CHECK (mode IN ('marathon', 'single', 'sprint')),
  seed text NOT NULL,
  games_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  player1_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  player1_name text NOT NULL,
  player1_elo_before integer NOT NULL DEFAULT 1000,
  player1_score integer,
  player1_stats_json jsonb,
  player1_finished boolean NOT NULL DEFAULT false,
  player1_elo_delta integer,
  player2_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  player2_name text NOT NULL,
  player2_elo_before integer NOT NULL DEFAULT 1000,
  player2_score integer,
  player2_stats_json jsonb,
  player2_finished boolean NOT NULL DEFAULT false,
  player2_elo_delta integer,
  winner_id uuid,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'abandoned')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_duel_matches_players
  ON public.duel_matches (player1_id, player2_id, created_at DESC);

ALTER TABLE public.duel_matches ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'duel_matches' AND policyname = 'duel_matches_read_participants'
  ) THEN
    CREATE POLICY duel_matches_read_participants ON public.duel_matches
      FOR SELECT TO authenticated
      USING (auth.uid() = player1_id OR auth.uid() = player2_id OR status = 'completed');
  END IF;
END $$;

-- 4. Enable Supabase Realtime for matchmaking_queue & duel_matches
ALTER TABLE public.matchmaking_queue REPLICA IDENTITY FULL;
ALTER TABLE public.duel_matches REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'matchmaking_queue'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.matchmaking_queue;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'duel_matches'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.duel_matches;
  END IF;
END $$;

-- 5. Helper: Ensure player_elos row exists and sync nickname
CREATE OR REPLACE FUNCTION public.ensure_player_elo_row(p_uid uuid, p_nickname text)
RETURNS public.player_elos
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean text := left(trim(regexp_replace(coalesce(p_nickname, 'Player'), '\s+', ' ', 'g')), 14);
  v_row public.player_elos;
BEGIN
  IF char_length(v_clean) < 2 THEN
    v_clean := 'Player';
  END IF;

  INSERT INTO public.player_elos (user_id, nickname)
  VALUES (p_uid, v_clean)
  ON CONFLICT (user_id) DO UPDATE
    SET nickname = EXCLUDED.nickname,
        updated_at = now()
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- 6. RPC: Get Caller's 3-Mode ELO Profile
CREATE OR REPLACE FUNCTION public.get_my_elo_profile(p_nickname text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_nick text;
  v_row public.player_elos;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(
    (SELECT username FROM public.profiles WHERE id = v_uid LIMIT 1),
    p_nickname,
    'Player'
  ) INTO v_nick;

  v_row := public.ensure_player_elo_row(v_uid, v_nick);
  RETURN to_jsonb(v_row);
END;
$$;

-- 7. RPC: Join / Expand Skill-Based Matchmaking Queue (Atomic Pairing)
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
    'overcharge-gauge','signal-snap','color-clash','twin-lane','echo-grid'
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

  -- Check if we were JUST matched into an ACTIVE unfinished match by another player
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

  -- Expire stale queue rows (> 90 seconds without heartbeat)
  UPDATE public.matchmaking_queue
  SET status = 'cancelled', updated_at = now()
  WHERE status = 'searching'
    AND updated_at < now() - interval '90 seconds';

  SELECT COALESCE(
    (SELECT username FROM public.profiles WHERE id = v_uid LIMIT 1),
    p_nickname,
    'Player'
  ) INTO v_nick;

  v_elo_row := public.ensure_player_elo_row(v_uid, v_nick);
  v_my_elo := CASE p_mode
    WHEN 'marathon' THEN v_elo_row.elo_marathon
    WHEN 'single' THEN v_elo_row.elo_single
    ELSE v_elo_row.elo_sprint
  END;

  -- Cancel any searching queue entry in a different mode
  UPDATE public.matchmaking_queue
  SET status = 'cancelled', updated_at = now()
  WHERE user_id = v_uid AND status = 'searching' AND mode <> p_mode;

  -- Try to atomically pair with the closest-ELO searching opponent in the SAME mode
  SELECT * INTO v_opp
  FROM public.matchmaking_queue
  WHERE mode = p_mode
    AND status = 'searching'
    AND user_id <> v_uid
    AND abs(elo - v_my_elo) <= GREATEST(50, COALESCE(p_max_diff, 100))
  ORDER BY abs(elo - v_my_elo) ASC, created_at ASC
  FOR UPDATE SKIP LOCKED
  LIMIT 1;

  IF FOUND THEN
    v_seed := 'duel-' || p_mode || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
    v_count := CASE WHEN p_mode = 'marathon' THEN 3 ELSE 1 END;

    SELECT jsonb_agg(g) INTO v_games
    FROM (
      SELECT unnest(v_pool) AS g
      ORDER BY random()
      LIMIT v_count
    ) sub;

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

    -- Mark opponent's queue entry matched (notifies them via Realtime!)
    UPDATE public.matchmaking_queue
    SET status = 'matched', match_id = v_match_id, updated_at = now()
    WHERE id = v_opp.id;

    -- Cancel any old searching entry of caller
    UPDATE public.matchmaking_queue
    SET status = 'matched', match_id = v_match_id, updated_at = now()
    WHERE user_id = v_uid AND status = 'searching';

    RETURN jsonb_build_object(
      'status', 'matched',
      'matchId', v_match_id,
      'myElo', v_my_elo
    );
  END IF;

  -- No opponent yet -> insert or refresh caller's searching heartbeat
  IF EXISTS (SELECT 1 FROM public.matchmaking_queue WHERE user_id = v_uid AND status = 'searching') THEN
    UPDATE public.matchmaking_queue
    SET elo = v_my_elo, nickname = v_elo_row.nickname, updated_at = now()
    WHERE user_id = v_uid AND status = 'searching';
  ELSE
    INSERT INTO public.matchmaking_queue (user_id, nickname, mode, elo, status)
    VALUES (v_uid, v_elo_row.nickname, p_mode, v_my_elo, 'searching');
  END IF;

  RETURN jsonb_build_object(
    'status', 'searching',
    'matchId', NULL,
    'myElo', v_my_elo
  );
END;
$$;

-- 8. RPC: Leave Matchmaking Queue
CREATE OR REPLACE FUNCTION public.leave_matchmaking_queue()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  UPDATE public.matchmaking_queue
  SET status = 'cancelled', updated_at = now()
  WHERE user_id = auth.uid() AND status = 'searching';
  RETURN true;
END;
$$;

-- 9. RPC: Server-Side Score Submission & Atomic ELO Calculation (Anti-Spoof)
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
        player1_finished = true
    WHERE id = p_match_id
    RETURNING * INTO v_m;
  ELSIF v_uid = v_m.player2_id AND NOT v_m.player2_finished THEN
    UPDATE public.duel_matches
    SET player2_score = v_clean_score,
        player2_stats_json = COALESCE(p_stats_json, '{}'::jsonb),
        player2_finished = true
    WHERE id = p_match_id
    RETURNING * INTO v_m;
  END IF;

  -- If BOTH players finished, compute official ELO deltas on the server!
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

    -- Guarantee at least +-1 on decisive matches
    IF v_winner = v_m.player1_id THEN
      v_d1 := GREATEST(1, v_d1);
      v_d2 := LEAST(-1, v_d2);
    ELSIF v_winner = v_m.player2_id THEN
      v_d2 := GREATEST(1, v_d2);
      v_d1 := LEAST(-1, v_d1);
    END IF;

    -- Commit ONLY the played mode's ELO column!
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

-- 10. RPC: Separate ELO Leaderboards per Mode ('marathon' | 'single' | 'sprint')
CREATE OR REPLACE FUNCTION public.get_elo_leaderboard(
  p_mode text,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  user_id uuid,
  nickname text,
  elo integer,
  wins integer,
  losses integer,
  draws integer,
  updated_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    pe.user_id,
    pe.nickname,
    CASE p_mode
      WHEN 'marathon' THEN pe.elo_marathon
      WHEN 'single' THEN pe.elo_single
      ELSE pe.elo_sprint
    END AS elo,
    CASE p_mode
      WHEN 'marathon' THEN pe.wins_marathon
      WHEN 'single' THEN pe.wins_single
      ELSE pe.wins_sprint
    END AS wins,
    CASE p_mode
      WHEN 'marathon' THEN pe.losses_marathon
      WHEN 'single' THEN pe.losses_single
      ELSE pe.losses_sprint
    END AS losses,
    CASE p_mode
      WHEN 'marathon' THEN pe.draws_marathon
      WHEN 'single' THEN pe.draws_single
      ELSE pe.draws_sprint
    END AS draws,
    pe.updated_at
  FROM public.player_elos pe
  WHERE (
    CASE p_mode
      WHEN 'marathon' THEN (pe.wins_marathon + pe.losses_marathon + pe.draws_marathon)
      WHEN 'single' THEN (pe.wins_single + pe.losses_single + pe.draws_single)
      ELSE (pe.wins_sprint + pe.losses_sprint + pe.draws_sprint)
    END
  ) > 0
  ORDER BY elo DESC, wins DESC, updated_at ASC
  LIMIT GREATEST(1, LEAST(100, p_limit));
$$;

GRANT EXECUTE ON FUNCTION public.get_my_elo_profile(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_matchmaking_queue(text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_matchmaking_queue() TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_duel_result(uuid, integer, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_elo_leaderboard(text, integer) TO anon, authenticated;
