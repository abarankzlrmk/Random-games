import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

export interface DuelInvitePayload {
  id: string;
  fromUserId: string;
  fromName: string;
  roomCode: string;
  sentAt: number;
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

export async function sendDuelInvite(params: {
  targetUserId: string;
  fromUserId: string;
  fromName: string;
  roomCode: string;
}): Promise<boolean> {
  if (!supabase || !params.targetUserId) return false;
  const topic = getInviteTopic(params.targetUserId);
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
        const payload: DuelInvitePayload = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          fromUserId: params.fromUserId,
          fromName: (params.fromName || 'Oyuncu').slice(0, 14),
          roomCode: params.roomCode.toUpperCase(),
          sentAt: Date.now(),
        };
        void channel
          .send({
            type: 'broadcast',
            event: 'duel_invite',
            payload,
          })
          .then((res) => {
            window.clearTimeout(timer);
            // Brief delay so packet flushes before removing channel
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

export function subscribeToDuelInvites(
  userId: string,
  onInvite: (invite: DuelInvitePayload) => void
): () => void {
  if (!supabase || !userId) return () => {};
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
    .subscribe();

  return () => {
    void supabase?.removeChannel(channel);
  };
}
