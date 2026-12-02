import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser, checkRateLimit } from '@/lib/session';
import { getMatchAccess } from '@/lib/range-runtime/lobby';
import { startShell } from '@/lib/range-runtime/shellOrchestrator';
import { issueShellTicket, SHELL_WS_PATH } from '@/lib/range-runtime/shellBridge';
import { isPermanentlyOut } from '@/lib/range-runtime/presence';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Red players only: lazily starts the caller's own shell container and returns a single-use ticket for the WebSocket
// bridge (SHELL_WS_PATH). Auth is identical to the proxy route; the WebSocket itself accepts nothing but these tickets.
export async function POST(_req: NextRequest, { params }: { params: Promise<{ matchId: string }> }) {
  try {
    const user = await getCurrentUser();
    if (user === null) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const access = getMatchAccess(user.id, (await params).matchId);
    if (access === null || access.side !== 'RED') {
      return NextResponse.json({ success: false, error: 'Forbidden: shells are for the Red team of this match.' }, { status: 403 });
    }
    const rl = checkRateLimit(`rshell_${user.id}`, 20, 60);
    if (rl.allowed === false) {
      return NextResponse.json({ success: false, error: 'Too many requests. Please try again later.' }, { status: 429, headers: { 'Retry-After': String(rl.retryAfter || 60) } });
    }
    if (!access.matchActive || access.range === undefined || access.range.status !== 'RUNNING') {
      return NextResponse.json({ success: false, error: 'The match target is not running.' }, { status: 409 });
    }
    if (isPermanentlyOut(access.sessionId, user.id)) {
      return NextResponse.json({ success: false, error: 'You are out of this match: the reconnect window has closed.' }, { status: 409 });
    }
    let containerId: string;
    try {
      containerId = await startShell(access.sessionId, user.id);
    } catch {
      return NextResponse.json({ success: false, error: 'Your shell could not be started.' }, { status: 503 });
    }
    return NextResponse.json({ success: true, ticket: issueShellTicket(access.sessionId, user.id, containerId), wsPath: SHELL_WS_PATH });
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: 'Internal error.' }, { status: 500 });
  }
}
