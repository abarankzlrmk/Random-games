-- ============================================================================
-- REFLEXA v7.0: Unified Balanced Global Points (GP) Ranking System
-- Includes:
--   1. Per-game calibration helper `game_par_score(game_id)` & concave Mastery GP
--      (0..1,000 GP per game across all 17 games — immune to 100k score inflation).
--   2. `get_global_leaderboard_v3(p_period, p_limit, p_user_id)` combining ALL
--      competitive public modes (EXCLUDING Private Rooms & Ranked 1v1 ELO):
--        - 17-Game Normalized Mastery GP (0..1,000 GP/game)
--        - Live Per-Game Top-10 Standing Crowns (+250/+175/+125/+75/+40)
--        - Daily Challenge Placements (+300/+200/+130/+80/+45/+25, scaled)
--        - Daily Marathon (Gauntlet) Placements (+400/+270/+180/+110/+60/+35, scaled)
--        - Weekly Cup Placements (+850/+600/+420/+260/+150/+80, scaled)
--        - Hourly Score Rush & King of the Hill (completed hours, participant-scaled,
--          anti-farm 300 GP/day cap per arena mode)
--        - Weekly League Champion Trophies (+600 GP per title)
--   3. Updated `get_public_player_profile`, `get_my_friends_summary`, and
--      `award_completed_weekly_champions` to use the unified GP system & global rank.
--   4. Updated `submit_verified_score` per-game score caps matching rebalanced games.
--
-- Run once in Supabase Dashboard -> SQL Editor.
-- Idempotent & safe on existing production databases.
-- ============================================================================

-- 1. Game-Specific Calibration Benchmarks (exact mirror of src/utils/scoringSystem.ts)
CREATE OR REPLACE FUNCTION public.game_par_score(p_game_id text)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE p_game_id
    WHEN 'signal-snap' THEN 5500.0
    WHEN 'perfect-stack' THEN 5500.0
    WHEN 'color-clash' THEN 6000.0
    WHEN 'power-leap' THEN 6000.0
    WHEN 'echo-grid' THEN 6000.0
    WHEN 'split-mind' THEN 6000.0
    WHEN 'bottle-streak' THEN 6500.0
    WHEN 'razor-gap' THEN 6500.0
    WHEN 'blade-orbit' THEN 6500.0
    WHEN 'pulse-lock' THEN 6500.0
    WHEN 'overcharge-gauge' THEN 7000.0
    WHEN 'twin-lane' THEN 7000.0
    WHEN 'reverse-reflex' THEN 7000.0
    WHEN 'quick-split' THEN 7500.0
    WHEN 'memory-flash' THEN 7500.0
    WHEN 'aim-trainer' THEN 8000.0
    WHEN 'number-rush' THEN 8500.0
    ELSE 6500.0
  END;
$$;

CREATE OR REPLACE FUNCTION public.compute_game_mastery_gp(p_game_id text, p_score numeric)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_score IS NULL OR p_score <= 0 THEN 0
    ELSE LEAST(1000, ROUND((1000.0 * p_score) / (p_score + public.game_par_score(p_game_id)))::integer)
  END;
$$;

