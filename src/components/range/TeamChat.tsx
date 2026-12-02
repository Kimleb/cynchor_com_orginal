'use client';
import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Pin, Send } from 'lucide-react';

interface ChatMsg { id: string; userId: string; userName: string | null; message: string; isAssignment: boolean; at: string }

// Per-side team chat (2v2/3v3 only). The side is resolved server-side from match membership, so a player only ever
// sees and posts to their own side. A captain can pin a message as the side's assignment; it stays pinned at the top.
export function TeamChat({ matchId, isCaptain, disabled = false }: { matchId: string; isCaptain: boolean; disabled?: boolean }) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [text, setText] = useState('');
  const [asAssignment, setAsAssignment] = useState(false);
  const [error, setError] = useState('');
  const scroll = useRef<HTMLDivElement>(null);

  const load = async () => {
    try {
      const res = await fetch(`/api/range/${encodeURIComponent(matchId)}/chat`);
      const data = await res.json();
      if (data.success) setMessages((data.messages ?? []) as ChatMsg[]);
    } catch {
      // keep polling
    }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId]);

  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim() === '') return;
    setError('');
    try {
      const res = await fetch(`/api/range/${encodeURIComponent(matchId)}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text.trim(), isAssignment: asAssignment && isCaptain }),
      });
      const data = await res.json();
      if (data.success) {
        setMessages((data.messages ?? messages) as ChatMsg[]);
        setText('');
        setAsAssignment(false);
      } else {
        setError(data.error || 'Could not send.');
      }
    } catch {
      setError('Network error.');
    }
  };

  const pinned = messages.filter((m) => m.isAssignment).slice(-1)[0];
  return (
    <div data-testid="team-chat" className="bg-surface border border-border rounded-xl p-3 flex flex-col text-xs">
      <div className="flex items-center gap-2 text-muted uppercase tracking-wider text-[10px] pb-2 border-b border-border mb-2">
        <MessageSquare className="w-3.5 h-3.5 text-teal" /> Team chat
      </div>
      {pinned && (
        <div data-testid="pinned-assignment" className="mb-2 rounded-lg border border-teal/40 bg-teal/10 px-2.5 py-1.5 flex items-start gap-1.5">
          <Pin className="w-3 h-3 text-teal mt-0.5 shrink-0" />
          <div><span className="text-teal font-semibold">Assignment:</span> <span className="break-words">{pinned.message}</span></div>
        </div>
      )}
      <div ref={scroll} className="space-y-1 overflow-y-auto max-h-56">
        {messages.length === 0 ? (
          <div className="text-muted/60 py-3 text-center">No messages yet.</div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="break-words">
              <span className="font-mono text-muted mr-1">{m.userName ?? 'teammate'}:</span>
              {m.isAssignment && <Pin className="inline w-3 h-3 text-teal mr-1" />}
              <span className="text-text">{m.message}</span>
            </div>
          ))
        )}
      </div>
      {error && <div className="text-coral mt-1" role="alert">{error}</div>}
      <form onSubmit={send} className="flex items-center gap-2 mt-2">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={400}
          disabled={disabled}
          placeholder="Message your team"
          aria-label="Team chat message"
          className="flex-1 bg-bg border border-border rounded px-2 py-1.5 text-text disabled:opacity-50"
        />
        <button type="submit" disabled={disabled} className="p-1.5 rounded bg-teal text-bg disabled:opacity-50" aria-label="Send">
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
      {isCaptain && (
        <label className="flex items-center gap-1.5 mt-1.5 text-[10px] text-muted">
          <input type="checkbox" checked={asAssignment} onChange={(e) => setAsAssignment(e.target.checked)} disabled={disabled} />
          Pin as the team assignment
        </label>
      )}
    </div>
  );
}
