import { supabase } from '../lib/supabase';

export interface FriendSummary {
  friendId: string;
  username: string;
  totalRating: number;
  gamesPlayed: number;
  eloSingle: number;
  eloMarathon: number;
  eloSprint: number;
}

export interface FriendRequestItem {
  userId: string;
  username: string;
  createdAt: string;
}

export interface FriendRequestsData {
  incoming: FriendRequestItem[];
  outgoing: FriendRequestItem[];
  needsSql?: boolean;
}

function isMissingRpcError(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = err.code || '';
  const msg = (err.message || '').toLowerCase();
  return code === 'PGRST202' || code === '42883' || msg.includes('could not find');
}

export async function fetchMyFriends(): Promise<FriendSummary[]> {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase.rpc('get_my_friends_summary');
    if (!error && Array.isArray(data)) {
      return (
        data as Array<{
          friend_id: string;
          username: string;
          total_rating: number;
          games_played: number;
          elo_single: number;
          elo_marathon: number;
          elo_sprint: number;
        }>
      ).map((r) => ({
        friendId: r.friend_id,
        username: r.username,
        totalRating: Number(r.total_rating) || 0,
        gamesPlayed: Number(r.games_played) || 0,
        eloSingle: Number(r.elo_single) || 1000,
        eloMarathon: Number(r.elo_marathon) || 1000,
        eloSprint: Number(r.elo_sprint) || 1000,
      }));
    }
  } catch {
    // ignore before v4 migration
  }
  return [];
}

export async function fetchFriendRequests(): Promise<FriendRequestsData> {
  if (!supabase) return { incoming: [], outgoing: [] };
  try {
    const { data, error } = await supabase.rpc('get_my_friend_requests');
    if (error) {
      if (isMissingRpcError(error)) {
        return { incoming: [], outgoing: [], needsSql: true };
      }
      return { incoming: [], outgoing: [] };
    }
    const raw = (data ?? {}) as {
      incoming?: Array<{ user_id: string; username: string; created_at: string }>;
      outgoing?: Array<{ user_id: string; username: string; created_at: string }>;
    };
    return {
      incoming: (raw.incoming ?? []).map((r) => ({
        userId: r.user_id,
        username: r.username,
        createdAt: r.created_at,
      })),
      outgoing: (raw.outgoing ?? []).map((r) => ({
        userId: r.user_id,
        username: r.username,
        createdAt: r.created_at,
      })),
    };
  } catch {
    return { incoming: [], outgoing: [] };
  }
}

export async function sendFriendRequest(username: string): Promise<{
  ok: boolean;
  status?: 'pending' | 'accepted';
  friendId?: string;
  username?: string;
  error?: string;
  needsSql?: boolean;
}> {
  if (!supabase) return { ok: false, error: 'offline' };
  try {
    const { data, error } = await supabase.rpc('send_friend_request', {
      p_username: username.trim(),
    });
    if (error) {
      if (isMissingRpcError(error)) {
        return { ok: false, error: 'needs_sql', needsSql: true };
      }
      return { ok: false, error: error.message };
    }
    if (data && typeof data === 'object') {
      const d = data as {
        ok?: boolean;
        status?: 'pending' | 'accepted';
        friendId?: string;
        username?: string;
        error?: string;
      };
      return {
        ok: Boolean(d.ok),
        status: d.status,
        friendId: d.friendId,
        username: d.username,
        error: d.error,
      };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'network_error' };
  }
  return { ok: false, error: 'unknown' };
}

export async function respondFriendRequest(
  requesterId: string,
  accept: boolean
): Promise<{ ok: boolean; status?: 'accepted' | 'declined'; username?: string }> {
  if (!supabase) return { ok: false };
  try {
    const { data, error } = await supabase.rpc('respond_friend_request', {
      p_requester_id: requesterId,
      p_accept: accept,
    });
    if (error || !data || typeof data !== 'object') return { ok: false };
    const d = data as { ok?: boolean; status?: 'accepted' | 'declined'; username?: string };
    return { ok: Boolean(d.ok), status: d.status, username: d.username };
  } catch {
    return { ok: false };
  }
}

export async function cancelFriendRequest(targetId: string): Promise<boolean> {
  if (!supabase) return false;
  try {
    const { data, error } = await supabase.rpc('cancel_friend_request', {
      p_target_id: targetId,
    });
    return !error && Boolean(data);
  } catch {
    return false;
  }
}

export async function removeFriend(friendId: string, selfUserId: string): Promise<boolean> {
  if (!supabase) return false;
  try {
    const { error: rpcErr, data } = await supabase.rpc('remove_friend_mutual', {
      p_friend_id: friendId,
    });
    if (!rpcErr) return Boolean(data);
    // Legacy fallback if v6 migration hasn't run yet
    const { error } = await supabase
      .from('friendships')
      .delete()
      .eq('user_id', selfUserId)
      .eq('friend_id', friendId);
    return !error;
  } catch {
    return false;
  }
}
