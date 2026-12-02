// Scores live matches from real HTTP probes against each match's container. Nothing here fakes a value:
// the vault balance is read off the target and exploit status comes from the shared exploit checks.
import { openLocalDatabase as getDb, getActiveRangeMatch, updateRangeMatch, getRangeMatch } from '@/lib/db';
import { stopMatch } from './orchestrator';
import { ensureReaperRunning } from './reaper';
import { VAULT_START_CENTS } from './reports';
import { containerTransport, patchTargetFile, PATCHABLE_FILES, MAX_PATCH_BYTES, type PatchableFile } from './targetHttp';
import { CHECKS, EXPLOIT_EVIDENCE, EXPLOIT_IDS, EXPLOIT_PATHS, checkHealth, isFailedLogin, readVaultBalance, type ExploitId, type RequestEvidence, type Transport } from './exploitChecks';
import { endRangeSession, getSoloMatchInfo, recordRangeEvent, type EndReason, type Side, type StopFn } from './lobby';
import { evaluateForfeit } from './presence';
import { resolveAiDriver, type AiAction, type AiMatchState } from './aiOpponent';
export const SCORE_INTERVAL_MS = 5000;
// Full lockdown: every known exploit check reports blocked on this many consecutive ticks.
export const LOCKDOWN_TICKS = 3;
type MatchScore = { checks: Map<ExploitId, boolean>; credited: Set<string>; failures: Map<string, number>; selfAccount: Map<string, number>; cursor: number; resetLogged: boolean; lockdownStreak: number };
type ScorerGlobal = { timer?: NodeJS.Timeout; state: Map<string, MatchScore>; busy: Set<string> };
// Shared across route bundles so every route sees the same timer and state.
const g = globalThis as unknown as { __rangeScorer?: ScorerGlobal };
const scorer: ScorerGlobal = (g.__rangeScorer ??= { state: new Map(), busy: new Set() });
// `patch` lets a test inject the container patch call (the real one execs inside Docker); it defaults to the same
// patchTargetFile the Blue patch route uses, so a solo AI patch runs through the identical mechanism.
export type TickDeps = { transport?: (containerId: string) => Transport; stop?: StopFn; patch?: (containerId: string, file: PatchableFile, content: string) => Promise<{ ok: boolean; error?: string }> };
export type TickResult =
  | { status: 'inactive' }
  | { status: 'unhealthy' }
  | { status: 'ended'; reason: EndReason }
  | { status: 'scored'; vault: number | null; landed: ExploitId[]; blocked: ExploitId[] };
