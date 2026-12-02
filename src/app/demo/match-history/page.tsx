import Link from 'next/link';
import { requireUser } from '@/lib/guards';
import { getShellProps } from '@/lib/dashboard-shell-props';
import { getPlayerMatchHistory } from '@/lib/dashboard-data';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import {
  History,
  Crosshair,
  ShieldCheck,
  FileText,
  ArrowRight,
  Radio,
  DollarSign,
} from 'lucide-react';

export const dynamic = 'force-dynamic';

function formatMoney(cents: number | null): string {
  if (cents === null) return '—';
  return `$${(cents / 100).toLocaleString()}`;
}

export default async function MatchHistoryPage() {
  const user = await requireUser({ profile: true });
  const { shellProps } = await getShellProps(user);
  const matches = await getPlayerMatchHistory(user.id);

  return (
    <DashboardShell {...shellProps}>
      <div className="space-y-6">
        <header className="rounded-2xl border border-border bg-surface p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widestlabel text-muted">
              <History className="w-3.5 h-3.5 text-teal" />
              <span>Operations Log</span>
            </div>
            <h1 className="font-heading text-2xl font-bold text-text tracking-tightest">
              Match History
            </h1>
            <p className="text-xs text-muted">
              Chronological record of your cyber-range engagements, vault outcomes, and After Action Reports.
            </p>
          </div>
          <span className="text-xs font-mono text-muted bg-surface-2 px-3 py-1.5 rounded-xl border border-border">
            {matches.length} {matches.length === 1 ? 'engagement' : 'engagements'}
          </span>
        </header>

        {matches.length === 0 ? (
          <section className="rounded-2xl border border-border bg-surface p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-surface-2 border border-border mx-auto flex items-center justify-center">
              <History className="w-6 h-6 text-teal" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h2 className="font-heading text-lg font-bold text-text">No engagements recorded yet</h2>
              <p className="text-xs text-muted leading-relaxed">
                Your completed Red vs Blue matches, vault telemetry, and After Action Reports will appear here once you enter your first operation.
              </p>
            </div>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
              <Link
                href={shellProps.hasTeam ? '/demo/fintech' : '/demo/team'}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal text-bg font-heading font-semibold text-xs hover:shadow-glow-teal transition-all"
              >
                {shellProps.hasTeam ? 'Open squad lobby' : 'Create or join a team'}
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <Link
                href="/demo/ranges"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-border text-text font-heading font-medium text-xs hover:bg-surface-2 transition-colors"
              >
                Explore ranges
              </Link>
            </div>
          </section>
        ) : (
          <div className="space-y-3">
            {matches.map((m) => {
              const resultBadge =
                m.result === 'WIN'
                  ? 'bg-teal/15 text-teal border-teal/30'
                  : m.result === 'LOSS'
                    ? 'bg-danger/15 text-danger border-danger/30'
                    : m.result === 'ACTIVE'
                      ? 'bg-teal/10 text-teal border-teal/40'
                      : 'bg-surface-2 text-muted border-border';

              return (
                <article
                  key={m.matchId}
                  className="rounded-2xl border border-border bg-surface p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-teal/40 transition-colors"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-mono font-semibold border ${resultBadge}`}>
                        {m.result === 'ACTIVE' && <Radio className="w-3 h-3 animate-pulse" />}
                        {m.result}
                      </span>
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-surface-2 border border-border text-muted">
                        {m.mode}
                      </span>
                      {m.mode === 'RANGE' && (
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-surface-2 border border-border text-muted">
                          {m.queueMode === 'SOLO' ? 'Solo vs AI' : `${m.queueMode} · ${m.teamSize}v${m.teamSize}`}
                        </span>
                      )}
                      {m.sidePlayed && (
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-mono font-semibold ${
                            m.sidePlayed === 'RED' ? 'text-danger' : 'text-teal'
                          }`}
                        >
                          {m.sidePlayed === 'RED' ? <Crosshair className="w-3 h-3" /> : <ShieldCheck className="w-3 h-3" />}
                          {m.sidePlayed}
                        </span>
                      )}
                      <span className="text-[11px] font-mono text-muted">
                        {new Date(m.startedAt).toLocaleString()}
                      </span>
                    </div>

                    <div className="font-heading font-semibold text-sm text-text">
                      {m.redTeamName || 'Red Squad'} <span className="text-muted font-normal">vs</span> {m.blueTeamName || 'Blue Squad'}
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-muted">
                      <span className="inline-flex items-center gap-1">
                        <DollarSign className="w-3.5 h-3.5 text-teal" />
                        Vault: <strong className="text-text">{formatMoney(m.vaultFinalCents)}</strong>
                        {m.vaultFinalCents !== null && ` / ${formatMoney(m.vaultStartCents)}`}
                      </span>
                      {m.reason && <span>Outcome: {m.reason}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {m.status === 'ACTIVE' ? (
                      <Link
                        href={m.mode === 'RANGE' ? `/range/match/${m.matchId}` : '/demo/incident'}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal text-bg font-heading font-semibold text-xs hover:shadow-glow-teal transition-all"
                      >
                        Rejoin match
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    ) : m.hasReport ? (
                      <Link
                        href={`/range/match/${m.matchId}/report`}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-border bg-surface-2 text-text font-heading font-semibold text-xs hover:border-teal transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5 text-teal" />
                        After Action Report
                      </Link>
                    ) : (
                      <span className="text-[11px] font-mono text-muted">No report</span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </DashboardShell>
  );
}
