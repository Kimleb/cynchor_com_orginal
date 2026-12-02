// Per-side team chat isolation (REQUIRED GATE). Red chat never reaches Blue (or vice versa) through the
// lib functions, the chat route, or the report transcript. No Docker. Follows rangeQueueAndMatch.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openLocalDatabase as getDb, hashPassword } from '../src/lib/db';
import { postChat, listChat } from '../src/lib/range-runtime/chat';
import { buildReport } from '../src/lib/range-runtime/reports';
import type { NextRequest } from 'next/server';
import { request } from './auth/request';
import { POST as login } from '../src/app/api/auth/login/route';
import { GET as chatGet, POST as chatPost } from '../src/app/api/range/[matchId]/chat/route';

const tag = `chat${Date.now()}`;
let seq = 0;

async function loginUser(): Promise<{ id: string; cookie: string }> {
  const id = randomUUID();
  const username = `${tag}_${++seq}`;
  const password = randomUUID();
  await getDb().prepare("INSERT INTO users (id, username, password_hash, role, is_profile_completed, created_at) VALUES (?, ?, ?, 'BLUE_TEAM', 1, ?)")
    .run(id, username, hashPassword(password), new Date().toISOString());
  const { cookie } = await request(login, { username, password }, '', '192.0.2.' + (10 + seq));
  assert.ok(cookie, 'login returns a session cookie');
  return { id, cookie: `${cookie.name}=${cookie.value}` };
}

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

const chatRoute = (handler: (req: NextRequest, ctx: { params: Promise<{ matchId: string }> }) => Promise<Response>, sessionId: string) =>
  (req: NextRequest) => handler(req, { params: Promise.resolve({ matchId: sessionId }) });

test('team chat is fully isolated per side through lib, route, and report transcript', async () => {
  const redCap = await loginUser();
  const redMember = await loginUser();
  const blueCap = await loginUser();
  const blueMember = await loginUser();
  const redPoster = await loginUser();
  const outsider = await loginUser();
  const sessionId = createRoom(2);
  addMember(sessionId, redCap.id, 'RED', 1);
  addMember(sessionId, redMember.id, 'RED', 0);
  addMember(sessionId, redPoster.id, 'RED', 0);
  addMember(sessionId, blueCap.id, 'BLUE', 1);
  addMember(sessionId, blueMember.id, 'BLUE', 0);

  // --- lib functions ---
  // A non-captain cannot pin an assignment (checked before any row is written, so it does not rate-limit).
  assert.equal(postChat(redMember.id, sessionId, 'do this', { isAssignment: true }).status, 403);
  assert.equal(postChat(redMember.id, sessionId, 'red-secret-plan').status, 200);
  assert.equal(postChat(redCap.id, sessionId, 'focus the login form', { isAssignment: true }).status, 200);
  assert.equal(postChat(blueMember.id, sessionId, 'blue-secret-plan').status, 200);
  assert.equal(postChat(blueCap.id, sessionId, 'harden the vault', { isAssignment: true }).status, 200);

  const redMsgs = listChat(redCap.id, sessionId).data.messages ?? [];
  const blueMsgs = listChat(blueMember.id, sessionId).data.messages ?? [];
  const texts = (ms: typeof redMsgs) => ms.map((m) => m.message);
  assert.ok(texts(redMsgs).includes('red-secret-plan') && texts(redMsgs).includes('focus the login form'));
  assert.equal(texts(redMsgs).some((t) => t.includes('blue-secret')), false, 'Red never sees Blue chat');
  assert.ok(texts(blueMsgs).includes('blue-secret-plan'));
  assert.equal(texts(blueMsgs).some((t) => t.includes('red-secret')), false, 'Blue never sees Red chat');
  assert.ok(redMsgs.find((m) => m.message === 'focus the login form')?.isAssignment, 'captain note is flagged as an assignment');

  // A non-member gets nothing (403), never another side's rows.
  assert.equal(listChat(outsider.id, sessionId).status, 403);
  assert.equal(listChat(outsider.id, sessionId).data.messages, undefined);

  // 1v1/solo has no team chat.
  const soloId = createRoom(1);
  addMember(soloId, redCap.id, 'RED', 0);
  assert.equal(postChat(redCap.id, soloId, 'hi').status, 403);
  assert.equal(listChat(redCap.id, soloId).status, 403);

  // --- chat route path ---
  const blueGet = await request(chatRoute(chatGet, sessionId), undefined, blueCap.cookie);
  const blueBody = await blueGet.response.json();
  assert.equal(blueGet.response.status, 200);
  assert.equal((blueBody.messages as Array<{ message: string }>).some((m) => m.message.includes('red-secret')), false, 'chat route never returns the other side to Blue');
  assert.ok((blueBody.messages as Array<{ message: string }>).some((m) => m.message === 'blue-secret-plan'));

  const outsiderGet = await request(chatRoute(chatGet, sessionId), undefined, outsider.cookie);
  assert.equal(outsiderGet.response.status, 403, 'a non-member is refused by the route');

  // A route POST lands only on the caller's side and is not visible to the other side.
  const routePost = await request(chatRoute(chatPost, sessionId), { message: 'red-route-line' }, redPoster.cookie);
  assert.equal(routePost.response.status, 200);
  const blueGet2 = await request(chatRoute(chatGet, sessionId), undefined, blueMember.cookie);
  const blueBody2 = await blueGet2.response.json();
  assert.equal((blueBody2.messages as Array<{ message: string }>).some((m) => m.message === 'red-route-line'), false);

  // --- report transcript path ---
  getDb().prepare("UPDATE match_sessions SET status = 'ENDED' WHERE id = ?").run(sessionId);
  const redReport = buildReport(sessionId, 'RED');
  const blueReport = buildReport(sessionId, 'BLUE');
  const spectatorReport = buildReport(sessionId);
  assert.ok(redReport && blueReport && spectatorReport);
  const redT = (redReport.chatTranscript ?? []).map((m) => m.message);
  const blueT = (blueReport.chatTranscript ?? []).map((m) => m.message);
  assert.ok(redT.includes('red-secret-plan') && !redT.some((t) => t.includes('blue-secret')), 'Red transcript has only Red chat');
  assert.ok(blueT.includes('blue-secret-plan') && !blueT.some((t) => t.includes('red-secret')), 'Blue transcript has only Blue chat');
  assert.equal(spectatorReport.chatTranscript, undefined, 'a spectator report carries no transcript');
});
