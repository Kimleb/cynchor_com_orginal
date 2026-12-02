// Database-only range lobby logic: queue/pairing, per-match access checks, tagged events and match end.
// No Docker imports, so tests can exercise it without a container.
import crypto from 'crypto';
import { RULES_VERSION, TEAM_SIZE } from '@/lib/demo-team';
import { openLocalDatabase as getDb, endLocalMatch as endMatch, endStaleLocalMatches as endStaleMatches, recordLocalAuditLog as recordAuditLog, getRangeMatch, type RangeMatchRow } from '@/lib/db';
import { selectCaptain } from './captain';
import { generateRoomCode } from './roomcode';
import type { AiDifficulty } from './aiOpponent';
export type Side = 'RED' | 'BLUE';
export type EventScope = Side | 'ALL';
export const DEFAULT_MIN_TEAM_SIZE = 2;
export function minTeamSize(): number {
  const n = Number.parseInt(process.env.RANGE_MIN_TEAM_SIZE ?? '', 10);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_MIN_TEAM_SIZE;
}
// Every range audit row starts with this tag so the feed can select by match and by who may see it.
export const rangeTag = (matchId: string, scope: EventScope) => `[range:${matchId}:${scope}]`;
export function recordRangeEvent(e: { matchId: string; scope: EventScope; action: string; userId?: string; details: string }) {
  recordAuditLog({ userId: e.userId, action: e.action, details: `${rangeTag(e.matchId, e.scope)} ${e.details}` });
}
type TeamRow = { id: string; name: string; side: Side };
export type QueueResult =
  | { kind: 'forbidden' }
  | { kind: 'not_found' }
  | { kind: 'too_small'; min: number }
  | { kind: 'busy' }
  | { kind: 'queued'; team: TeamRow; size: number }
  | { kind: 'matched'; sessionId: string; redTeamId: string; blueTeamId: string; created: boolean };
