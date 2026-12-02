import { hasRangeAccess } from '@/lib/team-rules';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, checkRateLimit } from '@/lib/session';
import { createFriendlyRoom } from '@/lib/range-runtime/lobby';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Creates a FRIENDLY room owned by the caller and returns its share code.
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (user === null) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!await hasRangeAccess(user.id)) return NextResponse.json({ success: false, error: 'Complete team formation and accept the rules of engagement.' }, { status: 403 });
    if (Number(user.is_profile_completed) !== 1) return NextResponse.json({ success: false, error: 'Complete your profile first.' }, { status: 403 });
    const rl = checkRateLimit(`mmf_${user.id}`, 30, 60);
    if (rl.allowed === false) return NextResponse.json({ success: false, error: 'Too many requests. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } });

    const body = (await req.json().catch(() => null)) ?? {};
    const teamSize = Number(body.teamSize);
    const timerMinutes = Number(body.timerMinutes);
    const result = createFriendlyRoom(user.id, teamSize, timerMinutes);
    if (result.kind === 'invalid') {
      return NextResponse.json({ success: false, error: 'Pick a team size of 1, 2, or 3 and a timer of 15, 25, 35, or 50 minutes.' }, { status: 400 });
    }
    return NextResponse.json({ success: true, sessionId: result.sessionId, roomCode: result.roomCode });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
