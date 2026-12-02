import { hasRangeAccess } from '@/lib/team-rules';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, checkRateLimit } from '@/lib/session';
import { recordLocalAuditLog as recordAuditLog } from '@/lib/db';
import { startMatch, stopMatch } from '@/lib/range-runtime/orchestrator';
import { createSoloMatch, endRangeSession, getMatchAccess, recordRangeEvent, SOLO_TIMER_MINUTES, type AiDifficulty, type Side } from '@/lib/range-runtime/lobby';
import { ensureScorerRunning } from '@/lib/range-runtime/scorer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Solo match: the caller picks a side and a difficulty; the opposite side is played by a scripted external AI
// (see aiOpponent.ts). This starts a standard 1v1 RANGE target on the fixed 30-min solo timer. There is NO route
// for submitting AI actions: the AI seam is in-process, so this adds no new AI surface.
export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (user === null) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    if (!await hasRangeAccess(user.id)) return NextResponse.json({ success: false, error: 'Complete team formation and accept the rules of engagement.' }, { status: 403 });
    if (Number(user.is_profile_completed) !== 1) return NextResponse.json({ success: false, error: 'Complete your profile first.' }, { status: 403 });
    const rl = checkRateLimit(`mms_${user.id}`, 30, 60);
    if (rl.allowed === false) return NextResponse.json({ success: false, error: 'Too many requests. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } });

    const body = (await req.json().catch(() => null)) ?? {};
    const side = body.side === 'RED' || body.side === 'BLUE' ? (body.side as Side) : null;
    const difficulty = body.difficulty === 'EASY' || body.difficulty === 'MEDIUM' || body.difficulty === 'HARD' ? (body.difficulty as AiDifficulty) : null;
    if (side === null || difficulty === null) return NextResponse.json({ success: false, error: 'Choose a side (RED or BLUE) and a difficulty (EASY, MEDIUM or HARD).' }, { status: 400 });

    const result = createSoloMatch(user.id, side, difficulty);
    if (result.kind === 'invalid') return NextResponse.json({ success: false, error: 'Choose a side (RED or BLUE) and a difficulty (EASY, MEDIUM or HARD).' }, { status: 400 });

    ensureScorerRunning();
    try {
      await startMatch(result.sessionId, { userId: user.id, timeoutMs: SOLO_TIMER_MINUTES * 60_000 });
    } catch (e) {
      console.error('[matchmaking] solo startMatch failed', e);
      recordRangeEvent({ matchId: result.sessionId, scope: 'ALL', action: 'RANGE_MATCH_FAILED', userId: user.id, details: 'target container failed to start' });
      await endRangeSession(result.sessionId, 'ended', stopMatch);
      return NextResponse.json({ success: false, error: 'The range target could not be started. Try again.' }, { status: 502 });
    }
    recordAuditLog({ userId: user.id, action: 'RANGE_MATCH_CREATED', details: `Solo match ${result.sessionId}` });
    const access = getMatchAccess(user.id, result.sessionId);
    return NextResponse.json({ success: true, sessionId: result.sessionId, side: access?.side ?? side, status: access?.range?.status ?? 'STARTING' });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
