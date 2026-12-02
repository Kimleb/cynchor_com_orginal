'use client';
import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { usePresence } from './usePresence';
import { reconnectSeconds } from './matchroomLogic';

// Visible to the whole matchroom: a 'Player X: reconnecting in Ns...' line for every disconnected player still
// inside their reconnect window. Own-side players are named; opposing players are anonymized by position.
export function ReconnectBanner({ matchId }: { matchId: string }) {
  const snapshot = usePresence(matchId);
  if (snapshot === null) return null;
  const messages: string[] = [];
  for (const m of snapshot.own) {
    const secs = reconnectSeconds(m.reconnectRemainingMs);
    if (!m.connected && secs !== null) messages.push(`${m.name}: reconnecting in ${secs}s`);
  }
  for (const o of snapshot.opposing) {
    const secs = reconnectSeconds(o.reconnectRemainingMs);
    if (!o.connected && secs !== null) messages.push(`Opponent ${o.position}: reconnecting in ${secs}s`);
  }
  if (messages.length === 0) return null;
  return (
    <div data-testid="reconnect-banner" role="status" className="rounded-xl border border-coral bg-coral/10 text-coral text-xs px-3 py-2 flex items-center gap-2">
      <AlertTriangle className="w-4 h-4 shrink-0" />
      <span>{messages.join(' · ')}</span>
    </div>
  );
}
