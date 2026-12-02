'use client';
import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { LayoutDashboard, MessageSquare, Pin } from 'lucide-react';
import type { MatchReport } from '@/lib/range-runtime/reports';

const usd = (c: number | null) => (c === null ? 'unknown' : (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));

// Human-readable description of how the match ended, mapped from the generic end reason the summary row carries.
function endedBy(reason: string): string {
  switch (reason) {
    case 'timeout':
      return 'Time expired';
    case 'vault-zero':
      return 'Vault drained — Red swept the Central Vault';
    case 'lockdown':
      return 'Full lockdown — Blue patched every known vulnerability';
    case 'forfeit':
      return 'Forfeit — a side disconnected and did not reconnect in time';
    case 'killed':
      return 'Match aborted';
    case 'ended':
      return 'Match ended';
    default:
      return reason;
  }
}

export default function ReportPage({ params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = React.use(params);
  const [report, setReport] = useState<MatchReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`/api/range/${encodeURIComponent(matchId)}/report`)
      .then((r) => r.json())
      .then((d) => (d.success ? setReport(d.report) : setError(d.error || 'Report unavailable.')))
      .catch(() => setError('Network error.'));
  }, [matchId]);

  if (error) return <div className="min-h-[60vh] flex items-center justify-center text-xs text-muted p-6">{error} <Link href="/demo/dashboard" className="ml-2 text-teal underline">Back to Dashboard</Link></div>;
  if (!report) return <div className="min-h-[60vh] flex items-center justify-center text-xs text-muted">Loading results...</div>;

  const win = report.winner === 'RED' ? 'RED TEAM WINS' : report.winner === 'BLUE' ? 'BLUE TEAM HOLDS THE VAULT' : 'NO WINNER';
  const transcript = report.chatTranscript ?? null;
  return (
    <div className="min-h-[80vh] bg-bg text-text py-10 px-4 sm:px-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-3">
          <div className="text-[10px] uppercase tracking-widest text-muted">Match Results</div>
          <Link href="/demo/dashboard" data-testid="back-to-dashboard-top" className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal text-bg font-heading font-semibold text-xs">
            <LayoutDashboard className="w-3.5 h-3.5" /> Back to Dashboard
          </Link>
        </div>

        <div className="bg-surface border border-border rounded-2xl p-8 text-center space-y-2">
          <h1 data-testid="winner" className={`font-heading font-bold text-3xl ${report.winner === 'RED' ? 'text-coral' : report.winner === 'BLUE' ? 'text-[#38BDF8]' : 'text-muted'}`}>{win}</h1>
          <p className="text-xs text-muted font-mono">{report.redTeam ?? 'Red'} vs {report.blueTeam ?? 'Blue'}</p>
          <p data-testid="ended-by" className="text-xs text-text">How it ended: {endedBy(report.reason)}</p>
        </div>

        <div className="grid sm:grid-cols-3 gap-4 font-mono text-xs">
          <div className="bg-surface border border-border rounded-xl p-4"><div className="text-muted">Vault start</div><div className="text-lg">{usd(report.vault.startCents)}</div></div>
          <div className="bg-surface border border-border rounded-xl p-4"><div className="text-muted">Final vault</div><div data-testid="vault-survived" className="text-lg">{usd(report.vault.survivedCents)}</div></div>
          <div className="bg-surface border border-border rounded-xl p-4"><div className="text-muted">Vault drained</div><div data-testid="vault-drained" className="text-lg text-coral">{usd(report.vault.drainedCents)}</div></div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4 text-xs" data-testid="score">
          <div className="bg-surface border border-border rounded-xl p-4 space-y-1">
            <div className="text-coral uppercase tracking-wider font-semibold">Red (offense)</div>
            <div>Exploits landed: <b>{report.score.exploitsLanded}</b></div>
            <div>Exploits blocked by Blue: <b>{report.score.exploitsBlocked}</b></div>
            <div className="pt-1">MVP: {report.mvp.red ? `${report.mvp.red.name} (${report.mvp.red.count} exploits)` : 'none'}</div>
          </div>
          <div className="bg-surface border border-border rounded-xl p-4 space-y-1">
            <div className="text-[#38BDF8] uppercase tracking-wider font-semibold">Blue (defense)</div>
            <div>Patches applied: <b>{report.score.patchesApplied}</b></div>
            <div>Alerts acknowledged: <b>{report.score.alertsAcknowledged}</b></div>
            <div className="pt-1" data-testid="mvp">MVP: {report.mvp.blue ? `${report.mvp.blue.name} (${report.mvp.blue.count} patches)` : 'none'}</div>
          </div>
        </div>

        {transcript !== null && (
          <div className="bg-surface border border-border rounded-xl p-4 text-xs" data-testid="chat-transcript">
            <div className="flex items-center gap-2 text-muted uppercase tracking-wider text-[10px] mb-2">
              <MessageSquare className="w-3.5 h-3.5 text-teal" /> Your team chat (read-only)
            </div>
            {transcript.length === 0 ? (
              <div className="text-muted/60">No team messages were sent.</div>
            ) : (
              <div className="space-y-1">
                {transcript.map((m) => (
                  <div key={m.id} className="break-words">
                    <span className="text-muted/70 mr-2 text-[10px] font-mono">{new Date(m.at).toLocaleTimeString()}</span>
                    {m.isAssignment && <Pin className="inline w-3 h-3 text-teal mr-1" />}
                    <span className="font-mono text-muted mr-1">{m.userName ?? 'teammate'}:</span>
                    <span className="text-text">{m.message}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="bg-surface border border-border rounded-xl p-4 text-xs space-y-1" data-testid="player-stages">
          <div className="text-muted uppercase tracking-wider">Red pentest stages reached (from shell commands)</div>
          {report.playerStages.length === 0 && <div className="text-muted">No shell commands were logged.</div>}
          {report.playerStages.map((p) => (
            <div key={p.name}><b>{p.name}</b> <span className="text-muted">({p.commands} commands)</span>: {p.stages.length === 0 ? 'no recognised stage' : p.stages.map((s) => `${s.stage} x${s.commands}`).join(', ')}{p.truncatedSessions > 0 && <span className="text-coral" data-testid="truncated-warning"> Audit incomplete: {p.truncatedSessions} shell session{p.truncatedSessions === 1 ? '' : 's'} exceeded the recording size cap, so later activity in {p.truncatedSessions === 1 ? 'it was' : 'them was'} not recorded.</span>}</div>
          ))}
        </div>

        <div className="bg-[#0A0A0D] border border-border rounded-xl p-4 font-mono text-[11px] space-y-1" data-testid="timeline">
          <div className="text-muted uppercase tracking-wider text-xs mb-2">After Action Report — Timeline</div>
          {report.timeline.map((e) => (
            <div key={e.id} className="break-all">
              <span className="text-muted/70 mr-2">{new Date(e.at).toLocaleTimeString()}</span>
              <span className={`mr-2 ${e.scope === 'RED' ? 'text-coral' : e.scope === 'BLUE' ? 'text-[#38BDF8]' : 'text-teal'}`}>[{e.action.replace('RANGE_', '')}]</span>
              {e.user && <span className="mr-2">{e.user}</span>}
              <span className="text-[#A1A1AA]">{e.details}</span>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-center gap-4">
          <Link href="/demo/dashboard" data-testid="back-to-dashboard" className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-teal text-bg font-heading font-semibold text-sm">
            <LayoutDashboard className="w-4 h-4" /> Back to Dashboard
          </Link>
          <Link href="/range/leaderboard" className="text-xs text-teal underline">Leaderboard</Link>
        </div>
      </div>
    </div>
  );
}
