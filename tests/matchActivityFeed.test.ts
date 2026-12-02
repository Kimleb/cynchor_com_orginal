// Condensed activity feed + captain per-teammate status. The feed shows the caller's side (RED+ALL) mapped
// to readable lines, never a Blue-only line and never a raw shell command. captainStatus is captain-only.
// No Docker. Follows rangeQueueAndMatch.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openLocalDatabase as getDb } from '../src/lib/db';
import { recordRangeEvent } from '../src/lib/range-runtime/lobby';
import { activityFeed, captainStatus } from '../src/lib/range-runtime/activityFeed';

const tag = `feed${Date.now()}`;
let seq = 0;

function plainUser(): string {
  const id = `u_${tag}_${++seq}`;
  getDb().prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)").run(id, id, new Date().toISOString());
  return id;
}

function createRoom(teamSize: number): string {
  const id = `match_${randomUUID()}`;
  getDb().prepare("INSERT INTO match_sessions (id, mode, status, queue_mode, team_size, created_at) VALUES (?, 'RANGE', 'ACTIVE', 'RANDOM', ?, ?)")
    .run(id, teamSize, new Date().toISOString());
  return id;
}

function addMember(sessionId: string, userId: string, side: 'RED' | 'BLUE', isCaptain = 0) {
  getDb().prepare('INSERT INTO matchroom_members (id, session_id, user_id, side, is_captain, joined_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(`mrm_${randomUUID()}`, sessionId, userId, side, isCaptain, new Date().toISOString());
}

test('the activity feed is readable, side-scoped, and never leaks Blue events or raw shell text', () => {
  const redCap = plainUser();
  const redMember = plainUser();
  const blueCap = plainUser();
  const sessionId = createRoom(2);
  addMember(sessionId, redCap, 'RED', 1);
  addMember(sessionId, redMember, 'RED', 0);
  addMember(sessionId, blueCap, 'BLUE', 1);

  // Red-visible events (RED scope + one shared ALL scope), a Blue-only event, and raw/noisy excluded ones.
  recordRangeEvent({ matchId: sessionId, scope: 'ALL', action: 'RANGE_EXPLOIT_LANDED', userId: redMember, details: 'exploit=sqli-login' });
  recordRangeEvent({ matchId: sessionId, scope: 'RED', action: 'RANGE_SHELL_STARTED', userId: redMember, details: 'ip=10.7.7.7' });
  recordRangeEvent({ matchId: sessionId, scope: 'RED', action: 'RANGE_PROXY_REQUEST', userId: redMember, details: 'GET /login -> 200' });
  recordRangeEvent({ matchId: sessionId, scope: 'BLUE', action: 'RANGE_PATCH_APPLIED', userId: blueCap, details: 'patched server.js (120 bytes)' });
  // Recorded last so it is the teammate's most recent action for the captain summary.
  recordRangeEvent({ matchId: sessionId, scope: 'RED', action: 'RANGE_SHELL_COMMAND', userId: redMember, details: 'nmap -sV target.internal' });

  const redFeed = activityFeed(redCap, sessionId);
  const texts = redFeed.map((l) => l.text);
  assert.ok(texts.some((t) => /exploit landed: sqli-login/i.test(t)), 'ALL-scope exploit is mapped into the feed without a name');
  assert.ok(texts.some((t) => /opened a shell/.test(t)), 'RED shell start is mapped into the feed');
  assert.equal(texts.some((t) => t.includes('server.js')), false, 'a Blue-only patch never reaches the Red feed');
  assert.equal(texts.some((t) => t.includes('nmap')), false, 'raw shell command text never reaches the plain feed');
  assert.equal(texts.some((t) => t.includes('/login')), false, 'raw proxy requests are excluded from the feed');

  // The same side-scoped feed is visible to every teammate on that side.
  assert.deepEqual(activityFeed(redMember, sessionId).map((l) => l.text), texts);

  // captainStatus: present only for the captain, and surfaces the teammate's latest action (a short command preview).
  const status = captainStatus(redCap, sessionId);
  assert.ok(status !== null, 'the captain gets a status block');
  const memberStatus = status!.find((s) => s.userId === redMember);
  assert.ok(memberStatus && memberStatus.action === 'RANGE_SHELL_COMMAND');
  assert.equal(memberStatus!.currently, 'nmap -sV target.internal');
  assert.equal(status!.every((s) => s.userId === redCap || s.userId === redMember), true, 'only Red-side teammates appear');
  assert.equal(captainStatus(redMember, sessionId), null, 'a non-captain teammate has no status block');

  // 1v1 has no captain, so no status block.
  const soloId = createRoom(1);
  addMember(soloId, redCap, 'RED', 0);
  assert.equal(captainStatus(redCap, soloId), null);
});
