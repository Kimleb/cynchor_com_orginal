import { getDashboardSummary } from '@/lib/dashboard-data';
import type { User } from '@/types';

export async function getShellProps(user: User) {
  const summary = await getDashboardSummary(user);
  return {
    summary,
    shellProps: {
      username: summary.user.username,
      rankLabel: summary.rank.label,
      avatarId: summary.preferences.avatarId,
      avatarData: summary.preferences.avatarData,
      hasTeam: summary.team !== null,
    },
  };
}
