'use client';
import React, { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { stripTag, type RangeEvent } from './useRangeEvents';
// Blue alert list: RANGE_ALERT_RAISED rows from the feed, with an Acknowledge button until a matching
// RANGE_ALERT_ACKNOWLEDGED row ("alert #<id>: ...") arrives.
export function AlertPanel({ matchId, events, disabled }: { matchId: string; events: RangeEvent[]; disabled: boolean }) {
  const [err, setErr] = useState('');
  const [pending, setPending] = useState<number | null>(null);
  const acked = new Set(
    events.filter((e) => e.action === 'RANGE_ALERT_ACKNOWLEDGED').map((e) => Number(/^alert #(\d+):/.exec(stripTag(e.details))?.[1])),
  );
  const alerts = events.filter((e) => e.action === 'RANGE_ALERT_RAISED').slice(-50).reverse();
  const ack = async (alertId: number) => {
    setPending(alertId);
    setErr('');
    try {
      const res = await fetch(`/api/range/${encodeURIComponent(matchId)}/alerts/ack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alertId }),
      });
      const data = await res.json();
      if (!data.success) setErr(`ERROR ${res.status}: ${data.error}`);
    } catch {
      setErr('Network error.');
    } finally {
      setPending(null);
    }
  };
  return (
    <div className="bg-surface border border-border rounded-xl p-4 space-y-3" aria-label="Detector alerts">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#38BDF8]">
        <ShieldAlert className="w-3.5 h-3.5" /> Detector alerts
      </div>
      <div data-testid="alert-list" className="space-y-1.5 max-h-72 overflow-y-auto text-[11px] font-mono">
        {alerts.length === 0 && <div className="text-muted/60 py-3 text-center">No alerts yet. Detectors are watching the target log.</div>}
        {alerts.map((a) => (
          <div key={a.id} className={`p-1.5 pl-2 rounded border-l-2 ${acked.has(a.id) ? 'border-[#26262C] text-muted' : 'border-coral text-coral bg-coral/10'}`}>
            <span className="text-muted/70 mr-2 text-[10px]">{new Date(a.at).toLocaleTimeString()}</span>
            <span className="break-all">{stripTag(a.details)}</span>
            {acked.has(a.id) ? (
              <span className="ml-2 text-[10px] text-teal">ACKNOWLEDGED</span>
            ) : (
              <button onClick={() => ack(a.id)} disabled={disabled || pending === a.id} className="ml-2 px-2 py-0.5 rounded bg-[#38BDF8] text-bg text-[10px] font-semibold disabled:opacity-50">Acknowledge</button>
            )}
          </div>
        ))}
      </div>
      {err && <div data-testid="alert-error" className="text-xs font-mono text-coral break-all">{err}</div>}
    </div>
  );
}
