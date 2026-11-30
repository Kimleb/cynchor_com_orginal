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
type Db = typeof import('../../src/lib/db');
let dbm: Db;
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
  dbm = await import('../../src/lib/db');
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
const ipOn = async (id: string, net: string) => (await dock.inspectContainer(id))!.NetworkSettings.Networks[net].IPAddress;
const ipOf = async (id: string) => Object.values((await dock.inspectContainer(id))!.NetworkSettings.Networks)[0].IPAddress;
const netsOf = async (id: string) => Object.keys((await dock.inspectContainer(id))!.NetworkSettings.Networks);
// Background TCP listener that keeps accepting (nc -l exits after one connection).
const listen = (id: string, port: number) => sh(id, `(while true; do nc -l -p ${port} >/dev/null 2>&1; done) >/dev/null 2>&1 &`);
// Throwaway probe on the SAME network as a shell, with CAP_NET_RAW. Real shells drop every capability, so `ping` inside
// them fails with "permission denied" no matter what the network allows; the probe has the same routes/firewall view as
// the shell but is able to send ICMP, which is what makes an ICMP result attributable to the network layer.
async function probeOn(net: string, name: string): Promise<string> {
  const id = await dock.createContainer(name, {
    Image: shell.SHELL_IMAGE_TAG, User: 'hacker', Labels: { [orch.RANGE_LABEL]: '1' }, Cmd: ['sleep', '120'], Entrypoint: ['/sbin/tini', '--'],
    HostConfig: { NetworkMode: net, CapDrop: ['ALL'], CapAdd: ['NET_RAW'], SecurityOpt: ['no-new-privileges'], ReadonlyRootfs: true },
    NetworkingConfig: { EndpointsConfig: { [net]: {} } },
  });
  await dock.startContainer(id);
  return id;
}
const getRow = (m: string) => dbm.getActiveRangeMatch(m)!;
const pingOk = async (probe: string, ip: string) => (await sh(probe, `ping -c1 -W2 ${ip}`)).exitCode === 0;
test('a Red shell reaches only its own match target, nothing else', { timeout: 600_000 }, async () => {
  const a = await orch.startMatch(A, { userId: 'user_op_001' });
  const b = await orch.startMatch(B);
  const shellA = await shell.startShell(A, 'red_player_1');
  const shellA2 = await shell.startShell(A, 'red_player_2');
  const shellB = await shell.startShell(B, 'red_player_1');
  assert.notEqual(shellA, shellA2, 'one shell per player');
  assert.equal(await shell.startShell(A, 'red_player_1'), shellA, 'reconnect reuses the same shell');
  const netInfo = await dock.inspectContainer(shellA);
  const netA = Object.keys(netInfo!.NetworkSettings.Networks);
  assert.equal(netA.length, 1, 'attached to exactly one network');
  assert.match(netA[0], new RegExp(`^range-net-${a.id.slice(4, 16)}-[0-9a-f]{12}$`), "that network is the player's private one");
  assert.notEqual(netA[0], `range-net-${a.id.slice(4, 16)}`, 'not the target-only match network');
  assert.notDeepEqual(await netsOf(shellA2), netA, 'teammates sit on different networks');
  assert.ok((await netsOf(a.container_id!)).includes(netA[0]), 'the target is attached to the shell network');
  assert.equal((await dock.inspectNetwork(netA[0]))?.Internal, true, 'player network is internal');
  const ipTargetA = await ipOn(a.container_id!, netA[0]);
  const ipTargetB = await ipOf(b.container_id!);
  const ipShellB = await ipOf(shellB);
  const tcp = async (host: string, port: number) => (await sh(shellA, `nc -z -w 3 ${host} ${port}`)).exitCode === 0;
  // Positive controls: the probe tools work from inside the shell, so every "false" below means "no route".
  assert.equal(await tcp(ipTargetA, 8080), true, 'nc reaches own target');
  assert.match((await sh(shellA, `curl -s -m 5 http://${ipTargetA}:8080/healthz`)).output, /"ok":true/, 'curl reaches own target');
  // Other match: target and shell.
  assert.equal(await tcp(ipTargetB, 8080), false, 'must not reach match B target');
  assert.equal((await sh(shellA, `curl -s -m 3 http://${ipTargetB}:8080/healthz`)).exitCode === 0, false);
  // An SSH-style listener on match B's shell (2222: shells have no CAP_NET_BIND_SERVICE, so 22 itself cannot be bound) is REAL (control: the shell itself connects to it), so a failure from
  // shell A can only be the network, and the failure mode must be a timeout/unreachable, not a missing binary or typo.
  await listen(shellB, 2222);
  let listening = false;
  for (let i = 0; i < 10 && !listening; i++) { listening = (await sh(shellB, `nc -z -w 2 ${ipShellB} 2222`)).exitCode === 0; if (!listening) await new Promise((r) => setTimeout(r, 300)); }
  assert.equal(listening, true, 'control: port 2222 on match B shell is open from inside that shell');
  const cross = await sh(shellA, `nc -zv -w 3 ${ipShellB} 2222 2>&1`);
  assert.notEqual(cross.exitCode, 0, 'must not reach match B shell on 2222');
  assert.match(cross.output, /timed out|unreachable/i, `denied by the network (got: ${cross.output.trim()})`);
  assert.doesNotMatch(cross.output, /succeeded|open/i);
  // ICMP to the other match's shell: a NET_RAW probe on shell A's network (real shells hold no capabilities, so ping
  // there would fail regardless of the network). Controls first: the same probe can ping its own target.
  const probeA = await probeOn((await netsOf(shellA))[0], `range-probe-${unique}-x`);
  try {
    assert.equal(await pingOk(probeA, ipTargetA), true, 'control: probe can ping its own target');
    assert.equal(await pingOk(probeA, ipShellB), false, 'no ICMP to match B shell');
    const out = (await sh(probeA, `ping -c1 -W2 ${ipShellB} 2>&1`)).output;
    assert.match(out, /unreachable|100% packet loss/i, `ICMP dropped by the network (got: ${out.trim()})`);
    assert.doesNotMatch(out, /permission denied|not found/i);
  } finally {
    await dock.removeContainer(probeA).catch(() => {});
  }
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
test('Red shells of one match cannot reach each other (TCP, name resolution, ICMP), only the target', { timeout: 300_000 }, async () => {
  const row = getRow(A);
  const short = row.id.slice(4, 16);
  const shell1 = await shell.startShell(A, 'red_player_1');
  const shell2 = await shell.startShell(A, 'red_player_2');
  const [net1] = await netsOf(shell1);
  const [net2] = await netsOf(shell2);
  assert.notEqual(net1, net2);
  const ip2 = await ipOn(shell2, net2);
  const shell2Name = `range-shell-${short}-${net2.slice(-12)}`;
  assert.equal((await dock.inspectContainer(shell2Name))?.Id, shell2, 'sanity: shell2 name is what the test probes');
  await listen(shell2, 9000);
  let up = false;
  for (let i = 0; i < 10 && !up; i++) { up = (await sh(shell2, `nc -z -w 2 ${ip2} 9000`)).exitCode === 0; if (!up) await new Promise((r) => setTimeout(r, 300)); }
  assert.equal(up, true, 'control: teammate listener is up from inside its own shell');
  const t = await sh(shell1, `nc -zv -w 3 ${ip2} 9000 2>&1`);
  assert.notEqual(t.exitCode, 0, 'teammate port must be unreachable');
  assert.match(t.output, /timed out|unreachable/i, `denied by the network (got: ${t.output.trim()})`);
  assert.notEqual((await sh(shell1, `getent hosts ${shell2Name}`)).exitCode, 0, 'teammate shell name does not resolve');
  assert.equal((await sh(shell2, `getent hosts ${shell2Name}`)).exitCode, 0, 'control: the same name resolves on its own network');
  assert.match((await sh(shell1, `curl -s -m 5 http://range-target-${short}:8080/healthz`)).output, /"ok":true/, 'own target reachable by name');
  // ICMP at the network layer, using probes that hold CAP_NET_RAW on each player's network (real shells have no caps).
  const probe1 = await probeOn(net1, `range-probe-${unique}-1`);
  const probe2 = await probeOn(net2, `range-probe-${unique}-2`);
  try {
    assert.equal(await pingOk(probe1, await ipOn(shell1, net1)), true, 'control: probe pings its own shell on the same network');
    assert.equal(await pingOk(probe1, await ipOn(row.container_id!, net1)), true, 'control: probe pings the target on its network');
    assert.equal(await pingOk(probe1, ip2), false, 'no ICMP to teammate shell');
    assert.equal(await pingOk(probe1, await ipOn(probe2, net2)), false, 'no ICMP to teammate probe');
    const out = (await sh(probe1, `ping -c1 -W2 ${ip2} 2>&1`)).output;
    assert.match(out, /unreachable|100% packet loss/i, `ICMP dropped by the network (got: ${out.trim()})`);
    assert.doesNotMatch(out, /permission denied|not found/i, 'failure is not a capability/binary problem');
  } finally {
    await dock.removeContainer(probe1).catch(() => {});
    await dock.removeContainer(probe2).catch(() => {});
  }
});
test('the shell image ships the required tooling, at exactly the pinned versions, and the tools run', { timeout: 600_000 }, async () => {
  const id = await shell.startShell(A, 'red_player_1');
  const run = async (cmd: string) => sh(id, cmd);
  for (const bin of ['nmap', 'curl', 'nc', 'sqlmap', 'hydra', 'ffuf', 'python3', 'nano']) assert.equal((await run(`command -v ${bin}`)).exitCode, 0, `${bin} installed`);
  // The installed versions are the pinned ones (Dockerfile apk pins, requirements.txt pip pins).
  const dockerfile = fs.readFileSync('range-target-shell/Dockerfile', 'utf8');
  const pins = Array.from(dockerfile.matchAll(/\b([a-z0-9][a-z0-9+_.-]*)=(\d[\w.+~-]*-r\d+)\b/g)).map((m) => `${m[1]}-${m[2]}`);
  assert.ok(pins.length >= 11, 'apk pins found');
  const installed = (await run('apk list -I 2>/dev/null')).output;
  for (const p of pins) assert.ok(installed.split('\n').some((l) => l.startsWith(`${p} `)), `apk package ${p} installed at the pinned version`);
  const want = fs.readFileSync('range-target-shell/requirements.txt', 'utf8').split('\n').filter(Boolean).sort();
  const have = (await run('pip freeze 2>/dev/null')).output.split('\n').filter(Boolean).sort();
  assert.deepEqual(have, want, 'pip freeze equals requirements.txt');
  // Each tool actually runs (not just present on PATH).
  const checks: Array<[string, RegExp]> = [
    ['nmap --version', /Nmap version 7\.99/], ['curl --version', /curl 8\.23\.0/], ['hydra -h 2>&1 | head -1', /Hydra v9\.6/],
    ['ffuf -V', /ffuf version: 2\.1\.0/], ['nano --version', /GNU nano.*9\.3/], ['sqlmap --version', /1\.10\.11/],
    ['python3 -c "import requests, scapy; print(requests.__version__, scapy.VERSION)"', /^2\.34\.2 2\.8\.0/],
    ['echo ping | nc -l -p 9100 >/dev/null 2>&1 & sleep 1; nc -z -w 2 127.0.0.1 9100 && echo NC-OK', /NC-OK/],
    ['nmap -p 8080 127.0.0.1', /8080\/tcp (open|closed)/],
  ];
  for (const [cmd, re] of checks) { const r = await run(cmd); assert.match(r.output, re, `${cmd} -> ${r.output.slice(0, 200)}`); }
});
