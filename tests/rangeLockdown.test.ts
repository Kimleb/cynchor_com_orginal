// DB-level lockdown test with a stubbed transport (no containers): a target where every exploit check is blocked ends
// the match as a Blue win once the blocked streak reaches LOCKDOWN_TICKS.
import { RULES_VERSION } from '../src/lib/demo-team';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase as getDb, createRangeMatch, updateRangeMatch, getRangeMatch, endRangeMatch } from '../src/lib/db';
import { joinRangeQueue, getRangeEvents, type StopFn } from '../src/lib/range-runtime/lobby';
import { scoreTick, LOCKDOWN_TICKS } from '../src/lib/range-runtime/scorer';
import { buildReport } from '../src/lib/range-runtime/reports';
import { EXPLOIT_IDS, type Transport } from '../src/lib/range-runtime/exploitChecks';
const tag = `lk${Date.now()}`;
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
function runningMatch() {
  getDb().prepare("DELETE FROM matchmaking_queue WHERE status = 'WAITING'").run();
  const red = seedTeam('RED');
  const blue = seedTeam('BLUE');
  joinRangeQueue(red.uid, red.id, 2);
  const r = joinRangeQueue(blue.uid, blue.id, 2);
  if (r.kind !== 'matched') throw new Error('pairing failed');
  const rtm = createRangeMatch(r.sessionId, new Date(Date.now() + 600_000).toISOString());
  updateRangeMatch(rtm.id, { container_id: `c_${rtm.id}`, network_id: `n_${rtm.id}`, status: 'RUNNING', vault_balance_cents: 50_000_000 });
  return { sessionId: r.sessionId };
}
const stop: StopFn = async (id, o) => { const rtm = getRangeMatch(id); return rtm !== undefined && endRangeMatch(rtm.id, o.reason); };
// A fully patched target: healthy, every attack path refused, vault still readable.
const patched: Transport = async (_m, path) => {
  if (path === '/healthz') return { status: 200, json: { ok: true }, text: '{"ok":true}', cookie: '' };
  if (path === '/internal/admin/vault') return { status: 200, json: { balance_cents: 50_000_000 }, text: '', cookie: '' };
  return { status: 403, json: { error: 'patched' }, text: '', cookie: '' };
};
test('every exploit blocked for LOCKDOWN_TICKS consecutive ticks ends the match as a Blue lockdown win', async () => {
  assert.equal(EXPLOIT_IDS.length, 7);
  const m = runningMatch();
  const deps = { transport: () => patched, stop };
  for (let i = 1; i < LOCKDOWN_TICKS; i++) {
    const r = await scoreTick(m.sessionId, deps);
    assert.equal(r.status, 'scored', `tick ${i} must not end the match yet`);
    if (r.status === 'scored') assert.equal(r.blocked.length, EXPLOIT_IDS.length);
  }
  assert.deepEqual(await scoreTick(m.sessionId, deps), { status: 'ended', reason: 'lockdown' });
  assert.equal(getRangeMatch(m.sessionId)?.status, 'ENDED');
  assert.equal((getDb().prepare('SELECT status AS s FROM match_sessions WHERE id = ?').get(m.sessionId) as { s: string }).s, 'ENDED');
  const end = getRangeEvents(m.sessionId, 'SPECTATOR', 0).find((e) => e.action === 'RANGE_MATCH_ENDED');
  assert.match(end!.details, /reason=lockdown winner=BLUE/);
  const report = buildReport(m.sessionId);
  assert.equal(report?.winner, 'BLUE');
  assert.equal(report?.reason, 'lockdown');
  assert.equal(report?.score.alertsAcknowledged, 0);
});
test('a still-open exploit resets the lockdown streak', async () => {
  const m = runningMatch();
  const open: Transport = async (method, path, ...rest) => path === '/internal/admin/accounts'
    ? { status: 200, json: { accounts: [] }, text: '', cookie: '' }
    : patched(method, path, ...rest);
  const deps = { stop };
  for (let i = 0; i < LOCKDOWN_TICKS + 1; i++) {
    const r = await scoreTick(m.sessionId, { ...deps, transport: () => (i === 1 ? open : patched) });
    assert.equal(r.status, 'scored', `tick ${i}`);
  }
  assert.equal(getRangeMatch(m.sessionId)?.status, 'RUNNING');
});
