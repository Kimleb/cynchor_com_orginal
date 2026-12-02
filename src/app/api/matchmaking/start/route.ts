import { hasRangeAccess } from '@/lib/team-rules';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, checkRateLimit } from '@/lib/session';
import { recordLocalAuditLog as recordAuditLog } from '@/lib/db';
import { startMatch, stopMatch } from '@/lib/range-runtime/orchestrator';
import { finalizeAndStart, endRangeSession, getMatchAccess, recordRangeEvent } from '@/lib/range-runtime/lobby';
import { ensureScorerRunning } from '@/lib/range-runtime/scorer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Owner-only start of a FRIENDLY room. finalizeAndStart validates ownership/fullness/balance and assigns
// captains; this route then boots the target with the owner's chosen timer (timer_minutes * 60000).
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (user === null) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!await hasRangeAccess(user.id)) return NextResponse.json({ success: false, error: 'Complete team formation and accept the rules of engagement.' }, { status: 403 });
    if (Number(user.is_profile_completed) !== 1) return NextResponse.json({ success: false, error: 'Complete your profile first.' }, { status: 403 });
    const rl = checkRateLimit(`mmst_${user.id}`, 30, 60);
    if (rl.allowed === false) return NextResponse.json({ success: false, error: 'Too many requests. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } });

    const body = (await req.json().catch(() => null)) ?? {};
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.slice(0, 100) : '';
    if (sessionId === '') return NextResponse.json({ success: false, error: 'Missing session.' }, { status: 400 });

    const result = finalizeAndStart(user.id, sessionId);
    switch (result.kind) {
      case 'not_found':
        return NextResponse.json({ success: false, error: 'Room not found or already started.' }, { status: 404 });
      case 'forbidden':
        return NextResponse.json({ success: false, error: 'Only the room owner can start the match.' }, { status: 403 });
      case 'not_ready':
        return NextResponse.json({ success: false, error: result.reason === 'not_full' ? 'The room is not full yet.' : 'Both sides must be balanced before starting.' }, { status: 409 });
      case 'started':
        break;
    }

    ensureScorerRunning();
    try {
      await startMatch(result.sessionId, { userId: user.id, timeoutMs: result.timerMinutes * 60_000 });
    } catch (e) {
      console.error('[matchmaking] startMatch failed', e);
      recordRangeEvent({ matchId: result.sessionId, scope: 'ALL', action: 'RANGE_MATCH_FAILED', userId: user.id, details: 'target container failed to start' });
      await endRangeSession(result.sessionId, 'ended', stopMatch);
      return NextResponse.json({ success: false, error: 'The range target could not be started. Try again.' }, { status: 502 });
    }
    recordAuditLog({ userId: user.id, action: 'RANGE_MATCH_CREATED', details: `Match ${result.sessionId}` });
    const access = getMatchAccess(user.id, result.sessionId);
    return NextResponse.json({ success: true, matched: true, sessionId: result.sessionId, side: access?.side ?? null, status: access?.range?.status ?? 'STARTING' });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
