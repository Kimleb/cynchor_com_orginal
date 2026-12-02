import { hasRangeAccess } from '@/lib/team-rules';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, checkRateLimit } from '@/lib/session';
import { joinFriendlyRoom } from '@/lib/range-runtime/lobby';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Joins an OPEN FRIENDLY room by its share code.
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (user === null) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!await hasRangeAccess(user.id)) return NextResponse.json({ success: false, error: 'Complete team formation and accept the rules of engagement.' }, { status: 403 });
    if (Number(user.is_profile_completed) !== 1) return NextResponse.json({ success: false, error: 'Complete your profile first.' }, { status: 403 });
    const rl = checkRateLimit(`mmj_${user.id}`, 30, 60);
    if (rl.allowed === false) return NextResponse.json({ success: false, error: 'Too many requests. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } });

    const body = (await req.json().catch(() => null)) ?? {};
    const roomCode = typeof body.roomCode === 'string' ? body.roomCode.slice(0, 16) : '';
    const result = joinFriendlyRoom(user.id, roomCode);
    switch (result.kind) {
      case 'not_found':
        return NextResponse.json({ success: false, error: 'No open room with that code.' }, { status: 404 });
      case 'full':
        return NextResponse.json({ success: false, error: 'That room is already full.' }, { status: 409 });
      case 'joined':
        return NextResponse.json({ success: true, sessionId: result.sessionId });
    }
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
