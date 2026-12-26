import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

export interface DuelInvitePayload {
  id: string;
  fromUserId: string;
  fromName: string;
  roomCode: string;
  sentAt: number;
}

export interface DuelInviteResponsePayload {
  inviteId: string;
  fromUserId: string;
  fromName: string;
  roomCode: string;
  accepted: boolean;
}

const ONLINE_PRESENCE_TOPIC = 'reflexa-online-users';

let onlineUsers = new Set<string>();
let presenceSynced = false;
let presenceChannel: RealtimeChannel | null = null;
let presenceUserId: string | null = null;
const onlineListeners = new Set<(ids: Set<string>, synced: boolean) => void>();

function emitOnlineUsers(): void {
  const snapshot = new Set(onlineUsers);
  for (const cb of onlineListeners) {
    cb(snapshot, presenceSynced);
  }
}

export function getOnlineUserIds(): Set<string> {
  return new Set(onlineUsers);
}

export function hasOnlinePresenceSynced(): boolean {
  return presenceSynced;
}

export function isUserOnline(userId: string | null | undefined): boolean {
  if (!userId) return false;
  return onlineUsers.has(userId);
}

export function subscribeToOnlineUsers(
  cb: (ids: Set<string>, synced: boolean) => void
): () => void {
  onlineListeners.add(cb);
  cb(new Set(onlineUsers), presenceSynced);
  return () => {
    onlineListeners.delete(cb);
  };
}

function startOnlinePresence(userId: string, username?: string | null): () => void {
  if (!supabase || !userId) return () => {};

  if (presenceChannel && presenceUserId === userId) {
    return () => {};
  }

  // Clean up any previous/stale presence channels
  if (presenceChannel) {
    void presenceChannel.untrack();
    void supabase.removeChannel(presenceChannel);
    presenceChannel = null;
  }
  const stale = supabase
    .getChannels()
    .filter(
      (c) =>
        c.topic === `realtime:${ONLINE_PRESENCE_TOPIC}` ||
        c.topic === ONLINE_PRESENCE_TOPIC
    );
  for (const ch of stale) {
    void supabase.removeChannel(ch);
  }

  presenceUserId = userId;
  presenceSynced = false;

  const channel = supabase.channel(ONLINE_PRESENCE_TOPIC, {
    config: { presence: { key: userId } },
  });

  const syncOnline = () => {
    const state = channel.presenceState<{ userId?: string; onlineAt?: number }>();
    const next = new Set<string>();
    for (const [key, metas] of Object.entries(state)) {
      if (metas && metas.length > 0) {
        const uid = metas[0]?.userId || key;
        if (uid) next.add(uid);
      }
    }
    // Self is always online while subscribed
    next.add(userId);
    onlineUsers = next;
    presenceSynced = true;
    emitOnlineUsers();
  };

  channel
    .on('presence', { event: 'sync' }, syncOnline)
    .on('presence', { event: 'join' }, syncOnline)
    .on('presence', { event: 'leave' }, syncOnline)
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel.track({
          userId,
          name: (username || 'Player').slice(0, 14),
          onlineAt: Date.now(),
        });
      }
    });

  const handlePageHide = () => {
    void channel.untrack();
  };
  window.addEventListener('pagehide', handlePageHide);

  presenceChannel = channel;

  return () => {
    window.removeEventListener('pagehide', handlePageHide);
    if (presenceChannel === channel) {
      void channel.untrack();
      void supabase?.removeChannel(channel);
      presenceChannel = null;
      presenceUserId = null;
      onlineUsers = new Set();
      presenceSynced = false;
      emitOnlineUsers();
    }
  };
}

function getInviteTopic(userId: string): string {
  return `reflexa-invite-${userId}`;
}

export function generateInviteRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

async function sendBroadcastOnce(
  targetUserId: string,
  event: string,
  payload: unknown
): Promise<boolean> {
  if (!supabase || !targetUserId) return false;
  const topic = getInviteTopic(targetUserId);
  const channel = supabase.channel(topic);

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      void supabase?.removeChannel(channel);
      resolve(ok);
    };

    const timer = window.setTimeout(() => finish(false), 3500);

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        void channel
          .send({
            type: 'broadcast',
            event,
            payload,
          })
          .then((res) => {
            window.clearTimeout(timer);
            window.setTimeout(() => finish(res === 'ok'), 200);
          })
          .catch(() => {
            window.clearTimeout(timer);
            finish(false);
          });
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        window.clearTimeout(timer);
        finish(false);
      }
    });
  });
}

