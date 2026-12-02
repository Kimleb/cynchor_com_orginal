// Pure, framework-free helpers for the matchroom and live-match UI: the server-authoritative countdown math and
// the side-balance check. Kept out of the React components so they can be unit-tested directly without a DOM.

export interface TimerLike {
  endsAt: string | null;
  serverNow: number | null;
  clientNow: number | null;
}

// Remaining milliseconds on the server-authoritative match timer. `serverNow` and `clientNow` are captured together
// the moment the timer event arrives, giving the offset between the server clock and this client's clock; the client
// clock is never trusted on its own. Returns null when no timer is known yet, and clamps at 0 once time is up.
export function remainingMs(timer: TimerLike, now: number = Date.now()): number | null {
  if (timer.endsAt === null || timer.serverNow === null || timer.clientNow === null) return null;
  const endsAtMs = Date.parse(timer.endsAt);
  if (Number.isNaN(endsAtMs)) return null;
  const offset = timer.serverNow - timer.clientNow; // add to a client timestamp to estimate server time
  const estimatedServerNow = now + offset;
  return Math.max(0, endsAtMs - estimatedServerNow);
}

// mm:ss, or h:mm:ss once past an hour, for a non-negative millisecond duration.
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export interface BalanceState {
  full: boolean;
  balanced: boolean;
  canStart: boolean;
  warning: string | null;
}

// Whether a matchroom is ready to start: full (teamSize players on each side) and balanced. Surfaces a human-readable
// warning when a side is over or under its required count, so players move themselves rather than being silently
// reassigned (the owner Start button is enabled only when canStart is true).
export function balanceState(red: number, blue: number, teamSize: number): BalanceState {
  const needed = teamSize * 2;
  const total = red + blue;
  const full = total === needed;
  const balanced = red === teamSize && blue === teamSize;
  let warning: string | null = null;
  if (red > teamSize) warning = `RED has ${red} of ${teamSize} — a player must move to BLUE.`;
  else if (blue > teamSize) warning = `BLUE has ${blue} of ${teamSize} — a player must move to RED.`;
  else if (!full) warning = `Waiting for players: ${total} of ${needed} have joined.`;
  else if (!balanced) warning = `Sides are uneven (RED ${red}, BLUE ${blue}). Balance to ${teamSize} each to start.`;
  return { full, balanced, canStart: full && balanced, warning };
}

// Whole seconds (rounded up) left on a reconnect countdown, for the banner shown to the whole matchroom.
export function reconnectSeconds(remainingMsValue: number | null): number | null {
  if (remainingMsValue === null) return null;
  return Math.max(0, Math.ceil(remainingMsValue / 1000));
}
