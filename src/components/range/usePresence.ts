'use client';
import { useEffect, useState } from 'react';

export interface OwnPresence { userId: string; name: string; connected: boolean; reconnectRemainingMs: number | null }
export interface OpposingPresence { position: number; connected: boolean; reconnectRemainingMs: number | null }
export interface PresenceSnapshot { own: OwnPresence[]; opposing: OpposingPresence[] }

// Polls GET /api/range/<matchId>/presence (~every 2s). Own side is named with a connected flag and reconnect
// countdown; the opposing side is anonymized positional slots. Returns null until the first snapshot arrives.
export function usePresence(matchId: string, enabled = true): PresenceSnapshot | null {
  const [snapshot, setSnapshot] = useState<PresenceSnapshot | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = async () => {
      try {
        const res = await fetch(`/api/range/${encodeURIComponent(matchId)}/presence`);
        const data = await res.json();
        if (active && data.success) setSnapshot(data.presence as PresenceSnapshot);
      } catch {
        // keep polling
      }
    };
    load();
    const t = setInterval(load, 2000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [matchId, enabled]);
  return snapshot;
}