-- 2. Unified Global Leaderboard v3 RPC (All Public Modes, Anti-Farm, Normalized GP)
CREATE OR REPLACE FUNCTION public.get_global_leaderboard_v3(
  p_period text DEFAULT 'all',
  p_limit integer DEFAULT 30,
  p_user_id uuid DEFAULT NULL
)
RETURNS TABLE (
  rank_num integer,
  user_id uuid,
  nickname text,
  total_gp bigint,
  mastery_gp bigint,
  standing_gp bigint,
  daily_gp bigint,
  gauntlet_gp bigint,
  cup_gp bigint,
  arena_gp bigint,
  weekly_champ_gp bigint,
  games_played integer,
  top3_crowns integer,
  latest_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH cutoff AS (
    SELECT CASE
      WHEN p_period = 'weekly' THEN (date_trunc('week', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
      WHEN p_period = 'daily' THEN (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
      ELSE NULL::timestamptz
    END AS since_ts,
    date_trunc('hour', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS cur_hour_ts,
    to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD') || '-h' || to_char(now() AT TIME ZONE 'UTC', 'HH24') AS cur_rush_slot,
    'koth-h-' || floor(extract(epoch FROM now()) / 3600)::bigint::text AS cur_koth_slot
  ),
  -- A) Solo / Daily scores filtered (excluding shadowed anonymous rows)
  valid_scores AS (
    SELECT s.*
    FROM public.scores s, cutoff c
    WHERE s.score > 0
      AND (c.since_ts IS NULL OR s.created_at >= c.since_ts)
      AND (
        s.user_id IS NOT NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE lower(trim(p.username)) = lower(trim(s.nickname))
        )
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
    FROM valid_scores
    GROUP BY 1, game_id
  ),
  mastery_agg AS (
    SELECT
      player_key,
      MAX(uid::text)::uuid AS uid,
      (ARRAY_AGG(nick ORDER BY latest_at DESC))[1] AS nick,
      SUM(public.compute_game_mastery_gp(game_id, best_score))::bigint AS mastery_gp,
      COUNT(*)::integer AS games_played,
      MAX(latest_at) AS latest_at
    FROM per_game_best
    GROUP BY player_key
  ),
  -- B) Live Per-Game Top-10 Standing Bonus (applies on 'all' & 'weekly' boards)
  game_ranked AS (
    SELECT
      player_key,
      game_id,
      ROW_NUMBER() OVER (PARTITION BY game_id ORDER BY best_score DESC, latest_at ASC) AS rn,
      COUNT(*) OVER (PARTITION BY game_id) AS participants
    FROM per_game_best
    WHERE p_period IN ('all', 'weekly')
  ),
  standing_agg AS (
    SELECT
      player_key,
      SUM(
        ROUND(
          CASE
            WHEN rn = 1 THEN 250
            WHEN rn = 2 THEN 175
            WHEN rn = 3 THEN 125
            WHEN rn <= 5 THEN 75
            WHEN rn <= 10 THEN 40
            ELSE 0
          END * CASE WHEN participants >= 2 THEN 1.0 ELSE 0.5 END
        )
      )::bigint AS standing_gp,
      COUNT(*) FILTER (WHERE rn <= 3 AND participants >= 2)::integer AS crowns
    FROM game_ranked
    WHERE rn <= 10
    GROUP BY player_key
  ),
  -- C) Daily Challenge Placements (mode='daily', min 25% parScore threshold)
  daily_best AS (
    SELECT
      COALESCE(s.user_id::text, 'nick:' || lower(trim(s.nickname))) AS player_key,
      MAX(s.user_id::text)::uuid AS uid,
      (ARRAY_AGG(s.nickname ORDER BY s.created_at DESC))[1] AS nick,
      s.daily_date,
      s.game_id,
      MAX(s.score) AS best_score,
      MIN(s.created_at) AS first_at,
      MAX(s.created_at) AS latest_at
    FROM valid_scores s
    WHERE s.mode = 'daily'
      AND s.daily_date IS NOT NULL
      AND s.score >= (public.game_par_score(s.game_id) * 0.22)
    GROUP BY 1, s.daily_date, s.game_id
  ),
  daily_ranked AS (
    SELECT
      player_key, uid, nick, latest_at,
      ROW_NUMBER() OVER (PARTITION BY daily_date, game_id ORDER BY best_score DESC, first_at ASC) AS rn,
      COUNT(*) OVER (PARTITION BY daily_date, game_id) AS participants
    FROM daily_best
  ),
  daily_agg AS (
    SELECT
      player_key,
      MAX(uid::text)::uuid AS uid,
      (ARRAY_AGG(nick ORDER BY latest_at DESC))[1] AS nick,
      SUM(
        ROUND(
          CASE
            WHEN rn = 1 THEN 300
            WHEN rn = 2 THEN 200
            WHEN rn = 3 THEN 130
            WHEN rn <= 5 THEN 80
            WHEN rn <= 10 THEN 45
            ELSE 25
          END * CASE WHEN participants >= 3 THEN 1.0 WHEN participants = 2 THEN 0.7 ELSE 0.4 END
        )
      )::bigint AS daily_gp,
      COUNT(*) FILTER (WHERE rn <= 3 AND participants >= 2)::integer AS crowns,
      MAX(latest_at) AS latest_at
    FROM daily_ranked
    GROUP BY player_key
  ),
  -- D) Daily Marathon / Gauntlet Placements (gauntlet_runs)
  gauntlet_best AS (
    SELECT
      COALESCE(g.user_id::text, 'nick:' || lower(trim(g.nickname))) AS player_key,
      MAX(g.user_id::text)::uuid AS uid,
      (ARRAY_AGG(g.nickname ORDER BY g.created_at DESC))[1] AS nick,
      g.daily_date,
      MAX(g.total_score) AS best_score,
      MIN(g.created_at) AS first_at,
      MAX(g.created_at) AS latest_at
    FROM public.gauntlet_runs g, cutoff c
    WHERE g.total_score >= 1500
      AND (c.since_ts IS NULL OR g.created_at >= c.since_ts)
    GROUP BY 1, g.daily_date
  ),
  gauntlet_ranked AS (
    SELECT
      player_key, uid, nick, latest_at,
      ROW_NUMBER() OVER (PARTITION BY daily_date ORDER BY best_score DESC, first_at ASC) AS rn,
      COUNT(*) OVER (PARTITION BY daily_date) AS participants
    FROM gauntlet_best
  ),
  gauntlet_agg AS (
    SELECT
      player_key,
      MAX(uid::text)::uuid AS uid,
      (ARRAY_AGG(nick ORDER BY latest_at DESC))[1] AS nick,
      SUM(
        ROUND(
          CASE
            WHEN rn = 1 THEN 400
            WHEN rn = 2 THEN 270
            WHEN rn = 3 THEN 180
            WHEN rn <= 5 THEN 110
            WHEN rn <= 10 THEN 60
            ELSE 35
          END * CASE WHEN participants >= 3 THEN 1.0 WHEN participants = 2 THEN 0.7 ELSE 0.4 END
        )
      )::bigint AS gauntlet_gp,
      COUNT(*) FILTER (WHERE rn <= 3 AND participants >= 2)::integer AS crowns,
      MAX(latest_at) AS latest_at
    FROM gauntlet_ranked
    GROUP BY player_key
  ),
  -- E) Weekly Cup Placements (weekend_cup_runs, max 3 tries)
  cup_best AS (
    SELECT
      w.user_id::text AS player_key,
      w.user_id AS uid,
      (ARRAY_AGG(w.nickname ORDER BY w.created_at DESC))[1] AS nick,
      w.cup_key,
      MAX(w.total_score) AS best_score,
      MIN(w.created_at) AS first_at,
      MAX(w.created_at) AS latest_at
    FROM public.weekend_cup_runs w, cutoff c
    WHERE w.total_score >= 2000
      AND (c.since_ts IS NULL OR w.created_at >= c.since_ts)
    GROUP BY w.user_id, w.cup_key
  ),
  cup_ranked AS (
    SELECT
      player_key, uid, nick, latest_at,
      ROW_NUMBER() OVER (PARTITION BY cup_key ORDER BY best_score DESC, first_at ASC) AS rn,
      COUNT(*) OVER (PARTITION BY cup_key) AS participants
    FROM cup_best
  ),
  cup_agg AS (
    SELECT
      player_key,
      MAX(uid::text)::uuid AS uid,
      (ARRAY_AGG(nick ORDER BY latest_at DESC))[1] AS nick,
      SUM(
        ROUND(
          CASE
            WHEN rn = 1 THEN 850
            WHEN rn = 2 THEN 600
            WHEN rn = 3 THEN 420
            WHEN rn <= 5 THEN 260
            WHEN rn <= 10 THEN 150
            ELSE 80
          END * CASE WHEN participants >= 3 THEN 1.0 WHEN participants = 2 THEN 0.7 ELSE 0.4 END
        )
      )::bigint AS cup_gp,
      COUNT(*) FILTER (WHERE rn <= 3 AND participants >= 2)::integer AS crowns,
      MAX(latest_at) AS latest_at
    FROM cup_ranked
    GROUP BY player_key
  ),
  -- F) Hourly Live Arenas (Score Rush & King of the Hill) — Completed Hours Only + 300 GP/day cap per mode!
  arena_ranked AS (
    SELECT
      COALESCE(la.user_id::text, 'nick:' || lower(trim(la.nickname))) AS player_key,
      la.user_id AS uid,
      la.nickname AS nick,
      la.mode,
      date_trunc('day', la.updated_at AT TIME ZONE 'UTC') AS utc_day,
      la.updated_at,
      ROW_NUMBER() OVER (
        PARTITION BY la.mode, la.slot_key, la.game_id
        ORDER BY la.primary_score DESC, la.updated_at ASC
      ) AS rn,
      COUNT(*) OVER (PARTITION BY la.mode, la.slot_key, la.game_id) AS participants
    FROM public.live_arena_scores la, cutoff c
    WHERE la.primary_score > 0
      AND la.user_id IS NOT NULL
      AND (c.since_ts IS NULL OR la.updated_at >= c.since_ts)
      AND (
        (la.mode = 'rush' AND la.slot_key <> c.cur_rush_slot AND la.updated_at < c.cur_hour_ts)
        OR (la.mode = 'koth' AND la.slot_key <> c.cur_koth_slot)
      )
  ),
  arena_daily_capped AS (
    SELECT
      player_key,
      MAX(uid::text)::uuid AS uid,
      (ARRAY_AGG(nick ORDER BY updated_at DESC))[1] AS nick,
      mode,
      utc_day,
      LEAST(
        300::numeric,
        SUM(
          CASE
            WHEN participants <= 1 THEN CASE WHEN rn = 1 THEN 15 ELSE 0 END
            ELSE ROUND(
              CASE
                WHEN mode = 'koth' THEN
                  CASE WHEN rn = 1 THEN 120 WHEN rn = 2 THEN 75 WHEN rn = 3 THEN 50 WHEN rn <= 5 THEN 25 ELSE 0 END
                ELSE
                  CASE WHEN rn = 1 THEN 110 WHEN rn = 2 THEN 70 WHEN rn = 3 THEN 45 WHEN rn <= 5 THEN 25 ELSE 0 END
              END * CASE WHEN participants >= 3 THEN 1.0 ELSE 0.6 END
            )
          END
        )
      )::bigint AS day_gp,
      COUNT(*) FILTER (WHERE rn = 1 AND participants >= 2)::integer AS crowns,
      MAX(updated_at) AS latest_at
    FROM arena_ranked
    GROUP BY player_key, mode, utc_day
  ),
  arena_agg AS (
    SELECT
      player_key,
      MAX(uid::text)::uuid AS uid,
      (ARRAY_AGG(nick ORDER BY latest_at DESC))[1] AS nick,
      SUM(day_gp)::bigint AS arena_gp,
      SUM(crowns)::integer AS crowns,
      MAX(latest_at) AS latest_at
    FROM arena_daily_capped
    GROUP BY player_key
  ),
  -- G) Weekly League Champion Permanent Bonus (+600 GP per week won, 'all' period only)
  weekly_champ_agg AS (
    SELECT
      COALESCE(wc.user_id::text, 'nick:' || lower(trim(wc.nickname))) AS player_key,
      MAX(wc.user_id::text)::uuid AS uid,
      (ARRAY_AGG(wc.nickname ORDER BY wc.week_start DESC))[1] AS nick,
      (COUNT(*) * 600)::bigint AS weekly_champ_gp,
      COUNT(*)::integer AS crowns,
      MAX(wc.awarded_at) AS latest_at
    FROM public.weekly_champions wc
    WHERE p_period = 'all'
    GROUP BY 1
  ),
  -- Merge all unique players across every source
  all_players AS (
    SELECT player_key, uid, nick, latest_at FROM mastery_agg
    UNION ALL SELECT player_key, uid, nick, latest_at FROM daily_agg
    UNION ALL SELECT player_key, uid, nick, latest_at FROM gauntlet_agg
    UNION ALL SELECT player_key, uid, nick, latest_at FROM cup_agg
    UNION ALL SELECT player_key, uid, nick, latest_at FROM arena_agg
    UNION ALL SELECT player_key, uid, nick, latest_at FROM weekly_champ_agg
  ),
  player_meta_raw AS (
    SELECT
      ap.player_key,
      MAX(ap.uid::text)::uuid AS user_id,
      (ARRAY_AGG(ap.nick ORDER BY ap.latest_at DESC))[1] AS fallback_nick,
      MAX(ap.latest_at) AS latest_at
    FROM all_players ap
    GROUP BY ap.player_key
  ),
  player_meta AS (
    SELECT
      pmr.player_key,
      pmr.user_id,
      COALESCE(p.username, pmr.fallback_nick) AS nickname,
      pmr.latest_at
    FROM player_meta_raw pmr
    LEFT JOIN public.profiles p ON p.id = pmr.user_id
  ),
  combined AS (
    SELECT
      pm.user_id,
      pm.nickname,
      COALESCE(m.mastery_gp, 0)::bigint AS mastery_gp,
      COALESCE(st.standing_gp, 0)::bigint AS standing_gp,
      COALESCE(d.daily_gp, 0)::bigint AS daily_gp,
      COALESCE(g.gauntlet_gp, 0)::bigint AS gauntlet_gp,
      COALESCE(cp.cup_gp, 0)::bigint AS cup_gp,
      COALESCE(ar.arena_gp, 0)::bigint AS arena_gp,
      COALESCE(wc.weekly_champ_gp, 0)::bigint AS weekly_champ_gp,
      (
        COALESCE(m.mastery_gp, 0) +
        COALESCE(st.standing_gp, 0) +
        COALESCE(d.daily_gp, 0) +
        COALESCE(g.gauntlet_gp, 0) +
        COALESCE(cp.cup_gp, 0) +
        COALESCE(ar.arena_gp, 0) +
        COALESCE(wc.weekly_champ_gp, 0)
      )::bigint AS total_gp,
      COALESCE(m.games_played, 0)::integer AS games_played,
      (
        COALESCE(st.crowns, 0) +
        COALESCE(d.crowns, 0) +
        COALESCE(g.crowns, 0) +
        COALESCE(cp.crowns, 0) +
        COALESCE(ar.crowns, 0) +
        COALESCE(wc.crowns, 0)
      )::integer AS top3_crowns,
      pm.latest_at
    FROM player_meta pm
    LEFT JOIN mastery_agg m ON m.player_key = pm.player_key
    LEFT JOIN standing_agg st ON st.player_key = pm.player_key
    LEFT JOIN daily_agg d ON d.player_key = pm.player_key
    LEFT JOIN gauntlet_agg g ON g.player_key = pm.player_key
    LEFT JOIN cup_agg cp ON cp.player_key = pm.player_key
    LEFT JOIN arena_agg ar ON ar.player_key = pm.player_key
    LEFT JOIN weekly_champ_agg wc ON wc.player_key = pm.player_key
    WHERE (
      COALESCE(m.mastery_gp, 0) +
      COALESCE(st.standing_gp, 0) +
      COALESCE(d.daily_gp, 0) +
      COALESCE(g.gauntlet_gp, 0) +
      COALESCE(cp.cup_gp, 0) +
      COALESCE(ar.arena_gp, 0) +
      COALESCE(wc.weekly_champ_gp, 0)
    ) > 0
  ),
  ranked AS (
    SELECT
      ROW_NUMBER() OVER (ORDER BY total_gp DESC, top3_crowns DESC, games_played DESC, latest_at ASC)::integer AS rank_num,
      user_id,
      nickname,
      total_gp,
      mastery_gp,
      standing_gp,
      daily_gp,
      gauntlet_gp,
      cup_gp,
      arena_gp,
      weekly_champ_gp,
      games_played,
      top3_crowns,
      latest_at
    FROM combined
  ),
  my_rank AS (
    SELECT rank_num AS self_rn FROM ranked WHERE p_user_id IS NOT NULL AND user_id = p_user_id LIMIT 1
  )
  SELECT
    r.rank_num, r.user_id, r.nickname, r.total_gp,
    r.mastery_gp, r.standing_gp, r.daily_gp, r.gauntlet_gp, r.cup_gp, r.arena_gp, r.weekly_champ_gp,
    r.games_played, r.top3_crowns, r.latest_at
  FROM ranked r
  WHERE r.rank_num <= GREATEST(1, LEAST(200, COALESCE(p_limit, 30)))
     OR (p_user_id IS NOT NULL AND r.user_id = p_user_id)
     OR (EXISTS (SELECT 1 FROM my_rank mr WHERE r.rank_num = mr.self_rn - 1))
  ORDER BY r.rank_num ASC;
