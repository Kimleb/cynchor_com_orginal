'use client';
import React, { useState } from 'react';
import { Crosshair, Shield } from 'lucide-react';
import { balanceState } from './matchroomLogic';

// Per-member Red/Blue choice for a matchroom. Picking an already-full side is refused by the server (never a
// silent reassign); the live balance warning tells players which way to move so the sides balance to teamSize each.
export function SidePicker({
  sessionId,
  teamSize,
  red,
  blue,
  selfSide,
  onPicked,
}: {
  sessionId: string;
  teamSize: number;
  red: number;
  blue: number;
  selfSide: 'RED' | 'BLUE' | null;
  onPicked: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const balance = balanceState(red, blue, teamSize);

  const pick = async (side: 'RED' | 'BLUE') => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/matchmaking/side', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, side }),
      });
      const data = await res.json();
      if (!data.success) setError(data.error || 'Could not pick that side.');
      else onPicked();
    } catch {
      setError('Network error.');
    } finally {
      setBusy(false);
    }
  };

  const btn = (side: 'RED' | 'BLUE') => {
    const selected = selfSide === side;
    const Icon = side === 'RED' ? Crosshair : Shield;
    const accent = side === 'RED' ? 'text-coral border-coral' : 'text-[#38BDF8] border-[#38BDF8]';
    return (
      <button
        key={side}
        onClick={() => pick(side)}
        disabled={busy}
        aria-pressed={selected}
        data-testid={`pick-${side.toLowerCase()}`}
        className={`flex-1 inline-flex items-center justify-center gap-2 py-2.5 rounded-xl border text-xs font-heading font-semibold disabled:opacity-50 ${selected ? `${accent} bg-surface-2` : 'border-border text-muted hover:text-text'}`}
      >
        <Icon className="w-4 h-4" />
        {side} ({side === 'RED' ? red : blue}/{teamSize})
      </button>
    );
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        {btn('RED')}
        {btn('BLUE')}
      </div>
      {balance.warning && <div data-testid="balance-warning" className="text-[11px] text-coral">{balance.warning}</div>}
      {error && <div className="text-[11px] text-coral" role="alert">{error}</div>}
    </div>
  );
}
