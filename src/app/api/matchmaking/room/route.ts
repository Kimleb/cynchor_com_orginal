import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/session';
import { getRoomView } from '@/lib/range-runtime/lobby';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Read-only matchroom state for the lobby UI. Only a member of the room may read it; the side is derived from the
// database, never the request. Clients poll this to see the roster, side picks, captains and whether the owner has
// started (status flips to ACTIVE, at which point the client enters the live match).
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (user === null) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    const sessionId = req.nextUrl.searchParams.get('sessionId') ?? '';
    if (sessionId === '') return NextResponse.json({ success: false, error: 'Missing session.' }, { status: 400 });
    const room = getRoomView(user.id, sessionId);
    if (room === null) return NextResponse.json({ success: false, error: 'Room not found or you are not a member.' }, { status: 404 });
    return NextResponse.json({ success: true, room });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
