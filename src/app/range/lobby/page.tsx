'use client';
import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Crosshair, Shield, Users, Swords, UserRound, Bot } from 'lucide-react';
import { MatchroomLobby } from '@/components/range/MatchroomLobby';

type Mode = 'RANDOM' | 'FRIENDLY' | 'SOLO';
type Side = 'RED' | 'BLUE';
type Size = 1 | 2 | 3;
type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';
const SIZES: Size[] = [1, 2, 3];
const TIMERS = [15, 25, 35, 50];

function Segmented<T extends string | number>({ label, options, value, onChange, render }: { label: string; options: T[]; value: T | null; onChange: (v: T) => void; render: (v: T) => React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={String(o)}
            onClick={() => onChange(o)}
            className={`px-3 py-2 rounded-xl border text-xs font-heading font-semibold ${value === o ? 'border-teal text-teal bg-surface-2' : 'border-border text-muted hover:text-text'}`}
          >
            {render(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

function SideButtons({ value, onChange }: { value: Side | null; onChange: (s: Side) => void }) {
  return (
    <div className="flex gap-2">
      {(['RED', 'BLUE'] as const).map((s) => {
        const Icon = s === 'RED' ? Crosshair : Shield;
        const accent = s === 'RED' ? 'text-coral border-coral' : 'text-[#38BDF8] border-[#38BDF8]';
        return (
          <button key={s} onClick={() => onChange(s)} className={`flex-1 inline-flex items-center justify-center gap-2 py-2.5 rounded-xl border text-xs font-heading font-semibold ${value === s ? `${accent} bg-surface-2` : 'border-border text-muted hover:text-text'}`}>
            <Icon className="w-4 h-4" /> {s}
          </button>
        );
      })}
    </div>
  );
}

export default function RangeLobbyPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Shared selections
  const [side, setSide] = useState<Side | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty | null>(null);
  const [timer, setTimer] = useState<number | null>(25);
  const [joinCode, setJoinCode] = useState('');

  // RANDOM queued: poll the room until the pool fills and the match goes live.
  const [randomSession, setRandomSession] = useState<string | null>(null);
  // FRIENDLY: once created or joined, render the matchroom.
  const [roomSession, setRoomSession] = useState<string | null>(null);

  const post = async (url: string, body: unknown) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return res.json();
  };

  const pollRandom = useCallback(async () => {
    if (randomSession === null) return;
    try {
      const res = await fetch(`/api/matchmaking/room?sessionId=${encodeURIComponent(randomSession)}`);
      const data = await res.json();
      if (data.success && data.room.status === 'ACTIVE') router.push(`/range/match/${randomSession}`);
    } catch {
      // keep polling
    }
  }, [randomSession, router]);

  useEffect(() => {
    if (randomSession === null) return;
    pollRandom();
    const t = setInterval(pollRandom, 2500);
    return () => clearInterval(t);
  }, [randomSession, pollRandom]);

  const startRandom = async () => {
    if (side === null || size === null) return;
    setBusy(true);
    setError('');
    try {
      const data = await post('/api/matchmaking/random', { side, teamSize: size });
      if (!data.success) setError(data.error || 'Could not queue.');
      else if (data.matched) router.push(`/range/match/${data.sessionId}`);
      else setRandomSession(data.sessionId);
    } catch {
      setError('Network error.');
    } finally {
      setBusy(false);
    }
  };

  const startSolo = async () => {
    if (side === null || difficulty === null) return;
    setBusy(true);
    setError('');
    try {
      const data = await post('/api/matchmaking/solo', { side, difficulty });
      if (!data.success) setError(data.error || 'Could not start.');
      else router.push(`/range/match/${data.sessionId}`);
    } catch {
      setError('Network error.');
    } finally {
      setBusy(false);
    }
  };

  const createFriendly = async () => {
    if (size === null || timer === null) return;
    setBusy(true);
    setError('');
    try {
      const data = await post('/api/matchmaking/friendly', { teamSize: size, timerMinutes: timer });
      if (!data.success) setError(data.error || 'Could not create a room.');
      else setRoomSession(data.sessionId);
    } catch {
      setError('Network error.');
    } finally {
      setBusy(false);
    }
  };

  const joinFriendly = async () => {
    if (joinCode.trim() === '') return;
    setBusy(true);
    setError('');
    try {
      const data = await post('/api/matchmaking/friendly/join', { roomCode: joinCode.trim() });
      if (!data.success) setError(data.error || 'Could not join.');
      else setRoomSession(data.sessionId);
    } catch {
      setError('Network error.');
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setMode(null);
    setError('');
    setSide(null);
    setSize(null);
    setDifficulty(null);
    setRandomSession(null);
    setRoomSession(null);
    setJoinCode('');
  };

  // Rendered once a friendly room is created or joined.
  if (roomSession !== null) {
    return (
      <div className="min-h-[70vh] bg-bg text-text py-12 px-4 sm:px-6">
        <div className="max-w-2xl mx-auto">
          <button onClick={reset} className="text-xs text-muted hover:text-text mb-4">← Leave room</button>
          <MatchroomLobby sessionId={roomSession} />
        </div>
      </div>
    );
  }

  if (randomSession !== null) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-6 text-text">
        <div className="p-8 bg-surface border border-border rounded-2xl max-w-md text-center space-y-4">
          <h2 className="font-heading font-bold text-lg">Searching for opponents...</h2>
          <p className="text-xs text-muted">Queued as {side} for a {size}v{size} match. You will drop straight into the range when the match fills.</p>
          <button onClick={reset} className="py-2.5 px-4 rounded-xl border border-border text-xs font-heading font-semibold">Cancel</button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[70vh] bg-bg text-text py-12 px-4 sm:px-6">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <h1 className="font-heading font-bold text-2xl">Enter the range</h1>
          <p className="text-xs text-muted">Pick how you want to play.</p>
        </div>

        {mode === null && (
          <div className="grid sm:grid-cols-3 gap-3">
            <button onClick={() => setMode('RANDOM')} className="bg-surface border border-border rounded-2xl p-5 text-left hover:border-teal/50 space-y-2">
              <Swords className="w-5 h-5 text-teal" />
              <div className="font-heading font-semibold text-sm">Random</div>
              <p className="text-[11px] text-muted">Queue solo and get matched into a team. 30-minute match.</p>
            </button>
            <button onClick={() => setMode('FRIENDLY')} className="bg-surface border border-border rounded-2xl p-5 text-left hover:border-teal/50 space-y-2">
              <Users className="w-5 h-5 text-teal" />
              <div className="font-heading font-semibold text-sm">Friendly</div>
              <p className="text-[11px] text-muted">Create a room, share the code, pick sides and start.</p>
            </button>
            <button onClick={() => setMode('SOLO')} className="bg-surface border border-border rounded-2xl p-5 text-left hover:border-teal/50 space-y-2">
              <Bot className="w-5 h-5 text-teal" />
              <div className="font-heading font-semibold text-sm">Solo vs AI</div>
              <p className="text-[11px] text-muted">Train 1v1 against a scripted AI opponent.</p>
            </button>
          </div>
        )}

        {mode !== null && (
          <div className="bg-surface border border-border rounded-2xl p-6 space-y-5">
            <button onClick={reset} className="text-xs text-muted hover:text-text">← Back</button>

            {mode === 'RANDOM' && (
              <>
                <Segmented label="Team size" options={SIZES} value={size} onChange={setSize} render={(s) => `${s}v${s}`} />
                <div className="space-y-1.5">
                  <div className="text-[10px] uppercase tracking-wider text-muted">Your side</div>
                  <SideButtons value={side} onChange={setSide} />
                </div>
                <button onClick={startRandom} disabled={busy || side === null || size === null} className="w-full py-2.5 rounded-xl bg-teal text-bg text-xs font-heading font-semibold disabled:opacity-50">
                  {busy ? 'Queuing...' : 'Find match'}
                </button>
              </>
            )}

            {mode === 'SOLO' && (
              <>
                <div className="space-y-1.5">
                  <div className="text-[10px] uppercase tracking-wider text-muted">Your side</div>
                  <SideButtons value={side} onChange={setSide} />
                </div>
                <Segmented label="AI difficulty" options={['EASY', 'MEDIUM', 'HARD'] as Difficulty[]} value={difficulty} onChange={setDifficulty} render={(d) => d} />
                <button onClick={startSolo} disabled={busy || side === null || difficulty === null} className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-teal text-bg text-xs font-heading font-semibold disabled:opacity-50">
                  <UserRound className="w-4 h-4" /> {busy ? 'Starting...' : 'Start solo match'}
                </button>
              </>
            )}

            {mode === 'FRIENDLY' && (
              <>
                <Segmented label="Team size" options={SIZES} value={size} onChange={setSize} render={(s) => `${s}v${s}`} />
                <Segmented label="Match timer (minutes)" options={TIMERS} value={timer} onChange={setTimer} render={(t) => `${t}`} />
                <button onClick={createFriendly} disabled={busy || size === null || timer === null} className="w-full py-2.5 rounded-xl bg-teal text-bg text-xs font-heading font-semibold disabled:opacity-50">
                  {busy ? 'Creating...' : 'Create room'}
                </button>
                <div className="pt-3 border-t border-border space-y-2">
                  <div className="text-[10px] uppercase tracking-wider text-muted">Join with a code</div>
                  <div className="flex gap-2">
                    <input
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase().slice(0, 16))}
                      placeholder="ABC123"
                      aria-label="Room code"
                      className="flex-1 bg-bg border border-border rounded-xl px-3 py-2 text-sm font-mono tracking-widest"
                    />
                    <button onClick={joinFriendly} disabled={busy || joinCode.trim() === ''} className="px-4 py-2 rounded-xl border border-border text-xs font-heading font-semibold disabled:opacity-50">Join</button>
                  </div>
                </div>
              </>
            )}

            {error && <div className="text-xs text-coral" role="alert">{error}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