// Same atomic BEGIN IMMEDIATE pairing as /api/matchmaking, but the session is tagged mode RANGE and the minimum
// size comes from RANGE_MIN_TEAM_SIZE (default 2).
export function joinRangeQueue(userId: string, teamId: string, min = minTeamSize()): QueueResult {
  const db = getDb();
  endStaleMatches();
  if (db.prepare('SELECT 1 AS ok FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId) === undefined) return { kind: 'forbidden' };
  const team = db.prepare('SELECT id, name, side FROM teams WHERE id = ?').get(teamId) as TeamRow | undefined;
  if (team === undefined) return { kind: 'not_found' };
  const size = (db.prepare('SELECT COUNT(*) AS c FROM team_members WHERE team_id = ?').get(teamId) as { c: number }).c;
  if (size < min) return { kind: 'too_small', min };
  const existing = db.prepare("SELECT id, mode, red_team_id, blue_team_id FROM match_sessions WHERE (red_team_id = ? OR blue_team_id = ?) AND status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1")
    .get(teamId, teamId) as { id: string; mode: string; red_team_id: string; blue_team_id: string } | undefined;
  if (existing !== undefined) {
    if (existing.mode !== 'RANGE') return { kind: 'busy' };
    return { kind: 'matched', sessionId: existing.id, redTeamId: existing.red_team_id, blueTeamId: existing.blue_team_id, created: false };
  }
  const opposing: Side = team.side === 'RED' ? 'BLUE' : 'RED';
  const now = new Date().toISOString();
  let paired: { sessionId: string; redTeamId: string; blueTeamId: string } | null = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    const opp = db.prepare(`
      SELECT q.team_id AS team_id FROM matchmaking_queue q JOIN teams t ON t.id = q.team_id
      WHERE q.side = ? AND q.status = 'WAITING' AND q.team_id <> ?
        AND (SELECT COUNT(*) FROM team_members tm WHERE tm.team_id = t.id) BETWEEN ? AND ?
        AND NOT EXISTS (
          SELECT 1 FROM team_members tm LEFT JOIN disclaimers d ON d.id = ? || tm.id AND d.version = ?
          WHERE tm.team_id = t.id AND d.id IS NULL
        )
      ORDER BY q.joined_at ASC LIMIT 1
    `).get(opposing, teamId, min, TEAM_SIZE, RULES_VERSION, RULES_VERSION) as { team_id: string } | undefined;
    if (opp !== undefined) {
      const sessionId = `match_${crypto.randomUUID()}`;
      const redTeamId = team.side === 'RED' ? team.id : opp.team_id;
      const blueTeamId = team.side === 'BLUE' ? team.id : opp.team_id;
      db.prepare("INSERT INTO match_sessions (id, red_team_id, blue_team_id, mode, status, created_at) VALUES (?, ?, ?, 'RANGE', 'ACTIVE', ?)").run(sessionId, redTeamId, blueTeamId, now);
      db.prepare("UPDATE matchmaking_queue SET status = 'MATCHED' WHERE team_id IN (?, ?)").run(team.id, opp.team_id);
      db.prepare("UPDATE teams SET status = 'MATCHED' WHERE id IN (?, ?)").run(team.id, opp.team_id);
      paired = { sessionId, redTeamId, blueTeamId };
    } else if (db.prepare("SELECT 1 AS ok FROM matchmaking_queue WHERE team_id = ? AND status = 'WAITING'").get(teamId) === undefined) {
      db.prepare('DELETE FROM matchmaking_queue WHERE team_id = ?').run(teamId);
      db.prepare("INSERT INTO matchmaking_queue (id, team_id, side, status, joined_at) VALUES (?, ?, ?, 'WAITING', ?)").run(`q_${crypto.randomUUID()}`, teamId, team.side, now);
      db.prepare("UPDATE teams SET status = 'QUEUED' WHERE id = ?").run(teamId);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  if (paired === null) return { kind: 'queued', team, size };
  recordRangeEvent({ matchId: paired.sessionId, scope: 'ALL', action: 'RANGE_MATCH_PAIRED', userId, details: `${paired.redTeamId} (RED) vs ${paired.blueTeamId} (BLUE)` });
  return { kind: 'matched', ...paired, created: true };
}
export type MatchAccess = {
  sessionId: string;
  side: Side;
  matchActive: boolean;
  range: RangeMatchRow | undefined;
  queueMode: string;
  teamSize: number;
  timerMinutes: number | null;
  isCaptain: boolean;
};
// Side comes from the database (team membership for the legacy team queue, matchroom membership for
// RANDOM/FRIENDLY rooms), never from the request. Null means not a member, no such range match, or a
// matchroom member who has not picked a side yet (no resolvable side to gate a live route on).
export function getMatchAccess(userId: string, sessionId: string): MatchAccess | null {
  const row = getDb().prepare(`
    SELECT ms.id AS id, ms.status AS status, ms.queue_mode AS queue_mode, ms.team_size AS team_size, ms.timer_minutes AS timer_minutes,
           CASE WHEN rtm.user_id IS NOT NULL THEN 'RED' WHEN btm.user_id IS NOT NULL THEN 'BLUE' ELSE mm.side END AS side,
           COALESCE(mm.is_captain, 0) AS is_captain
    FROM match_sessions ms
    LEFT JOIN team_members rtm ON rtm.team_id = ms.red_team_id AND rtm.user_id = ?
    LEFT JOIN team_members btm ON btm.team_id = ms.blue_team_id AND btm.user_id = ?
    LEFT JOIN matchroom_members mm ON mm.session_id = ms.id AND mm.user_id = ?
    WHERE ms.id = ? AND ms.mode = 'RANGE' AND (rtm.user_id IS NOT NULL OR btm.user_id IS NOT NULL OR mm.user_id IS NOT NULL)
  `).get(userId, userId, userId, sessionId) as
    | { id: string; status: string; queue_mode: string | null; team_size: number | null; timer_minutes: number | null; side: Side | null; is_captain: number }
    | undefined;
  if (row === undefined) return null;
  if (row.side !== 'RED' && row.side !== 'BLUE') return null;
  return {
    sessionId: row.id,
    side: row.side,
    matchActive: row.status === 'ACTIVE',
    range: getRangeMatch(row.id),
    queueMode: row.queue_mode ?? 'RANDOM',
    teamSize: row.team_size ?? TEAM_SIZE,
    timerMinutes: row.timer_minutes,
    isCaptain: Number(row.is_captain) === 1,
  };
}
export type AckResult = { kind: 'ok'; alertId: number } | { kind: 'not_found' } | { kind: 'already' };
// Records RANGE_ALERT_ACKNOWLEDGED for a RANGE_ALERT_RAISED row of this match. An alert of another match counts as not found.
export function acknowledgeAlert(sessionId: string, userId: string, alertId: number): AckResult {
  const db = getDb();
  const tag = rangeTag(sessionId, 'BLUE');
  const alert = db.prepare("SELECT details FROM audit_logs WHERE rowid = ? AND action = 'RANGE_ALERT_RAISED'").get(alertId) as { details: string } | undefined;
  if (alert === undefined || !alert.details.startsWith(tag)) return { kind: 'not_found' };
  const marker = `alert #${alertId}:`;
  if (db.prepare("SELECT 1 AS ok FROM audit_logs WHERE action = 'RANGE_ALERT_ACKNOWLEDGED' AND instr(details, ?) = 1").get(`${tag} ${marker}`) !== undefined) return { kind: 'already' };
  recordRangeEvent({ matchId: sessionId, scope: 'BLUE', action: 'RANGE_ALERT_ACKNOWLEDGED', userId, details: `${marker} ${alert.details.slice(tag.length + 1, 200)}` });
  return { kind: 'ok', alertId };
}
export function rangeMatchExists(sessionId: string): boolean {
  return getDb().prepare("SELECT 1 AS ok FROM match_sessions WHERE id = ? AND mode = 'RANGE'").get(sessionId) !== undefined;
}
export type FeedEvent = { rowid: number; action: string; userName: string | null; details: string; at: string };
// Red sees RED+ALL rows, Blue sees BLUE+ALL rows, the spectator sees ALL rows only.
export function getRangeEvents(sessionId: string, view: Side | 'SPECTATOR', afterRowid: number, limit = 100): FeedEvent[] {
  const own = view === 'SPECTATOR' ? rangeTag(sessionId, 'ALL') : rangeTag(sessionId, view);
  const rows = getDb().prepare(`
    SELECT a.rowid AS rowid, a.action AS action, a.details AS details, a.created_at AS at, u.username AS userName
    FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.rowid > ? AND (instr(a.details, ?) = 1 OR instr(a.details, ?) = 1)
    ORDER BY a.rowid ASC LIMIT ?
  `).all(afterRowid, own, rangeTag(sessionId, 'ALL'), limit) as unknown as FeedEvent[];
  return rows.map((r) => ({ ...r, userName: view === 'SPECTATOR' ? null : r.userName }));
}
export function latestAuditRowid(): number {
  return Number((getDb().prepare('SELECT COALESCE(MAX(rowid), 0) AS m FROM audit_logs').get() as { m: number }).m);
}
function countByUser(sessionId: string, action: string): Array<{ user_id: string; n: number }> {
  return getDb().prepare(`
    SELECT user_id, COUNT(*) AS n FROM audit_logs
    WHERE action = ? AND instr(details, ?) > 0 AND user_id <> 'ANONYMOUS'
    GROUP BY user_id ORDER BY n DESC, user_id ASC
  `).all(action, `[range:${sessionId}:`) as Array<{ user_id: string; n: number }>;
}
// MVP per team: the Red member with most RANGE_EXPLOIT_LANDED rows, the Blue member with most RANGE_PATCH_APPLIED rows.
export function computeMvps(sessionId: string): { red: { userId: string; count: number } | null; blue: { userId: string; count: number } | null } {
  const db = getDb();
  const teams = db.prepare('SELECT red_team_id, blue_team_id FROM match_sessions WHERE id = ?').get(sessionId) as { red_team_id: string; blue_team_id: string } | undefined;
  if (teams === undefined) return { red: null, blue: null };
  const isMember = (teamId: string, userId: string) => db.prepare('SELECT 1 AS ok FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId) !== undefined;
  const pick = (action: string, teamId: string) => {
    const hit = countByUser(sessionId, action).find((r) => isMember(teamId, r.user_id));
    return hit ? { userId: hit.user_id, count: hit.n } : null;
  };
  return { red: pick('RANGE_EXPLOIT_LANDED', teams.red_team_id), blue: pick('RANGE_PATCH_APPLIED', teams.blue_team_id) };
}
// The members of a live match, per side, with usernames. Covers both roster models: legacy team-vs-team matches
// (red_team_id/blue_team_id -> team_members) and RANDOM/FRIENDLY matchroom matches (matchroom_members with a side).
// Insertion order is stable so an anonymized opposing-side snapshot can refer to members by position.
export function getMatchRoster(sessionId: string): { RED: Array<{ userId: string; name: string }>; BLUE: Array<{ userId: string; name: string }> } {
  const db = getDb();
  const ms = db.prepare('SELECT red_team_id, blue_team_id FROM match_sessions WHERE id = ?').get(sessionId) as { red_team_id: string | null; blue_team_id: string | null } | undefined;
  const red = new Map<string, string>();
  const blue = new Map<string, string>();
  const teamRows = (teamId: string) => db.prepare('SELECT tm.user_id AS userId, u.username AS name FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE tm.team_id = ? ORDER BY tm.joined_at, tm.id').all(teamId) as Array<{ userId: string; name: string }>;
  if (ms !== undefined) {
    if (ms.red_team_id) for (const r of teamRows(ms.red_team_id)) red.set(r.userId, r.name);
    if (ms.blue_team_id) for (const r of teamRows(ms.blue_team_id)) blue.set(r.userId, r.name);
  }
  const roomRows = db.prepare("SELECT mm.user_id AS userId, mm.side AS side, u.username AS name FROM matchroom_members mm JOIN users u ON u.id = mm.user_id WHERE mm.session_id = ? AND mm.side IN ('RED','BLUE') ORDER BY mm.joined_at, mm.id").all(sessionId) as Array<{ userId: string; side: Side; name: string }>;
  for (const r of roomRows) (r.side === 'RED' ? red : blue).set(r.userId, r.name);
  const toList = (m: Map<string, string>) => [...m].map(([userId, name]) => ({ userId, name }));
  return { RED: toList(red), BLUE: toList(blue) };
}

export type EndReason = 'vault-zero' | 'timeout' | 'killed' | 'ended' | 'lockdown' | 'forfeit';
const RANGE_STOP_REASON = { 'vault-zero': 'ENDED', timeout: 'TIMEOUT', killed: 'KILLED', ended: 'ENDED', lockdown: 'ENDED', forfeit: 'ENDED' } as const;
export type StopFn = (sessionId: string, opts: { reason: 'ENDED' | 'TIMEOUT' | 'KILLED'; details?: string }) => Promise<boolean>;
// Ends the container (idempotent), frees both teams exactly as endMatch() does, and writes one summary row.
// Safe to call from the scorer, a timeout or a kill: only the caller that flips match_sessions to ENDED writes the summary.
// `winnerOverride` is honoured only for a 'forfeit' end (where the winner is the surviving side, not derivable from the
// reason); every other reason derives the winner exactly as before so reports.ts/dashboard-data.ts parse unchanged.
export async function endRangeSession(sessionId: string, reason: EndReason, stop: StopFn, winnerOverride?: 'RED' | 'BLUE' | 'none'): Promise<boolean> {
  await stop(sessionId, { reason: RANGE_STOP_REASON[reason], details: reason });
  const vault = getRangeMatch(sessionId)?.vault_balance_cents ?? null;
  const mvps = computeMvps(sessionId);
  if (endMatch(sessionId) === false) return false;
  const winner = reason === 'forfeit' ? (winnerOverride ?? 'none') : reason === 'vault-zero' ? 'RED' : reason === 'killed' ? 'none' : 'BLUE';
  const fmt = (m: { userId: string; count: number } | null) => (m ? `${m.userId}(${m.count})` : 'none');
  recordRangeEvent({
    matchId: sessionId, scope: 'ALL', action: 'RANGE_MATCH_ENDED',
    details: `reason=${reason} winner=${winner} vault_cents=${vault ?? 'unknown'} mvp_red=${fmt(mvps.red)} mvp_blue=${fmt(mvps.blue)}`,
  });
  return true;
}

// ---------------------------------------------------------------------------
// Matchmaking overhaul: RANDOM pools and FRIENDLY rooms.
//
// RANDOM and FRIENDLY matches track membership in `matchroom_members` (keyed by session_id+user_id),
// not the legacy team tables, so a match can be any size (1v1/2v2/3v3) and each member picks their own
// side. A room lives as a match_sessions row with mode='RANGE' and status='OPEN' until it is started,
// at which point status flips to 'ACTIVE' exactly like the legacy team queue leaves it for startMatch.
// The container/scorer wiring (startMatch, getMatchAccess side derivation, endRangeSession) is shared.
// ---------------------------------------------------------------------------
export type TeamSize = 1 | 2 | 3;
export const TEAM_SIZES: readonly TeamSize[] = [1, 2, 3];
export const FRIENDLY_TIMER_CHOICES: readonly number[] = [15, 25, 35, 50];
export const RANDOM_TIMER_MINUTES = 30;

export function isTeamSize(n: unknown): n is TeamSize {
  return n === 1 || n === 2 || n === 3;
}

type MatchroomSession = {
  id: string;
  status: string;
  queue_mode: string | null;
  team_size: number | null;
  timer_minutes: number | null;
  owner_user_id: string | null;
  room_code: string | null;
};

function getMatchroomSession(sessionId: string): MatchroomSession | undefined {
  return getDb().prepare('SELECT id, status, queue_mode, team_size, timer_minutes, owner_user_id, room_code FROM match_sessions WHERE id = ?')
    .get(sessionId) as MatchroomSession | undefined;
}

function sideCounts(sessionId: string): { red: number; blue: number; total: number } {
  const rows = getDb().prepare('SELECT side, COUNT(*) AS n FROM matchroom_members WHERE session_id = ? GROUP BY side')
    .all(sessionId) as Array<{ side: Side | null; n: number }>;
  let red = 0, blue = 0, total = 0;
  for (const r of rows) {
    total += Number(r.n);
    if (r.side === 'RED') red = Number(r.n);
    else if (r.side === 'BLUE') blue = Number(r.n);
  }
  return { red, blue, total };
}

function addMatchroomMember(sessionId: string, userId: string, side: Side | null) {
  getDb().prepare('INSERT INTO matchroom_members (id, session_id, user_id, side, is_captain, joined_at) VALUES (?, ?, ?, ?, 0, ?)')
    .run(`mrm_${crypto.randomUUID()}`, sessionId, userId, side, new Date().toISOString());
}

// Assigns exactly one weighted-random captain per side for a size>=2 match; clears any prior flag.
// 1v1 (and solo) have no captain. The rng is injectable so a test can make the outcome deterministic.
function assignCaptains(sessionId: string, teamSize: number, rng: () => number = Math.random) {
  const db = getDb();
  db.prepare('UPDATE matchroom_members SET is_captain = 0 WHERE session_id = ?').run(sessionId);
  if (teamSize < 2) return;
  for (const side of ['RED', 'BLUE'] as const) {
    const members = (db.prepare('SELECT user_id FROM matchroom_members WHERE session_id = ? AND side = ? ORDER BY joined_at, id')
      .all(sessionId, side) as Array<{ user_id: string }>).map((r) => r.user_id);
    if (members.length === 0) continue;
    const captain = selectCaptain(members, rng);
    db.prepare('UPDATE matchroom_members SET is_captain = 1 WHERE session_id = ? AND user_id = ?').run(sessionId, captain);
  }
}

export type RandomQueueResult =
  | { kind: 'invalid' }
  | { kind: 'busy' }
  | { kind: 'queued'; sessionId: string }
  | { kind: 'matched'; sessionId: string };

// Pools the caller into an OPEN RANDOM room of the SAME team_size with a free slot on their chosen side,
// or opens a new one. When the room fills (team_size players per side) it flips to ACTIVE and, for size>=2,
// a weighted captain is assigned per side. Same atomic BEGIN IMMEDIATE discipline as joinRangeQueue so two
// callers can never claim the same final slot.
export function joinRandomQueue(userId: string, side: Side, teamSize: number): RandomQueueResult {
  if ((side !== 'RED' && side !== 'BLUE') || !isTeamSize(teamSize)) return { kind: 'invalid' };
  const db = getDb();
  // Already sitting in an open room? Return it rather than double-queueing the same player.
  const open = db.prepare(`
    SELECT mm.session_id AS id FROM matchroom_members mm JOIN match_sessions ms ON ms.id = mm.session_id
    WHERE mm.user_id = ? AND ms.status = 'OPEN' AND ms.queue_mode = 'RANDOM' LIMIT 1
  `).get(userId) as { id: string } | undefined;
  if (open !== undefined) return { kind: 'busy' };

  const now = new Date().toISOString();
  let outcome: RandomQueueResult = { kind: 'invalid' };
  let filled: string | null = null;
  db.exec('BEGIN IMMEDIATE');
  try {
    // An OPEN RANDOM room of this size with a free slot on this side that the caller is not already in.
    const room = db.prepare(`
      SELECT ms.id AS id FROM match_sessions ms
      WHERE ms.status = 'OPEN' AND ms.queue_mode = 'RANDOM' AND ms.team_size = ?
        AND (SELECT COUNT(*) FROM matchroom_members mm WHERE mm.session_id = ms.id AND mm.side = ?) < ?
        AND NOT EXISTS (SELECT 1 FROM matchroom_members mm WHERE mm.session_id = ms.id AND mm.user_id = ?)
      ORDER BY ms.created_at ASC, ms.id ASC LIMIT 1
    `).get(teamSize, side, teamSize, userId) as { id: string } | undefined;

    let sessionId: string;
    if (room !== undefined) {
      sessionId = room.id;
      addMatchroomMember(sessionId, userId, side);
    } else {
      sessionId = `match_${crypto.randomUUID()}`;
      db.prepare("INSERT INTO match_sessions (id, mode, status, queue_mode, team_size, timer_minutes, created_at) VALUES (?, 'RANGE', 'OPEN', 'RANDOM', ?, ?, ?)")
        .run(sessionId, teamSize, RANDOM_TIMER_MINUTES, now);
      addMatchroomMember(sessionId, userId, side);
    }
    const counts = sideCounts(sessionId);
    if (counts.red === teamSize && counts.blue === teamSize) {
      db.prepare("UPDATE match_sessions SET status = 'ACTIVE' WHERE id = ?").run(sessionId);
      filled = sessionId;
      outcome = { kind: 'matched', sessionId };
    } else {
      outcome = { kind: 'queued', sessionId };
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  if (filled !== null) {
    const ts = Number(getMatchroomSession(filled)?.team_size ?? teamSize);
    assignCaptains(filled, ts);
    recordRangeEvent({ matchId: filled, scope: 'ALL', action: 'RANGE_MATCH_PAIRED', userId, details: `random ${ts}v${ts}` });
  }
  return outcome;
}

export type FriendlyCreateResult = { kind: 'invalid' } | { kind: 'created'; sessionId: string; roomCode: string };

// Opens a FRIENDLY room owned by the caller. The owner joins as a member with no side yet; everyone picks
// a side before the owner starts it. timerMinutes must be one of the allowed choices.
export function createFriendlyRoom(userId: string, teamSize: number, timerMinutes: number): FriendlyCreateResult {
  if (!isTeamSize(teamSize) || !FRIENDLY_TIMER_CHOICES.includes(timerMinutes)) return { kind: 'invalid' };
  const db = getDb();
  const sessionId = `match_${crypto.randomUUID()}`;
  const roomCode = generateRoomCode();
  const now = new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("INSERT INTO match_sessions (id, mode, status, queue_mode, team_size, timer_minutes, room_code, owner_user_id, created_at) VALUES (?, 'RANGE', 'OPEN', 'FRIENDLY', ?, ?, ?, ?, ?)")
      .run(sessionId, teamSize, timerMinutes, roomCode, userId, now);
    addMatchroomMember(sessionId, userId, null);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return { kind: 'created', sessionId, roomCode };
}

export type FriendlyJoinResult =
  | { kind: 'not_found' }
  | { kind: 'full' }
  | { kind: 'joined'; sessionId: string };

// Joins an OPEN FRIENDLY room by its code. Idempotent for a member already in the room. Rejects once the
// room holds its full roster (2 * team_size players).
export function joinFriendlyRoom(userId: string, roomCode: string): FriendlyJoinResult {
  const db = getDb();
  const code = typeof roomCode === 'string' ? roomCode.trim().toUpperCase() : '';
  if (code === '') return { kind: 'not_found' };
  let result: FriendlyJoinResult = { kind: 'not_found' };
  db.exec('BEGIN IMMEDIATE');
  try {
    const room = db.prepare("SELECT id, team_size FROM match_sessions WHERE room_code = ? AND queue_mode = 'FRIENDLY' AND status = 'OPEN' LIMIT 1")
      .get(code) as { id: string; team_size: number } | undefined;
    if (room === undefined) {
      result = { kind: 'not_found' };
    } else if (db.prepare('SELECT 1 AS ok FROM matchroom_members WHERE session_id = ? AND user_id = ?').get(room.id, userId) !== undefined) {
      result = { kind: 'joined', sessionId: room.id };
    } else if (sideCounts(room.id).total >= Number(room.team_size) * 2) {
      result = { kind: 'full' };
    } else {
      addMatchroomMember(room.id, userId, null);
      result = { kind: 'joined', sessionId: room.id };
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return result;
}

export type PickSideResult =
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  | { kind: 'invalid' }
  | { kind: 'imbalance'; side: Side; max: number }
  | { kind: 'ok'; side: Side };

// Sets the caller's side in an OPEN room. Rejects (never silently reassigns) if the chosen side already
// holds team_size members, surfacing an imbalance the UI shows. A member re-picking their current side is a no-op ok.
export function pickSide(userId: string, sessionId: string, side: Side): PickSideResult {
  if (side !== 'RED' && side !== 'BLUE') return { kind: 'invalid' };
  const db = getDb();
  let result: PickSideResult = { kind: 'not_found' };
  db.exec('BEGIN IMMEDIATE');
  try {
    const session = getMatchroomSession(sessionId);
    if (session === undefined || session.status !== 'OPEN') {
      result = { kind: 'not_found' };
    } else {
      const member = db.prepare('SELECT side FROM matchroom_members WHERE session_id = ? AND user_id = ?').get(sessionId, userId) as { side: Side | null } | undefined;
      if (member === undefined) {
        result = { kind: 'forbidden' };
      } else if (member.side === side) {
        result = { kind: 'ok', side };
      } else {
        const teamSize = Number(session.team_size ?? TEAM_SIZE);
        const onSide = Number((db.prepare('SELECT COUNT(*) AS n FROM matchroom_members WHERE session_id = ? AND side = ? AND user_id <> ?').get(sessionId, side, userId) as { n: number }).n);
        if (onSide >= teamSize) {
          result = { kind: 'imbalance', side, max: teamSize };
        } else {
          db.prepare('UPDATE matchroom_members SET side = ? WHERE session_id = ? AND user_id = ?').run(side, sessionId, userId);
          result = { kind: 'ok', side };
        }
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return result;
}

export type FinalizeResult =
  | { kind: 'not_found' }
  | { kind: 'forbidden' }
  | { kind: 'not_ready'; reason: 'not_full' | 'unbalanced' }
  | { kind: 'started'; sessionId: string; teamSize: number; timerMinutes: number };

// Owner-only start of a FRIENDLY room. Requires the room full and balanced (team_size per side). Assigns one
// weighted captain per side for size>=2 and flips the session to ACTIVE so the caller's route can startMatch.
export function finalizeAndStart(ownerUserId: string, sessionId: string, rng: () => number = Math.random): FinalizeResult {
  const db = getDb();
  let result: FinalizeResult = { kind: 'not_found' };
  db.exec('BEGIN IMMEDIATE');
  try {
    const session = getMatchroomSession(sessionId);
    if (session === undefined || session.status !== 'OPEN') {
      result = { kind: 'not_found' };
    } else if (session.owner_user_id !== ownerUserId) {
      result = { kind: 'forbidden' };
    } else {
      const teamSize = Number(session.team_size ?? TEAM_SIZE);
      const counts = sideCounts(sessionId);
      if (counts.total !== teamSize * 2) {
        result = { kind: 'not_ready', reason: 'not_full' };
      } else if (counts.red !== teamSize || counts.blue !== teamSize) {
        result = { kind: 'not_ready', reason: 'unbalanced' };
      } else {
        assignCaptains(sessionId, teamSize, rng);
        db.prepare("UPDATE match_sessions SET status = 'ACTIVE' WHERE id = ?").run(sessionId);
        result = { kind: 'started', sessionId, teamSize, timerMinutes: Number(session.timer_minutes ?? RANDOM_TIMER_MINUTES) };
      }
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  if (result.kind === 'started') {
    recordRangeEvent({ matchId: sessionId, scope: 'ALL', action: 'RANGE_MATCH_PAIRED', userId: ownerUserId, details: `friendly ${result.teamSize}v${result.teamSize}` });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Solo matches against a scripted external AI (see aiOpponent.ts for the seam).
//
// A solo match is a standard 1v1 RANGE match: the human's singleton team sits on their chosen side and a synthetic,
// PII-free AI user on its own singleton team sits on the opposite (ai_side). Because the roster is modelled with the
// ordinary teams/team_members rows, getMatchAccess, computeMvps, getMatchRoster and dashboard history all treat the
// AI side exactly like a real opponent with no special-casing. The AI never has a login or heartbeat, so (unlike a
// human) it is never subject to the disconnect/reconnect forfeit path. The container is started by the route via
// startMatch, exactly like a paired 1v1.
// ---------------------------------------------------------------------------
export const SOLO_TIMER_MINUTES = 30;
export type { AiDifficulty } from './aiOpponent';

export type SoloMatchResult =
  | { kind: 'invalid' }
  | { kind: 'created'; sessionId: string; aiUserId: string; aiSide: Side };

export function createSoloMatch(userId: string, side: Side, difficulty: AiDifficulty): SoloMatchResult {
  if (side !== 'RED' && side !== 'BLUE') return { kind: 'invalid' };
  if (difficulty !== 'EASY' && difficulty !== 'MEDIUM' && difficulty !== 'HARD') return { kind: 'invalid' };
  const db = getDb();
  const aiSide: Side = side === 'RED' ? 'BLUE' : 'RED';
  const sessionId = `match_${crypto.randomUUID()}`;
  const short = sessionId.slice(6, 18);
  const now = new Date().toISOString();
  const aiUserId = `ai_${short}`;
  const aiUsername = `AI-OPPONENT-${short}`; // PII-free; unique per match so the users.username UNIQUE holds
  const humanTeamId = `solo_${side.toLowerCase()}_${short}`;
  const aiTeamId = `solo_${aiSide.toLowerCase()}_${short}`;
  db.exec('BEGIN IMMEDIATE');
  try {
    // The human's singleton team on their chosen side.
    db.prepare("INSERT INTO teams (id, name, side, leader_id, is_complete, status, created_at) VALUES (?, ?, ?, ?, 1, 'MATCHED', ?)").run(humanTeamId, humanTeamId, side, userId, now);
    db.prepare('INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)').run(`tm_${humanTeamId}`, humanTeamId, userId, now);
    // The synthetic AI user + its singleton team on ai_side. Plain users/teams/team_members inserts only
    // (account-schema.ts is untouched): just enough for the roster/MVP/history joins to resolve the AI side.
    db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'ai', ?)").run(aiUserId, aiUsername, now);
    db.prepare("INSERT INTO teams (id, name, side, leader_id, is_complete, status, created_at) VALUES (?, ?, ?, ?, 1, 'MATCHED', ?)").run(aiTeamId, aiTeamId, aiSide, aiUserId, now);
    db.prepare('INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)').run(`tm_${aiTeamId}`, aiTeamId, aiUserId, now);
    const redTeamId = side === 'RED' ? humanTeamId : aiTeamId;
    const blueTeamId = side === 'BLUE' ? humanTeamId : aiTeamId;
    db.prepare("INSERT INTO match_sessions (id, red_team_id, blue_team_id, mode, status, queue_mode, team_size, timer_minutes, ai_side, ai_difficulty, created_at) VALUES (?, ?, ?, 'RANGE', 'ACTIVE', 'SOLO', 1, ?, ?, ?, ?)")
      .run(sessionId, redTeamId, blueTeamId, SOLO_TIMER_MINUTES, aiSide, difficulty, now);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  recordRangeEvent({ matchId: sessionId, scope: 'ALL', action: 'RANGE_MATCH_PAIRED', userId, details: `solo ${side} vs AI (${difficulty})` });
  return { kind: 'created', sessionId, aiUserId, aiSide };
}

// ---------------------------------------------------------------------------
// Read model for the matchroom UI. A room is viewable only by a member (someone in matchroom_members), and the
// full roster is returned because a RANDOM/FRIENDLY room is a pre-match coordination screen where players pick
// sides together. The live-match Red<->Blue isolation (presence/chat/activity/feed) is enforced elsewhere and is
// unaffected by this lobby view.
// ---------------------------------------------------------------------------
export type RoomMember = { userId: string; name: string; side: Side | null; isCaptain: boolean; isOwner: boolean; isSelf: boolean };
export type RoomView = {
  sessionId: string;
  status: string;
  queueMode: string;
  teamSize: number;
  timerMinutes: number | null;
  roomCode: string | null;
  ownerUserId: string | null;
  isOwner: boolean;
  selfSide: Side | null;
  selfIsCaptain: boolean;
  members: RoomMember[];
  counts: { red: number; blue: number };
};

export function getRoomView(userId: string, sessionId: string): RoomView | null {
  const db = getDb();
  const session = getMatchroomSession(sessionId);
  if (session === undefined) return null;
  const self = db.prepare('SELECT side, is_captain FROM matchroom_members WHERE session_id = ? AND user_id = ?').get(sessionId, userId) as { side: Side | null; is_captain: number } | undefined;
  if (self === undefined) return null; // only a member may view a room
  const rows = db.prepare("SELECT mm.user_id AS userId, mm.side AS side, mm.is_captain AS isCaptain, u.username AS name FROM matchroom_members mm JOIN users u ON u.id = mm.user_id WHERE mm.session_id = ? ORDER BY mm.joined_at, mm.id").all(sessionId) as Array<{ userId: string; side: Side | null; isCaptain: number; name: string }>;
  const members: RoomMember[] = rows.map((r) => ({
    userId: r.userId,
    name: r.name,
    side: r.side === 'RED' || r.side === 'BLUE' ? r.side : null,
    isCaptain: Number(r.isCaptain) === 1,
    isOwner: session.owner_user_id === r.userId,
    isSelf: r.userId === userId,
  }));
  const counts = sideCounts(sessionId);
  return {
    sessionId,
    status: session.status,
    queueMode: session.queue_mode ?? 'RANDOM',
    teamSize: Number(session.team_size ?? TEAM_SIZE),
    timerMinutes: session.timer_minutes,
    roomCode: session.room_code,
    ownerUserId: session.owner_user_id,
    isOwner: session.owner_user_id === userId,
    selfSide: self.side === 'RED' || self.side === 'BLUE' ? self.side : null,
    selfIsCaptain: Number(self.is_captain) === 1,
    members,
    counts: { red: counts.red, blue: counts.blue },
  };
}

export type SoloMatchInfo = { aiSide: Side; difficulty: AiDifficulty; aiUserId: string };

// Returns the AI side, difficulty and synthetic AI user for a SOLO match (null for any other match), so the scorer
// can build the AiMatchState and attribute the AI's applied actions to that user. The AI user is the single member
// of the ai_side team.
export function getSoloMatchInfo(sessionId: string): SoloMatchInfo | null {
  const db = getDb();
  const ms = db.prepare("SELECT queue_mode AS queue_mode, ai_side AS ai_side, ai_difficulty AS ai_difficulty, red_team_id AS red_team_id, blue_team_id AS blue_team_id FROM match_sessions WHERE id = ? AND mode = 'RANGE'")
    .get(sessionId) as { queue_mode: string | null; ai_side: string | null; ai_difficulty: string | null; red_team_id: string | null; blue_team_id: string | null } | undefined;
  if (ms === undefined || ms.queue_mode !== 'SOLO') return null;
  const aiSide = ms.ai_side;
  if (aiSide !== 'RED' && aiSide !== 'BLUE') return null;
  const aiTeamId = aiSide === 'RED' ? ms.red_team_id : ms.blue_team_id;
  if (aiTeamId === null) return null;
  const member = db.prepare('SELECT user_id AS user_id FROM team_members WHERE team_id = ? ORDER BY joined_at, id LIMIT 1').get(aiTeamId) as { user_id: string } | undefined;
  if (member === undefined) return null;
  const difficulty: AiDifficulty = ms.ai_difficulty === 'MEDIUM' || ms.ai_difficulty === 'HARD' ? ms.ai_difficulty : 'EASY';
  return { aiSide, difficulty, aiUserId: member.user_id };
}
