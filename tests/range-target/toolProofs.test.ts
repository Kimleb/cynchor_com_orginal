// Exploit-proofs that genuinely invoke the real external tools the range provides to Red players
// (sqlmap, hydra), not hand-written HTTP requests. Each sub-test spawns the corresponding Python
// script under tests/range-target/python/ against a live range-target instance. If a tool binary is
// missing from PATH in the environment running this suite, the sub-test is skipped with a clear
// console.warn rather than silently passing. This file only runs under `npm run test:range-target`
// (not the fast `npm test` suite, which never installs these tools).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { openDb } = require('../../range-target/db.js');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createApp } = require('../../range-target/server.js');

let server: Server;
let port = 0;

before(async () => {
  const db = openDb(':memory:');
  server = createApp(db).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  port = (server.address() as AddressInfo).port;
});
after(() => { server.close(); });

function toolAvailable(bin: string): boolean {
  const r = spawnSync('which', [bin]);
  return r.status === 0;
}

// Run asynchronously, not spawnSync: the target server under test lives in this same Node process
// (createApp().listen(...)), so a synchronous spawn would block the event loop and starve the very
// HTTP server the external tool is attacking, timing every request out.
function runPython(script: string, args: string[], timeoutMs: number): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn('python3', [script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
  });
}

test('sqlmap confirms the login SQL injection (vuln 1) is real and exploitable', async (t) => {
  if (!toolAvailable('sqlmap')) {
    console.warn('SKIP: sqlmap is not on PATH in this environment; install it to run this proof.');
    t.skip('sqlmap not on PATH');
    return;
  }
  const script = path.join(__dirname, 'python', 'sqlmapLogin.py');
  const r = await runPython(script, [`http://127.0.0.1:${port}`], 180000);
  assert.equal(r.status, 0, `sqlmap proof script failed:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /SQLMAP-PROOF-OK/);
});

test('hydra brute-forces the weak seeded login (vuln 6) within a bounded wordlist', async (t) => {
  if (!toolAvailable('hydra')) {
    console.warn('SKIP: hydra is not on PATH in this environment; install it to run this proof.');
    t.skip('hydra not on PATH');
    return;
  }
  const script = path.join(__dirname, 'python', 'hydraBruteforce.py');
  const r = await runPython(script, ['127.0.0.1', String(port)], 120000);
  assert.equal(r.status, 0, `hydra proof script failed:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /HYDRA-PROOF-OK/);
});
