// DB-level solo-match + external-AI-seam tests. No Docker: the container stop, the target transport and the
// container patch call are all stubbed, exactly like tests/rangeQueueAndMatch.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase as getDb, createRangeMatch, updateRangeMatch, getRangeMatch, endRangeMatch } from '../src/lib/db';
import { createSoloMatch, getMatchAccess, getRangeEvents, computeMvps, type StopFn } from '../src/lib/range-runtime/lobby';
import { scoreTick } from '../src/lib/range-runtime/scorer';
import { registerAiDriver, unregisterAiDriver, type AiOpponentDriver } from '../src/lib/range-runtime/aiOpponent';
import { getPlayerMatchHistory } from '../src/lib/dashboard-data';
import type { PatchableFile } from '../src/lib/range-runtime/targetHttp';
import type { Transport } from '../src/lib/range-runtime/exploitChecks';

const tag = `solo${Date.now()}`;
let seq = 0;
function seedUser(): string {
  const id = `u_${tag}_${++seq}`;
  getDb().prepare("INSERT INTO users (id, username, password_hash, is_profile_completed, created_at) VALUES (?, ?, 'x', 1, ?)").run(id, id, new Date().toISOString());
  return id;
}
const stopStub = (calls: string[]): StopFn => async (id, o) => {
  calls.push(`${id}:${o.reason}`);
  const rtm = getRangeMatch(id);
  if (rtm === undefined || (rtm.status !== 'RUNNING' && rtm.status !== 'STARTING')) return false;
  return endRangeMatch(rtm.id, o.reason);
};
// Marks the match running with a fake container id, as startMatch would.
function runRange(sessionId: string, timeoutAt = new Date(Date.now() + 60_000).toISOString()) {
  const rtm = createRangeMatch(sessionId, timeoutAt);
  updateRangeMatch(rtm.id, { container_id: 'stub-container', network_id: 'stub-net', status: 'RUNNING' });
  return rtm;
}
// A fake target that is vulnerable until `patched`, mirroring the canonical queue/match test's helper.
function fakeTarget(state: { vault: number; patched: boolean; healthy: boolean }): Transport {
  return async (method, path, body) => {
    const reply = (status: number, json: unknown = null) => ({ status, json, text: JSON.stringify(json), cookie: 'fc_sid=ab12' });
    if (path === '/healthz') return state.healthy ? reply(200, { ok: true }) : reply(502);
    if (path === '/internal/admin/vault' && method === 'GET') return reply(200, { id: 1, balance_cents: state.vault });
    if (state.patched) return reply(403, { error: 'patched' });
    if (path === '/login') return reply(200, { ok: true, username: (body as { username: string }).username.startsWith('alex') ? 'alex' : 'guest' });
    if (path === '/account/2') return reply(200, { owner_username: 'jordan' });
    if (path === '/account/3') return reply(200, { owner_username: 'guest' });
    if (path === '/transfer') return reply(200, { ok: true });
    if (path === '/internal/admin/accounts') return reply(200, { accounts: [] });
    if (path === '/internal/admin/vault' && method === 'POST') return reply(400, { error: 'valid toId required' });
    return reply(404);
  };
}
const aiActionRows = (aiUserId: string) =>
  (getDb().prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE user_id = ? AND action IN ('RANGE_PATCH_APPLIED','RANGE_PROXY_REQUEST')").get(aiUserId) as { c: number }).c;

test('a solo match with the no-op driver runs end-to-end on the timer with no AI actions', async () => {
  const human = seedUser();
  const created = createSoloMatch(human, 'RED', 'MEDIUM');
  assert.equal(created.kind, 'created');
  if (created.kind !== 'created') throw new Error('unreachable');
  const { sessionId, aiUserId, aiSide } = created;
  // The human sits on RED, the AI opposite; side/difficulty are persisted on the match record.
  assert.equal(aiSide, 'BLUE');
  const row = getDb().prepare('SELECT queue_mode AS queue_mode, team_size AS team_size, ai_side AS ai_side, ai_difficulty AS ai_difficulty, timer_minutes AS timer_minutes FROM match_sessions WHERE id = ?').get(sessionId) as Record<string, unknown>;
  assert.deepEqual({ ...row }, { queue_mode: 'SOLO', team_size: 1, ai_side: 'BLUE', ai_difficulty: 'MEDIUM', timer_minutes: 30 });
  assert.equal(getMatchAccess(human, sessionId)?.side, 'RED');
  assert.equal(getMatchAccess(human, sessionId)?.queueMode, 'SOLO');

  runRange(sessionId);
  const deps = { transport: () => fakeTarget({ vault: 1000, patched: false, healthy: true }), stop: stopStub([]) };
  // No registered driver => the no-op default => a plain scored tick and no AI-authored events.
  assert.equal((await scoreTick(sessionId, deps)).status, 'scored');
  assert.equal(aiActionRows(aiUserId), 0);

  // The timeout branch ends the match, writing exactly one RANGE_MATCH_ENDED summary (Blue wins on timeout).
  const rtm = getRangeMatch(sessionId);
  assert.ok(rtm);
  getDb().prepare('UPDATE range_target_matches SET timeout_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), rtm.id);
  assert.deepEqual(await scoreTick(sessionId, deps), { status: 'ended', reason: 'timeout' });
  const summaries = getRangeEvents(sessionId, 'SPECTATOR', 0).filter((e) => e.action === 'RANGE_MATCH_ENDED');
  assert.equal(summaries.length, 1);
  assert.match(summaries[0].details, /reason=timeout winner=BLUE/);
  // The finished solo match appears in the human's history.
  const history = await getPlayerMatchHistory(human);
  assert.ok(history.some((h) => h.matchId === sessionId), 'solo match is in the player history');
  assert.equal(aiActionRows(aiUserId), 0, 'the no-op driver authored no actions');
});

test('a seam-injected patch action is applied through patchTargetFile and credited to the AI user like a human patch', async () => {
  const human = seedUser();
  const created = createSoloMatch(human, 'RED', 'HARD'); // the AI plays BLUE, so it patches
  if (created.kind !== 'created') throw new Error('unreachable');
  const { sessionId, aiUserId } = created;
  runRange(sessionId);

  const patched: Array<{ file: string; content: string }> = [];
  const driver: AiOpponentDriver = { act: () => [{ kind: 'patch', file: 'server.js', content: 'module.exports = {};' }] };
  registerAiDriver(sessionId, driver);
  try {
    const deps = {
      transport: () => fakeTarget({ vault: 1000, patched: false, healthy: true }),
      stop: stopStub([]),
      patch: async (_id: string, file: PatchableFile, content: string) => { patched.push({ file, content }); return { ok: true as const }; },
    };
    assert.equal((await scoreTick(sessionId, deps)).status, 'scored');
    // The patch ran through the SAME patchTargetFile seam the Blue route uses, exactly once.
    assert.deepEqual(patched, [{ file: 'server.js', content: 'module.exports = {};' }]);
    // It produced a BLUE RANGE_PATCH_APPLIED row attributed to the synthetic AI user.
    const applied = getDb().prepare("SELECT user_id AS user_id, details AS details FROM audit_logs WHERE action = 'RANGE_PATCH_APPLIED' AND user_id = ? AND instr(details, ?) = 1").get(aiUserId, `[range:${sessionId}:BLUE]`) as { user_id: string; details: string } | undefined;
    assert.ok(applied, 'AI patch produced a BLUE RANGE_PATCH_APPLIED row');
    assert.match(applied.details, /patched server\.js/);
    // Credited exactly like a human patch: the Blue MVP is the AI user with one patch.
    assert.deepEqual(computeMvps(sessionId).blue, { userId: aiUserId, count: 1 });
  } finally {
    unregisterAiDriver(sessionId);
  }
});

test('an invalid injected AI action is rejected by the same validator and produces no event', async () => {
  const human = seedUser();
  const created = createSoloMatch(human, 'RED', 'EASY'); // the AI plays BLUE
  if (created.kind !== 'created') throw new Error('unreachable');
  const { sessionId, aiUserId } = created;
  runRange(sessionId);

  const patched: unknown[] = [];
  // A non-allowlisted file: the Blue patch route would reject this before touching the container, and so must the seam.
  const driver: AiOpponentDriver = { act: () => [{ kind: 'patch', file: 'secrets.env' as PatchableFile, content: 'x' }] };
  registerAiDriver(sessionId, driver);
  try {
    const deps = {
      transport: () => fakeTarget({ vault: 1000, patched: false, healthy: true }),
      stop: stopStub([]),
      patch: async () => { patched.push(1); return { ok: true as const }; },
    };
    assert.equal((await scoreTick(sessionId, deps)).status, 'scored');
    assert.equal(patched.length, 0, 'the non-allowlisted file never reached patchTargetFile');
    assert.equal(aiActionRows(aiUserId), 0, 'a rejected action produces no event');
  } finally {
    unregisterAiDriver(sessionId);
  }
});
