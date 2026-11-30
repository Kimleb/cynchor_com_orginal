// A Red shell session that exhausts its recording budget must produce a visible signal: a Blue alert while the match
// runs and a warning in the after-action report, not only the internal truncated flag.
import { RULES_VERSION } from '../src/lib/demo-team';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openLocalDatabase as getDb, createRangeMatch, updateRangeMatch, endRangeMatch, endLocalMatch as endMatch } from '../src/lib/db';
import { joinRangeQueue, recordRangeEvent, getRangeEvents } from '../src/lib/range-runtime/lobby';
import { newAuditedRecorder, recordSessionClosed } from '../src/lib/range-runtime/shellBridge';
import { buildReport } from '../src/lib/range-runtime/reports';
const tag = `rt${Date.now()}`;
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
test('input-budget exhaustion raises a Blue alert and shows in the after-action report', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rec-trunc-'));
  process.env.RANGE_SESSION_LOG_DIR = dir;
  try {
    const db = getDb();
    db.prepare("DELETE FROM matchmaking_queue WHERE status = 'WAITING'").run();
    const red = seedTeam('RED');
    const blue = seedTeam('BLUE');
    joinRangeQueue(red.uid, red.id, 2);
    const r = joinRangeQueue(blue.uid, blue.id, 2);
    if (r.kind !== 'matched') throw new Error('pairing failed');
    const rtm = createRangeMatch(r.sessionId, new Date(Date.now() + 600_000).toISOString());
    updateRangeMatch(rtm.id, { container_id: `c_${rtm.id}`, network_id: `n_${rtm.id}`, status: 'RUNNING', vault_balance_cents: 50_000_000 });
    // A well-behaved session first: no alert, no warning.
    const calm = newAuditedRecorder(r.sessionId, red.uid, 100, 30);
    calm.input('ls\r');
    calm.close();
    assert.equal(getRangeEvents(r.sessionId, 'BLUE', 0).filter((e) => e.action === 'RANGE_ALERT_RAISED').length, 0);
    // The player pastes past the 8 MiB input budget.
    const rec = newAuditedRecorder(r.sessionId, red.uid, 100, 30);
    const chunk = 'x'.repeat(1024 * 1024);
    for (let i = 0; i < 10; i++) rec.input(chunk);
    rec.close();
    assert.equal(rec.truncated, true);
    recordSessionClosed(r.sessionId, red.uid, rec);
    recordSessionClosed(r.sessionId, red.uid, calm);
    const blueAlerts = getRangeEvents(r.sessionId, 'BLUE', 0).filter((e) => e.action === 'RANGE_ALERT_RAISED');
    assert.equal(blueAlerts.length, 1, 'exactly one alert for the exhausted direction');
    assert.match(blueAlerts[0].details, /recording-truncated: .*input recording budget/);
    assert.ok(!blueAlerts[0].details.includes(red.uid), 'the Blue-visible alert does not name the Red player');
    assert.equal(getRangeEvents(r.sessionId, 'RED', 0).filter((e) => e.action === 'RANGE_ALERT_RAISED').length, 0, 'Red does not see the alert');
    endRangeMatch(rtm.id, 'ENDED');
    endMatch(r.sessionId);
    recordRangeEvent({ matchId: r.sessionId, scope: 'ALL', action: 'RANGE_MATCH_ENDED', details: 'reason=timeout winner=BLUE vault_cents=50000000 mvp_red=none mvp_blue=none' });
    const report = buildReport(r.sessionId)!;
    const p = report.playerStages.find((x) => x.name === red.uid);
    assert.ok(p, 'a player with an incomplete audit appears in the report even with no logged commands');
    assert.equal(p!.truncatedSessions, 1);
  } finally {
    delete process.env.RANGE_SESSION_LOG_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
