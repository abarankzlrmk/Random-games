-- ============================================================================
-- REFLEXA v3.1: Custom Private Room / 1v1 Lobby Settings Persistence
-- Stores custom room rule config JSON (format, roundCount, orderMode, lifeRule,
-- sprintDurationSec, sprintScoring, seriesBestOf) alongside party_matches.
-- Run once in Supabase Dashboard -> SQL Editor.
-- Idempotent & backward-compatible with existing party_matches rows.
-- ============================================================================

ALTER TABLE public.party_matches
  ADD COLUMN IF NOT EXISTS settings_json jsonb;

DROP FUNCTION IF EXISTS public.record_party_player_finish(text, text, text, text, integer, jsonb, jsonb, boolean, text);

CREATE OR REPLACE FUNCTION public.record_party_player_finish(
  p_match_id text,
  p_room_code text,
  p_mode text,
  p_outcome text,
  p_self_score integer,
  p_games_json jsonb,
  p_players_json jsonb,
  p_is_complete boolean DEFAULT true,
  p_player_key text DEFAULT NULL,
  p_settings_json jsonb DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR coalesce(trim(p_match_id), '') = '' THEN
    RETURN false;
  END IF;

  INSERT INTO public.party_matches (
    user_id, match_id, room_code, mode, outcome, self_score, games_json, players_json, is_complete, player_key, settings_json, played_at
  ) VALUES (
    v_uid,
    p_match_id,
    left(coalesce(p_room_code, 'ROOM'), 10),
    CASE WHEN p_mode = 'party' THEN 'party' ELSE '1v1' END,
    CASE WHEN p_outcome IN ('win', 'loss', 'draw') THEN p_outcome ELSE 'draw' END,
    GREATEST(0, coalesce(p_self_score, 0)),
    COALESCE(p_games_json, '[]'::jsonb),
    COALESCE(p_players_json, '[]'::jsonb),
    COALESCE(p_is_complete, true),
    p_player_key,
    p_settings_json,
    now()
  )
  ON CONFLICT (user_id, match_id) WHERE match_id IS NOT NULL
  DO UPDATE SET
    outcome = EXCLUDED.outcome,
    self_score = EXCLUDED.self_score,
    players_json = EXCLUDED.players_json,
    is_complete = EXCLUDED.is_complete,
    player_key = COALESCE(EXCLUDED.player_key, public.party_matches.player_key),
    settings_json = COALESCE(EXCLUDED.settings_json, public.party_matches.settings_json),
    played_at = GREATEST(public.party_matches.played_at, EXCLUDED.played_at);

  RETURN true;
END;
$$;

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
  latest_by_match AS (
    SELECT DISTINCT ON (pm.match_id)
      pm.match_id,
      pm.players_json AS final_players,
      pm.is_complete AS final_complete,
      pm.settings_json AS final_settings
    FROM public.party_matches pm
    WHERE pm.match_id IS NOT NULL
      AND pm.match_id IN (SELECT m.match_id FROM mine m WHERE m.match_id IS NOT NULL)
    ORDER BY pm.match_id, pm.is_complete DESC, pm.played_at DESC
  )
  SELECT
    m.id,
    m.match_id,
    m.room_code,
    m.mode,
    m.outcome,
    m.self_score,
    m.games_json,
    COALESCE(l.final_players, m.players_json) AS players_json,
    COALESCE(l.final_complete, m.is_complete) AS is_complete,
    m.player_key,
    COALESCE(l.final_settings, m.settings_json) AS settings_json,
    m.played_at
  FROM mine m
  LEFT JOIN latest_by_match l ON l.match_id = m.match_id
  ORDER BY m.played_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.record_party_player_finish(text, text, text, text, integer, jsonb, jsonb, boolean, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_party_matches(integer) TO authenticated;
