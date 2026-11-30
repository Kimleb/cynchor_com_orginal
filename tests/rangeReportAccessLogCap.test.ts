// DB-level test: RANGE_ACCESS_LOG rows must not share buildReport's 2000-row cap with scoring/summary rows, since a
// busy match's access-log feed (up to 50 rows per 5s pump, orchestrator.ts pumpLogs) can vastly outnumber them.
import { RULES_VERSION } from '../src/lib/demo-team';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase as getDb, createRangeMatch, updateRangeMatch, endRangeMatch, endLocalMatch as endMatch } from '../src/lib/db';
import { joinRangeQueue, recordRangeEvent } from '../src/lib/range-runtime/lobby';
import { buildReport } from '../src/lib/range-runtime/reports';
const tag = `rl${Date.now()}`;
let seq = 0;
function seedTeam(side: 'RED' | 'BLUE') {
  const db = getDb();
  const id = `t_${side}_${tag}_${++seq}`;
  const now = new Date().toISOString();
  db.prepare("INSERT INTO teams (id, name, side, leader_id, is_complete, status, created_at) VALUES (?, ?, ?, 'x', 1, 'RECRUITING', ?)").run(id, id, side, now);
  const uid = `u_${id}`;
  db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)").run(uid, uid, now);
  db.prepare('INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)').run(`tm_${uid}`, id, uid, now);
  db.prepare('INSERT INTO disclaimers (id, accepted_at, user_identifier, version) VALUES (?, ?, ?, ?)').run(RULES_VERSION + `tm_${uid}`, now, uid, RULES_VERSION);
  const uid2 = `${uid}b`;
  db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)").run(uid2, uid2, now);
  db.prepare('INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)').run(`tm_${uid2}`, id, uid2, now);
  db.prepare('INSERT INTO disclaimers (id, accepted_at, user_identifier, version) VALUES (?, ?, ?, ?)').run(RULES_VERSION + `tm_${uid2}`, now, uid2, RULES_VERSION);
  return { id, uid };
}
test('buildReport is not undercounted when RANGE_ACCESS_LOG floods past the 2000-row cap', () => {
  const db = getDb();
  db.prepare("DELETE FROM matchmaking_queue WHERE status = 'WAITING'").run();
  const red = seedTeam('RED');
  const blue = seedTeam('BLUE');
  joinRangeQueue(red.uid, red.id, 2);
  const r = joinRangeQueue(blue.uid, blue.id, 2);
  if (r.kind !== 'matched') throw new Error('pairing failed');
  const rtm = createRangeMatch(r.sessionId, new Date(Date.now() + 600_000).toISOString());
  updateRangeMatch(rtm.id, { container_id: `c_${rtm.id}`, network_id: `n_${rtm.id}`, status: 'RUNNING', vault_balance_cents: 50_000_000 });
  // Flood well past the 2000-row LIMIT with access-log rows, then record one of each scoring/summary action.
  for (let i = 0; i < 2500; i++) {
    recordRangeEvent({ matchId: r.sessionId, scope: 'BLUE', action: 'RANGE_ACCESS_LOG', details: `ACCESS GET /x ${i} 200` });
  }
  recordRangeEvent({ matchId: r.sessionId, scope: 'RED', userId: red.uid, action: 'RANGE_EXPLOIT_LANDED', details: 'exploit=idor-account landed' });
  recordRangeEvent({ matchId: r.sessionId, scope: 'BLUE', userId: blue.uid, action: 'RANGE_PATCH_APPLIED', details: 'patch=login-sqli' });
  recordRangeEvent({ matchId: r.sessionId, scope: 'BLUE', userId: blue.uid, action: 'RANGE_ALERT_ACKNOWLEDGED', details: 'alert=brute-force' });
  // More access-log rows after the scoring rows so they would still crowd out RANGE_MATCH_ENDED under the old cap.
  for (let i = 0; i < 2500; i++) {
    recordRangeEvent({ matchId: r.sessionId, scope: 'BLUE', action: 'RANGE_ACCESS_LOG', details: `ACCESS GET /y ${i} 200` });
  }
  endRangeMatch(rtm.id, 'ENDED');
  endMatch(r.sessionId);
  recordRangeEvent({
    matchId: r.sessionId, scope: 'ALL', action: 'RANGE_MATCH_ENDED',
    details: 'reason=vault-zero winner=RED vault_cents=0 mvp_red=none mvp_blue=none',
  });
  const report = buildReport(r.sessionId);
  assert.ok(report);
  assert.equal(report?.reason, 'vault-zero');
  assert.equal(report?.winner, 'RED');
  assert.equal(report?.score.exploitsLanded, 1);
  assert.equal(report?.score.patchesApplied, 1);
  assert.equal(report?.score.alertsAcknowledged, 1);
  assert.ok(report!.timeline.every((e) => e.action !== 'RANGE_ACCESS_LOG'));
});

test('buildReport timeline keeps late rows when repeat RANGE_EXPLOIT_BLOCKED rows exceed the 2000-row cap', () => {
  const db = getDb();
  db.prepare("DELETE FROM matchmaking_queue WHERE status = 'WAITING'").run();
  const red = seedTeam('RED');
  const blue = seedTeam('BLUE');
  joinRangeQueue(red.uid, red.id, 2);
  const r = joinRangeQueue(blue.uid, blue.id, 2);
  if (r.kind !== 'matched') throw new Error('pairing failed');
  const rtm = createRangeMatch(r.sessionId, new Date(Date.now() + 600_000).toISOString());
  updateRangeMatch(rtm.id, { container_id: `c_${rtm.id}`, network_id: `n_${rtm.id}`, status: 'RUNNING', vault_balance_cents: 50_000_000 });
  for (let i = 0; i < 2500; i++) {
    recordRangeEvent({ matchId: r.sessionId, scope: 'ALL', action: 'RANGE_EXPLOIT_BLOCKED', details: `exploit=sqli-login blocked ${i}` });
  }
  recordRangeEvent({ matchId: r.sessionId, scope: 'BLUE', userId: blue.uid, action: 'RANGE_PATCH_APPLIED', details: 'patch=late-patch' });
  recordRangeEvent({ matchId: r.sessionId, scope: 'BLUE', userId: blue.uid, action: 'RANGE_ALERT_ACKNOWLEDGED', details: 'alert=late-ack' });
  endRangeMatch(rtm.id, 'ENDED');
  endMatch(r.sessionId);
  recordRangeEvent({ matchId: r.sessionId, scope: 'ALL', action: 'RANGE_MATCH_ENDED', details: 'reason=timeout winner=BLUE vault_cents=50000000 mvp_red=none mvp_blue=none' });
  const report = buildReport(r.sessionId);
  assert.ok(report);
  assert.equal(report?.score.exploitsBlocked, 2500);
  assert.ok(report!.timeline.some((e) => e.action === 'RANGE_PATCH_APPLIED'));
  assert.ok(report!.timeline.some((e) => e.action === 'RANGE_ALERT_ACKNOWLEDGED'));
  assert.ok(report!.timeline.some((e) => e.action === 'RANGE_MATCH_ENDED'));
});
