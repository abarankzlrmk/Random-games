-- ============================================================================
-- REFLEXA v2.2: Async Party / 1v1 Duel Finalization
-- Allows Player A to leave immediately after finishing all rounds, while
-- Player B finishes minutes later and BOTH players' Past Duels history
-- automatically shows the final scores, round stats, and win/loss outcome!
-- Run once in Supabase Dashboard -> SQL Editor (after 20261222_daily_boards_and_duels.sql).
-- ============================================================================

ALTER TABLE public.party_matches
  ADD COLUMN IF NOT EXISTS match_id text,
  ADD COLUMN IF NOT EXISTS is_complete boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS player_key text;

CREATE INDEX IF NOT EXISTS idx_party_matches_match_id
  ON public.party_matches (match_id, played_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_party_matches_user_match
  ON public.party_matches (user_id, match_id)
  WHERE match_id IS NOT NULL;

-- Upsert a player's finished snapshot and keep the latest completed players_json
CREATE OR REPLACE FUNCTION public.record_party_player_finish(
  p_match_id text,
  p_room_code text,
  p_mode text,
  p_outcome text,
  p_self_score integer,
  p_games_json jsonb,
  p_players_json jsonb,
  p_is_complete boolean DEFAULT true,
  p_player_key text DEFAULT NULL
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
    user_id, match_id, room_code, mode, outcome, self_score, games_json, players_json, is_complete, player_key, played_at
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
    now()
  )
  ON CONFLICT (user_id, match_id) WHERE match_id IS NOT NULL
  DO UPDATE SET
    outcome = EXCLUDED.outcome,
    self_score = EXCLUDED.self_score,
    players_json = EXCLUDED.players_json,
    is_complete = EXCLUDED.is_complete,
    player_key = COALESCE(EXCLUDED.player_key, public.party_matches.player_key),
    played_at = GREATEST(public.party_matches.played_at, EXCLUDED.played_at);

  RETURN true;
END;
$$;

-- Fetch the signed-in user's duel history merged with the LATEST final players_json
-- from any other participant who finished the same match_id later!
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
      pm.is_complete AS final_complete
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
    m.played_at
  FROM mine m
  LEFT JOIN latest_by_match l ON l.match_id = m.match_id
  ORDER BY m.played_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.record_party_player_finish(text, text, text, text, integer, jsonb, jsonb, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_party_matches(integer) TO authenticated;
