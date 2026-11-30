import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/guards';
import { membership } from '@/lib/team-rules';
import { getShellProps } from '@/lib/dashboard-shell-props';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import SquadChat from '../team/SquadChat';
import TeamRoster from '../team/TeamRoster';

export const dynamic = 'force-dynamic';

export default async function FintechPage() {
  const user = await requireUser({ profile: true });
  const member = await membership(user.id);
  if (!member) redirect('/demo/team');
  const { shellProps } = await getShellProps(user);
  const lobby =
    process.env.VERCEL !== '1' && process.env.CYNCHOR_DATABASE !== 'postgres'
      ? '/range/lobby'
      : '/demo/incident';

  return (
    <DashboardShell {...shellProps}>
      <div className="space-y-6">
        <TeamRoster memberId={member.id} lobby={lobby} />
        <SquadChat />
      </div>
    </DashboardShell>
  );
}
