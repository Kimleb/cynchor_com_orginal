'use client';
import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { remainingMs, formatCountdown, type TimerLike } from './matchroomLogic';

// Server-authoritative countdown. The value is recomputed each second from the timer snapshot captured over SSE
// (endsAt + the server/client clock offset), so the display never relies on an independent client clock.
export function MatchTimer({ timer }: { timer: TimerLike }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const ms = remainingMs(timer);
  if (ms === null) return null;
  const low = ms <= 60_000;
  return (
    <div data-testid="match-timer" className={`inline-flex items-center gap-1.5 font-mono text-xs px-2.5 py-1 rounded-lg border ${low ? 'border-coral text-coral' : 'border-border text-text'}`}>
      <Clock className="w-3.5 h-3.5" />
      {formatCountdown(ms)}
    </div>
  );
}
