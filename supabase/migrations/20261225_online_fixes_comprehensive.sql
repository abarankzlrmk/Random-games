-- ============================================================================
-- REFLEXA Online Fixes (Comprehensive Migration)
-- Fixes:
--   1. Missing table GRANT SELECT/INSERT/UPDATE privileges on newer Supabase
--      projects (resolves 42501 permission denied on duel_matches,
--      matchmaking_queue, player_elos, party_matches, gauntlet_runs,
--      weekly_champions — which caused Ranked "Maç yüklenemedi" error!).
--   2. Adds SECURITY DEFINER RPC get_duel_match(p_match_id) for reliable
--      Ranked match loading.
--   3. Upgrades get_my_party_matches() & adds get_party_match_state() to
--      authoritatively MERGE all participants' submitted scores/stats per
--      match_id (fixes score desync & "Solo Run" bug in custom rooms!).
--
-- Run once in Supabase Dashboard -> SQL Editor.
-- Idempotent & safe on existing production databases.
-- ============================================================================

-- ============================================================================
-- 1. EXPLICIT TABLE PRIVILEGES (Required for PostgREST + Supabase Realtime)
-- ============================================================================

GRANT USAGE ON SCHEMA public TO anon, authenticated;

GRANT SELECT ON public.player_elos TO anon, authenticated;
GRANT SELECT ON public.matchmaking_queue TO authenticated;
GRANT SELECT ON public.duel_matches TO authenticated;
GRANT SELECT ON public.weekly_champions TO anon, authenticated;
GRANT SELECT ON public.gauntlet_runs TO anon, authenticated;
GRANT INSERT ON public.gauntlet_runs TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.party_matches TO authenticated;

-- Grant sequence usage if sequences exist
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'gauntlet_runs_id_seq' AND relkind = 'S') THEN
    GRANT USAGE, SELECT ON SEQUENCE public.gauntlet_runs_id_seq TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'party_matches_id_seq' AND relkind = 'S') THEN
    GRANT USAGE, SELECT ON SEQUENCE public.party_matches_id_seq TO authenticated;
  END IF;
END $$;

-- Ensure Realtime is properly configured on matchmaking_queue & duel_matches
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

