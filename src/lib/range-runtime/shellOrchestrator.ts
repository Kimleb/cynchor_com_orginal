// Red shells: one hardened attacker-toolbox container per (match, Red player). Each shell sits on its OWN internal
// network (range-net-<match>-<player>) that only the match target is also attached to, so a player's shell reaches
// the target and nothing else: not teammates' shells, not other matches, not the host or internet. Teardown happens in orchestrator.ts alongside the target.
import path from 'node:path';
import crypto from 'node:crypto';
import * as docker from './dockerClient';
import { getActiveRangeMatch } from '@/lib/db';
import { recordRangeEvent } from './lobby';
import { RANGE_LABEL, LIMITS } from './orchestrator';
export const SHELL_LABEL = 'cynchor.range.shell';
export const SHELL_IMAGE_TAG = 'cynchor-range-shell:1';
export const SHELL_USER = 'hacker';
// Same CPU/RAM/PID ceilings as the target container; a shell needs more PIDs for nmap/hydra threads, so it gets double.
export const SHELL_LIMITS = { memoryBytes: LIMITS.memoryBytes, nanoCpus: LIMITS.nanoCpus, pids: 256 } as const;
const SHELL_DIR = path.join(process.cwd(), 'range-target-shell');
const lg = globalThis as unknown as { __rangeShellImage?: Promise<void>; __rangeShellStarts?: Map<string, Promise<string>> };
const starts: Map<string, Promise<string>> = (lg.__rangeShellStarts ??= new Map());
export function ensureShellImage(): Promise<void> {
  lg.__rangeShellImage ??= docker.buildImage(SHELL_DIR, SHELL_IMAGE_TAG).catch((e) => {
    lg.__rangeShellImage = undefined;
    throw e;
  });
  return lg.__rangeShellImage;
}
// Test seam: runs right after the target joined the player's network, so a test can force the rollback path.
export const shellHooks: { afterConnect?: () => void | Promise<void> } = {};
const userKey = (userId: string) => crypto.createHash('sha256').update(userId).digest('hex').slice(0, 12);
// Returns the id of the player's shell container for this match, creating it on first use. Concurrent callers share one start.
export function startShell(matchId: string, userId: string): Promise<string> {
  const key = `${matchId}:${userId}`;
  let p = starts.get(key);
  if (p === undefined) {
    p = createShell(matchId, userId).finally(() => starts.delete(key));
    starts.set(key, p);
  }
  return p;
}
async function createShell(matchId: string, userId: string): Promise<string> {
  const row = getActiveRangeMatch(matchId);
  if (!row || row.status !== 'RUNNING' || row.network_id === null) throw new Error('match target is not running');
  const short = row.id.slice(4, 16);
  const name = `range-shell-${short}-${userKey(userId)}`;
  const existing = await docker.inspectContainer(name);
  if (existing?.State.Running) return existing.Id;
  if (existing) await docker.removeContainer(existing.Id).catch(() => {});
  await ensureShellImage();
  const labels = { [RANGE_LABEL]: '1', [SHELL_LABEL]: '1', 'cynchor.range.match': row.id, 'cynchor.range.shell.user': userKey(userId) };
  const net = `range-net-${short}-${userKey(userId)}`;
  let netId: string;
  try {
    netId = await docker.createNetwork(net, labels);
  } catch (e) {
    const have = await docker.inspectNetwork(net); // left over from a previous shell of this player
    if (have === null) throw e;
    netId = have.Id;
  }
  // Rolling back a shell that never came up: the target must also leave this player's network, otherwise it keeps a
  // dead NIC (and the network cannot be removed) until the whole match is torn down.
  const dropNet = async () => {
    await docker.disconnectNetwork(netId, row.container_id!).catch(() => {});
    await docker.removeNetwork(netId).catch(() => {});
  };
  try {
    if (!(await docker.inspectContainer(row.container_id!))?.NetworkSettings.Networks[net]) await docker.connectNetwork(netId, row.container_id!);
  } catch (e) {
    await dropNet();
    throw e;
  }
  let id: string;
  try {
    await shellHooks.afterConnect?.();
    id = await docker.createContainer(name, {
      Image: SHELL_IMAGE_TAG,
      User: SHELL_USER,
      Labels: labels,
      ExposedPorts: {},
      HostConfig: {
        NetworkMode: net,
        PortBindings: {},
        PublishAllPorts: false,
        ReadonlyRootfs: true,
        Tmpfs: {
          '/home/hacker': 'rw,exec,nosuid,nodev,size=64m,mode=1777',
          '/tmp': 'rw,exec,nosuid,nodev,size=64m,mode=1777',
        },
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges'],
        Privileged: false,
        Dns: [],
        Memory: SHELL_LIMITS.memoryBytes,
        MemorySwap: SHELL_LIMITS.memoryBytes,
        NanoCpus: SHELL_LIMITS.nanoCpus,
        PidsLimit: SHELL_LIMITS.pids,
        RestartPolicy: { Name: 'no' },
      },
      NetworkingConfig: { EndpointsConfig: { [net]: {} } },
    });
  } catch (e) {
    await dropNet();
    throw e;
  }
  try {
    await docker.startContainer(id);
  } catch (e) {
    await docker.removeContainer(id).catch(() => {});
    await dropNet();
    throw e;
  }
  // The match may have ended while the image was building; never leave a shell behind a destroyed match.
  const still = getActiveRangeMatch(matchId);
  if (!still || still.id !== row.id) {
    await docker.removeContainer(id).catch(() => {});
    await dropNet();
    throw new Error('match ended while the shell was starting');
  }
  // Record the shell's address on the match network so the scorer can attribute target access-log lines (src=<ip>) to this player.
  const info = await docker.inspectContainer(id).catch(() => null);
  const ip = info?.NetworkSettings.Networks[net]?.IPAddress;
  if (ip) recordRangeEvent({ matchId, scope: 'RED', action: 'RANGE_SHELL_STARTED', userId, details: `ip=${ip}` });
  return id;
}
