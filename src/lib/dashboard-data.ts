import { getDb } from '@/lib/db';
import { getRankForXp, type RankTier, type SkillCategoryMeta } from '@/lib/design-tokens';
import { VAULT_START_CENTS } from '@/lib/range-runtime/reports';
import type { TeamSide, UserRole, ExperienceLevel } from '@/types';

export interface PlayerPreferences {
  avatarId: string;
  avatarData: string | null;
  notifyMatch: boolean;
  notifyAlerts: boolean;
}

export interface PlayerTeamSummary {
  id: string;
  name: string;
  side: TeamSide;
  status: string;
  memberCount: number;
  maxSize: number;
  activeMatchId: string | null;
  activeMatchMode: string | null;
}

export interface AchievementItem {
  id: string;
  title: string;
  category: string;
  description: string;
  unlocked: boolean;
  count: number;
  accent: 'teal' | 'coral' | 'danger';
}

export type SkillMatrixValues = Record<SkillCategoryMeta['key'], number>;

export interface DashboardSummary {
  user: {
    id: string;
    username: string;
    role: UserRole | null;
    experienceLevel: ExperienceLevel | null;
    createdAt: string;
  };
  preferences: PlayerPreferences;
  rank: RankTier;
  stats: {
    totalXp: number;
    matchesPlayed: number;
    wins: number;
    winRate: number | null;
    currentStreak: number;
    exploitsLanded: number;
    patchesApplied: number;
  };
  skills: SkillMatrixValues;
  achievements: AchievementItem[];
  team: PlayerTeamSummary | null;
}

export interface MatchHistoryEntry {
  matchId: string;
  mode: string;
  // Display-only matchmaking metadata (RANDOM / FRIENDLY / SOLO, and 1/2/3 per side). Not used in any XP or
  // win/loss calculation; purely surfaced in the history UI.
  queueMode: string;
  teamSize: number;
  startedAt: string;
  status: string;
  sidePlayed: TeamSide | null;
  redTeamName: string | null;
  blueTeamName: string | null;
  winner: string | null;
  result: 'WIN' | 'LOSS' | 'DRAW' | 'ACTIVE' | 'ENDED';
  reason: string | null;
  vaultStartCents: number;
  vaultFinalCents: number | null;
  hasReport: boolean;
}

async function ensurePreferencesTable() {
  const db = getDb();
  await db.prepare(`
    CREATE TABLE IF NOT EXISTS player_preferences (
      user_id TEXT PRIMARY KEY,
      avatar_id TEXT NOT NULL DEFAULT 'sentinel-teal',
      avatar_data TEXT,
      notify_match INTEGER NOT NULL DEFAULT 1,
      notify_alerts INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
  `).run();
}

export async function getPlayerPreferences(userId: string): Promise<PlayerPreferences> {
  try {
    await ensurePreferencesTable();
    const db = getDb();
    const row = (await db
      .prepare('SELECT avatar_id, avatar_data, notify_match, notify_alerts FROM player_preferences WHERE user_id = ?')
      .get(userId)) as
      | { avatar_id: string; avatar_data: string | null; notify_match: number; notify_alerts: number }
      | undefined;
    if (!row) {
      return {
        avatarId: 'sentinel-teal',
        avatarData: null,
        notifyMatch: true,
        notifyAlerts: true,
      };
    }
    return {
      avatarId: row.avatar_id || 'sentinel-teal',
      avatarData: row.avatar_data ?? null,
      notifyMatch: Boolean(row.notify_match),
      notifyAlerts: Boolean(row.notify_alerts),
    };
  } catch {
    return {
      avatarId: 'sentinel-teal',
      avatarData: null,
      notifyMatch: true,
      notifyAlerts: true,
    };
  }
}

