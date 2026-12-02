'use client';
import { useEffect } from 'react';

// POSTs a presence heartbeat every 3s while enabled, so the server-side presence module keeps the player marked
// connected (and the scorer never forfeits them for a disconnect). No-op when disabled (e.g. a lobby member who
// has not picked a side yet, or an ended match).
export function useHeartbeat(matchId: string, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const beat = () => {
      fetch(`/api/range/${encodeURIComponent(matchId)}/heartbeat`, { method: 'POST' }).catch(() => {
        // a dropped heartbeat is handled by the grace window; nothing to do here
      });
    };
    beat();
    const t = setInterval(() => {
      if (active) beat();
    }, 3000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [matchId, enabled]);
}
