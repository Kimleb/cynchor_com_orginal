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