export async function upsertPlayerPreferences(
  userId: string,
  patch: Partial<PlayerPreferences>,
): Promise<PlayerPreferences> {
  await ensurePreferencesTable();
  const current = await getPlayerPreferences(userId);
  const next: PlayerPreferences = {
    avatarId: patch.avatarId ?? current.avatarId,
    avatarData: patch.avatarData !== undefined ? patch.avatarData : current.avatarData,
    notifyMatch: patch.notifyMatch ?? current.notifyMatch,
    notifyAlerts: patch.notifyAlerts ?? current.notifyAlerts,
  };
  const db = getDb();
  await db.prepare(
    `INSERT INTO player_preferences (user_id, avatar_id, avatar_data, notify_match, notify_alerts, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       avatar_id = excluded.avatar_id,
       avatar_data = excluded.avatar_data,
       notify_match = excluded.notify_match,
       notify_alerts = excluded.notify_alerts,
       updated_at = excluded.updated_at`,
  ).run(
    userId,
    next.avatarId,
    next.avatarData,
    next.notifyMatch ? 1 : 0,
    next.notifyAlerts ? 1 : 0,
    new Date().toISOString(),
  );
  return next;
}

function parseEndedWinner(details: string | null): { winner: string | null; reason: string | null; vaultCents: number | null } {
  if (!details) return { winner: null, reason: null, vaultCents: null };
  const get = (k: string) => new RegExp(`${k}=(\\S+)`).exec(details)?.[1] ?? null;
  const vault = get('vault_cents');
  return {
    winner: get('winner'),
    reason: get('reason'),
    vaultCents: vault !== null && /^\d+$/.test(vault) ? Number(vault) : null,
  };
}

export async function getPlayerMatchHistory(userId: string): Promise<MatchHistoryEntry[]> {
  const db = getDb();

  // Matches where user participated via team membership (at time of match or current) or direct user_id
  const rows = (await db
    .prepare(
      `SELECT DISTINCT
        ms.id AS match_id,
        ms.mode AS mode,
        ms.queue_mode AS queue_mode,
        ms.team_size AS team_size,
        ms.side AS direct_side,
        ms.status AS status,
        ms.created_at AS created_at,
        ms.red_team_id AS red_team_id,
        ms.blue_team_id AS blue_team_id,
        rt.name AS red_team_name,
        bt.name AS blue_team_name,
        rtm.vault_balance_cents AS rtm_vault_cents
      FROM match_sessions ms
      LEFT JOIN teams rt ON rt.id = ms.red_team_id
      LEFT JOIN teams bt ON bt.id = ms.blue_team_id
      LEFT JOIN range_target_matches rtm ON rtm.match_session_id = ms.id
      LEFT JOIN team_members tm_red ON tm_red.team_id = ms.red_team_id AND tm_red.user_id = ?
      LEFT JOIN team_members tm_blue ON tm_blue.team_id = ms.blue_team_id AND tm_blue.user_id = ?
      WHERE ms.user_id = ? OR tm_red.user_id IS NOT NULL OR tm_blue.user_id IS NOT NULL
      ORDER BY ms.created_at DESC
      LIMIT 50`,
    )
    .all(userId, userId, userId)) as Array<{
    match_id: string;
    mode: string;
    queue_mode: string | null;
    team_size: number | null;
    direct_side: string | null;
    status: string;
    created_at: string;
    red_team_id: string | null;
    blue_team_id: string | null;
    red_team_name: string | null;
    blue_team_name: string | null;
    rtm_vault_cents: number | null;
  }>;

  if (rows.length === 0) return [];

  // Map which team the user is on
  const memberTeams = new Set(
    (
      (await db
        .prepare('SELECT team_id FROM team_members WHERE user_id = ?')
        .all(userId)) as Array<{ team_id: string }>
    ).map((r) => r.team_id),
  );

  // Pull RANGE_MATCH_ENDED summaries
  const endLogs = (await db
    .prepare(
      "SELECT details FROM audit_logs WHERE action = 'RANGE_MATCH_ENDED' AND details LIKE '[range:%'",
    )
    .all()) as Array<{ details: string }>;

  const endByMatch = new Map<string, { winner: string | null; reason: string | null; vaultCents: number | null }>();
  for (const row of endLogs) {
    const id = /^\[range:([^:\]]+):/.exec(row.details)?.[1];
    if (id) endByMatch.set(id, parseEndedWinner(row.details));
  }

  return rows.map((r) => {
    let sidePlayed: TeamSide | null = null;
    if (r.red_team_id && memberTeams.has(r.red_team_id)) sidePlayed = 'RED';
    else if (r.blue_team_id && memberTeams.has(r.blue_team_id)) sidePlayed = 'BLUE';
    else if (r.direct_side === 'RED' || r.direct_side === 'BLUE') sidePlayed = r.direct_side;

    const endMeta = endByMatch.get(r.match_id);
    const winner = endMeta?.winner ?? null;
    let result: MatchHistoryEntry['result'] = 'ENDED';
    if (r.status === 'ACTIVE') {
      result = 'ACTIVE';
    } else if (winner && winner !== 'none' && sidePlayed) {
      result = winner === sidePlayed ? 'WIN' : 'LOSS';
    } else if (winner === 'none') {
      result = 'DRAW';
    }

    const vaultFinalCents = endMeta?.vaultCents ?? r.rtm_vault_cents ?? null;

    return {
      matchId: r.match_id,
      mode: r.mode,
      queueMode: r.queue_mode ?? 'RANDOM',
      teamSize: r.team_size ?? 3,
      startedAt: r.created_at,
      status: r.status,
      sidePlayed,
      redTeamName: r.red_team_name,
      blueTeamName: r.blue_team_name,
      winner,
      result,
      reason: endMeta?.reason ?? null,
      vaultStartCents: VAULT_START_CENTS,
      vaultFinalCents,
      hasReport: r.mode === 'RANGE' && r.status !== 'ACTIVE',
    };
  });
}

