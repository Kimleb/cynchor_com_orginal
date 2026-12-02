'use client';
import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Crosshair, Shield, Play } from 'lucide-react';
import { CaptainBadge } from './CaptainBadge';
import { SidePicker } from './SidePicker';
import { PresenceDots } from './PresenceDots';
import { ReconnectBanner } from './ReconnectBanner';
import { TeamChat } from './TeamChat';
import { ActivityFeed } from './ActivityFeed';
import { useHeartbeat } from './useHeartbeat';
import { balanceState } from './matchroomLogic';

interface RoomMember { userId: string; name: string; side: 'RED' | 'BLUE' | null; isCaptain: boolean; isOwner: boolean; isSelf: boolean }
interface RoomView {
  sessionId: string;
  status: string;
  queueMode: string;
  teamSize: number;
  timerMinutes: number | null;
  roomCode: string | null;
  ownerUserId: string | null;
  isOwner: boolean;
  selfSide: 'RED' | 'BLUE' | null;
  selfIsCaptain: boolean;
  members: RoomMember[];
  counts: { red: number; blue: number };
}

// The FRIENDLY matchroom: share code, roster with side picks and captain badges, live balance warning, presence
// dots, a reconnect banner for the whole room, and (for the owner) a Start button enabled only when full and
// balanced. Team chat and the activity feed appear once this player has picked a side in a 2v2/3v3 room. When the
// owner starts (status flips to ACTIVE) every member's poll routes them into the live match.
export function MatchroomLobby({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const [room, setRoom] = useState<RoomView | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/matchmaking/room?sessionId=${encodeURIComponent(sessionId)}`);
      const data = await res.json();
      if (data.success) {
        const r = data.room as RoomView;
        setRoom(r);
        if (r.status === 'ACTIVE') router.push(`/range/match/${sessionId}`);
      } else {
        setError(data.error || 'Room unavailable.');
      }
    } catch {
      // keep polling
    }
  }, [sessionId, router]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 2500);
    return () => clearInterval(t);
  }, [refresh]);

  // Heartbeat only once this player has a resolvable side (presence/heartbeat require it).
  useHeartbeat(sessionId, room?.selfSide != null);

  const start = async () => {
    setStarting(true);
    setError('');
    try {
      const res = await fetch('/api/matchmaking/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      });
      const data = await res.json();
      if (data.success) router.push(`/range/match/${sessionId}`);
      else setError(data.error || 'Could not start the match.');
    } catch {
      setError('Network error.');
    } finally {
      setStarting(false);
    }
  };

  if (room === null) {
    return <div className="text-xs text-muted">{error || 'Loading room...'}</div>;
  }

  const balance = balanceState(room.counts.red, room.counts.blue, room.teamSize);
  const showTeamPanels = room.teamSize >= 2 && room.selfSide !== null;
  const bySide = (side: 'RED' | 'BLUE') => room.members.filter((m) => m.side === side);

  return (
    <div className="space-y-4">
      <ReconnectBanner matchId={sessionId} />
      <div className="bg-surface border border-border rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-heading font-bold text-lg">Friendly matchroom</h2>
            <p className="text-xs text-muted">{room.teamSize}v{room.teamSize} · {room.timerMinutes ?? 30} min</p>
          </div>
          {room.roomCode && (
            <button
              onClick={() => navigator.clipboard?.writeText(room.roomCode as string).catch(() => {})}
              className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-border bg-surface-2 font-mono text-sm tracking-widest"
              title="Copy room code"
              data-testid="room-code"
            >
              {room.roomCode}
              <Copy className="w-3.5 h-3.5 text-muted" />
            </button>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          {(['RED', 'BLUE'] as const).map((side) => {
            const Icon = side === 'RED' ? Crosshair : Shield;
            const accent = side === 'RED' ? 'text-coral' : 'text-[#38BDF8]';
            return (
              <div key={side} className="bg-surface-2 border border-border rounded-xl p-3 space-y-2">
                <div className={`flex items-center gap-2 text-xs font-heading font-semibold ${accent}`}>
                  <Icon className="w-4 h-4" /> {side} · {bySide(side).length}/{room.teamSize}
                </div>
                <ul className="space-y-1 text-xs">
                  {bySide(side).map((m) => (
                    <li key={m.userId} className="flex items-center gap-2">
                      <span className="font-mono">{m.name}{m.isSelf && ' (you)'}</span>
                      {m.isOwner && <span className="text-[10px] text-muted">owner</span>}
                      {m.isCaptain && <CaptainBadge />}
                    </li>
                  ))}
                  {bySide(side).length === 0 && <li className="text-muted/60">empty</li>}
                </ul>
              </div>
            );
          })}
        </div>

        {room.members.some((m) => m.side === null) && (
          <p className="text-[11px] text-muted">Waiting on {room.members.filter((m) => m.side === null).length} player(s) to pick a side.</p>
        )}

        <div>
          <div className="text-[10px] uppercase tracking-wider text-muted mb-1.5">Your side</div>
          <SidePicker
            sessionId={sessionId}
            teamSize={room.teamSize}
            red={room.counts.red}
            blue={room.counts.blue}
            selfSide={room.selfSide}
            onPicked={refresh}
          />
        </div>

        {error && <div className="text-xs text-coral" role="alert">{error}</div>}

        {room.isOwner && (
          <button
            onClick={start}
            disabled={!balance.canStart || starting}
            data-testid="start-match"
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-teal text-bg text-xs font-heading font-semibold disabled:opacity-50"
          >
            <Play className="w-4 h-4" />
            {starting ? 'Starting...' : balance.canStart ? 'Start match' : 'Waiting for a full, balanced room'}
          </button>
        )}
        {!room.isOwner && <p className="text-[11px] text-muted text-center">Waiting for the room owner to start the match.</p>}
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <PresenceDots matchId={sessionId} />
        {showTeamPanels && <ActivityFeed matchId={sessionId} />}
      </div>
      {showTeamPanels && <TeamChat matchId={sessionId} isCaptain={room.selfIsCaptain} />}
    </div>
  );
}
