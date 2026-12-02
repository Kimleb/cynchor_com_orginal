# External-AI Integration Seam — Contract

This document is the full contract for the external-AI seam added by FEAT-004. The AI that plays the opposing
side of a solo match is built and scripted **outside this codebase**. This repository provides only the typed
seam it plugs into; it never embeds, scripts, or ships an AI.

Seam module: `src/lib/range-runtime/aiOpponent.ts`. Driver invocation + action application: `src/lib/range-runtime/scorer.ts`
(`scoreTick`). Solo match creation: `src/lib/range-runtime/lobby.ts` (`createSoloMatch` / `getSoloMatchInfo`).

## What a solo match is

A solo match is an ordinary 1v1 `RANGE` match (`queue_mode='SOLO'`, `team_size=1`, `timer_minutes=30`). The human
sits on their chosen side via a normal singleton team; the opposite side (`ai_side`) carries a synthetic, PII-free
AI user (`AI-OPPONENT-<id>`) on its own singleton team. Because the roster uses the standard `teams` /
`team_members` rows, `getMatchAccess`, `computeMvps`, `getMatchRoster`, the report, and dashboard history all treat
the AI side exactly like a real opponent, with no special-casing. The AI has no login and no heartbeat, so — unlike
a human — it is never subject to the disconnect/reconnect forfeit path (a missing presence entry is "not out").
There is **no** disconnect/reconnect handling for the AI side.

`ai_side` and `ai_difficulty` are persisted on the `match_sessions` row and surfaced to the driver. This scaffold
persists and exposes difficulty but does **not** itself act on it; the external AI may.

## Interface shapes (`aiOpponent.ts`)

```ts
type AiDifficulty = 'EASY' | 'MEDIUM' | 'HARD';

interface AiMatchState {
  matchId: string;
  aiSide: 'RED' | 'BLUE';     // the side the AI plays (opposite the human)
  difficulty: AiDifficulty;    // persisted on the match; not acted on by the scaffold
  vaultCents: number | null;   // current target vault balance
  exploitsOpen: ExploitId[];   // exploits the scorer found open on this tick
  patchableFiles: string[];    // the Blue patch allowlist (PATCHABLE_FILES)
}

type AiAction =
  | { kind: 'patch';  file: PatchableFile; content: string }              // a Blue AI patches
  | { kind: 'exploit'; method: 'GET' | 'POST'; path: string; body?: unknown }; // a Red AI attacks

interface AiOpponentDriver {
  act(state: AiMatchState): Promise<AiAction[]> | AiAction[];
}
```

### Registration point

```ts
const noopDriver: AiOpponentDriver = { act: () => [] };   // SAFE DEFAULT
registerAiDriver(matchId, driver);    // attach a scripted AI to one match
unregisterAiDriver(matchId);          // detach
resolveAiDriver(matchId): AiOpponentDriver;  // the registered driver, else noopDriver
```

The registry is a process-global `Map` (same pattern as the scorer/orchestrator globals), so every route bundle and
the scorer loop observe the same registration.

## How the seam runs

Once per scorer tick (`scoreTick`, every 5s), **for a SOLO match only** (`getSoloMatchInfo` returns null for every
other match, so nothing below touches non-solo matches):

1. Build `AiMatchState` from that tick's data (vault, open exploit ids, the patch allowlist, `ai_side`, `ai_difficulty`).
2. Call `resolveAiDriver(matchId).act(state)` (awaited — the driver may be sync or async).
3. Apply each returned action through the SAME mechanism a human uses, attributed to the synthetic AI user:
   - **patch** → `patchTargetFile(containerId, file, content)` (the exact function the Blue patch route calls),
     then a `RANGE_PATCH_APPLIED` row (scope `BLUE`, `userId = aiUser`) identical to the route's.
   - **exploit** → the request is sent to the target through the container transport and logged as a
     `RANGE_PROXY_REQUEST` row (scope `RED`, `userId = aiUser`) with the same credit-relevant tags
     (`u`/`acct`/`fr`/`am`/`me`) the Red attack console's proxy route logs, so the scorer's normal `parseRow` +
     credit logic runs unchanged on the next tick.

### Validation (identical to the human routes, no privileged bypass)

Each action is validated exactly as the matching route validates it; a failing action is dropped with no event:

- A `patch` is applied only when the AI is on BLUE (the patch console is Blue-only), the `file` is in
  `PATCHABLE_FILES`, and `content` is non-empty and `<= MAX_PATCH_BYTES`.
- An `exploit` is applied only when the AI is on RED (the attack console is Red-only), the method is `GET`/`POST`,
  and the path is a single-slash origin-form path matching the proxy route's regex.
- If `patchTargetFile` itself rejects the patch (syntax check / restart failure), no event is recorded — the same
  outcome the route produces.

## Section-8 constraints and how each is honoured

1. **No parallel privileged path.** The AI's actions go through the identical functions and audit rows a human's do
   (`patchTargetFile` + `RANGE_PATCH_APPLIED`; the proxied request + `RANGE_PROXY_REQUEST`). There is no separate
   scoring, crediting, or target-access path for the AI, and no validation is skipped.
2. **No new unauthenticated surface.** The seam is **in-process**: there is NO HTTP route for submitting AI actions.
   The only new route is `POST /api/matchmaking/solo`, which merely creates a match and is gated by
   `getCurrentUser` + `hasRangeAccess` + rate-limit like every other matchmaking route. Difficulty and side are
   passed to the driver in-process, never exposed over HTTP.
3. **Safe default = a solo match runs today with no external AI.** When no driver is registered, `resolveAiDriver`
   returns `noopDriver`, whose `act` returns `[]`. A solo match then simply runs on its 30-minute timer plus the
   human's own actions, ending on timeout/vault-zero/lockdown exactly like a 1v1.
4. **Side, difficulty, and match/target state are exposed; actions are validated by the normal validators.**
   `AiMatchState` carries `aiSide`, `difficulty`, `vaultCents`, `exploitsOpen`, and `patchableFiles`;
   `ai_side`/`ai_difficulty` are persisted on the match record. Every returned action is validated by the same
   allowlist/size/path checks the human routes apply before it has any effect.

## Tests

`tests/matchSoloScaffold.test.ts` (required gate): (a) a no-op-driver solo match runs end-to-end — ticks, ends on
the timeout branch, writes one `RANGE_MATCH_ENDED` summary and a history row, with zero AI actions; (b) a driver
returning one patch action produces a `RANGE_PATCH_APPLIED` row attributed to the AI user through `patchTargetFile`
and credited exactly like a human patch (Blue MVP = the AI user); (c) a non-allowlisted file is rejected by the same
validator and never reaches `patchTargetFile` or produces an event.
