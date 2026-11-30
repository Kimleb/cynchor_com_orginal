// Real traffic against a real match container -> the Python detector process -> RANGE_ALERT_RAISED rows -> acknowledgement.
// Needs a reachable Docker/Podman engine.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { RULES_VERSION } from '../../src/lib/demo-team';
process.env.CYNCHOR_DB_PATH = '.test.sqlite.range.alerts';
process.env.IP_HASH_SALT ??= 'test-only-salt';
type Orch = typeof import('../../src/lib/range-runtime/orchestrator');
type Dock = typeof import('../../src/lib/range-runtime/dockerClient');
type Lobby = typeof import('../../src/lib/range-runtime/lobby');
type Scorer = typeof import('../../src/lib/range-runtime/scorer');
type Http = typeof import('../../src/lib/range-runtime/targetHttp');
type Det = typeof import('../../src/lib/range-runtime/detectors');
type Db = typeof import('../../src/lib/db');
let orch: Orch, dock: Dock, lobby: Lobby, scorer: Scorer, http: Http, det: Det, dbm: Db;
before(async () => {
  for (const f of ['', '-wal', '-shm']) fs.rmSync(`.test.sqlite.range.alerts${f}`, { force: true });
  orch = await import('../../src/lib/range-runtime/orchestrator');
  dock = await import('../../src/lib/range-runtime/dockerClient');
  lobby = await import('../../src/lib/range-runtime/lobby');
  scorer = await import('../../src/lib/range-runtime/scorer');
  http = await import('../../src/lib/range-runtime/targetHttp');
  det = await import('../../src/lib/range-runtime/detectors');
  dbm = await import('../../src/lib/db');
});
after(async () => {
  const left = await dock.listByLabel(orch.RANGE_LABEL);
  for (const c of left.containers) await dock.removeContainer(c).catch(() => {});
  for (const n of left.networks) await dock.removeNetwork(n).catch(() => {});
});
function seedTeam(side: 'RED' | 'BLUE') {
  const db = dbm.openLocalDatabase();
  const id = `alert_${side}_${Date.now()}`;
  const now = new Date().toISOString();
  db.prepare("INSERT INTO teams (id, name, side, leader_id, is_complete, status, created_at) VALUES (?, ?, ?, 'x', 1, 'RECRUITING', ?)").run(id, id, side, now);
  const users = [0, 1].map((i) => {
    const uid = `${id}_u${i}`;
    db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)").run(uid, uid, now);
    db.prepare('INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)').run(`tm_${uid}`, id, uid, now);
    db.prepare('INSERT INTO disclaimers (id, accepted_at, user_identifier, version) VALUES (?, ?, ?, ?)').run(RULES_VERSION + `tm_${uid}`, now, uid, RULES_VERSION);
    return uid;
  });
  return { id, users };
}
const blueFeed = (sessionId: string) => lobby.getRangeEvents(sessionId, 'BLUE', 0, 5000);
async function waitFor<T>(fn: () => T | undefined | false, ms: number): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 500));
  }
}
test('real attack traffic raises Blue alerts, scorer probes do not, and acknowledgement is logged', { timeout: 600_000 }, async () => {
  dbm.openLocalDatabase().prepare("DELETE FROM matchmaking_queue WHERE status = 'WAITING'").run();
  const red = seedTeam('RED');
  const blue = seedTeam('BLUE');
  lobby.joinRangeQueue(red.users[0], red.id, 2);
  const paired = lobby.joinRangeQueue(blue.users[0], blue.id, 2);
  assert.equal(paired.kind, 'matched');
  if (paired.kind !== 'matched') return;
  const sessionId = paired.sessionId;
  const row = await orch.startMatch(sessionId, { userId: red.users[0] });
  const cid = row.container_id!;
  assert.equal(det.hasDetector(row.id), true, 'a detector process runs for the live match');
  try {
    // The scorer's own exploit probes (SQLi, admin, IDOR...) must not alert: they carry the per-match probe token.
    await scorer.scoreTick(sessionId);
    await new Promise((r) => setTimeout(r, 7000));
    assert.equal(blueFeed(sessionId).filter((e) => e.action === 'RANGE_ALERT_RAISED').length, 0, 'scorer probes are not alerts');
    // Real Red traffic, through the same path as the proxy route.
    const attack = (method: 'GET' | 'POST', path: string, body?: unknown, cookie?: string) => http.requestTarget(cid, { method, path, body, cookie });
    await attack('POST', '/login', { username: "alex' --", password: 'x' });
    await attack('GET', '/internal/admin/vault');
    const g = await attack('POST', '/login', { username: 'guest', password: 'guest' });
    const cookie = g.setCookie[0].split(';')[0];
    for (const id of [1, 2, 3]) await attack('GET', `/account/${id}`, undefined, cookie);
    for (let i = 0; i < 6; i++) await attack('POST', '/login', { username: 'admin', password: `wrong${i}` });
    const alerts = await waitFor(() => {
      const a = blueFeed(sessionId).filter((e) => e.action === 'RANGE_ALERT_RAISED');
      const kinds = new Set(a.map((e) => e.details.replace(/^\[[^\]]*\]\s*/, '').split(':')[0]));
      return ['brute_force', 'sql_injection', 'idor_probe', 'hidden_admin_access'].every((k) => kinds.has(k)) ? a : false;
    }, 40_000).catch((e) => { console.log('DIAG', JSON.stringify(blueFeed(sessionId).map((x) => [x.action, x.details.slice(0, 120)]))); throw e; });
    assert.ok(blueFeed(sessionId).some((e) => e.action === 'RANGE_ACCESS_LOG' && /ACCESS GET \/account\/2 200/.test(e.details)), 'raw access log rows reach Blue');
    assert.ok(!lobby.getRangeEvents(sessionId, 'RED', 0, 5000).some((e) => e.action === 'RANGE_ALERT_RAISED'), 'Red never sees Blue alerts');
    // Acknowledge: logged once, never twice, never across matches.
    const alertId = alerts[0].rowid;
    assert.deepEqual(lobby.acknowledgeAlert(sessionId, blue.users[0], alertId), { kind: 'ok', alertId });
    assert.deepEqual(lobby.acknowledgeAlert(sessionId, blue.users[0], alertId), { kind: 'already' });
    assert.deepEqual(lobby.acknowledgeAlert('sess_other', blue.users[0], alerts[1].rowid), { kind: 'not_found' });
    const ack = blueFeed(sessionId).find((e) => e.action === 'RANGE_ALERT_ACKNOWLEDGED');
    assert.ok(ack && ack.details.includes(`alert #${alertId}:`) && ack.userName === blue.users[0] && ack.at);
  } finally {
    await orch.stopMatch(sessionId, { reason: 'KILLED', details: 'test cleanup' });
  }
  assert.equal(det.hasDetector(row.id), false, 'the detector process is gone after teardown');
});