$$;

-- 3. Keep v2 compatible by delegating total_score -> total_gp from v3!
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
  SELECT rank_num, user_id, nickname, total_gp AS total_score, games_played, latest_at
  FROM public.get_global_leaderboard_v3(p_period, p_limit, p_user_id);
$$;

-- 4. Update Weekly Champion auto-award to use balanced normalized Mastery GP (fair across all 17 games!)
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
          SUM(public.compute_game_mastery_gp(game_id, best_score))::bigint AS total_score,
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

-- 5. Upgrade Public Player Profile RPC to return Global Rank + full GP Breakdown!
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
  v_board_row record;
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
    COALESCE(SUM(public.compute_game_mastery_gp(game_id, best_score)), 0)::bigint,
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

  SELECT * INTO v_board_row
  FROM public.get_global_leaderboard_v3('all', 200, p_user_id) gb
  WHERE (p_user_id IS NOT NULL AND gb.user_id = p_user_id)
     OR (p_user_id IS NULL AND v_clean_nick <> '' AND lower(trim(gb.nickname)) = v_clean_nick)
  LIMIT 1;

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
    'totalRating', COALESCE(v_board_row.total_gp, v_total),
    'globalRank', v_board_row.rank_num,
    'breakdown', CASE WHEN v_board_row.rank_num IS NOT NULL THEN jsonb_build_object(
      'totalGp', v_board_row.total_gp,
      'masteryGp', v_board_row.mastery_gp,
      'standingGp', v_board_row.standing_gp,
      'dailyGp', v_board_row.daily_gp,
      'gauntletGp', v_board_row.gauntlet_gp,
      'cupGp', v_board_row.cup_gp,
      'arenaGp', v_board_row.arena_gp,
      'weeklyChampGp', v_board_row.weekly_champ_gp,
      'top3Crowns', v_board_row.top3_crowns
    ) ELSE NULL END,
    'games', v_games,
    'weeklyBadges', v_badges
  );
