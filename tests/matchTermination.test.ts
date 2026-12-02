import { RULES_VERSION } from '../src/lib/demo-team';
// DB-level termination-rule tests. No Docker: the container stop is stubbed and presence is driven by heartbeats
// with a backdated `now` so a player is already past the 60s reconnect window when the scorer evaluates the match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase as getDb, createRangeMatch, updateRangeMatch, getRangeMatch, endRangeMatch } from '../src/lib/db';
import { joinRangeQueue, getRangeEvents, type StopFn } from '../src/lib/range-runtime/lobby';
import { scoreTick } from '../src/lib/range-runtime/scorer';
import { heartbeat, GRACE_MS, RECONNECT_MS, isShellFrozen } from '../src/lib/range-runtime/presence';
import type { Transport } from '../src/lib/range-runtime/exploitChecks';

const tag = `term${Date.now()}`;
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
function runRange(sessionId: string, timeoutAt = new Date(Date.now() + 60_000).toISOString()) {
  const rtm = createRangeMatch(sessionId, timeoutAt);
  updateRangeMatch(rtm.id, { container_id: 'stub-container', network_id: 'stub-net', status: 'RUNNING' });
  return rtm;
}
const stopStub = (calls: string[]): StopFn => async (id, o) => {
  calls.push(`${id}:${o.reason}`);
  const rtm = getRangeMatch(id);
  if (rtm === undefined || (rtm.status !== 'RUNNING' && rtm.status !== 'STARTING')) return false;
  return endRangeMatch(rtm.id, o.reason);
};
// Backdate a player's last heartbeat so they are already past the reconnect window at real Date.now().
function markOut(sessionId: string, userId: string) {
  heartbeat(sessionId, userId, Date.now() - (GRACE_MS + RECONNECT_MS + 10_000));
}
function markConnected(sessionId: string, userId: string) {
  heartbeat(sessionId, userId, Date.now());
}
// A down target so a non-ending tick returns 'unhealthy' cheaply without needing a vulnerable fake.
const downTarget: Transport = async () => ({ status: 502, json: null, text: '', cookie: '' });
const summary = (sessionId: string) => getRangeEvents(sessionId, 'SPECTATOR', 0).find((e) => e.action === 'RANGE_MATCH_ENDED');
const announce = (sessionId: string) => getRangeEvents(sessionId, 'SPECTATOR', 0).find((e) => e.action === 'RANGE_FORFEIT');

test('1v1: one player running out the reconnect window ends the match immediately, the other side wins', async () => {
  const { red, blue, sessionId } = pairSize(1);
  runRange(sessionId);
  markConnected(sessionId, blue.users[0]);
  markOut(sessionId, red.users[0]);
  assert.deepEqual(await scoreTick(sessionId, { stop: stopStub([]) }), { status: 'ended', reason: 'forfeit' });
  assert.equal(getRangeMatch(sessionId)?.status, 'ENDED');
  assert.match(summary(sessionId)!.details, /reason=forfeit winner=BLUE/);
  assert.match(announce(sessionId)!.details, /Red team has no remaining players - Blue wins by forfeit/);
});

test('2v2: a single disconnect does not end the match; the teammate plays on', async () => {
  const { red, blue, sessionId } = pairSize(2);
  runRange(sessionId);
  markOut(sessionId, red.users[0]);
  markConnected(sessionId, red.users[1]);
  markConnected(sessionId, blue.users[0]);
  markConnected(sessionId, blue.users[1]);
  const res = await scoreTick(sessionId, { stop: stopStub([]), transport: () => downTarget });
  assert.notEqual(res.status, 'ended');
  assert.equal(summary(sessionId), undefined, 'no end summary was written');
});

test('2v2: once an entire side has run out their reconnect windows, the match ends by forfeit for the survivors', async () => {
  const { red, blue, sessionId } = pairSize(2);
  runRange(sessionId);
  markConnected(sessionId, red.users[0]);
  markConnected(sessionId, red.users[1]);
  markOut(sessionId, blue.users[0]);
  markOut(sessionId, blue.users[1]);
  assert.deepEqual(await scoreTick(sessionId, { stop: stopStub([]) }), { status: 'ended', reason: 'forfeit' });
  assert.match(summary(sessionId)!.details, /reason=forfeit winner=RED/);
  assert.match(announce(sessionId)!.details, /Blue team has no remaining players - Red wins by forfeit/);
});

test('3v3: two of three out keeps the match live; all three out ends it by forfeit', async () => {
  const { red, blue, sessionId } = pairSize(3);
  runRange(sessionId);
  markOut(sessionId, red.users[0]);
  markOut(sessionId, red.users[1]);
  markConnected(sessionId, red.users[2]);
  for (const u of blue.users) markConnected(sessionId, u);
  assert.notEqual((await scoreTick(sessionId, { stop: stopStub([]), transport: () => downTarget })).status, 'ended');
  assert.equal(summary(sessionId), undefined);
  // The last remaining Red player drops too: the whole side is gone and Blue wins.
  markOut(sessionId, red.users[2]);
  assert.deepEqual(await scoreTick(sessionId, { stop: stopStub([]) }), { status: 'ended', reason: 'forfeit' });
  assert.match(summary(sessionId)!.details, /reason=forfeit winner=BLUE/);
});

test('a disconnected player is frozen (shell input dropped) and unfreezes on a heartbeat within the reconnect window', () => {
  const sid = `${tag}_freeze`;
  const uid = 'u_freeze';
  const t0 = 1_700_000_300_000;
  heartbeat(sid, uid, t0);
  assert.equal(isShellFrozen(sid, uid, t0 + 1000), false, 'connected: the shell write gate forwards input');
  const dc = t0 + GRACE_MS + 500;
  assert.equal(isShellFrozen(sid, uid, dc), true, 'disconnected: the write gate drops input');
  heartbeat(sid, uid, dc + 1000);
  assert.equal(isShellFrozen(sid, uid, dc + 1000), false, 'reconnected within 60s: input flows again');
});
