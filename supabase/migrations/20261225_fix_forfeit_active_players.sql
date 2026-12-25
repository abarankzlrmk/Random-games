-- ============================================================================
-- REFLEXA AFK Fix: Never forfeit an actively playing opponent!
-- Removes the 45s post-finish forfeit timer for Single/Marathon modes so a
-- skilled player playing 4-5+ minutes without failing is NEVER forfeited.
-- Forfeit is now ONLY granted when:
--   A) Opponent is genuinely disconnected/AFK (>= 20s since last heartbeat), OR
--   B) Mode hard safety cap is exceeded (90s for 30s Sprint, 15m for Single/Marathon).
-- Run once in Supabase Dashboard -> SQL Editor.
-- ============================================================================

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
  v_opp_finished boolean;
  v_opp_last_seen timestamptz;
  v_hard_cap interval;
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
  v_opp_finished := CASE WHEN v_is_p1 THEN v_m.player2_finished ELSE v_m.player1_finished END;
  v_opp_last_seen := CASE WHEN v_is_p1 THEN v_m.player2_last_seen_at ELSE v_m.player1_last_seen_at END;

  IF v_opp_finished THEN
    RETURN jsonb_build_object('error', 'opponent_already_finished');
  END IF;

  -- Condition A: Opponent silent for >= 20 seconds (disconnected / closed tab / backgrounded app)
  IF now() - COALESCE(v_opp_last_seen, v_m.created_at) >= interval '20 seconds' THEN
    v_eligible := true;
  END IF;

  -- Condition B: Mode-aware hard safety cap (90s for 30s Sprint; 15 minutes for Single/Marathon)
  v_hard_cap := CASE WHEN v_m.mode = 'sprint' THEN interval '90 seconds' ELSE interval '15 minutes' END;
  IF now() - v_m.created_at >= v_hard_cap THEN
    v_eligible := true;
  END IF;

  IF NOT v_eligible THEN
    RETURN jsonb_build_object('error', 'opponent_still_active');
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

GRANT EXECUTE ON FUNCTION public.claim_duel_forfeit(uuid) TO authenticated;
