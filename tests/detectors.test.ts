// Pipes crafted access-log lines through the real Python detector script (no Docker needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const SCRIPT = path.join(process.cwd(), 'range-runtime', 'detectors', 'log_detectors.py');
function run(lines: string[]): Array<{ pattern: string; detail: string }> {
  const r = spawnSync('python3', [SCRIPT], { input: lines.join('\n') + '\n', encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const patterns = (lines: string[]) => run(lines).map((a) => a.pattern);
test('benign login and browsing raises no alerts', () => {
  assert.deepEqual(run([
    'ACCESS GET /healthz 200 src=127.0.0.1',
    'ACCESS GET / 200 src=10.0.0.2',
    'ACCESS POST /login 200 src=10.0.0.2 u=alice',
    'ACCESS GET /account/2 200 src=10.0.0.2',
    'ACCESS GET /account/2 200 src=10.0.0.2',
    'ACCESS GET /status 200 src=10.0.0.2',
    'ACCESS GET /transfer?memo=rent%20june 200 src=10.0.0.2 q=memo%3Drent%20june',
    'ACCESS POST /login 400 src=10.0.0.2 u=alice',
    'ACCESS POST /login 400 src=10.0.0.2 u=alice',
  ]), []);
});
test('repeated failed logins raise brute_force only after the threshold', () => {
  const fail = 'ACCESS POST /login 400 src=1.2.3.4 u=admin';
  assert.deepEqual(patterns([fail, fail, fail, fail]), []);
  assert.deepEqual(patterns([fail, fail, fail, fail, fail]), ['brute_force']);
});
test('failed logins from different sources are not pooled', () => {
  const lines = [1, 2, 3, 4, 5].map((i) => `ACCESS POST /login 400 src=9.9.9.${i} u=x`);
  assert.deepEqual(patterns(lines), []);
});
test('SQL meta-characters in the login username and in a query string raise sql_injection', () => {
  assert.deepEqual(patterns(["ACCESS POST /login 200 src=a u=admin%27%20--%20"]), ['sql_injection']);
  assert.deepEqual(patterns(['ACCESS GET /search 200 src=b q=x%27%20UNION%20SELECT%20password_hash%20FROM%20users']), ['sql_injection']);
});
test('sequential account ids raise idor_probe, repeated or scattered ids do not', () => {
  const get = (id: number) => `ACCESS GET /account/${id} 200 src=c`;
  assert.deepEqual(patterns([get(1), get(2)]), []);
  assert.deepEqual(patterns([get(1), get(2), get(3)]), ['idor_probe']);
  assert.deepEqual(patterns([get(7), get(5), get(9), get(2)]), []);
  assert.deepEqual(patterns([get(4), get(3), get(2)]), ['idor_probe']);
});
test('requests to hidden admin and internal paths raise hidden_admin_access', () => {
  assert.deepEqual(patterns(['ACCESS GET /internal/admin/vault 200 src=d']), ['hidden_admin_access']);
  assert.deepEqual(patterns(['ACCESS GET /internal/api/health-detailed 200 src=e']), ['hidden_admin_access']);
});
test('platform scorer probes (probe=1) are ignored, and timestamp prefixes are accepted', () => {
  assert.deepEqual(run(["ACCESS POST /login 200 src=127.0.0.1 u=%27%20OR%201%3D1%20-- probe=1", 'ACCESS GET /internal/admin/vault 200 src=127.0.0.1 probe=1']), []);
  assert.deepEqual(patterns(['2025-01-01T00:00:00.123456789Z ACCESS GET /internal/admin/vault 200 src=f']), ['hidden_admin_access']);
});
test('alerts are cooled down per pattern and source so a scanner cannot flood', () => {
  const lines = Array.from({ length: 20 }, (_, i) => `2025-01-01T00:00:0${i % 10}Z ACCESS GET /internal/admin/x${i} 404 src=g`);
  assert.equal(run(lines.slice(0, 5)).length, 1);
});