-- ============================================================================
-- 2. RANKED 1v1: RELIABLE MATCH LOADER RPC (get_duel_match)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_duel_match(p_match_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_row public.duel_matches;
BEGIN
  IF v_uid IS NULL OR p_match_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_row
  FROM public.duel_matches
  WHERE id = p_match_id
    AND (player1_id = v_uid OR player2_id = v_uid OR status = 'completed')
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_duel_match(uuid) TO authenticated;

-- ============================================================================
-- 3. CUSTOM PARTY ROOM: AUTHORITATIVE MULTI-PLAYER MERGE FOR MATCH STATE & HISTORY
-- ============================================================================

-- Helper: merges all submitted party_matches rows for a given match_id into one
-- canonical players_json array where each participant's OWN row is authoritative
-- for their own score, finishedMatch flag, and perGame stats.
CREATE OR REPLACE FUNCTION public.merge_party_match_players(p_match_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row record;
  v_elem jsonb;
  v_pid text;
  v_merged jsonb := '{}'::jsonb;
  v_existing jsonb;
  v_is_authoritative boolean;
  v_existing_auth boolean;
  v_existing_score integer;
  v_new_score integer;
  v_result jsonb := '[]'::jsonb;
BEGIN
  IF coalesce(trim(p_match_id), '') = '' THEN
    RETURN '[]'::jsonb;
  END IF;

  -- Process all rows for this match_id (oldest to newest)
  FOR v_row IN
    SELECT user_id, player_key, self_score, players_json, is_complete, played_at
    FROM public.party_matches
    WHERE match_id = p_match_id
    ORDER BY played_at ASC
  LOOP
    IF jsonb_typeof(v_row.players_json) = 'array' THEN
      FOR v_elem IN SELECT * FROM jsonb_array_elements(v_row.players_json)
      LOOP
        v_pid := coalesce(v_elem->>'id', '');
        IF v_pid = '' THEN
          CONTINUE;
        END IF;

        -- A player's own row is authoritative for their own entry
        v_is_authoritative :=
          (v_row.player_key IS NOT NULL AND v_pid = v_row.player_key)
          OR coalesce((v_elem->>'isSelf')::boolean, false);

        -- Ensure authoritative entry carries the exact self_score and finishedMatch=true
        IF v_is_authoritative THEN
          v_elem := v_elem
            || jsonb_build_object(
              'totalScore', GREATEST(coalesce((v_elem->>'totalScore')::integer, 0), coalesce(v_row.self_score, 0)),
              'finishedMatch', true,
              '_auth', true
            );
        ELSE
          v_elem := v_elem || jsonb_build_object('_auth', false);
        END IF;

        -- Strip per-viewer isSelf flag so each viewer computes it from their own player_key
        v_elem := v_elem - 'isSelf';

        v_existing := v_merged -> v_pid;
        IF v_existing IS NULL THEN
          v_merged := jsonb_set(v_merged, ARRAY[v_pid], v_elem, true);
        ELSE
          v_existing_auth := coalesce((v_existing->>'_auth')::boolean, false);
          v_existing_score := coalesce((v_existing->>'totalScore')::integer, 0);
          v_new_score := coalesce((v_elem->>'totalScore')::integer, 0);

          -- Authoritative row always beats non-authoritative; otherwise prefer higher score / finishedMatch
          IF v_is_authoritative THEN
            v_merged := jsonb_set(v_merged, ARRAY[v_pid], v_elem, true);
          ELSIF NOT v_existing_auth AND (
            coalesce((v_elem->>'finishedMatch')::boolean, false) > coalesce((v_existing->>'finishedMatch')::boolean, false)
            OR v_new_score > v_existing_score
          ) THEN
            v_merged := jsonb_set(v_merged, ARRAY[v_pid], v_elem, true);
          END IF;
        END IF;
      END LOOP;
    END IF;
  END LOOP;

  -- Rebuild sorted array without internal _auth field
  SELECT COALESCE(
    jsonb_agg(
      (val - '_auth')
      ORDER BY coalesce((val->>'totalScore')::integer, 0) DESC, coalesce(val->>'name', '') ASC
    ),
    '[]'::jsonb
  )
  INTO v_result
  FROM jsonb_each(v_merged) AS t(key, val);

  RETURN v_result;
END;
$$;

-- RPC: Live Podium reconciliation — returns merged authoritative players for a match_id
CREATE OR REPLACE FUNCTION public.get_party_match_state(p_match_id text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_players jsonb;
  v_complete boolean;
BEGIN
  IF v_uid IS NULL OR coalesce(trim(p_match_id), '') = '' THEN
    RETURN NULL;
  END IF;

  -- Only allow participants who have saved a row for this match_id
  IF NOT EXISTS (
    SELECT 1 FROM public.party_matches
    WHERE match_id = p_match_id AND user_id = v_uid
  ) THEN
    RETURN NULL;
  END IF;

  v_players := public.merge_party_match_players(p_match_id);
  SELECT NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_players) e
    WHERE coalesce((e->>'isBot')::boolean, false) = false
      AND coalesce((e->>'finishedMatch')::boolean, false) = false
  ) INTO v_complete;

  RETURN jsonb_build_object(
    'matchId', p_match_id,
    'players', v_players,
    'isComplete', COALESCE(v_complete, true)
  );
END;
$$;

-- Upgrade get_my_party_matches to ALWAYS return the authoritatively merged players_json
DROP FUNCTION IF EXISTS public.get_my_party_matches(integer);

CREATE OR REPLACE FUNCTION public.get_my_party_matches(p_limit integer DEFAULT 40)
RETURNS TABLE (
  id bigint,
  match_id text,
  room_code text,
  mode text,
  outcome text,
  self_score integer,
  games_json jsonb,
  players_json jsonb,
  is_complete boolean,
  player_key text,
  settings_json jsonb,
  played_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH mine AS (
    SELECT *
    FROM public.party_matches pm
    WHERE pm.user_id = auth.uid()
    ORDER BY pm.played_at DESC
    LIMIT GREATEST(1, LEAST(100, p_limit))
  ),
  merged AS (
    SELECT
      m.id,
      m.match_id,
      m.room_code,
      m.mode,
      m.outcome,
      m.self_score,
      m.games_json,
      m.players_json,
      CASE
        WHEN m.match_id IS NOT NULL THEN public.merge_party_match_players(m.match_id)
        ELSE m.players_json
      END AS merged_players,
      m.is_complete,
      m.player_key,
      m.settings_json,
      m.played_at
    FROM mine m
  )
  SELECT
    mg.id,
    mg.match_id,
    mg.room_code,
    mg.mode,
    mg.outcome,
    mg.self_score,
    mg.games_json,
    CASE
      WHEN jsonb_typeof(mg.merged_players) = 'array' AND jsonb_array_length(mg.merged_players) > 0
        THEN mg.merged_players
      ELSE mg.players_json
    END AS players_json,
    CASE
      WHEN jsonb_typeof(mg.merged_players) = 'array' AND jsonb_array_length(mg.merged_players) > 0
        THEN NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(mg.merged_players) e
          WHERE coalesce((e->>'isBot')::boolean, false) = false
            AND coalesce((e->>'finishedMatch')::boolean, false) = false
        )
      ELSE mg.is_complete
    END AS is_complete,
    mg.player_key,
    mg.settings_json,
    mg.played_at
  FROM merged mg
  ORDER BY mg.played_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.get_party_match_state(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_party_matches(integer) TO authenticated;
