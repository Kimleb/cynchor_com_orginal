// In-process live-match presence tracked by heartbeat polling. No Docker, no DB writes: clients POST a heartbeat
// every few seconds and this module keeps the last-seen time per (match, player) in a process-global Map (the same
// pattern as the scorer/orchestrator globals), so every route bundle and the scorer loop observe the same state.
//
// Two time bands govern a player:
//   GRACE_MS      — a player heard from within this window is "connected"; past it they are "disconnected".
//   RECONNECT_MS  — a disconnected player has this long to send a heartbeat and come back; past it they are
//                   permanently out of the match (the 60s reconnect window) and cannot be revived.
import { getMatchRoster, type Side } from './lobby';

export const GRACE_MS = 8_000;
export const RECONNECT_MS = 60_000;

export type PresenceEntry = { lastSeen: number; disconnectedAt: number | null };
type PresenceGlobal = Map<string, Map<string, PresenceEntry>>;
const g = globalThis as unknown as { __rangePresence?: PresenceGlobal };
const presence: PresenceGlobal = (g.__rangePresence ??= new Map());

function sessionMap(sessionId: string): Map<string, PresenceEntry> {
  let m = presence.get(sessionId);
  if (m === undefined) {
    m = new Map();
    presence.set(sessionId, m);
  }
  return m;
}

// When an entry has not been heard from within the grace window, the moment it crossed into "disconnected" is
// lastSeen + GRACE_MS. Returning that (rather than mutating here) keeps the classification a pure read.
function disconnectedSince(e: PresenceEntry, now: number): number | null {
  if (e.disconnectedAt !== null) return e.disconnectedAt;
  return now - e.lastSeen > GRACE_MS ? e.lastSeen + GRACE_MS : null;
}

type Status = { connected: boolean; permanentlyOut: boolean; reconnectRemainingMs: number | null };
// A missing entry means the player has never checked in: treated as not-yet-connected but neither frozen nor out,
// so an unstarted match is never force-ended and a shell opened before the first heartbeat is not dropped.
function classify(e: PresenceEntry | undefined, now: number): Status {
  if (e === undefined) return { connected: false, permanentlyOut: false, reconnectRemainingMs: null };
  if (now - e.lastSeen <= GRACE_MS) {
    if (e.disconnectedAt !== null) e.disconnectedAt = null; // back within grace: clear the disconnect marker
    return { connected: true, permanentlyOut: false, reconnectRemainingMs: null };
  }
  const since = e.lastSeen + GRACE_MS;
  e.disconnectedAt = e.disconnectedAt ?? since; // record the crossing once, so the reconnect countdown is stable
  const elapsed = now - e.disconnectedAt;
  return { connected: false, permanentlyOut: elapsed > RECONNECT_MS, reconnectRemainingMs: Math.max(0, RECONNECT_MS - elapsed) };
}

// Records a check-in for the caller. A heartbeat within the reconnect window brings a disconnected player back;
// a heartbeat that arrives after the window has already elapsed does NOT revive a permanently-out player.
export function heartbeat(sessionId: string, userId: string, now = Date.now()): void {
  const m = sessionMap(sessionId);
  const e = m.get(userId);
  if (e === undefined) {
    m.set(userId, { lastSeen: now, disconnectedAt: null });
    return;
  }
  const since = disconnectedSince(e, now);
  if (since !== null && now - since > RECONNECT_MS) return; // permanently out: no revive
  e.lastSeen = now;
  e.disconnectedAt = null;
}

// True while the player's input must be frozen: they are disconnected (past the grace window) OR permanently out.
// A player who has never checked in is not frozen.
export function isShellFrozen(sessionId: string, userId: string, now = Date.now()): boolean {
  const e = presence.get(sessionId)?.get(userId);
  if (e === undefined) return false;
  return !classify(e, now).connected;
}

// True only once the player has been disconnected longer than the reconnect window (they are out of the match).
export function isPermanentlyOut(sessionId: string, userId: string, now = Date.now()): boolean {
  const e = presence.get(sessionId)?.get(userId);
  if (e === undefined) return false;
  return classify(e, now).permanentlyOut;
}

export type OwnPresence = { userId: string; name: string; connected: boolean; reconnectRemainingMs: number | null };
export type OpposingPresence = { position: number; connected: boolean; reconnectRemainingMs: number | null };
export type PresenceSnapshot = { own: OwnPresence[]; opposing: OpposingPresence[] };

// The caller's own side is named (userId + username, dots, reconnect countdown); the opposing side is anonymized
// to positional slots with a connected flag and reconnect countdown only — no names, no identities, no actions.
export function presenceSnapshot(sessionId: string, viewerSide: Side, now = Date.now()): PresenceSnapshot {
  const roster = getMatchRoster(sessionId);
  const opposingSide: Side = viewerSide === 'RED' ? 'BLUE' : 'RED';
  const own = roster[viewerSide].map((m) => {
    const s = classify(presence.get(sessionId)?.get(m.userId), now);
    return { userId: m.userId, name: m.name, connected: s.connected, reconnectRemainingMs: s.reconnectRemainingMs };
  });
  const opposing = roster[opposingSide].map((m, i) => {
    const s = classify(presence.get(sessionId)?.get(m.userId), now);
    return { position: i + 1, connected: s.connected, reconnectRemainingMs: s.reconnectRemainingMs };
  });
  return { own, opposing };
}

// Forfeit evaluation for the scorer. A side is eliminated once it has at least one roster member and every one of
// them is permanently out (past the reconnect window). The surviving side wins. Returns null when there is no
// single surviving side (no side fully eliminated, or both eliminated). This one rule covers every size: in a 1v1
// the single player being out eliminates the side immediately; in 2v2/3v3 a lone disconnect leaves teammates, so
// the side is not eliminated and the match continues.
export function evaluateForfeit(sessionId: string, now = Date.now()): { winner: Side; loser: Side } | null {
  const roster = getMatchRoster(sessionId);
  const eliminated = (side: Side) => roster[side].length > 0 && roster[side].every((m) => isPermanentlyOut(sessionId, m.userId, now));
  const redOut = eliminated('RED');
  const blueOut = eliminated('BLUE');
  if (redOut && !blueOut) return { winner: 'BLUE', loser: 'RED' };
  if (blueOut && !redOut) return { winner: 'RED', loser: 'BLUE' };
  return null;
}
