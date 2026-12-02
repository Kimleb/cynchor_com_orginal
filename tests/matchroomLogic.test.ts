import test from 'node:test';
import assert from 'node:assert/strict';
import { remainingMs, formatCountdown, balanceState, reconnectSeconds } from '../src/components/range/matchroomLogic';

test('remainingMs is null until a full timer is known', () => {
  assert.equal(remainingMs({ endsAt: null, serverNow: null, clientNow: null }), null);
  assert.equal(remainingMs({ endsAt: '2030-01-01T00:00:00.000Z', serverNow: null, clientNow: null }), null);
  assert.equal(remainingMs({ endsAt: 'not-a-date', serverNow: 1000, clientNow: 1000 }), null);
});

test('remainingMs applies the server/client clock offset and clamps at zero', () => {
  // The client clock is 10s behind the server clock (serverNow - clientNow = 10_000).
  const endsAt = new Date(200_000).toISOString(); // server-time 200s
  const timer = { endsAt, serverNow: 100_000, clientNow: 90_000 };
  // At client-now 90_000 the estimated server time is 100_000, so 100s remain.
  assert.equal(remainingMs(timer, 90_000), 100_000);
  // Once the match time has passed on the server, it clamps to 0 rather than going negative.
  assert.equal(remainingMs(timer, 300_000), 0);
});

test('formatCountdown renders mm:ss and h:mm:ss', () => {
  assert.equal(formatCountdown(0), '0:00');
  assert.equal(formatCountdown(5_000), '0:05');
  assert.equal(formatCountdown(65_000), '1:05');
  assert.equal(formatCountdown(3_725_000), '1:02:05');
  assert.equal(formatCountdown(-500), '0:00');
});

test('balanceState only allows start when full and balanced', () => {
  assert.deepEqual(balanceState(2, 2, 2), { full: true, balanced: true, canStart: true, warning: null });

  const waiting = balanceState(1, 2, 2);
  assert.equal(waiting.canStart, false);
  assert.match(waiting.warning ?? '', /Waiting for players: 3 of 4/);

  const redHeavy = balanceState(3, 1, 2);
  assert.equal(redHeavy.canStart, false);
  assert.match(redHeavy.warning ?? '', /RED has 3 of 2/);

  const blueHeavy = balanceState(1, 3, 2);
  assert.equal(blueHeavy.canStart, false);
  assert.match(blueHeavy.warning ?? '', /BLUE has 3 of 2/);

  // Full roster but all on one side is not startable.
  const uneven = balanceState(4, 0, 2);
  assert.equal(uneven.canStart, false);
});

test('reconnectSeconds rounds up and clamps', () => {
  assert.equal(reconnectSeconds(null), null);
  assert.equal(reconnectSeconds(0), 0);
  assert.equal(reconnectSeconds(1200), 2);
  assert.equal(reconnectSeconds(60_000), 60);
});
