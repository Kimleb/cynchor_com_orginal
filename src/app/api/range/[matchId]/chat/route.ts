import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, checkRateLimit } from '@/lib/session';
import { getMatchAccess } from '@/lib/range-runtime/lobby';
import { postChat, listChat } from '@/lib/range-runtime/chat';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Per-side team chat. The side is always derived server-side from getMatchAccess; there is no code path here
// that returns another side's rows. GET lists the caller's side; POST posts a message (or, for a captain, a
// pinned assignment) to the caller's side.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params;
  try {
    const user = await getCurrentUser();
    if (user === null) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (getMatchAccess(user.id, matchId) === null) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    const { status, data } = listChat(user.id, matchId);
    return NextResponse.json({ success: status === 200, ...data }, { status });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ matchId: string }> }) {
  const { matchId } = await params;
  try {
    const user = await getCurrentUser();
    if (user === null) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (getMatchAccess(user.id, matchId) === null) return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
    const rl = checkRateLimit(`rchat_${user.id}`, 30, 60);
    if (rl.allowed === false) return NextResponse.json({ success: false, error: 'Too many requests. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } });
    const body = (await req.json().catch(() => null)) ?? {};
    const { status, data } = postChat(user.id, matchId, body.message, { isAssignment: body.isAssignment === true });
    return NextResponse.json({ success: status === 200, ...data }, { status });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
