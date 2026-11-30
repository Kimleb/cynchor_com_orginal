import { requireUser } from '@/lib/guards';
import { getShellProps } from '@/lib/dashboard-shell-props';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { HomeDashboard } from '@/components/dashboard/HomeDashboard';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const user = await requireUser({ profile: true });
  const { summary, shellProps } = await getShellProps(user);

  return (
    <DashboardShell {...shellProps}>
      <HomeDashboard summary={summary} />
    </DashboardShell>
  );
}
