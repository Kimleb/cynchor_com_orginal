import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/session';
import { getMatchAccess } from '@/lib/range-runtime/lobby';
import { activityFeed, captainStatus } from '@/lib/range-runtime/activityFeed';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Condensed activity feed for the caller's side (visible to every teammate on that side). The captainStatus
// block is included ONLY when the caller is that side's captain. Neither can ever see the opposing side's
// feed — the same scope boundary as chat.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params;
  try {
    const user = await getCurrentUser();
    if (user === null) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const access = getMatchAccess(user.id, matchId);
    if (access === null) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    const feed = activityFeed(user.id, matchId);
    const captain = access.isCaptain ? captainStatus(user.id, matchId) : null;
    return NextResponse.json({ success: true, side: access.side, feed, captainStatus: captain });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
