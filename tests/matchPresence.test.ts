import { RULES_VERSION } from '../src/lib/demo-team';
// DB-level + in-process presence tests. No Docker: presence is a process-global map driven by heartbeats with an
// explicit `now`, and the roster for a snapshot is read from the seeded match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase as getDb } from '../src/lib/db';
import { joinRangeQueue } from '../src/lib/range-runtime/lobby';
import { heartbeat, isShellFrozen, isPermanentlyOut, presenceSnapshot, GRACE_MS, RECONNECT_MS } from '../src/lib/range-runtime/presence';

const tag = `pres${Date.now()}`;
let seq = 0;
function seedTeam(side: 'RED' | 'BLUE', members: number) {
  const db = getDb();
  const id = `t_${side}_${tag}_${++seq}`;
  const now = new Date().toISOString();
  db.prepare("INSERT INTO teams (id, name, side, leader_id, is_complete, status, created_at) VALUES (?, ?, ?, 'x', 1, 'RECRUITING', ?)").run(id, id, side, now);
  const users: string[] = [];
  for (let i = 0; i < members; i++) {
    const uid = `u_${id}_${i}`;
    db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)").run(uid, uid, now);
    db.prepare('INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)').run(`tm_${uid}`, id, uid, now);
    db.prepare('INSERT INTO disclaimers (id, accepted_at, user_identifier, version) VALUES (?, ?, ?, ?)').run(RULES_VERSION + `tm_${uid}`, now, uid, RULES_VERSION);
    users.push(uid);
  }
  return { id, users };
}
function pairSize(size: number) {
  getDb().prepare("DELETE FROM matchmaking_queue WHERE status = 'WAITING'").run();
  const red = seedTeam('RED', size);
  const blue = seedTeam('BLUE', size);
  assert.equal(joinRangeQueue(red.users[0], red.id, size).kind, 'queued');
  const r = joinRangeQueue(blue.users[0], blue.id, size);
  assert.equal(r.kind, 'matched');
  if (r.kind !== 'matched') throw new Error('unreachable');
  return { red, blue, sessionId: r.sessionId };
}

test('a player is connected within grace, disconnected past it, and permanently out past the reconnect window', () => {
  const sid = `${tag}_a`;
  const uid = 'u_pres_a';
  const t0 = 1_700_000_000_000;
  heartbeat(sid, uid, t0);
  assert.equal(isShellFrozen(sid, uid, t0), false);
  assert.equal(isShellFrozen(sid, uid, t0 + GRACE_MS), false, 'at the grace edge still connected');
  assert.equal(isShellFrozen(sid, uid, t0 + GRACE_MS + 1), true, 'past 8s grace: disconnected');
  assert.equal(isPermanentlyOut(sid, uid, t0 + GRACE_MS + 1), false, 'disconnected is not yet permanently out');
  const out = t0 + GRACE_MS + RECONNECT_MS + 2;
  assert.equal(isPermanentlyOut(sid, uid, out), true, 'past the 60s reconnect window: permanently out');
  assert.equal(isShellFrozen(sid, uid, out), true);
});

test('a heartbeat within the reconnect window unfreezes a disconnected player; a late heartbeat does not revive', () => {
  const sid = `${tag}_b`;
  const uid = 'u_pres_b';
  const t0 = 1_700_000_100_000;
  heartbeat(sid, uid, t0);
  const dc = t0 + GRACE_MS + 1;
  assert.equal(isShellFrozen(sid, uid, dc), true);
  const back = dc + 10_000; // well within the 60s window
  heartbeat(sid, uid, back);
  assert.equal(isShellFrozen(sid, uid, back), false, 'reconnected within 60s: input flows again');
  // Run fully out, then a heartbeat that arrives after the window must not bring the player back.
  const out = back + GRACE_MS + RECONNECT_MS + 5;
  assert.equal(isPermanentlyOut(sid, uid, out), true);
  heartbeat(sid, uid, out);
  assert.equal(isPermanentlyOut(sid, uid, out), true, 'a heartbeat past the window does not revive a permanently-out player');
  assert.equal(isShellFrozen(sid, uid, out), true);
});

test('presence snapshot names only the caller side and anonymizes the opposing side', () => {
  const { red, blue, sessionId } = pairSize(2);
  const t0 = 1_700_000_200_000;
  heartbeat(sessionId, red.users[0], t0);
  // red.users[1] never checks in.
  heartbeat(sessionId, blue.users[0], t0);
  const snap = presenceSnapshot(sessionId, 'RED', t0);
  assert.equal(snap.own.length, 2);
  assert.ok(snap.own.every((m) => typeof m.name === 'string' && m.name.length > 0), 'own side is named');
  assert.ok(snap.own.some((m) => m.userId === red.users[0] && m.connected === true));
  assert.ok(snap.own.some((m) => m.userId === red.users[1] && m.connected === false));
  assert.equal(snap.opposing.length, 2);
  for (const slot of snap.opposing) {
    assert.ok(!('name' in slot) && !('userId' in slot), 'opposing slots carry no identity');
    assert.equal(typeof slot.position, 'number');
  }
  // From Blue's view the identities flip: Blue is named, Red is anonymized.
  const blueSnap = presenceSnapshot(sessionId, 'BLUE', t0);
  assert.ok(blueSnap.own.some((m) => m.userId === blue.users[0]));
  assert.ok(blueSnap.opposing.every((slot) => !('userId' in slot) && !('name' in slot)));
});
