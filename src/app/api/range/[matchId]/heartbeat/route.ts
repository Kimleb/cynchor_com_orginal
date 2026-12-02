import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/session';
import { getMatchAccess } from '@/lib/range-runtime/lobby';
import { heartbeat } from '@/lib/range-runtime/presence';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Presence check-in. Clients POST this every few seconds while in a live match. The caller's side is never trusted
// from the request — only membership matters here — and the heartbeat is recorded against the authenticated user.
export async function POST(_req: NextRequest, { params }: { params: Promise<{ matchId: string }> }) {
  try {
    const user = await getCurrentUser();
    if (user === null) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const access = getMatchAccess(user.id, (await params).matchId);
    if (access === null) {
      return NextResponse.json({ success: false, error: 'Forbidden: you are not a member of this match.' }, { status: 403 });
    }
    heartbeat(access.sessionId, user.id);
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
