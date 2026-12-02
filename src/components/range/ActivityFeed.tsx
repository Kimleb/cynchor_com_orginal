'use client';
import React, { useEffect, useState } from 'react';
import { Activity, Users } from 'lucide-react';

interface Line { id: number; action: string; at: string; text: string }
interface TeammateStatus { userId: string; name: string; action: string | null; minutesAgo: number | null; currently: string | null }

// Condensed, side-scoped activity feed (RED+ALL for Red, BLUE+ALL for Blue). The captain also sees a per-teammate
// status block; no raw shell stream is ever shown. Both come from the server already filtered to the caller's side.
export function ActivityFeed({ matchId }: { matchId: string }) {
  const [lines, setLines] = useState<Line[]>([]);
  const [captainStatus, setCaptainStatus] = useState<TeammateStatus[] | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const res = await fetch(`/api/range/${encodeURIComponent(matchId)}/activity`);
        const data = await res.json();
        if (active && data.success) {
          setLines((data.feed ?? []) as Line[]);
          setCaptainStatus((data.captainStatus ?? null) as TeammateStatus[] | null);
        }
      } catch {
        // keep polling
      }
    };
    load();
    const t = setInterval(load, 3000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [matchId]);

  return (
    <div data-testid="activity-feed" className="bg-surface border border-border rounded-xl p-3 text-xs">
      <div className="flex items-center gap-2 text-muted uppercase tracking-wider text-[10px] pb-2 border-b border-border mb-2">
        <Activity className="w-3.5 h-3.5 text-teal" /> Team activity
      </div>
      <div className="space-y-1 overflow-y-auto max-h-56">
        {lines.length === 0 ? (
          <div className="text-muted/60 py-3 text-center">No activity yet.</div>
        ) : (
          lines.map((l) => (
            <div key={l.id} className="break-words">
              <span className="text-muted/70 mr-2 text-[10px]">{new Date(l.at).toLocaleTimeString()}</span>
              <span className="text-text">{l.text}</span>
            </div>
          ))
        )}
      </div>
      {captainStatus !== null && (
        <div data-testid="captain-status" className="mt-3 pt-2 border-t border-border space-y-1">
          <div className="flex items-center gap-2 text-muted uppercase tracking-wider text-[10px]">
            <Users className="w-3.5 h-3.5 text-[#FBBF24]" /> Squad status
          </div>
          {captainStatus.map((s) => (
            <div key={s.userId} className="font-mono text-[11px]">
              <span className="text-text">{s.name}</span>
              <span className="text-muted">
                {s.action === null
                  ? ' — no action yet'
                  : ` — ${s.action.replace('RANGE_', '').toLowerCase()}${s.minutesAgo !== null ? `, ${s.minutesAgo}m ago` : ''}`}
              </span>
              {s.currently && <span className="text-coral"> · {s.currently}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
