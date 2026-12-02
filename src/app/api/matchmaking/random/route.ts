import { hasRangeAccess } from '@/lib/team-rules';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, checkRateLimit } from '@/lib/session';
import { recordLocalAuditLog as recordAuditLog } from '@/lib/db';
import { startMatch, stopMatch } from '@/lib/range-runtime/orchestrator';
import { joinRandomQueue, endRangeSession, getMatchAccess, recordRangeEvent, RANDOM_TIMER_MINUTES, type Side } from '@/lib/range-runtime/lobby';
import { ensureScorerRunning } from '@/lib/range-runtime/scorer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Thin wrapper over joinRandomQueue. When the pool fills, this starts the target (30-min fixed timer) and
// returns the sessionId so the client goes straight into the match (no matchroom screen).
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (user === null) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!await hasRangeAccess(user.id)) return NextResponse.json({ success: false, error: 'Complete team formation and accept the rules of engagement.' }, { status: 403 });
    if (Number(user.is_profile_completed) !== 1) return NextResponse.json({ success: false, error: 'Complete your profile first.' }, { status: 403 });
    const rl = checkRateLimit(`mmr_${user.id}`, 30, 60);
    if (rl.allowed === false) return NextResponse.json({ success: false, error: 'Too many requests. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } });

    const body = (await req.json().catch(() => null)) ?? {};
    const side = body.side === 'RED' || body.side === 'BLUE' ? (body.side as Side) : null;
    const teamSize = Number(body.teamSize);
    if (side === null) return NextResponse.json({ success: false, error: 'Choose RED or BLUE.' }, { status: 400 });

    const result = joinRandomQueue(user.id, side, teamSize);
    switch (result.kind) {
      case 'invalid':
        return NextResponse.json({ success: false, error: 'Pick a side and a team size of 1, 2, or 3.' }, { status: 400 });
      case 'busy':
        return NextResponse.json({ success: false, error: 'You are already queued for a match.' }, { status: 409 });
      case 'queued':
        return NextResponse.json({ success: true, matched: false, sessionId: result.sessionId, message: 'Searching for opponents...' });
      case 'matched':
        break;
    }

    ensureScorerRunning();
    try {
      await startMatch(result.sessionId, { userId: user.id, timeoutMs: RANDOM_TIMER_MINUTES * 60_000 });
    } catch (e) {
      console.error('[matchmaking] startMatch failed', e);
      recordRangeEvent({ matchId: result.sessionId, scope: 'ALL', action: 'RANGE_MATCH_FAILED', userId: user.id, details: 'target container failed to start' });
      await endRangeSession(result.sessionId, 'ended', stopMatch);
      return NextResponse.json({ success: false, error: 'The range target could not be started. Try again.' }, { status: 502 });
    }
    recordAuditLog({ userId: user.id, action: 'RANGE_MATCH_CREATED', details: `Match ${result.sessionId}` });
    const access = getMatchAccess(user.id, result.sessionId);
    return NextResponse.json({ success: true, matched: true, sessionId: result.sessionId, side: access?.side ?? side, status: access?.range?.status ?? 'STARTING' });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
