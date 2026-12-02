import test from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase as getDb, recordLocalAuditLog } from '../src/lib/db';
import { getDashboardSummary, getPlayerMatchHistory, upsertPlayerPreferences } from '../src/lib/dashboard-data';
import { getRankForXp } from '../src/lib/design-tokens';

test('rank tiers map XP thresholds deterministically', async () => {
  assert.equal(getRankForXp(0).label, 'Recruit');
  assert.equal(getRankForXp(249).label, 'Recruit');
  assert.equal(getRankForXp(250).label, 'Operative');
  assert.equal(getRankForXp(1000).label, 'Specialist');
  assert.equal(getRankForXp(2500).label, 'Veteran');
});

test('new user with zero activity gets 0 XP, 0 skills, and empty match history', async () => {
  const db = getDb();
  const id = `u_dash_${Date.now()}`;
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO users (id, username, password_hash, role, experience_level, is_profile_completed, created_at) VALUES (?, ?, 'x', 'RED_TEAM', 'BEGINNER', 1, ?)",
  ).run(id, id, now);

  const summary = await getDashboardSummary({
    id,
    username: id,
    role: 'RED_TEAM',
    experience_level: 'BEGINNER',
    created_at: now,
  });

  assert.equal(summary.stats.totalXp, 0);
  assert.equal(summary.stats.matchesPlayed, 0);
  assert.equal(summary.stats.winRate, null);
  assert.equal(summary.rank.label, 'Recruit');
  assert.deepEqual(summary.skills, {
    recon: 0,
    sqli: 0,
    idor: 0,
    logic: 0,
    auth: 0,
    chaining: 0,
  });
  assert.equal(summary.achievements.every((a) => !a.unlocked), true);
  assert.deepEqual(await getPlayerMatchHistory(id), []);
});

test('a finished solo match appears in history with SOLO mode, size 1, and correct WIN', async () => {
  const db = getDb();
  const now = new Date().toISOString();
  const id = `u_solo_${Date.now()}`;
  const humanTeam = `t_solo_h_${Date.now()}`;
  const aiUser = `ai_solo_${Date.now()}`;
  const aiTeam = `t_solo_ai_${Date.now()}`;
  const sid = `match_solo_${Date.now()}`;
  db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)").run(id, id, now);
  db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'ai', ?)").run(aiUser, aiUser, now);
  // Human singleton team on RED, synthetic AI singleton team on BLUE (exactly as createSoloMatch models it).
  db.prepare("INSERT INTO teams (id, name, side, leader_id, is_complete, status, created_at) VALUES (?, ?, 'RED', ?, 1, 'MATCHED', ?)").run(humanTeam, humanTeam, id, now);
  db.prepare("INSERT INTO teams (id, name, side, leader_id, is_complete, status, created_at) VALUES (?, ?, 'BLUE', ?, 1, 'MATCHED', ?)").run(aiTeam, aiTeam, aiUser, now);
  db.prepare('INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)').run(`tm_${humanTeam}`, humanTeam, id, now);
  db.prepare('INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)').run(`tm_${aiTeam}`, aiTeam, aiUser, now);
  db.prepare("INSERT INTO match_sessions (id, red_team_id, blue_team_id, mode, status, queue_mode, team_size, timer_minutes, ai_side, ai_difficulty, created_at) VALUES (?, ?, ?, 'RANGE', 'ENDED', 'SOLO', 1, 30, 'BLUE', 'EASY', ?)").run(sid, humanTeam, aiTeam, now);
  // Red drained the vault, so winner=RED and the human (RED) wins.
  recordLocalAuditLog({ userId: id, action: 'RANGE_MATCH_ENDED', details: `[range:${sid}:ALL] reason=vault-zero winner=RED vault_cents=0 mvp_red=none mvp_blue=none` });

  const history = await getPlayerMatchHistory(id);
  const entry = history.find((m) => m.matchId === sid);
  assert.ok(entry, 'solo match should appear in the human player history');
  assert.equal(entry?.queueMode, 'SOLO');
  assert.equal(entry?.teamSize, 1);
  assert.equal(entry?.sidePlayed, 'RED');
  assert.equal(entry?.result, 'WIN');
});