export async function sendDuelInvite(params: {
  inviteId: string;
  targetUserId: string;
  fromUserId: string;
  fromName: string;
  roomCode: string;
}): Promise<boolean> {
  const payload: DuelInvitePayload = {
    id: params.inviteId,
    fromUserId: params.fromUserId,
    fromName: (params.fromName || 'Oyuncu').slice(0, 14),
    roomCode: params.roomCode.toUpperCase(),
    sentAt: Date.now(),
  };
  return sendBroadcastOnce(params.targetUserId, 'duel_invite', payload);
}

export async function sendDuelInviteResponse(params: {
  targetUserId: string;
  inviteId: string;
  fromUserId: string;
  fromName: string;
  roomCode: string;
  accepted: boolean;
}): Promise<boolean> {
  const payload: DuelInviteResponsePayload = {
    inviteId: params.inviteId,
    fromUserId: params.fromUserId,
    fromName: (params.fromName || 'Oyuncu').slice(0, 14),
    roomCode: params.roomCode.toUpperCase(),
    accepted: params.accepted,
  };
  return sendBroadcastOnce(params.targetUserId, 'duel_invite_response', payload);
}

export async function sendDuelInviteCancel(params: {
  targetUserId: string;
  inviteId: string;
  fromUserId: string;
}): Promise<boolean> {
  return sendBroadcastOnce(params.targetUserId, 'duel_invite_cancel', {
    inviteId: params.inviteId,
    fromUserId: params.fromUserId,
  });
}

export async function sendFriendRequestPing(targetUserId: string, fromName: string): Promise<void> {
  if (!supabase || !targetUserId) return;
  void sendBroadcastOnce(targetUserId, 'friend_request', {
    fromName: (fromName || 'Oyuncu').slice(0, 14),
    sentAt: Date.now(),
  });
}

export function subscribeToDuelInvites(
  userId: string,
  onInvite: (invite: DuelInvitePayload) => void,
  onFriendRequestPing?: (fromName: string) => void,
  callbacks?: {
    username?: string | null;
    onInviteResponse?: (res: DuelInviteResponsePayload) => void;
    onInviteCancel?: (inviteId: string) => void;
  }
): () => void {
  if (!supabase || !userId) return () => {};

  const stopPresence = startOnlinePresence(userId, callbacks?.username);

  const topic = getInviteTopic(userId);
  const stale = supabase
    .getChannels()
    .filter((c) => c.topic === `realtime:${topic}` || c.topic === topic);
  for (const ch of stale) {
    void supabase.removeChannel(ch);
  }

  const channel: RealtimeChannel = supabase.channel(topic);
  channel
    .on('broadcast', { event: 'duel_invite' }, (msg) => {
      const p = msg.payload as Partial<DuelInvitePayload> | undefined;
      if (!p || !p.roomCode || !p.fromName || p.fromUserId === userId) return;
      onInvite({
        id: p.id || String(Date.now()),
        fromUserId: p.fromUserId || '',
        fromName: p.fromName.slice(0, 14),
        roomCode: p.roomCode.toUpperCase().slice(0, 8),
        sentAt: Number(p.sentAt) || Date.now(),
      });
    })
    .on('broadcast', { event: 'duel_invite_response' }, (msg) => {
      const p = msg.payload as Partial<DuelInviteResponsePayload> | undefined;
      if (!p || !p.inviteId || !p.roomCode || typeof p.accepted !== 'boolean') return;
      if (p.fromUserId === userId) return;
      callbacks?.onInviteResponse?.({
        inviteId: p.inviteId,
        fromUserId: p.fromUserId || '',
        fromName: (p.fromName || 'Oyuncu').slice(0, 14),
        roomCode: p.roomCode.toUpperCase().slice(0, 8),
        accepted: p.accepted,
      });
    })
    .on('broadcast', { event: 'duel_invite_cancel' }, (msg) => {
      const p = msg.payload as { inviteId?: string } | undefined;
      if (p?.inviteId) {
        callbacks?.onInviteCancel?.(p.inviteId);
      }
    })
    .on('broadcast', { event: 'friend_request' }, (msg) => {
      const p = msg.payload as { fromName?: string } | undefined;
      if (p?.fromName) onFriendRequestPing?.(p.fromName);
    })
    .subscribe();

  return () => {
    stopPresence();
    void supabase?.removeChannel(channel);
  };
}
