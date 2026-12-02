import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/session';
import { getMatchAccess } from '@/lib/range-runtime/lobby';
import { presenceSnapshot } from '@/lib/range-runtime/presence';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Presence snapshot for the caller's side. The side is derived from the database (getMatchAccess), never the request,
// so a Red caller only ever sees Red names; the opposing side is returned as anonymized positional slots.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ matchId: string }> }) {
  try {
    const user = await getCurrentUser();
    if (user === null) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const access = getMatchAccess(user.id, (await params).matchId);
    if (access === null) {
      return NextResponse.json({ success: false, error: 'Forbidden: you are not a member of this match.' }, { status: 403 });
    }
    return NextResponse.json({ success: true, presence: presenceSnapshot(access.sessionId, access.side) });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
