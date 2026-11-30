// Proves the Red shell's resource caps BITE at runtime on this repo's rootless Podman backend (not just that the
// creation flags were accepted). Podman 5.x on cgroup v2 with delegated cpu/memory/pids controllers maps the Docker-API
// fields onto the shell container's own cgroup:
//   Memory + MemorySwap(=Memory) -> memory.max, memory.swap.max=0: allocating past it makes the kernel OOM-kill the
//                                   offender (SIGKILL, exit 137), counted in memory.events oom_kill.
//   PidsLimit                    -> pids.max: fork()/clone() past it fails with EAGAIN, counted in pids.events max.
//   NanoCpus                     -> cpu.max "50000 100000": a busy container is throttled (cpu.stat nr_throttled) to
//                                   half a core; it is a quota, nothing is killed.
//   Tmpfs size= (disk)           -> tmpfs mount option: writes past it fail with ENOSPC. The root fs is read-only, so
//                                   there is no other writable disk; there is no Docker-style per-container rootfs quota.
// Needs a reachable Docker/Podman engine.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
process.env.CYNCHOR_DB_PATH = '.test.sqlite.shelllimits';
process.env.IP_HASH_SALT ??= 'test-only-salt';
type Orch = typeof import('../../src/lib/range-runtime/orchestrator');
type Shell = typeof import('../../src/lib/range-runtime/shellOrchestrator');
type Dock = typeof import('../../src/lib/range-runtime/dockerClient');
let orch: Orch;
let shell: Shell;
let dock: Dock;
let id = '';
const M = `shlim_${Date.now()}`;
before(async () => {
  for (const f of ['', '-wal', '-shm']) fs.rmSync(`.test.sqlite.shelllimits${f}`, { force: true });
  orch = await import('../../src/lib/range-runtime/orchestrator');
  shell = await import('../../src/lib/range-runtime/shellOrchestrator');
  dock = await import('../../src/lib/range-runtime/dockerClient');
  await orch.startMatch(M, { timeoutMs: 300_000 });
  id = await shell.startShell(M, 'red_player_1');
});
after(async () => {
  await orch.stopMatch(M).catch(() => {});
  const left = await dock.listByLabel(orch.RANGE_LABEL);
  for (const c of left.containers) await dock.removeContainer(c).catch(() => {});
  for (const n of left.networks) await dock.removeNetwork(n).catch(() => {});
});
const sh = (cmd: string) => dock.execInContainer(id, ['sh', '-c', cmd]);
const counter = async (file: string, key: string) => Number((await sh(`awk '$1=="${key}" {print $2}' /sys/fs/cgroup/${file}`)).output.trim());
const stillRunning = async () => (await dock.inspectContainer(id))?.State.Running === true;
test('PID limit: forking past pids.max fails with EAGAIN inside the shell', { timeout: 120_000 }, async () => {
  assert.equal((await sh('cat /sys/fs/cgroup/pids.max')).output.trim(), String(shell.SHELL_LIMITS.pids));
  const before = await counter('pids.events', 'max');
  const r = await sh(`python3 - <<'PY'
import subprocess
kids = []
err = None
for i in range(${shell.SHELL_LIMITS.pids * 2}):
    try:
        kids.append(subprocess.Popen(['sleep', '60']))
    except OSError as e:
        err = e
        break
print('spawned', len(kids), 'error', None if err is None else err.errno)
for k in kids: k.kill()
for k in kids: k.wait()
PY`);
  const m = /spawned (\d+) error (\S+)/.exec(r.output);
  assert.ok(m, `script output: ${r.output}`);
  assert.equal(Number(m[2]), 11, `fork failed with EAGAIN (errno 11), got ${m[2]}`);
  assert.ok(Number(m[1]) > 50 && Number(m[1]) < shell.SHELL_LIMITS.pids, `spawned ${m[1]} children, below the cap of ${shell.SHELL_LIMITS.pids}`);
  assert.ok((await counter('pids.events', 'max')) > before, 'the kernel recorded the pids.max hit');
  assert.ok(await stillRunning(), 'the container itself survives');
});
test('memory limit: allocating past memory.max gets the process OOM-killed by the runtime', { timeout: 120_000 }, async () => {
  assert.equal((await sh('cat /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory.swap.max')).output.trim().replace('\n', ' '), `${shell.SHELL_LIMITS.memoryBytes} 0`);
  const before = await counter('memory.events', 'oom_kill');
  const mb = Math.ceil((shell.SHELL_LIMITS.memoryBytes * 3) / (1024 * 1024));
  const r = await sh(`python3 -c "
b = []
for i in range(${mb} // 16):
    b.append(bytearray(b'x' * (16 * 1024 * 1024)))
print('ALLOCATED', len(b) * 16, 'MiB')
"; echo EXIT=$?`);
  assert.doesNotMatch(r.output, /ALLOCATED/, 'the allocation must not complete');
  assert.match(r.output, /EXIT=137/, `killed by SIGKILL (exit 137): ${r.output}`);
  assert.ok((await counter('memory.events', 'oom_kill')) > before, 'memory.events oom_kill incremented');
  assert.ok(await stillRunning(), 'only the offender died, the container keeps running');
});
test('CPU limit: a 4-thread busy loop is throttled to about half a core', { timeout: 120_000 }, async () => {
  assert.equal((await sh('cat /sys/fs/cgroup/cpu.max')).output.trim(), '50000 100000');
  const throttledBefore = await counter('cpu.stat', 'nr_throttled');
  const r = await sh(`u0=$(awk '$1=="usage_usec" {print $2}' /sys/fs/cgroup/cpu.stat); t0=$(cut -d' ' -f1 /proc/uptime)
for i in 1 2 3 4; do timeout 4 sh -c 'while :; do :; done' & done; wait
u1=$(awk '$1=="usage_usec" {print $2}' /sys/fs/cgroup/cpu.stat); t1=$(cut -d' ' -f1 /proc/uptime)
echo "CPU_US=$((u1-u0)) WALL_US=$(awk -v a=$t0 -v b=$t1 'BEGIN{printf "%d", (b-a)*1000000}')"`);
  const m = /CPU_US=(\d+) WALL_US=(\d+)/.exec(r.output);
  assert.ok(m, r.output);
  const cores = Number(m[1]) / Number(m[2]);
  assert.ok(cores > 0.2, `the loops really ran (${cores.toFixed(2)} cores)`);
  assert.ok(cores < 0.75, `usage ${cores.toFixed(2)} cores must stay near the 0.5 cap although 4 loops want 4`);
  assert.ok((await counter('cpu.stat', 'nr_throttled')) > throttledBefore, 'the kernel throttled the cgroup');
});
test('disk limit: writable tmpfs mounts fill up with ENOSPC and the root fs stays read-only', { timeout: 120_000 }, async () => {
  for (const dir of ['/tmp', '/home/hacker']) {
    const r = await sh(`dd if=/dev/zero of=${dir}/fill bs=1M count=200 2>&1; ls -l ${dir}/fill | awk '{print "SIZE=" $5}'; rm -f ${dir}/fill`);
    assert.match(r.output, /No space left on device/, `${dir}: ${r.output}`);
    const size = Number(/SIZE=(\d+)/.exec(r.output)?.[1]);
    assert.ok(size <= 64 * 1024 * 1024 && size > 32 * 1024 * 1024, `${dir} stopped at its 64m cap (wrote ${size})`);
  }
  assert.notEqual((await sh('dd if=/dev/zero of=/usr/fill bs=1M count=1 2>&1')).exitCode, 0, 'root fs not writable');
});
