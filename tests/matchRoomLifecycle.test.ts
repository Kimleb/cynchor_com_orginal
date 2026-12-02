// DB-level tests for the RANDOM pool + FRIENDLY room lifecycle. No Docker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase as getDb } from '../src/lib/db';
import {
  joinRandomQueue,
  createFriendlyRoom,
  joinFriendlyRoom,
  pickSide,
  finalizeAndStart,
} from '../src/lib/range-runtime/lobby';

const tag = `room${Date.now()}`;
let seq = 0;

function seedUser(): string {
  const db = getDb();
  const uid = `u_${tag}_${++seq}`;
  const now = new Date().toISOString();
  db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)").run(uid, uid, now);
  return uid;
}

function sessionStatus(id: string): string {
  return (getDb().prepare('SELECT status AS s FROM match_sessions WHERE id = ?').get(id) as { s: string }).s;
}

function captainCount(sessionId: string, side: 'RED' | 'BLUE'): number {
  return Number((getDb().prepare('SELECT COUNT(*) AS c FROM matchroom_members WHERE session_id = ? AND side = ? AND is_captain = 1').get(sessionId, side) as { c: number }).c);
}

test('RANDOM pairs two opposing players of the same team_size into one ACTIVE match', () => {
  const red = seedUser();
  const blue = seedUser();
  const q = joinRandomQueue(red, 'RED', 1);
  assert.equal(q.kind, 'queued');
  const m = joinRandomQueue(blue, 'BLUE', 1);
  assert.equal(m.kind, 'matched');
  if (q.kind !== 'queued' || m.kind !== 'matched') throw new Error('unreachable');
  assert.equal(m.sessionId, q.sessionId, 'the second player joins the first player\'s room');
  assert.equal(sessionStatus(m.sessionId), 'ACTIVE');
  const row = getDb().prepare('SELECT team_size AS ts, queue_mode AS qm, timer_minutes AS tm FROM match_sessions WHERE id = ?').get(m.sessionId) as { ts: number; qm: string; tm: number };
  assert.deepEqual({ ts: row.ts, qm: row.qm, tm: row.tm }, { ts: 1, qm: 'RANDOM', tm: 30 });
});

test('RANDOM never pairs groups of different team_size', () => {
  const a = seedUser();
  const b = seedUser();
  const qa = joinRandomQueue(a, 'RED', 2);
  const qb = joinRandomQueue(b, 'BLUE', 3);
  assert.equal(qa.kind, 'queued');
  assert.equal(qb.kind, 'queued');
  if (qa.kind !== 'queued' || qb.kind !== 'queued') throw new Error('unreachable');
  assert.notEqual(qa.sessionId, qb.sessionId, 'a size-2 group and a size-3 group get separate rooms');
  assert.equal(sessionStatus(qa.sessionId), 'OPEN');
  assert.equal(sessionStatus(qb.sessionId), 'OPEN');
});

test('FRIENDLY produces a well-formed code; join by code works and a wrong code fails', () => {
  const owner = seedUser();
  const created = createFriendlyRoom(owner, 2, 25);
  assert.equal(created.kind, 'created');
  if (created.kind !== 'created') throw new Error('unreachable');
  assert.match(created.roomCode, /^[A-Z0-9]{6}$/);
  assert.equal(joinFriendlyRoom(seedUser(), 'ZZZZZZ').kind, 'not_found');
  const joined = joinFriendlyRoom(seedUser(), created.roomCode);
  assert.equal(joined.kind, 'joined');
  if (joined.kind !== 'joined') throw new Error('unreachable');
  assert.equal(joined.sessionId, created.sessionId);
});

test('FRIENDLY rejects an invalid timer and an invalid team size', () => {
  const owner = seedUser();
  assert.equal(createFriendlyRoom(owner, 2, 20).kind, 'invalid');
  assert.equal(createFriendlyRoom(owner, 4, 25).kind, 'invalid');
});

test('pickSide rejects a side that would exceed team_size instead of reassigning', () => {
  const owner = seedUser();
  const created = createFriendlyRoom(owner, 2, 25);
  if (created.kind !== 'created') throw new Error('unreachable');
  const m1 = seedUser();
  const m2 = seedUser();
  assert.equal(joinFriendlyRoom(m1, created.roomCode).kind, 'joined');
  assert.equal(joinFriendlyRoom(m2, created.roomCode).kind, 'joined');
  assert.equal(pickSide(owner, created.sessionId, 'RED').kind, 'ok');
  assert.equal(pickSide(m1, created.sessionId, 'RED').kind, 'ok');
  const over = pickSide(m2, created.sessionId, 'RED');
  assert.equal(over.kind, 'imbalance');
  if (over.kind !== 'imbalance') throw new Error('unreachable');
  assert.equal(over.max, 2);
  // A non-member cannot pick.
  assert.equal(pickSide(seedUser(), created.sessionId, 'BLUE').kind, 'forbidden');
});

test('finalizeAndStart is owner-only and sets exactly one captain per side for 2v2, none for 1v1', () => {
  // 2v2
  const owner = seedUser();
  const created = createFriendlyRoom(owner, 2, 35);
  if (created.kind !== 'created') throw new Error('unreachable');
  const r2 = seedUser(), b1 = seedUser(), b2 = seedUser();
  for (const u of [r2, b1, b2]) assert.equal(joinFriendlyRoom(u, created.roomCode).kind, 'joined');
  assert.equal(pickSide(owner, created.sessionId, 'RED').kind, 'ok');
  assert.equal(pickSide(r2, created.sessionId, 'RED').kind, 'ok');
  assert.equal(pickSide(b1, created.sessionId, 'BLUE').kind, 'ok');
  assert.equal(pickSide(b2, created.sessionId, 'BLUE').kind, 'ok');

  assert.equal(finalizeAndStart(r2, created.sessionId).kind, 'forbidden', 'only the owner can start');
  const started = finalizeAndStart(owner, created.sessionId);
  assert.equal(started.kind, 'started');
  assert.equal(sessionStatus(created.sessionId), 'ACTIVE');
  assert.equal(captainCount(created.sessionId, 'RED'), 1);
  assert.equal(captainCount(created.sessionId, 'BLUE'), 1);

  // 1v1: no captains
  const owner1 = seedUser();
  const solo = createFriendlyRoom(owner1, 1, 15);
  if (solo.kind !== 'created') throw new Error('unreachable');
  const opp = seedUser();
  assert.equal(joinFriendlyRoom(opp, solo.roomCode).kind, 'joined');
  assert.equal(pickSide(owner1, solo.sessionId, 'RED').kind, 'ok');
  assert.equal(pickSide(opp, solo.sessionId, 'BLUE').kind, 'ok');
  assert.equal(finalizeAndStart(owner1, solo.sessionId).kind, 'started');
  assert.equal(captainCount(solo.sessionId, 'RED'), 0);
  assert.equal(captainCount(solo.sessionId, 'BLUE'), 0);
});

test('finalizeAndStart refuses a room that is not full or not balanced', () => {
  const owner = seedUser();
  const created = createFriendlyRoom(owner, 2, 25);
  if (created.kind !== 'created') throw new Error('unreachable');
  const not = finalizeAndStart(owner, created.sessionId);
  assert.equal(not.kind, 'not_ready');
});
