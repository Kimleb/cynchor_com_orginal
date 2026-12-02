'use client';
import React from 'react';
import { usePresence } from './usePresence';
import { reconnectSeconds } from './matchroomLogic';

// Own side is named (green dot connected, grey disconnected, with a reconnect countdown); the opposing side is
// anonymized positional slots with a connected count only — no names, identities or actions.
export function PresenceDots({ matchId }: { matchId: string }) {
  const snapshot = usePresence(matchId);
  if (snapshot === null) return null;
  const oppConnected = snapshot.opposing.filter((o) => o.connected).length;
  return (
    <div data-testid="presence-dots" className="bg-surface border border-border rounded-xl p-3 text-xs space-y-2">
      <div className="text-muted uppercase tracking-wider text-[10px]">Your team</div>
      <ul className="space-y-1">
        {snapshot.own.map((m) => {
          const secs = reconnectSeconds(m.reconnectRemainingMs);
          return (
            <li key={m.userId} className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${m.connected ? 'bg-teal' : 'bg-muted/40'}`} />
              <span className="font-mono">{m.name}</span>
              {!m.connected && secs !== null && <span className="text-coral text-[10px]">reconnecting {secs}s</span>}
            </li>
          );
        })}
        {snapshot.own.length === 0 && <li className="text-muted/60">No teammates yet.</li>}
      </ul>
      <div className="text-muted uppercase tracking-wider text-[10px] pt-1">Opponents</div>
      <div className="flex items-center gap-1.5">
        {snapshot.opposing.map((o) => (
          <span key={o.position} title={`Opponent ${o.position}`} className={`w-2 h-2 rounded-full ${o.connected ? 'bg-coral' : 'bg-muted/40'}`} />
        ))}
        <span className="text-muted ml-1">{oppConnected}/{snapshot.opposing.length} online</span>
      </div>
    </div>
  );
}
