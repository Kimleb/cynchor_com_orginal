import { hasRangeAccess } from '@/lib/team-rules';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/session';
import { buildReport } from '@/lib/range-runtime/reports';
import { getMatchAccess } from '@/lib/range-runtime/lobby';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// After Action Report: any signed-in user, once the match has ended. The read-only chat transcript is added
// ONLY for the caller's own side (resolved from getMatchAccess); a spectator receives no transcript.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params;
  try {
    const user = await getCurrentUser();
    if (user === null) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    if (!await hasRangeAccess(user.id)) return NextResponse.json({ success: false, error: 'Complete team formation and accept the rules of engagement.' }, { status: 403 });
    const viewerSide = getMatchAccess(user.id, matchId)?.side;
    const report = buildReport(matchId, viewerSide);
    if (report === null) {
      return NextResponse.json({ success: false, error: 'No ended range match with this ID.' }, { status: 404 });
    }
    return NextResponse.json({ success: true, report });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
