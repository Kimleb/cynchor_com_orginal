// Network-policy proof for Red shells. Needs a reachable Docker/Podman engine; builds the shell image on first use.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
process.env.CYNCHOR_DB_PATH = '.test.sqlite.shelliso';
process.env.IP_HASH_SALT ??= 'test-only-salt';
type Orch = typeof import('../../src/lib/range-runtime/orchestrator');
type Shell = typeof import('../../src/lib/range-runtime/shellOrchestrator');
type Dock = typeof import('../../src/lib/range-runtime/dockerClient');
let orch: Orch;
let shell: Shell;
let dock: Dock;
let hostListener: net.Server;
let hostPort = 0;
const unique = `shiso_${Date.now()}`;
const A = `${unique}_a`;
const B = `${unique}_b`;
before(async () => {
  for (const f of ['', '-wal', '-shm']) fs.rmSync(`.test.sqlite.shelliso${f}`, { force: true });
  orch = await import('../../src/lib/range-runtime/orchestrator');
  shell = await import('../../src/lib/range-runtime/shellOrchestrator');
  dock = await import('../../src/lib/range-runtime/dockerClient');
  hostListener = net.createServer((s) => s.end('HOST-SECRET'));
  await new Promise<void>((r) => hostListener.listen(0, '0.0.0.0', r));
  hostPort = (hostListener.address() as AddressInfo).port;
});
after(async () => {
  hostListener?.close();
  await orch.stopMatch(A).catch(() => {});
  await orch.stopMatch(B).catch(() => {});
  const left = await dock.listByLabel(orch.RANGE_LABEL);
  for (const c of left.containers) await dock.removeContainer(c).catch(() => {});
  for (const n of left.networks) await dock.removeNetwork(n).catch(() => {});
});
const sh = (id: string, cmd: string) => dock.execInContainer(id, ['sh', '-c', cmd]);
const ipOf = async (id: string) => Object.values((await dock.inspectContainer(id))!.NetworkSettings.Networks)[0].IPAddress;
test('a Red shell reaches only its own match target, nothing else', { timeout: 600_000 }, async () => {
  const a = await orch.startMatch(A, { userId: 'user_op_001' });
  const b = await orch.startMatch(B);
  const shellA = await shell.startShell(A, 'red_player_1');
  const shellA2 = await shell.startShell(A, 'red_player_2');
  const shellB = await shell.startShell(B, 'red_player_1');
  assert.notEqual(shellA, shellA2, 'one shell per player');
  assert.equal(await shell.startShell(A, 'red_player_1'), shellA, 'reconnect reuses the same shell');
  const netInfo = await dock.inspectContainer(shellA);
  assert.deepEqual(Object.keys(netInfo!.NetworkSettings.Networks), [`range-net-${a.id.slice(4, 16)}`], 'attached to exactly the match network');
  const ipTargetA = await ipOf(a.container_id!);
  const ipTargetB = await ipOf(b.container_id!);
  const ipShellB = await ipOf(shellB);
  const ipShellA2 = await ipOf(shellA2);
  const tcp = async (host: string, port: number) => (await sh(shellA, `nc -z -w 3 ${host} ${port}`)).exitCode === 0;
  // Positive controls: the probe tools work from inside the shell, so every "false" below means "no route".
  assert.equal(await tcp(ipTargetA, 8080), true, 'nc reaches own target');
  assert.match((await sh(shellA, `curl -s -m 5 http://${ipTargetA}:8080/healthz`)).output, /"ok":true/, 'curl reaches own target');
  // Other match: target and shell.
  assert.equal(await tcp(ipTargetB, 8080), false, 'must not reach match B target');
  assert.equal((await sh(shellA, `curl -s -m 3 http://${ipTargetB}:8080/healthz`)).exitCode === 0, false);
  assert.equal(await tcp(ipShellB, 22), false, 'must not reach match B shell');
  assert.equal((await sh(shellA, `ping -c1 -W2 ${ipShellB} >/dev/null 2>&1`)).exitCode === 0, false, 'no ICMP to match B shell');
  // Host: gateway and every non-loopback host address, on a port where the host really listens.
  const gw = (await sh(shellA, "ip route | awk '/default/ {print $3}'")).output.trim();
  const targets = new Set<string>(['10.0.2.2', '169.254.1.2', 'host.containers.internal']);
  if (gw) targets.add(gw);
  const { networkInterfaces } = await import('node:os');
  for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) if (i.family === 'IPv4' && !i.internal) targets.add(i.address);
  for (const t of Array.from(targets)) assert.equal(await tcp(t, hostPort), false, `shell must not reach host via ${t}`);
  // Internet: raw IP and DNS name.
  assert.equal(await tcp('1.1.1.1', 80), false, 'no route to public IP');
  assert.equal(await tcp('example.com', 80), false, 'no DNS/internet');
  assert.equal((await sh(shellA, 'curl -s -m 3 http://example.com/ >/dev/null')).exitCode === 0, false);
  assert.equal((await dock.inspectNetwork(a.network_id!))?.Internal, true);
});
test('the shell image ships the required tooling', { timeout: 120_000 }, async () => {
  const id = await shell.startShell(A, 'red_player_1');
  const run = async (cmd: string) => (await sh(id, cmd)).exitCode;
  for (const bin of ['nmap', 'curl', 'nc', 'sqlmap', 'hydra', 'ffuf', 'python3', 'nano']) assert.equal(await run(`command -v ${bin}`), 0, `${bin} installed`);
  assert.equal(await run('python3 -c "import requests, scapy"'), 0, 'python3 has requests and scapy');
  assert.equal(await run('sqlmap --version'), 0);
});
