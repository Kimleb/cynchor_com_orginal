'use client';
import React, { useEffect, useRef, useState } from 'react';
// Red shell: a line-oriented terminal over the authenticated WebSocket bridge (ticket from POST .../shell).
// Output is the raw PTY stream with escape sequences stripped; each submitted line is sent followed by \r.
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[()][A-Za-z0-9]|\x1b[=>]/g;
export function ShellTerminal({ matchId, disabled }: { matchId: string; disabled: boolean }) {
  const [out, setOut] = useState('');
  const [line, setLine] = useState('');
  const [state, setState] = useState<'idle' | 'connecting' | 'open' | 'closed'>('idle');
  const ws = useRef<WebSocket | null>(null);
  const pre = useRef<HTMLPreElement>(null);
  const append = (t: string) => setOut((o) => (o + t).slice(-60_000));
  useEffect(() => () => ws.current?.close(), []);
  useEffect(() => { pre.current?.scrollTo({ top: pre.current.scrollHeight }); }, [out]);
  const connect = async () => {
    setState('connecting');
    try {
      const res = await fetch(`/api/range/${encodeURIComponent(matchId)}/shell`, { method: 'POST' });
      const data = await res.json();
      if (data.success === false) { append(`ERROR ${res.status}: ${data.error}\n`); setState('closed'); return; }
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const sock = new WebSocket(`${proto}://${window.location.host}${data.wsPath}?ticket=${encodeURIComponent(data.ticket)}`);
      sock.binaryType = 'arraybuffer';
      sock.onopen = () => setState('open');
      sock.onmessage = (e) => append(new TextDecoder().decode(e.data as ArrayBuffer).replace(/\r/g, '').replace(ANSI, ''));
      sock.onclose = () => { setState('closed'); ws.current = null; };
      ws.current = sock;
    } catch {
      append('Network error.\n');
      setState('closed');
    }
  };
  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (ws.current?.readyState !== WebSocket.OPEN) return;
    ws.current.send(`${line}\r`);
    setLine('');
  };
  const field = 'bg-bg border border-border rounded px-2 py-1.5 text-xs font-mono text-text w-full';
  return (
    <div className="bg-surface border border-border rounded-xl p-4 space-y-3" aria-label="Red shell">
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold uppercase tracking-wider text-coral">Your shell (nmap, curl, nc, sqlmap, hydra, ffuf, python3, nano)</div>
        <span className="text-[10px] font-mono text-muted" data-testid="shell-state">{state}</span>
      </div>
      <pre ref={pre} data-testid="shell-output" className="bg-[#0A0A0D] rounded p-3 text-[11px] font-mono text-[#A1A1AA] whitespace-pre-wrap break-all h-72 overflow-auto">{out || 'Not connected.'}</pre>
      {state === 'open' ? (
        <form onSubmit={send} className="flex gap-2">
          <input value={line} onChange={(e) => setLine(e.target.value)} className={field} aria-label="Shell input" placeholder="$ " autoComplete="off" spellCheck={false} disabled={disabled} />
          <button disabled={disabled} className="py-1.5 px-4 rounded-lg bg-coral text-bg text-xs font-semibold disabled:opacity-50">Run</button>
        </form>
      ) : (
        <button onClick={connect} disabled={disabled || state === 'connecting'} className="py-2 px-4 rounded-lg bg-coral text-bg text-xs font-semibold disabled:opacity-50">{state === 'connecting' ? 'Starting shell...' : state === 'closed' ? 'Reconnect' : 'Open shell'}</button>
      )}
    </div>
  );
}