test('a finished 2v2 match appears in history with the right mode, size, and LOSS', async () => {
  const db = getDb();
  const now = new Date().toISOString();
  const id = `u_2v2_${Date.now()}`;
  const mate = `u_2v2_mate_${Date.now()}`;
  const redTeam = `t_2v2_r_${Date.now()}`;
  const blueTeam = `t_2v2_b_${Date.now()}`;
  const sid = `match_2v2_${Date.now()}`;
  for (const u of [id, mate]) db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)").run(u, u, now);
  db.prepare("INSERT INTO teams (id, name, side, leader_id, is_complete, status, created_at) VALUES (?, ?, 'RED', ?, 1, 'MATCHED', ?)").run(redTeam, redTeam, id, now);
  db.prepare("INSERT INTO teams (id, name, side, leader_id, is_complete, status, created_at) VALUES (?, ?, 'BLUE', ?, 1, 'MATCHED', ?)").run(blueTeam, blueTeam, mate, now);
  db.prepare('INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)').run(`tm_${redTeam}_1`, redTeam, id, now);
  db.prepare('INSERT INTO team_members (id, team_id, user_id, joined_at) VALUES (?, ?, ?, ?)').run(`tm_${blueTeam}_1`, blueTeam, mate, now);
  db.prepare("INSERT INTO match_sessions (id, red_team_id, blue_team_id, mode, status, queue_mode, team_size, created_at) VALUES (?, ?, ?, 'RANGE', 'ENDED', 'FRIENDLY', 2, ?)").run(sid, redTeam, blueTeam, now);
  // Blue held the vault, so winner=BLUE; the RED player loses.
  recordLocalAuditLog({ userId: id, action: 'RANGE_MATCH_ENDED', details: `[range:${sid}:ALL] reason=timeout winner=BLUE vault_cents=12345 mvp_red=none mvp_blue=none` });

  const history = await getPlayerMatchHistory(id);
  const entry = history.find((m) => m.matchId === sid);
  assert.ok(entry, '2v2 match should appear in the player history');
  assert.equal(entry?.queueMode, 'FRIENDLY');
  assert.equal(entry?.teamSize, 2);
  assert.equal(entry?.sidePlayed, 'RED');
  assert.equal(entry?.result, 'LOSS');
  assert.equal(entry?.vaultFinalCents, 12345);
});

test('skill matrix and achievements reflect real audit_logs and preferences persist', async () => {
  const db = getDb();
  const id = `u_dash2_${Date.now()}`;
  const now = new Date().toISOString();
  db.prepare(
    "INSERT INTO users (id, username, password_hash, role, experience_level, is_profile_completed, created_at) VALUES (?, ?, 'x', 'RED_TEAM', 'INTERMEDIATE', 1, ?)",
  ).run(id, id, now);

  recordLocalAuditLog({
    userId: id,
    action: 'RANGE_EXPLOIT_LANDED',
    details: '[range:m1:RED] exploit=sqli-login',
  });
  recordLocalAuditLog({
    userId: id,
    action: 'RANGE_EXPLOIT_LANDED',
    details: '[range:m1:RED] exploit=vault-sweep',
  });

  await upsertPlayerPreferences(id, { avatarId: 'breacher-red', notifyAlerts: false });

  const summary = await getDashboardSummary({
    id,
    username: id,
    role: 'RED_TEAM',
    experience_level: 'INTERMEDIATE',
    created_at: now,
  });

  assert.equal(summary.stats.exploitsLanded, 2);
  assert.equal(summary.stats.totalXp, 100);
  assert.equal(summary.skills.sqli, 25);
  assert.equal(summary.skills.chaining, 30);
  assert.equal(summary.achievements.find((a) => a.id === 'first-breach')?.unlocked, true);
  assert.equal(summary.achievements.find((a) => a.id === 'vault-drainer')?.unlocked, true);
  assert.equal(summary.preferences.avatarId, 'breacher-red');
  assert.equal(summary.preferences.notifyAlerts, false);
});
