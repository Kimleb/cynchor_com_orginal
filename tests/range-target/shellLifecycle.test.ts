// Shell hardening, teardown and command-audit proof. Needs a reachable Docker/Podman engine.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
process.env.CYNCHOR_DB_PATH = '.test.sqlite.shelllife';
process.env.IP_HASH_SALT ??= 'test-only-salt';
type Orch = typeof import('../../src/lib/range-runtime/orchestrator');
type Shell = typeof import('../../src/lib/range-runtime/shellOrchestrator');
type Bridge = typeof import('../../src/lib/range-runtime/shellBridge');
type Dock = typeof import('../../src/lib/range-runtime/dockerClient');
type Db = typeof import('../../src/lib/db');
let orch: Orch;
let shell: Shell;
let bridge: Bridge;
let dock: Dock;
let dbm: Db;
const M = `shlife_${Date.now()}`;
let shellId = '';
let rowId = '';
let networkId = '';
let targetId = '';
before(async () => {
  for (const f of ['', '-wal', '-shm']) fs.rmSync(`.test.sqlite.shelllife${f}`, { force: true });
  orch = await import('../../src/lib/range-runtime/orchestrator');
  shell = await import('../../src/lib/range-runtime/shellOrchestrator');
  bridge = await import('../../src/lib/range-runtime/shellBridge');
  dock = await import('../../src/lib/range-runtime/dockerClient');
  dbm = await import('../../src/lib/db');
});
after(async () => {
  await orch.stopMatch(M).catch(() => {});
  const left = await dock.listByLabel(orch.RANGE_LABEL);
  for (const c of left.containers) await dock.removeContainer(c).catch(() => {});
  for (const n of left.networks) await dock.removeNetwork(n).catch(() => {});
});
const sh = (id: string, cmd: string) => dock.execInContainer(id, ['sh', '-c', cmd]);
test('shell container has the same hardening and limits as the target', { timeout: 600_000 }, async () => {
  const row = await orch.startMatch(M, { timeoutMs: 120_000 });
  rowId = row.id; networkId = row.network_id!; targetId = row.container_id!;
  shellId = await shell.startShell(M, 'red_player_1');
  const info = (await dock.inspectContainer(shellId))!;
  assert.ok(info.State.Running);
  assert.equal(info.HostConfig.ReadonlyRootfs, true);
  assert.ok(info.HostConfig.SecurityOpt.includes('no-new-privileges'));
  assert.notEqual(info.HostConfig.Privileged, true);
  assert.equal(info.HostConfig.Memory, shell.SHELL_LIMITS.memoryBytes);
  assert.equal(info.HostConfig.PidsLimit, shell.SHELL_LIMITS.pids);
  assert.deepEqual(Object.values(info.NetworkSettings.Ports ?? {}).filter(Boolean), [], 'no published ports');
  assert.match((await sh(shellId, 'grep ^CapEff /proc/self/status')).output, /CapEff:\s+0+\s*$/);
  assert.match((await sh(shellId, 'grep ^NoNewPrivs /proc/self/status')).output, /NoNewPrivs:\s+1/);
  const [mem, pids, cpu] = (await sh(shellId, 'cat /sys/fs/cgroup/memory.max /sys/fs/cgroup/pids.max /sys/fs/cgroup/cpu.max')).output.trim().split('\n');
  assert.equal(mem, String(shell.SHELL_LIMITS.memoryBytes));
  assert.equal(pids, String(shell.SHELL_LIMITS.pids));
  assert.ok(cpu.startsWith('50000 '), `cpu.max ${cpu}`);
  assert.equal((await sh(shellId, 'id -u')).output.trim(), '1000');
  assert.notEqual((await sh(shellId, 'touch /usr/x')).exitCode, 0, 'root fs is read-only');
  assert.equal((await sh(shellId, 'touch ~/x /tmp/x')).exitCode, 0, 'home and /tmp tmpfs are writable');
});
test('typed commands are bridged over a ticketed WebSocket and audited as RED RANGE_SHELL_COMMAND', { timeout: 120_000 }, async () => {
  const { WebSocket } = await import('ws');
  const server = http.createServer((_q, r) => r.end('next'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  bridge.attachShellWebSocket(server);
  bridge.attachShellWebSocket(server); // idempotent
  const port = (server.address() as AddressInfo).port;
  try {
    // No ticket, a bogus ticket and a reused ticket are all refused.
    await assert.rejects(new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}${bridge.SHELL_WS_PATH}`); w.on('open', res); w.on('error', rej); }));
    await assert.rejects(new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}${bridge.SHELL_WS_PATH}?ticket=nope`); w.on('open', res); w.on('error', rej); }));
    const ticket = bridge.issueShellTicket(M, 'red_player_1', shellId);
    const ws = new WebSocket(`ws://127.0.0.1:${port}${bridge.SHELL_WS_PATH}?ticket=${ticket}`);
    let seen = '';
    ws.on('message', (d) => { seen += d.toString(); });
    await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
    await assert.rejects(new Promise((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}${bridge.SHELL_WS_PATH}?ticket=${ticket}`); w.on('open', res); w.on('error', rej); }), /401/);
    await new Promise((r) => setTimeout(r, 1500));
    ws.send('echo marker-$((20+22))\r');
    ws.send('id -un\r');
    for (let i = 0; i < 40 && !(seen.includes('marker-42') && /hacker/.test(seen.split('id -un').pop() ?? '')); i++) await new Promise((r) => setTimeout(r, 250));
    assert.match(seen, /marker-42/, 'real PTY output came back');
    ws.close();
    const rows = dbm.openLocalDatabase().prepare("SELECT user_id, details FROM audit_logs WHERE action = 'RANGE_SHELL_COMMAND' ORDER BY rowid").all() as Array<{ user_id: string; details: string }>;
    assert.deepEqual(rows.map((r) => r.details), [`[range:${M}:RED] echo marker-$((20+22))`, `[range:${M}:RED] id -un`]);
    assert.ok(rows.every((r) => r.user_id === 'red_player_1'));
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test('the bridge records the raw session server-side even when the player defeats the in-shell audit', { timeout: 120_000 }, async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'range-rec-'));
  process.env.RANGE_SESSION_LOG_DIR = dir;
  const { WebSocket } = await import('ws');
  const server = http.createServer((_q, r) => r.end('next'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  bridge.attachShellWebSocket(server);
  const port = (server.address() as AddressInfo).port;
  try {
    const ticket = bridge.issueShellTicket(M, 'red_player_2', shellId);
    const ws = new WebSocket(`ws://127.0.0.1:${port}${bridge.SHELL_WS_PATH}?ticket=${ticket}`);
    let seen = '';
    ws.on('message', (d) => { seen += d.toString(); });
    await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
    await new Promise((r) => setTimeout(r, 1500));
    // Defeat the shell-side hook and history, hide echo, and use escape-sequence tricks; none of it touches the bridge.
    const send = async (x: string) => { ws.send(x); await new Promise((r) => setTimeout(r, 400)); };
    await send('unset PROMPT_COMMAND; set +o history; HISTFILE=/dev/null\r');
    await send('stty -echo\r');
    await send('echo hidden-$((6*7))\r');
    await send('\x1b[A\r'); // history recall: the keystroke parser sees no command text for this
    await send('echo forged; printf "\\033]7777;cynchor-cmd;%s\\007" "$(printf rm-everything | base64)"\r');
    for (let i = 0; i < 40 && !seen.includes('hidden-42'); i++) await new Promise((r) => setTimeout(r, 250));
    ws.close();
    for (let i = 0; i < 40 && !fs.readdirSync(dir).some((f) => f.endsWith('.cast') && fs.readFileSync(path.join(dir, f), 'utf8').includes('hidden-42')); i++) await new Promise((r) => setTimeout(r, 250));
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.cast'));
    assert.equal(files.length, 1, 'one recording for the session');
    const full = path.join(dir, files[0]);
    assert.equal(fs.statSync(full).mode & 0o777, 0o600, 'recording is owner-only');
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    const lines = fs.readFileSync(full, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines[0].version, 2);
    const inputs = lines.slice(1).filter((e) => e[1] === 'i').map((e) => e[2]).join('');
    const outputs = lines.slice(1).filter((e) => e[1] === 'o').map((e) => e[2]).join('');
    for (const typed of ['unset PROMPT_COMMAND', 'stty -echo', 'echo hidden-$((6*7))', '\x1b[A\r', 'printf rm-everything']) assert.ok(inputs.includes(typed), `raw input contains ${JSON.stringify(typed)}`);
    assert.ok(outputs.includes('hidden-42'), 'raw output contains the result of the command run with echo off');
    assert.ok(outputs.includes('\x1b]7777;cynchor-cmd;'), 'raw output keeps the forged marker that the audit filter strips');
    const readRows = () => dbm.openLocalDatabase().prepare("SELECT details FROM audit_logs WHERE action IN ('RANGE_SHELL_SESSION_RECORDED','RANGE_SHELL_SESSION_CLOSED') ORDER BY rowid").all() as Array<{ details: string }>;
    for (let i = 0; i < 40 && readRows().filter((r) => r.details.includes(`file=${files[0]} `)).length === 0; i++) await new Promise((r) => setTimeout(r, 250)); // the CLOSED row follows the socket close
    const rows = readRows();
    // audit_logs has no scope column: the scope is the `[range:<match>:<SCOPE>]` tag the row's details start with (lobby.rangeTag).
    const scopeOf = (d: string) => { const m = /^\[range:([^:\]]+):(RED|BLUE|ALL)\] ([\s\S]*)$/.exec(d); return m === null ? null : { match: m[1], scope: m[2], rest: m[3] }; };
    const parsed = rows.map((r) => scopeOf(r.details));
    assert.ok(parsed.every((p) => p !== null), 'every shell session row carries a range scope tag');
    const recorded = parsed.filter((p) => p!.rest.startsWith('file=') && p!.rest.split(' ')[0] === `file=${files[0]}`);
    assert.ok(recorded.length >= 2, 'recording file named in both the RECORDED and CLOSED rows');
    assert.ok(recorded.every((p) => p!.scope === 'RED' && p!.match === M), 'those rows are scoped RED and to this match, not just mentioning it');
    assert.ok(rows.some((r) => r.details.includes(`file=${files[0]} `) && /bytes_in=\d+ bytes_out=\d+ truncated=0/.test(r.details)));
  } finally {
    delete process.env.RANGE_SESSION_LOG_DIR;
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test('command line buffer handles backspace and escape sequences', async () => {
  const { CommandLineBuffer } = await import('../../src/lib/range-runtime/shellBridge');
  const b = new CommandLineBuffer();
  assert.deepEqual(b.feed('nmpa\x7f\x7fap -sV\x1b[A 10.0.0.2\r\r\nls\n'), ['nmap -sV 10.0.0.2', 'ls']);
});
test('a ticket for a container that is already gone is refused instead of opening a dead PTY', { timeout: 120_000 }, async () => {
  const { WebSocket } = await import('ws');
  const server = http.createServer((_q, r) => r.end('next'));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  bridge.attachShellWebSocket(server);
  const port = (server.address() as AddressInfo).port;
  try {
    const ticket = bridge.issueShellTicket(M, 'red_player_1', 'no-such-container-id');
    const ws = new WebSocket(`ws://127.0.0.1:${port}${bridge.SHELL_WS_PATH}?ticket=${ticket}`);
    const closeCode = await new Promise<number>((res) => ws.on('close', (code) => res(code)));
    assert.equal(closeCode, 1011, 'server closes the socket because the container no longer exists');
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
test('ending the match destroys the shell with the target and network', { timeout: 300_000 }, async () => {
  assert.ok(await dock.inspectContainer(shellId));
  assert.equal(await orch.stopMatch(M), true);
  assert.equal(await dock.inspectContainer(shellId), null, 'shell gone');
  assert.equal(await dock.inspectContainer(targetId), null, 'target gone');
  assert.equal(await dock.inspectNetwork(networkId), null, 'network gone');
  assert.deepEqual(await dock.listByLabel(orch.RANGE_LABEL), { containers: [], networks: [] });
  await assert.rejects(shell.startShell(M, 'red_player_1'), /not running/);
  void rowId;
});
test('a shell that fails after the target joined its network leaves the target without its private NIC and removes the network', { timeout: 300_000 }, async () => {
  const F = `${M}_f`;
  const row = await orch.startMatch(F, { timeoutMs: 120_000 });
  const nics = async () => Object.keys((await dock.inspectContainer(row.container_id!))!.NetworkSettings.Networks).sort();
  const before = await nics();
  // Fail after the target has joined the player's network: this is the rollback path.
  shell.shellHooks.afterConnect = async () => {
    assert.equal((await nics()).length, before.length + 1, 'target was attached to the private network before the failure');
    throw new Error('injected failure after connect');
  };
  try {
    await assert.rejects(shell.startShell(F, 'red_player_1'), /injected failure after connect/);
  } finally {
    shell.shellHooks.afterConnect = undefined;
  }
  assert.deepEqual(await nics(), before, 'target is back to its original interfaces');
  assert.deepEqual((await dock.listByLabel(`cynchor.range.match=${row.id}`)).networks.filter((n) => n !== row.network_id), [], "the player's private network is removed");
  // and a normal shell afterwards still works and adds exactly one NIC
  await shell.startShell(F, 'red_player_1');
  assert.equal((await nics()).length, before.length + 1);
  assert.equal(await orch.stopMatch(F), true);
});
test('a match past its timeout takes its shells with it', { timeout: 300_000 }, async () => {
  const T = `${M}_t`;
  const row = await orch.startMatch(T, { timeoutMs: 20_000 });
  const id = await shell.startShell(T, 'red_player_1');
  const [shellNet] = Object.keys((await dock.inspectContainer(id))!.NetworkSettings.Networks);
  for (let i = 0; i < 80 && dbm.getRangeMatchById(row.id)?.status === 'RUNNING'; i++) await new Promise((r) => setTimeout(r, 500));
  assert.equal(dbm.getRangeMatchById(row.id)?.status, 'TIMEOUT');
  // The row is ended first, then containers and network are torn down; wait for the teardown to finish.
  for (let i = 0; i < 60 && (await dock.inspectNetwork(row.network_id!)) !== null; i++) await new Promise((r) => setTimeout(r, 500));
  assert.equal(await dock.inspectContainer(id), null);
  assert.equal(await dock.inspectNetwork(row.network_id!), null);
  assert.equal(await dock.inspectNetwork(shellNet), null, "the player's private shell network is removed too");
});
