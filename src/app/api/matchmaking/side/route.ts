import { hasRangeAccess } from '@/lib/team-rules';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, checkRateLimit } from '@/lib/session';
import { pickSide, type Side } from '@/lib/range-runtime/lobby';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Sets the caller's side in a room they belong to; rejects an over-balanced side (never silently reassigns).
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (user === null) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!await hasRangeAccess(user.id)) return NextResponse.json({ success: false, error: 'Complete team formation and accept the rules of engagement.' }, { status: 403 });
    if (Number(user.is_profile_completed) !== 1) return NextResponse.json({ success: false, error: 'Complete your profile first.' }, { status: 403 });
    const rl = checkRateLimit(`mms_${user.id}`, 60, 60);
    if (rl.allowed === false) return NextResponse.json({ success: false, error: 'Too many requests. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } });

    const body = (await req.json().catch(() => null)) ?? {};
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 100) : '';
    const side = body.side === 'RED' || body.side === 'BLUE' ? (body.side as Side) : null;
    if (sessionId === '' || side === null) return NextResponse.json({ success: false, error: 'Missing session or side.' }, { status: 400 });

    const result = pickSide(user.id, sessionId, side);
    switch (result.kind) {
      case 'not_found':
        return NextResponse.json({ success: false, error: 'Room not found or already started.' }, { status: 404 });
      case 'forbidden':
        return NextResponse.json({ success: false, error: 'You are not in this room.' }, { status: 403 });
      case 'invalid':
        return NextResponse.json({ success: false, error: 'Choose RED or BLUE.' }, { status: 400 });
      case 'imbalance':
        return NextResponse.json({ success: false, error: `That side is full (${result.max} players).`, side: result.side, max: result.max }, { status: 409 });
      case 'ok':
        return NextResponse.json({ success: true, side: result.side });
    }
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
