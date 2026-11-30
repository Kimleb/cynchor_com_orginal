import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, checkRateLimit } from '@/lib/session';
import { getMatchAccess, acknowledgeAlert } from '@/lib/range-runtime/lobby';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Blue members acknowledge a raised detector alert by its audit rowid. Each acknowledgement is logged to audit_logs.
export async function POST(req: NextRequest, { params }: { params: Promise<{ matchId: string }> }) {
  try {
    const user = await getCurrentUser();
    if (user === null) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const access = getMatchAccess(user.id, (await params).matchId);
    if (access === null || access.side !== 'BLUE') {
      return NextResponse.json({ success: false, error: 'Forbidden: alerts are for the Blue team of this match.' }, { status: 403 });
    }
    const rl = checkRateLimit(`ralert_${user.id}`, 60, 60);
    if (rl.allowed === false) {
      return NextResponse.json({ success: false, error: 'Too many requests. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } });
    }
    const range = access.range;
    if (!access.matchActive || range === undefined || range.status !== 'RUNNING') {
      return NextResponse.json({ success: false, error: 'The match is not running.' }, { status: 409 });
    }
    const body = (await req.json().catch(() => null)) ?? {};
    const alertId = Number(body.alertId);
    if (!Number.isSafeInteger(alertId) || alertId <= 0) {
      return NextResponse.json({ success: false, error: 'alertId must be a positive integer.' }, { status: 400 });
    }
    const result = acknowledgeAlert(access.sessionId, user.id, alertId);
    if (result.kind === 'not_found') return NextResponse.json({ success: false, error: 'Alert not found.' }, { status: 404 });
    if (result.kind === 'already') return NextResponse.json({ success: false, error: 'Alert already acknowledged.' }, { status: 409 });
    return NextResponse.json({ success: true, alertId });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
