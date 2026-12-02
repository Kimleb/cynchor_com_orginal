// Weighted-random captain selection. DB-only (synchronous local SQLite), no Docker import.
// A player's weight reuses the EXACT dashboard-data XP formula
//   totalXp = rangeScoreXp + exploitsLanded*50 + patchesApplied*40 + wins*100
// (replicated synchronously here so lobby.ts can call it without the async ApplicationDatabase layer;
// dashboard-data's own numbers are untouched), plus a flat BASE so a brand-new player always has a
// nonzero chance, plus a rank-tier bonus so standing matters:
//   weight = BASE(100) + totalXp + rankTierBonus,  rankTierBonus = (rank index in RANK_TIERS) * 200.
import { openLocalDatabase as getDb } from '@/lib/db';
import { getRankForXp, RANK_TIERS } from '@/lib/design-tokens';

export const BASE_WEIGHT = 100;
export const RANK_TIER_BONUS = 200;

// Mirrors getPlayerMatchHistory's win accounting: a finished match the user played counts as a win when
// the RANGE_MATCH_ENDED summary's winner equals the side the user was on. Side comes from team membership
// (or the direct ms.side), never the request — exactly as dashboard-data derives it.
function countWins(userId: string): number {
  const db = getDb();
  const rows = db.prepare(`
    SELECT ms.id AS id, ms.side AS direct_side,
           CASE WHEN tr.user_id IS NOT NULL THEN 1 ELSE 0 END AS on_red,
           CASE WHEN tb.user_id IS NOT NULL THEN 1 ELSE 0 END AS on_blue
    FROM match_sessions ms
    LEFT JOIN team_members tr ON tr.team_id = ms.red_team_id AND tr.user_id = ?
    LEFT JOIN team_members tb ON tb.team_id = ms.blue_team_id AND tb.user_id = ?
    WHERE (ms.user_id = ? OR tr.user_id IS NOT NULL OR tb.user_id IS NOT NULL) AND ms.status <> 'ACTIVE'
  `).all(userId, userId, userId) as Array<{ id: string; direct_side: string | null; on_red: number; on_blue: number }>;
  if (rows.length === 0) return 0;

  const summaries = db.prepare("SELECT details FROM audit_logs WHERE action = 'RANGE_MATCH_ENDED' AND details LIKE '[range:%'")
    .all() as Array<{ details: string }>;
  const winnerByMatch = new Map<string, string | null>();
  for (const s of summaries) {
    const id = /^\[range:([^:\]]+):/.exec(s.details)?.[1];
    if (id) winnerByMatch.set(id, /winner=(\S+)/.exec(s.details)?.[1] ?? null);
  }

  let wins = 0;
  for (const r of rows) {
    const side = r.on_red ? 'RED' : r.on_blue ? 'BLUE' : (r.direct_side === 'RED' || r.direct_side === 'BLUE' ? r.direct_side : null);
    if (side === null) continue;
    const winner = winnerByMatch.get(r.id) ?? null;
    if (winner && winner !== 'none' && winner === side) wins += 1;
  }
  return wins;
}

export function totalXp(userId: string): number {
  const db = getDb();
  const user = db.prepare('SELECT username FROM users WHERE id = ?').get(userId) as { username: string } | undefined;
  const username = user?.username ?? '';
  const exploitsLanded = Number((db.prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE user_id = ? AND action = 'RANGE_EXPLOIT_LANDED'").get(userId) as { c: number }).c);
  const patchesApplied = Number((db.prepare("SELECT COUNT(*) AS c FROM audit_logs WHERE user_id = ? AND action = 'RANGE_PATCH_APPLIED'").get(userId) as { c: number }).c);
  const rangeScoreXp = Number((db.prepare('SELECT COALESCE(SUM(score), 0) AS total FROM range_scores WHERE username = ?').get(username) as { total: number }).total);
  const wins = countWins(userId);
  return rangeScoreXp + exploitsLanded * 50 + patchesApplied * 40 + wins * 100;
}

export function playerWeight(userId: string): number {
  const xp = totalXp(userId);
  const tier = getRankForXp(xp);
  const tierIndex = RANK_TIERS.findIndex((t) => t.id === tier.id);
  return BASE_WEIGHT + xp + (tierIndex < 0 ? 0 : tierIndex) * RANK_TIER_BONUS;
}

// Weighted-random draw over the side's members. The RNG is injectable (default Math.random) so tests can
// assert both the distribution (higher weight wins more often) and that a low-weight player can still win.
export function selectCaptain(userIds: string[], rng: () => number = Math.random): string {
  if (userIds.length === 0) throw new Error('selectCaptain requires at least one user');
  const weights = userIds.map((id) => playerWeight(id));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  for (let i = 0; i < userIds.length; i++) {
    r -= weights[i];
    if (r < 0) return userIds[i];
  }
  return userIds[userIds.length - 1];
}
