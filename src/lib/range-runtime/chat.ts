// Per-side team chat for a range match (2v2/3v3 only). Isolation mirrors the rangeTag RED/BLUE model:
// the caller's side is ALWAYS derived from getMatchAccess (never the request), and every read/write is
// filtered `WHERE match_session_id = ? AND side = ?`, so Red can never read or write Blue chat (or vice
// versa). An assignment is a normal chat row with is_assignment=1 that only a captain may post; it is
// pinned in the UI with no enforcement. Database only, so tests exercise it without a container.
import crypto from 'crypto';
import { openLocalDatabase as getDb } from '@/lib/db';
import { getMatchAccess } from './lobby';

export type ChatMessage = { id: string; userId: string; userName: string | null; message: string; isAssignment: boolean; at: string };
export type ChatResult = { status: number; data: { error?: string; side?: string; messages?: ChatMessage[] } };

const MIN_TEAM_SIZE_FOR_CHAT = 2;

function listFor(sessionId: string, side: string): ChatMessage[] {
  const rows = getDb().prepare(`
    SELECT c.id AS id, c.user_id AS userId, c.message AS message, c.is_assignment AS isAssignment, c.created_at AS at, u.username AS userName
    FROM range_chat_messages c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.match_session_id = ? AND c.side = ?
    ORDER BY c.created_at ASC, c.id ASC LIMIT 200
  `).all(sessionId, side) as Array<{ id: string; userId: string; message: string; isAssignment: number; at: string; userName: string | null }>;
  return rows.map((r) => ({ id: r.id, userId: r.userId, userName: r.userName, message: r.message, isAssignment: Number(r.isAssignment) === 1, at: r.at }));
}

// Posts a message (or, for a captain, a pinned assignment) to the caller's own side. The side comes from
// getMatchAccess; a non-member is refused and can never target another side.
export function postChat(userId: string, sessionId: string, message: unknown, opts?: { isAssignment?: boolean }): ChatResult {
  const access = getMatchAccess(userId, sessionId);
  if (access === null) return { status: 403, data: { error: 'You are not a member of this match.' } };
  if (access.teamSize < MIN_TEAM_SIZE_FOR_CHAT) return { status: 403, data: { error: 'Team chat is only available in 2v2 and 3v3 matches.' } };
  const text = typeof message === 'string' ? message.trim() : '';
  if (text === '' || text.length > 400) return { status: 400, data: { error: 'Enter 1–400 characters.' } };
  const isAssignment = opts?.isAssignment === true;
  if (isAssignment && !access.isCaptain) return { status: 403, data: { error: 'Only the captain can pin an assignment.' } };
  const db = getDb();
  const recent = db.prepare('SELECT id FROM range_chat_messages WHERE match_session_id = ? AND user_id = ? AND created_at > ? LIMIT 1')
    .get(sessionId, userId, new Date(Date.now() - 1500).toISOString());
  if (recent !== undefined) return { status: 429, data: { error: 'Wait a moment before sending again.' } };
  db.prepare('INSERT INTO range_chat_messages (id, match_session_id, side, user_id, message, is_assignment, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(crypto.randomUUID(), sessionId, access.side, userId, text, isAssignment ? 1 : 0, new Date().toISOString());
  return { status: 200, data: { side: access.side, messages: listFor(sessionId, access.side) } };
}

// Lists the caller's own side's messages only. A non-member is refused; a 1v1/solo match has no team chat.
export function listChat(userId: string, sessionId: string): ChatResult {
  const access = getMatchAccess(userId, sessionId);
  if (access === null) return { status: 403, data: { error: 'You are not a member of this match.' } };
  if (access.teamSize < MIN_TEAM_SIZE_FOR_CHAT) return { status: 403, data: { error: 'Team chat is only available in 2v2 and 3v3 matches.' } };
  return { status: 200, data: { side: access.side, messages: listFor(sessionId, access.side) } };
}

// Read-only side-scoped transcript for the After Action Report. The caller's side is supplied by the report
// route from getMatchAccess, so a caller only ever receives their own side's transcript.
export function chatTranscript(sessionId: string, side: 'RED' | 'BLUE'): ChatMessage[] {
  return listFor(sessionId, side);
}
