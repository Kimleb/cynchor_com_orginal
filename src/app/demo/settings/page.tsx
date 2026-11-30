import { requireUser } from '@/lib/guards';
import { getShellProps } from '@/lib/dashboard-shell-props';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { SettingsForm } from '@/components/dashboard/SettingsForm';

export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const user = await requireUser({ profile: true });
  const { summary, shellProps } = await getShellProps(user);

  return (
    <DashboardShell {...shellProps}>
      <SettingsForm
        initialUsername={summary.user.username}
        initialPreferences={summary.preferences}
      />
    </DashboardShell>
  );
}
