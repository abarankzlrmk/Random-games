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

export async function addFriendByUsername(
  username: string
): Promise<{ ok: boolean; username?: string; error?: string }> {
  if (!supabase) return { ok: false, error: 'offline' };
  try {
    const { data, error } = await supabase.rpc('add_friend_by_username', {
      p_username: username.trim(),
    });
    if (error) return { ok: false, error: error.message };
    if (data && typeof data === 'object') {
      const d = data as { ok?: boolean; username?: string; error?: string };
      return { ok: Boolean(d.ok), username: d.username, error: d.error };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'network_error' };
  }
  return { ok: false, error: 'unknown' };
}

export async function removeFriend(friendId: string, selfUserId: string): Promise<boolean> {
  if (!supabase) return false;
  try {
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
