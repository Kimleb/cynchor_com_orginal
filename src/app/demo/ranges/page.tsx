import Link from 'next/link';
import { incidentLevels } from '@/lib/incident-game';
import React from 'react';
import { requireUser } from '@/lib/guards';
import { RANGE_LEVELS, getPlayerHandle } from '@/lib/range-levels';
import { getUserLevelProgress, getLevelLeaderboard } from '@/lib/range-progress';
import { getShellProps } from '@/lib/dashboard-shell-props';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { RangesClient } from './RangesClient';

export const dynamic = 'force-dynamic';

export default async function RangesPage() {
  const user = await requireUser({ profile: true });
  const { shellProps } = await getShellProps(user);
  const handle = getPlayerHandle(user);
  const progress = await getUserLevelProgress(handle);

  const leaderboards: Record<number, Awaited<ReturnType<typeof getLevelLeaderboard>>> = {};
  for (const lvl of RANGE_LEVELS) {
    leaderboards[lvl.id] = await getLevelLeaderboard(lvl.id, 5);
  }

  if (process.env.VERCEL === '1' || process.env.CYNCHOR_DATABASE === 'postgres') {
    return (
      <DashboardShell {...shellProps}>
        <div className="space-y-6">
          <div className="rounded-2xl border border-border bg-surface p-6">
            <Link className="text-xs font-mono text-teal hover:underline" href="/demo/incident">
              ← Incident lobby
            </Link>
            <h1 className="mt-2 font-heading text-2xl font-bold text-text">Fintech response progress</h1>
            <p className="mt-1 text-xs text-muted">
              Rounds use the highest level unlocked by everyone in both teams. Earn points by settling or intercepting transfers to unlock your next level.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {incidentLevels.map((level) => {
              const result = progress.find((row) => row.levelId === level.id);
              return (
                <section key={level.id} className="space-y-3 rounded-2xl border border-border bg-surface p-5">
                  <p className="text-xs font-mono text-muted">
                    Level {level.id} · {result?.completed ? 'Completed' : result?.unlocked ? 'Unlocked' : 'Locked'}
                  </p>
                  <h2 className="font-heading text-xl font-bold text-text">{level.title}</h2>
                  <p className="text-xs font-mono text-teal">Personal best · {result?.bestScore ?? 0} pts</p>
                  <h3 className="text-xs font-heading font-semibold text-text">Leaderboard</h3>
                  {leaderboards[level.id].length ? (
                    <ol className="list-decimal pl-5 text-xs font-mono text-muted space-y-1">
                      {leaderboards[level.id].map((entry) => (
                        <li key={entry.username + entry.side}>
                          @{entry.username} · {entry.side} · {entry.best_score} pts
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="text-xs text-muted">No scores yet.</p>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      </DashboardShell>
    );
  }

  return (
    <DashboardShell {...shellProps}>
      <RangesClient
        handle={handle}
        levels={RANGE_LEVELS}
        progress={progress}
        leaderboards={leaderboards}
      />
    </DashboardShell>
  );
}
