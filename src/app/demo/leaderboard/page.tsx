import { requireUser } from '@/lib/guards';
import { getShellProps } from '@/lib/dashboard-shell-props';
import { buildLeaderboard } from '@/lib/range-runtime/reports';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { LeaderboardView } from '@/components/dashboard/LeaderboardView';

export const dynamic = 'force-dynamic';

export default async function DashboardLeaderboardPage() {
  const user = await requireUser({ profile: true });
  const { shellProps } = await getShellProps(user);
  const initialData = buildLeaderboard();

  return (
    <DashboardShell {...shellProps}>
      <LeaderboardView initialData={initialData} />
    </DashboardShell>
  );
}