const defaultStop: StopFn = (id, o) => stopMatch(id, o);
type Attempt = { userId: string; req: string; ev: RequestEvidence; priorFailures: number; selfAccountId: number | undefined };
type AuditRow = { rowid: number; action: string; user_id: string | null; details: string };
// Red players' requests reach the target two ways: the platform attack console (RANGE_PROXY_REQUEST rows, logged with the
// player) and their own shell (target access-log lines whose src is that player's shell IP on the match network).
function shellOwners(sessionId: string): Map<string, string> {
  const rows = getDb().prepare("SELECT user_id, details FROM audit_logs WHERE action = 'RANGE_SHELL_STARTED' AND instr(details, ?) = 1 AND user_id IS NOT NULL ORDER BY rowid ASC")
    .all(`[range:${sessionId}:RED]`) as Array<{ user_id: string; details: string }>;
  const owners = new Map<string, string>();
  for (const r of rows) {
    const ip = /\bip=(\S+)/.exec(r.details)?.[1];
    if (ip !== undefined) owners.set(ip, r.user_id);
  }
  return owners;
}
function newRows(sessionId: string, after: number): AuditRow[] {
  return getDb().prepare(`
    SELECT rowid AS rowid, action, user_id, details FROM audit_logs
    WHERE action IN ('RANGE_PROXY_REQUEST', 'RANGE_ACCESS_LOG') AND rowid > ? AND instr(details, ?) = 1 ORDER BY rowid ASC LIMIT 500
  `).all(after, `[range:${sessionId}:`) as unknown as AuditRow[];
}
const decode = (v: string | undefined) => { try { return decodeURIComponent(v ?? ''); } catch { return v ?? ''; } };
const toInt = (v: string | undefined) => { const n = Number(v); return Number.isInteger(n) ? n : undefined; };
// Proxy rows are "[tag] METHOD /path -> status [u=..] [acct=..] [fr=..] [am=..] [me=..]"; access rows are
// "[tag] ACCESS METHOD /path status src=<ip> ... [u=..] [auth=bearer|forged] [me=..] [acct=..] [fr=..] [am=..]".
function parseRow(r: AuditRow, owners: Map<string, string>): { userId: string; req: string; ev: RequestEvidence } | null {
  if (r.action === 'RANGE_PROXY_REQUEST') {
    const m = /\] (GET|POST) (\S+) -> (\d{3})(.*)$/.exec(r.details);
    if (m === null || r.user_id === null) return null;
    const kv = new Map(Array.from(m[4].matchAll(/(\w+)=(\S*)/g), (x) => [x[1], x[2]] as [string, string]));
    return { userId: r.user_id, req: `${m[1]} ${m[2]}`, ev: { method: m[1], path: m[2], status: Number(m[3]), username: decode(kv.get('u')), bearer: false, accountRequested: toInt(kv.get('acct')), fromId: toInt(kv.get('fr')), amountCents: toInt(kv.get('am')), ownAccountId: toInt(kv.get('me')) } };
  }
  const m = /\] ACCESS (GET|POST) (\S+) (\d{3})(.*)$/.exec(r.details);
  if (m === null) return null;
  const kv = new Map(Array.from(m[4].matchAll(/(\w+)=(\S*)/g), (x) => [x[1], x[2]] as [string, string]));
  const userId = owners.get(decode(kv.get('src')));
  if (userId === undefined) return null; // not from a Red shell (platform proxy traffic is counted from its own rows)
  return { userId, req: `${m[1]} ${m[2]}`, ev: { method: m[1], path: m[2], status: Number(m[3]), username: decode(kv.get('u')), bearer: kv.get('auth') === 'forged', accountRequested: toInt(kv.get('acct')), fromId: toInt(kv.get('fr')), amountCents: toInt(kv.get('am')), ownAccountId: toInt(kv.get('me')) } };
}
function latestPatcher(sessionId: string): string | undefined {
  const r = getDb().prepare("SELECT user_id FROM audit_logs WHERE action = 'RANGE_PATCH_APPLIED' AND instr(details, ?) = 1 ORDER BY rowid DESC LIMIT 1")
    .get(`[range:${sessionId}:BLUE]`) as { user_id: string } | undefined;
  return r?.user_id;
}
// The credit-relevant request tags the Blue-ignored proxy route logs (u/acct/fr/am), so the scorer's own parseRow +
// credit logic treats a Red AI's proxied request exactly like a human's. Mirrors the proxy route's tag building.
function proxyTags(path: string, body: unknown): string {
  const base = path.split('?')[0];
  const obj = body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  const uTag = base === '/login' && obj !== null && typeof obj.username === 'string' ? ` u=${encodeURIComponent(obj.username.slice(0, 100))}` : '';
  const frTag = base === '/transfer' && obj !== null && obj.fromId !== undefined ? ` fr=${encodeURIComponent(String(obj.fromId))}` : '';
  const amTag = base === '/transfer' && obj !== null && obj.amountCents !== undefined ? ` am=${encodeURIComponent(String(obj.amountCents))}` : '';
  const acctM = /^\/account\/(\d+)/.exec(base);
  const acctTag = acctM !== null ? ` acct=${encodeURIComponent(acctM[1])}` : '';
  return `${uTag}${acctTag}${frTag}${amTag}`;
}
// Applies the solo AI's returned actions through the SAME mechanisms a human uses, attributed to the synthetic AI
// user: a patch runs patchTargetFile + a BLUE RANGE_PATCH_APPLIED row (the Blue patch route), an exploit runs the
// target transport + a RED RANGE_PROXY_REQUEST row (the Red attack console). Each action is validated exactly as the
// matching route validates it (side gate, patch allowlist/size, origin-form path); an action that fails validation
// is dropped with no event — there is no privileged bypass. The resulting rows are credited by the normal tick logic.
async function applyAiActions(sessionId: string, containerId: string, aiUserId: string, aiSide: Side, actions: AiAction[], t: Transport, patch: (containerId: string, file: PatchableFile, content: string) => Promise<{ ok: boolean; error?: string }>): Promise<void> {
  for (const action of actions) {
    if (action.kind === 'patch') {
      if (aiSide !== 'BLUE') continue; // the patch console is Blue-only
      const file = (PATCHABLE_FILES as readonly string[]).includes(action.file) ? (action.file as PatchableFile) : null;
      const content = typeof action.content === 'string' ? action.content : '';
      if (file === null || content === '' || Buffer.byteLength(content) > MAX_PATCH_BYTES) continue;
      const result = await patch(containerId, file, content).catch(() => ({ ok: false as const }));
      if (result.ok === false) continue;
      recordRangeEvent({ matchId: sessionId, scope: 'BLUE', action: 'RANGE_PATCH_APPLIED', userId: aiUserId, details: `patched ${file} (${Buffer.byteLength(content)} bytes), target restarting` });
    } else if (action.kind === 'exploit') {
      if (aiSide !== 'RED') continue; // the attack console is Red-only
      const method = action.method === 'POST' ? 'POST' : action.method === 'GET' ? 'GET' : null;
      const path = typeof action.path === 'string' ? action.path : '';
      if (method === null || !/^\/[\x21-\x7e]{0,1999}$/.test(path) || path.startsWith('//')) continue;
      const tags = proxyTags(path, action.body);
      let res;
      try {
        res = await t(method, path, action.body);
      } catch {
        recordRangeEvent({ matchId: sessionId, scope: 'RED', action: 'RANGE_PROXY_REQUEST', userId: aiUserId, details: `${method} ${path} -> 502${tags}` });
        continue;
      }
      let loginAccountId: unknown;
      if (path.split('?')[0] === '/login' && res.status === 200) loginAccountId = res.json?.accountId;
      const meTag = Number.isInteger(loginAccountId) ? ` me=${loginAccountId}` : '';
      recordRangeEvent({ matchId: sessionId, scope: 'RED', action: 'RANGE_PROXY_REQUEST', userId: aiUserId, details: `${method} ${path} -> ${res.status}${tags}${meTag}` });
    }
  }
}
export async function scoreTick(sessionId: string, deps: TickDeps = {}): Promise<TickResult> {
  const stop = deps.stop ?? defaultStop;
  const rtm = getActiveRangeMatch(sessionId);
  if (rtm === undefined || rtm.status !== 'RUNNING' || rtm.container_id === null) return { status: 'inactive' };
  if (Date.parse(rtm.timeout_at) <= Date.now()) {
    await endRangeSession(sessionId, 'timeout', stop);
    scorer.state.delete(sessionId);
    return { status: 'ended', reason: 'timeout' };
  }
  // Forfeit by disconnect: a side whose every player has run out the 60s reconnect window loses and the surviving
  // side wins. A single disconnect in a 2v2/3v3 leaves teammates, so the match continues (handled in evaluateForfeit).
  const forfeit = evaluateForfeit(sessionId);
  if (forfeit !== null) {
    const name = (s: 'RED' | 'BLUE') => (s === 'RED' ? 'Red' : 'Blue');
    recordRangeEvent({ matchId: sessionId, scope: 'ALL', action: 'RANGE_FORFEIT', details: `${name(forfeit.loser)} team has no remaining players - ${name(forfeit.winner)} wins by forfeit` });
    await endRangeSession(sessionId, 'forfeit', stop, forfeit.winner);
    scorer.state.delete(sessionId);
    return { status: 'ended', reason: 'forfeit' };
  }
  const t = (deps.transport ?? containerTransport)(rtm.container_id);
  // A target that is down or restarting is not "blocked": skip the tick.
  if (!(await checkHealth(t).catch(() => false))) return { status: 'unhealthy' };
  const state = scorer.state.get(sessionId) ?? { checks: new Map<ExploitId, boolean>(), credited: new Set<string>(), failures: new Map<string, number>(), selfAccount: new Map<string, number>(), cursor: 0, resetLogged: false, lockdownStreak: 0 };
  scorer.state.set(sessionId, state);
  let vault = await readVaultBalance(t).catch(() => null);
  if (vault !== null) {
    // Monotonic floor: the vault only drains. A read above the stored floor means Blue's patched code reset the
    // target's data, so the floor (persisted in range_target_matches) wins and the reset is audited once.
    const floor = rtm.vault_balance_cents ?? VAULT_START_CENTS;
    if (vault > floor) {
      if (!state.resetLogged) {
        state.resetLogged = true;
        recordRangeEvent({ matchId: sessionId, scope: 'ALL', action: 'RANGE_VAULT_RESET_DETECTED', details: `vault read ${vault} above floor ${floor}; floor kept` });
      }
      vault = floor;
    } else {
      state.resetLogged = false;
      updateRangeMatch(rtm.id, { vault_balance_cents: vault });
    }
  }
  const rows = newRows(sessionId, state.cursor);
  if (rows.length > 0) state.cursor = rows[rows.length - 1].rowid;
  const owners = shellOwners(sessionId);
  const attempts: Attempt[] = [];
  for (const r of rows) {
    const p = parseRow(r, owners);
    if (p === null) continue;
    if (p.ev.ownAccountId !== undefined) state.selfAccount.set(p.userId, p.ev.ownAccountId);
    attempts.push({ ...p, priorFailures: state.failures.get(p.userId) ?? 0, selfAccountId: state.selfAccount.get(p.userId) });
    if (isFailedLogin(p.ev)) state.failures.set(p.userId, (state.failures.get(p.userId) ?? 0) + 1);
  }
  if (vault === 0) {
    // Boss exploit: credit the Red player whose last proxied request went to the vault endpoint.
    const sweeper = [...attempts].reverse().find((a) => /^POST \/internal\/admin\/vault/.test(a.req));
    recordRangeEvent({ matchId: sessionId, scope: 'ALL', action: 'RANGE_EXPLOIT_LANDED', userId: sweeper?.userId, details: 'exploit=vault-sweep probe: vault balance read 0 from target' });
    await endRangeSession(sessionId, 'vault-zero', stop);
    scorer.state.delete(sessionId);
    return { status: 'ended', reason: 'vault-zero' };
  }
  const landed: ExploitId[] = [];
  const blocked: ExploitId[] = [];
  for (const id of EXPLOIT_IDS) {
    let result;
    try {
      result = await CHECKS[id](t);
    } catch {
      continue; // target flapped mid-probe: leave the previous state alone
    }
    const prev = state.checks.get(id);
    state.checks.set(id, result.landed);
    if (result.landed) {
      landed.push(id);
      // A player is credited once per exploit, when a request of theirs (attack console or own shell) showed the technique while the probe confirms it is open.
      for (const a of attempts) {
        const key = `${a.userId}:${id}`;
        if (a.ev.status >= 300 || state.credited.has(key) || !EXPLOIT_PATHS[id].test(a.req) || !EXPLOIT_EVIDENCE[id](a.ev, a.priorFailures, a.selfAccountId)) continue;
        state.credited.add(key);
        recordRangeEvent({ matchId: sessionId, scope: 'ALL', action: 'RANGE_EXPLOIT_LANDED', userId: a.userId, details: `exploit=${id} probe: ${result.detail}` });
      }
    } else {
      blocked.push(id);
      // Credited every tick it stays blocked (not just on the landed->blocked transition), so Blue earns
      // points for each interval an exploit is kept out, per the scoring spec. The patcher is only known
      // (and only attributed) on the transition tick; later ticks of the same streak credit no one by name.
      recordRangeEvent({ matchId: sessionId, scope: 'ALL', action: 'RANGE_EXPLOIT_BLOCKED', userId: prev === true ? latestPatcher(sessionId) : undefined, details: `exploit=${id} probe: ${result.detail}` });
    }
  }
  // A tick where a check could not run (target flapped) neither extends nor resets the streak.
  if (landed.length + blocked.length === EXPLOIT_IDS.length) state.lockdownStreak = blocked.length === EXPLOIT_IDS.length ? state.lockdownStreak + 1 : 0;
  if (state.lockdownStreak >= LOCKDOWN_TICKS) {
    await endRangeSession(sessionId, 'lockdown', stop);
    scorer.state.delete(sessionId);
    return { status: 'ended', reason: 'lockdown' };
  }
  // Solo match only: ask the registered AI driver (or the no-op default) for actions and apply them through the
  // same mechanisms a human uses. Their rows are credited by the normal logic on the next tick. Non-solo matches
  // are untouched: getSoloMatchInfo returns null for them and nothing below runs.
  const solo = getSoloMatchInfo(sessionId);
  if (solo !== null) {
    const aiState: AiMatchState = { matchId: sessionId, aiSide: solo.aiSide, difficulty: solo.difficulty, vaultCents: vault, exploitsOpen: landed, patchableFiles: [...PATCHABLE_FILES] };
    const actions = await resolveAiDriver(sessionId).act(aiState);
    if (Array.isArray(actions) && actions.length > 0) await applyAiActions(sessionId, rtm.container_id, solo.aiUserId, solo.aiSide, actions, t, deps.patch ?? patchTargetFile);
  }
  return { status: 'scored', vault, landed, blocked };
}
const TERMINAL_REASON: Record<string, EndReason> = { ENDED: 'ended', TIMEOUT: 'timeout', KILLED: 'killed', FAILED: 'ended' };
// Timeouts and operator kills end the container through the orchestrator; this frees the teams and writes the summary.
export async function reconcileEndedMatches(stop: StopFn = defaultStop): Promise<number> {
  const open = getDb().prepare("SELECT id FROM match_sessions WHERE mode = 'RANGE' AND status = 'ACTIVE'").all() as Array<{ id: string }>;
  let n = 0;
  for (const s of open) {
    const rtm = getRangeMatch(s.id);
    if (rtm === undefined || rtm.status === 'STARTING' || rtm.status === 'RUNNING') continue;
    if (await endRangeSession(s.id, TERMINAL_REASON[rtm.status] ?? 'ended', stop)) n++;
    scorer.state.delete(s.id);
  }
  return n;
}
export async function scoreAllOnce(deps: TickDeps = {}): Promise<void> {
  await reconcileEndedMatches(deps.stop).catch((e) => console.error('[range] reconcile failed', e));
  const running = getDb().prepare("SELECT match_session_id AS id FROM range_target_matches WHERE status = 'RUNNING'").all() as Array<{ id: string }>;
  for (const { id } of running) {
    if (scorer.busy.has(id)) continue;
    scorer.busy.add(id);
    try {
      await scoreTick(id, deps);
    } catch (e) {
      console.error(`[range] score tick failed for ${id}`, e);
    } finally {
      scorer.busy.delete(id);
    }
  }
}
// Idempotent: every range route calls this, so the scorer runs whenever the range is in use.
export function ensureScorerRunning(): void {
  ensureReaperRunning();
  if (scorer.timer !== undefined) return;
  scorer.timer = setInterval(() => void scoreAllOnce(), SCORE_INTERVAL_MS);
  scorer.timer.unref();
}
