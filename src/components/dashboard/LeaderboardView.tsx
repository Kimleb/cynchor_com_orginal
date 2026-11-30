'use client';

import React, { useEffect, useState } from 'react';
import type { Leaderboard } from '@/lib/range-runtime/reports';
import { Trophy, Users2, Crosshair, ShieldCheck, AlertCircle } from 'lucide-react';

export function LeaderboardView({ initialData }: { initialData: Leaderboard }) {
  const [data, setData] = useState<Leaderboard>(initialData);
  const [matchId, setMatchId] = useState('');
  const [exploit, setExploit] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!matchId && !exploit) {
      setData(initialData);
      setError('');
      return;
    }
    let cancelled = false;
    setLoading(true);
    const qs = new URLSearchParams();
    if (matchId) qs.set('matchId', matchId);
    if (exploit) qs.set('exploit', exploit);
    fetch(`/api/range/leaderboard?${qs.toString()}`)
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.success) {
          setError('');
          setData(d);
        } else {
          setError(d.error || 'Could not load filtered leaderboard.');
        }
      })
      .catch(() => {
        if (!cancelled) setError('Network error loading leaderboard.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [matchId, exploit, initialData]);

  return (
    <div className="space-y-6">
      <header className="rounded-2xl border border-border bg-surface p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widestlabel text-muted">
            <Trophy className="w-3.5 h-3.5 text-coral" />
            <span>All-Time Range Standings</span>
          </div>
          <h1 className="font-heading text-2xl font-bold text-text tracking-tightest">
            Leaderboard
          </h1>
          <p className="text-xs text-muted">
            Verified team wins and operator actions across finished cyber-range matches.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
          <span className="px-3 py-1.5 rounded-xl bg-surface-2 border border-border text-muted">
            {data.matchesPlayed} {data.matchesPlayed === 1 ? 'match' : 'matches'}
          </span>
          <select
            aria-label="Filter by room"
            value={matchId}
            onChange={(e) => setMatchId(e.target.value)}
            className="bg-surface-2 border border-border rounded-xl px-3 py-1.5 text-xs text-text focus:border-teal focus:outline-none"
          >
            <option value="">All rooms</option>
            {data.filters.matches.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by exploit"
            value={exploit}
            onChange={(e) => setExploit(e.target.value)}
            className="bg-surface-2 border border-border rounded-xl px-3 py-1.5 text-xs text-text focus:border-teal focus:outline-none"
          >
            <option value="">All techniques</option>
            {data.filters.exploits.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </div>
      </header>

      {error && (
        <div role="alert" className="rounded-xl border border-coral/40 bg-coral/10 p-3.5 text-xs text-coral flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && (
        <div role="status" className="text-xs font-mono text-muted">
          Updating standings…
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Teams Table */}
        <section className="rounded-2xl border border-border bg-surface p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-bold text-lg text-text flex items-center gap-2">
              <Users2 className="w-4 h-4 text-teal" />
              Top Squads
            </h2>
            <span className="text-[11px] font-mono text-muted">{data.teams.length} squads</span>
          </div>

          {data.teams.length === 0 ? (
            <p className="text-xs text-muted py-6 text-center border border-dashed border-border rounded-xl">
              No finished range matches match this filter yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs font-mono">
                <thead>
                  <tr className="text-muted text-left border-b border-border">
                    <th className="pb-2.5 font-medium">#</th>
                    <th className="pb-2.5 font-medium">Squad</th>
                    <th className="pb-2.5 font-medium">Side</th>
                    <th className="pb-2.5 font-medium text-right">Played</th>
                    <th className="pb-2.5 font-medium text-right">Wins</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {data.teams.map((t, idx) => (
                    <tr key={`${t.side}-${t.team}`} className="hover:bg-surface-2/60">
                      <td className="py-2.5 text-muted">{idx + 1}</td>
                      <td className="py-2.5 font-semibold text-text">{t.team}</td>
                      <td className="py-2.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] border ${
                            t.side === 'RED'
                              ? 'bg-danger/10 border-danger/30 text-danger'
                              : 'bg-teal/10 border-teal/30 text-teal'
                          }`}
                        >
                          {t.side === 'RED' ? <Crosshair className="w-2.5 h-2.5" /> : <ShieldCheck className="w-2.5 h-2.5" />}
                          {t.side}
                        </span>
                      </td>
                      <td className="py-2.5 text-right text-muted">{t.played}</td>
                      <td className="py-2.5 text-right text-teal font-semibold">{t.wins}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Players Table */}
        <section className="rounded-2xl border border-border bg-surface p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-heading font-bold text-lg text-text flex items-center gap-2">
              <Trophy className="w-4 h-4 text-coral" />
              Top Operators
            </h2>
            <span className="text-[11px] font-mono text-muted">{data.players.length} operators</span>
          </div>

          {data.players.length === 0 ? (
            <p className="text-xs text-muted py-6 text-center border border-dashed border-border rounded-xl">
              No scored exploit or patch actions recorded yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs font-mono">
                <thead>
                  <tr className="text-muted text-left border-b border-border">
                    <th className="pb-2.5 font-medium">#</th>
                    <th className="pb-2.5 font-medium">Operator</th>
                    <th className="pb-2.5 font-medium text-right">Exploits</th>
                    <th className="pb-2.5 font-medium text-right">Patches</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {data.players.map((p, idx) => (
                    <tr key={p.name} className="hover:bg-surface-2/60">
                      <td className="py-2.5 text-muted">{idx + 1}</td>
                      <td className="py-2.5 font-semibold text-text">@{p.name}</td>
                      <td className="py-2.5 text-right text-danger font-semibold">{p.exploits}</td>
                      <td className="py-2.5 text-right text-teal font-semibold">{p.patches}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
