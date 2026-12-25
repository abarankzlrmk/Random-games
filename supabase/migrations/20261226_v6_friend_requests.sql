-- ============================================================================
-- REFLEXA v6.0: Mutual Friend Requests (Request -> Accept / Decline)
-- Fixes:
--   Previously add_friend_by_username inserted one-way friendships immediately
--   with no request/approval flow. This migration adds status ('pending' |
--   'accepted') and full mutual request/accept/decline/remove RPCs.
--
-- Run once in Supabase Dashboard -> SQL Editor.
-- Idempotent & safe on existing production databases.
-- ============================================================================

ALTER TABLE public.friendships
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'accepted';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.friendships'::regclass
      AND conname = 'friendships_status_check'
  ) THEN
    ALTER TABLE public.friendships
      ADD CONSTRAINT friendships_status_check CHECK (status IN ('pending', 'accepted'));
  END IF;
END $$;

-- Ensure existing accepted friendships are mutual on both accounts
INSERT INTO public.friendships (user_id, friend_id, status)
SELECT f.friend_id, f.user_id, 'accepted'
FROM public.friendships f
WHERE f.status = 'accepted'
  AND NOT EXISTS (
    SELECT 1 FROM public.friendships r
    WHERE r.user_id = f.friend_id AND r.friend_id = f.user_id
  )
ON CONFLICT (user_id, friend_id) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_friendships_friend_status
  ON public.friendships (friend_id, status);

-- Update RLS policies so recipients can view incoming requests
DROP POLICY IF EXISTS friendships_own_all ON public.friendships;
DROP POLICY IF EXISTS friendships_select_involved ON public.friendships;
DROP POLICY IF EXISTS friendships_insert_own ON public.friendships;
DROP POLICY IF EXISTS friendships_delete_involved ON public.friendships;

CREATE POLICY friendships_select_involved ON public.friendships
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR auth.uid() = friend_id);

CREATE POLICY friendships_insert_own ON public.friendships
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND status = 'pending');

CREATE POLICY friendships_delete_involved ON public.friendships
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id OR auth.uid() = friend_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.friendships TO authenticated;

-- 1. Send a friend request (auto-accepts mutually if the target already requested us)
CREATE OR REPLACE FUNCTION public.send_friend_request(p_username text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean text := trim(coalesce(p_username, ''));
  v_target record;
  v_existing_out text;
  v_existing_in text;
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

  SELECT status INTO v_existing_out
  FROM public.friendships
  WHERE user_id = v_uid AND friend_id = v_target.id
  LIMIT 1;

  SELECT status INTO v_existing_in
  FROM public.friendships
  WHERE user_id = v_target.id AND friend_id = v_uid
  LIMIT 1;

  IF v_existing_out = 'accepted' AND v_existing_in = 'accepted' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_friends', 'username', v_target.username);
  END IF;

  -- If the other player already sent us a pending request, accept both sides mutually!
  IF v_existing_in = 'pending' THEN
    UPDATE public.friendships
    SET status = 'accepted'
    WHERE user_id = v_target.id AND friend_id = v_uid;

    INSERT INTO public.friendships (user_id, friend_id, status)
    VALUES (v_uid, v_target.id, 'accepted')
    ON CONFLICT (user_id, friend_id) DO UPDATE SET status = 'accepted';

    RETURN jsonb_build_object('ok', true, 'status', 'accepted', 'friendId', v_target.id, 'username', v_target.username);
  END IF;

  IF v_existing_out = 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'already_sent', 'username', v_target.username);
  END IF;

  -- Clean up any stale one-way row and create fresh pending request
  DELETE FROM public.friendships WHERE user_id = v_uid AND friend_id = v_target.id;

  INSERT INTO public.friendships (user_id, friend_id, status)
  VALUES (v_uid, v_target.id, 'pending');

  RETURN jsonb_build_object('ok', true, 'status', 'pending', 'friendId', v_target.id, 'username', v_target.username);
END;
$$;

-- Keep legacy RPC name pointing to send_friend_request so older clients can never bypass consent
CREATE OR REPLACE FUNCTION public.add_friend_by_username(p_username text)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.send_friend_request(p_username);
$$;

-- 2. Accept or decline an incoming friend request
CREATE OR REPLACE FUNCTION public.respond_friend_request(
  p_requester_id uuid,
  p_accept boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req_name text;
BEGIN
  IF v_uid IS NULL OR p_requester_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'auth_required');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.friendships
    WHERE user_id = p_requester_id AND friend_id = v_uid AND status = 'pending'
  ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'request_not_found');
  END IF;

  IF p_accept THEN
    UPDATE public.friendships
    SET status = 'accepted'
    WHERE user_id = p_requester_id AND friend_id = v_uid;

    INSERT INTO public.friendships (user_id, friend_id, status)
    VALUES (v_uid, p_requester_id, 'accepted')
    ON CONFLICT (user_id, friend_id) DO UPDATE SET status = 'accepted';

    SELECT username INTO v_req_name FROM public.profiles WHERE id = p_requester_id LIMIT 1;
    RETURN jsonb_build_object('ok', true, 'status', 'accepted', 'username', coalesce(v_req_name, ''));
  ELSE
    DELETE FROM public.friendships
    WHERE user_id = p_requester_id AND friend_id = v_uid AND status = 'pending';

    RETURN jsonb_build_object('ok', true, 'status', 'declined');
  END IF;
END;
$$;

-- 3. Cancel outgoing pending request
CREATE OR REPLACE FUNCTION public.cancel_friend_request(p_target_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_target_id IS NULL THEN
    RETURN false;
  END IF;
  DELETE FROM public.friendships
  WHERE user_id = v_uid AND friend_id = p_target_id AND status = 'pending';
  RETURN FOUND;
END;
$$;

-- 4. Remove friendship mutually from both accounts
CREATE OR REPLACE FUNCTION public.remove_friend_mutual(p_friend_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_friend_id IS NULL THEN
    RETURN false;
  END IF;
  DELETE FROM public.friendships
  WHERE (user_id = v_uid AND friend_id = p_friend_id)
     OR (user_id = p_friend_id AND friend_id = v_uid);
  RETURN FOUND;
END;
$$;

-- 5. Fetch incoming & outgoing pending requests
CREATE OR REPLACE FUNCTION public.get_my_friend_requests()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'incoming', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', f.user_id,
        'username', p.username,
        'created_at', f.created_at
      ) ORDER BY f.created_at DESC)
      FROM public.friendships f
      JOIN public.profiles p ON p.id = f.user_id
      WHERE f.friend_id = auth.uid() AND f.status = 'pending'
    ), '[]'::jsonb),
    'outgoing', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', f.friend_id,
        'username', p.username,
        'created_at', f.created_at
      ) ORDER BY f.created_at DESC)
      FROM public.friendships f
      JOIN public.profiles p ON p.id = f.friend_id
      WHERE f.user_id = auth.uid() AND f.status = 'pending'
    ), '[]'::jsonb)
  );
$$;

-- 6. Only return mutually accepted friends in get_my_friends_summary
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
    WHERE f.user_id = auth.uid() AND f.status = 'accepted'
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

GRANT EXECUTE ON FUNCTION public.send_friend_request(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_friend_by_username(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.respond_friend_request(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_friend_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_friend_mutual(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_friend_requests() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_friends_summary() TO authenticated;