export async function getDashboardSummary(user: {
  id: string;
  username: string;
  role: UserRole | null;
  experience_level: ExperienceLevel | null;
  created_at: string;
}): Promise<DashboardSummary> {
  const db = getDb();
  const preferences = await getPlayerPreferences(user.id);

  // Team summary
  const teamRow = (await db
    .prepare(
      `SELECT t.id, t.name, t.side, t.status,
        (SELECT COUNT(*) FROM team_members tm2 WHERE tm2.team_id = t.id) AS member_count
       FROM team_members tm
       JOIN teams t ON t.id = tm.team_id
       WHERE tm.user_id = ?
       LIMIT 1`,
    )
    .get(user.id)) as
    | { id: string; name: string; side: TeamSide; status: string; member_count: number }
    | undefined;

  let team: PlayerTeamSummary | null = null;
  if (teamRow) {
    const activeMatch = (await db
      .prepare(
        "SELECT id, mode FROM match_sessions WHERE status = 'ACTIVE' AND (red_team_id = ? OR blue_team_id = ?) ORDER BY created_at DESC LIMIT 1",
      )
      .get(teamRow.id, teamRow.id)) as { id: string; mode: string } | undefined;

    team = {
      id: teamRow.id,
      name: teamRow.name,
      side: teamRow.side,
      status: teamRow.status,
      memberCount: Number(teamRow.member_count),
      maxSize: 3,
      activeMatchId: activeMatch?.id ?? null,
      activeMatchMode: activeMatch?.mode ?? null,
    };
  }

  // Match history & win stats
  const history = await getPlayerMatchHistory(user.id);
  const finishedMatches = history.filter((m) => m.status !== 'ACTIVE');
  const matchesPlayed = finishedMatches.length;
  const wins = finishedMatches.filter((m) => m.result === 'WIN').length;
  const winRate = matchesPlayed > 0 ? Math.round((wins / matchesPlayed) * 100) : null;

  let currentStreak = 0;
  for (const m of finishedMatches) {
    if (m.result === 'WIN') currentStreak += 1;
    else break;
  }

  // Real audit_logs actions for this user
  const auditRows = (await db
    .prepare(
      `SELECT action, details FROM audit_logs
       WHERE user_id = ? AND action IN ('RANGE_EXPLOIT_LANDED', 'RANGE_PATCH_APPLIED', 'RANGE_EXPLOIT_BLOCKED')`,
    )
    .all(user.id)) as Array<{ action: string; details: string | null }>;

  let sqliCount = 0;
  let idorCount = 0;
  let openAdminCount = 0;
  let logicCount = 0;
  let vaultSweepCount = 0;
  let exploitsLanded = 0;
  let patchesApplied = 0;
  let exploitsBlocked = 0;

  for (const row of auditRows) {
    if (row.action === 'RANGE_EXPLOIT_LANDED') {
      exploitsLanded += 1;
      const d = row.details ?? '';
      if (d.includes('exploit=sqli-login')) sqliCount += 1;
      else if (d.includes('exploit=idor-account')) idorCount += 1;
      else if (d.includes('exploit=open-admin')) openAdminCount += 1;
      else if (d.includes('exploit=negative-transfer')) logicCount += 1;
      else if (d.includes('exploit=vault-sweep')) vaultSweepCount += 1;
    } else if (row.action === 'RANGE_PATCH_APPLIED') {
      patchesApplied += 1;
    } else if (row.action === 'RANGE_EXPLOIT_BLOCKED') {
      exploitsBlocked += 1;
    }
  }

  // Level progress & range_scores for this username
  const levelRows = (await db
    .prepare('SELECT level_id, completed_at FROM level_progress WHERE username = ?')
    .all(user.username)) as Array<{ level_id: number; completed_at: string | null }>;
  const completedLevels = new Set(levelRows.filter((l) => l.completed_at !== null).map((l) => l.level_id));

  const scoreAgg = (await db
    .prepare('SELECT COALESCE(SUM(score), 0) AS total FROM range_scores WHERE username = ?')
    .get(user.username)) as { total: number } | undefined;
  const rangeScoreXp = Number(scoreAgg?.total ?? 0);

  const totalXp = rangeScoreXp + exploitsLanded * 50 + patchesApplied * 40 + wins * 100;
  const rank = getRankForXp(totalXp);

  const skills: SkillMatrixValues = {
    recon: Math.min(100, matchesPlayed * 20),
    sqli: Math.min(100, sqliCount * 25 + (completedLevels.has(1) ? 25 : 0)),
    idor: Math.min(100, (idorCount + openAdminCount) * 25 + (completedLevels.has(2) ? 25 : 0)),
    logic: Math.min(100, logicCount * 25 + (completedLevels.has(3) ? 25 : 0)),
    auth: Math.min(100, patchesApplied * 20 + exploitsBlocked * 10),
    chaining: Math.min(100, vaultSweepCount * 30 + (completedLevels.has(4) ? 40 : 0)),
  };

  const achievements: AchievementItem[] = [
    {
      id: 'first-breach',
      title: 'First Breach',
      category: 'SQL Injection',
      description: 'Bypass login authentication via SQL injection in a live range match.',
      unlocked: sqliCount > 0 || completedLevels.has(1),
      count: sqliCount,
      accent: 'danger',
    },
    {
      id: 'lateral-access',
      title: 'Lateral Access',
      category: 'IDOR',
      description: 'Read an unauthorized synthetic account via /account/{id}.',
      unlocked: idorCount > 0 || completedLevels.has(2),
      count: idorCount,
      accent: 'coral',
    },
    {
      id: 'ledger-anomaly',
      title: 'Ledger Anomaly',
      category: 'Business Logic',
      description: 'Exploit transfer validation logic to mint or move synthetic funds.',
      unlocked: logicCount > 0 || completedLevels.has(3),
      count: logicCount,
      accent: 'coral',
    },
    {
      id: 'admin-escalation',
      title: 'Admin Escalation',
      category: 'Access Control',
      description: 'Discover and access the unauthenticated internal admin surface.',
      unlocked: openAdminCount > 0,
      count: openAdminCount,
      accent: 'danger',
    },
    {
      id: 'vault-drainer',
      title: 'Vault Drainer',
      category: 'Boss Chained Exploit',
      description: 'Chain vulnerabilities to sweep the Central Vault.',
      unlocked: vaultSweepCount > 0 || completedLevels.has(4),
      count: vaultSweepCount,
      accent: 'danger',
    },
    {
      id: 'zero-day-patcher',
      title: 'Zero-Day Patcher',
      category: 'Blue Defense',
      description: 'Deploy a verified live patch that blocks an active exploit vector.',
      unlocked: patchesApplied > 0,
      count: patchesApplied,
      accent: 'teal',
    },
  ];

  return {
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
      experienceLevel: user.experience_level,
      createdAt: user.created_at,
    },
    preferences,
    rank,
    stats: {
      totalXp,
      matchesPlayed,
      wins,
      winRate,
      currentStreak,
      exploitsLanded,
      patchesApplied,
    },
    skills,
    achievements,
    team,
  };
}
