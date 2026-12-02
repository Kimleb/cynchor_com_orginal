// DB-level tests for weighted-random captain selection. No Docker.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openLocalDatabase as getDb, recordLocalAuditLog as recordAuditLog } from '../src/lib/db';
import { playerWeight, selectCaptain } from '../src/lib/range-runtime/captain';

const tag = `cap${Date.now()}`;
let seq = 0;

// Seeds a user and credits `exploits` landed exploits (each worth 50 XP in the dashboard formula).
function seedUser(exploits: number): string {
  const db = getDb();
  const uid = `u_${tag}_${++seq}`;
  const now = new Date().toISOString();
  db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, 'x', ?)").run(uid, uid, now);
  for (let i = 0; i < exploits; i++) {
    recordAuditLog({ userId: uid, action: 'RANGE_EXPLOIT_LANDED', details: `[range:m_${uid}:RED] exploit=sqli-login` });
  }
  return uid;
}

test('player weight rises with earned XP and a brand-new player keeps a nonzero base weight', () => {
  const rich = seedUser(20); // 20 * 50 = 1000 XP -> specialist tier
  const fresh = seedUser(0); // 0 XP -> recruit
  assert.ok(playerWeight(rich) > playerWeight(fresh), 'higher XP means higher weight');
  assert.ok(playerWeight(fresh) >= 100, 'base weight guarantees a nonzero chance');
});

test('the high-XP player wins the captain draw more than 60% of the time with Math.random', () => {
  const rich = seedUser(20);
  const fresh = seedUser(0);
  let richWins = 0;
  const draws = 1000;
  for (let i = 0; i < draws; i++) if (selectCaptain([rich, fresh]) === rich) richWins += 1;
  assert.ok(richWins / draws > 0.6, `expected >60% rich wins, got ${richWins}/${draws}`);
});

test('a crafted RNG can still make the low-XP player captain (weighted, not guaranteed)', () => {
  const rich = seedUser(20);
  const fresh = seedUser(0);
  // An RNG close to 1 lands in the final (low-weight) band, so the fresh player is selected.
  assert.equal(selectCaptain([rich, fresh], () => 0.999999), fresh);
  // An RNG of 0 always takes the first band (the rich player here).
  assert.equal(selectCaptain([rich, fresh], () => 0), rich);
});