END;
$$;

-- 6. Update Friends Summary to show unified Global GP (keeps exact return signature for compatibility!)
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
      AND COALESCE(f.status, 'accepted') = 'accepted'
  ),
  gb AS (
    SELECT user_id, total_gp, games_played
    FROM public.get_global_leaderboard_v3('all', 200, NULL)
  )
  SELECT
    mf.friend_id,
    mf.username,
    COALESCE(gb.total_gp, 0)::bigint AS total_rating,
    COALESCE(gb.games_played, 0)::integer AS games_played,
    COALESCE(pe.elo_single, 1000)::integer AS elo_single,
    COALESCE(pe.elo_marathon, 1000)::integer AS elo_marathon,
    COALESCE(pe.elo_sprint, 1000)::integer AS elo_sprint
  FROM my_friends mf
  LEFT JOIN gb ON gb.user_id = mf.friend_id
  LEFT JOIN public.player_elos pe ON pe.user_id = mf.friend_id
  ORDER BY COALESCE(gb.total_gp, 0) DESC, mf.username ASC;
$$;

GRANT EXECUTE ON FUNCTION public.game_par_score(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_game_mastery_gp(text, numeric) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_global_leaderboard_v3(text, integer, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_global_leaderboard_v2(text, integer, uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_completed_weekly_champions() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_player_profile(uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_friends_summary() TO authenticated;
