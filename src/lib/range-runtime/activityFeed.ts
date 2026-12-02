// Condensed, human-readable activity feed derived from the existing scope-tagged audit events, plus the
// captain's per-teammate status summary. Both derive the caller's side from getMatchAccess and reuse the
// same RED/BLUE/ALL scope filter as getRangeEvents, so neither can ever surface the opposing side's events.
// Raw/noisy actions (access/container logs, proxy requests, shell session rows and raw shell commands) are
// excluded from the plain team feed; a raw shell stream is never exposed anywhere here.
import { openLocalDatabase as getDb } from '@/lib/db';
import { getMatchAccess, getRangeEvents, getMatchRoster, type Side } from './lobby';

export type ActivityLine = { id: number; action: string; at: string; text: string };
export type TeammateStatus = { userId: string; name: string; action: string | null; minutesAgo: number | null; currently: string | null };

// Actions kept OUT of the condensed team feed (too raw/noisy). RANGE_SHELL_COMMAND is captain-status-only.
const EXCLUDED = new Set(['RANGE_ACCESS_LOG', 'RANGE_CONTAINER_LOG', 'RANGE_PROXY_REQUEST', 'RANGE_SHELL_COMMAND']);
const isExcluded = (action: string) => EXCLUDED.has(action) || action.startsWith('RANGE_SHELL_SESSION_');

const stripTag = (details: string) => details.replace(/^\[range:[^:\]]+:(?:RED|BLUE|ALL)\]\s*/, '');
const scopeOf = (details: string): Side | 'ALL' => (/^\[range:[^:\]]+:(RED|BLUE|ALL)\]/.exec(details)?.[1] as Side | 'ALL') ?? 'ALL';
const field = (details: string, key: string) => new RegExp(`${key}=(\\S+)`).exec(details)?.[1] ?? null;

// Maps one audit event to a single human-readable line per the PLAN decision-3 table, or null to drop it.
// `name` is the actor's username only for an event on the viewer's OWN side; an ALL-scope event (which may
// involve the opposing side) is rendered without a name.
function lineFor(action: string, rawDetails: string, name: string | null): string | null {
  if (isExcluded(action)) return null;
  const d = stripTag(rawDetails);
  switch (action) {
    case 'RANGE_SHELL_STARTED':
      return name ? `${name} opened a shell` : 'A teammate opened a shell';
    case 'RANGE_EXPLOIT_LANDED': {
      const exploit = field(d, 'exploit') ?? 'unknown';
      return name ? `${name} landed exploit ${exploit}` : `Exploit landed: ${exploit}`;
    }
    case 'RANGE_EXPLOIT_BLOCKED':
      return `An exploit vector (${field(d, 'exploit') ?? 'unknown'}) was blocked`;
    case 'RANGE_PATCH_APPLIED': {
      const file = /patched (\S+)/.exec(d)?.[1] ?? 'a file';
      return name ? `${name} shipped a patch to ${file}` : `A patch was shipped to ${file}`;
    }
    case 'RANGE_ALERT_RAISED':
      return `Alert: ${d.slice(0, 80)}`;
    case 'RANGE_ALERT_ACKNOWLEDGED':
      return name ? `${name} acknowledged an alert` : 'An alert was acknowledged';
    case 'RANGE_VAULT_RESET_DETECTED':
      return 'Vault reset detected';
    case 'RANGE_MATCH_ENDED':
      return `Match ended (${field(d, 'reason') ?? 'unknown'})`;
    default:
      return null;
  }
}

// The condensed feed for the caller's side (RED+ALL for Red, BLUE+ALL for Blue). Visible to all teammates
// on that side; never contains the opposing side's events. Empty for a non-member.
export function activityFeed(userId: string, sessionId: string): ActivityLine[] {
  const access = getMatchAccess(userId, sessionId);
  if (access === null) return [];
  const lines: ActivityLine[] = [];
  for (const ev of getRangeEvents(sessionId, access.side, 0, 500)) {
    const name = scopeOf(ev.details) === access.side ? ev.userName : null;
    const text = lineFor(ev.action, ev.details, name);
    if (text !== null) lines.push({ id: ev.rowid, action: ev.action, at: ev.at, text });
  }
  return lines;
}

// Captain-only: a per-teammate status derived from each teammate's most recent logged action on this side.
// Returns null for a non-captain or a non-member. Shows "last action Nm ago" and, when the latest action is
// a shell command, "currently: <cmd first 60 chars>" — never a raw shell stream.
export function captainStatus(userId: string, sessionId: string): TeammateStatus[] | null {
  const access = getMatchAccess(userId, sessionId);
  if (access === null || !access.isCaptain) return null;
  const db = getDb();
  const tagLike = `[range:${sessionId}:`;
  const roster = getMatchRoster(sessionId)[access.side];
  const now = Date.now();
  return roster.map((member) => {
    const row = db.prepare(`
      SELECT action, details, created_at AS at FROM audit_logs
      WHERE user_id = ? AND instr(details, ?) = 1 AND (instr(details, ?) = 1 OR instr(details, ?) = 1)
      ORDER BY rowid DESC LIMIT 1
    `).get(member.userId, tagLike, `[range:${sessionId}:${access.side}]`, `[range:${sessionId}:ALL]`) as { action: string; details: string; at: string } | undefined;
    if (row === undefined) return { userId: member.userId, name: member.name, action: null, minutesAgo: null, currently: null };
    const minutesAgo = Math.max(0, Math.round((now - new Date(row.at).getTime()) / 60000));
    const currently = row.action === 'RANGE_SHELL_COMMAND' ? stripTag(row.details).slice(0, 60) : null;
    return { userId: member.userId, name: member.name, action: row.action, minutesAgo, currently };
  });
}
