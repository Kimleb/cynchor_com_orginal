# Assumptions & Baseline Notes

1. **Baseline Test Status:** On the unmodified starting commit (`b864f08` on `fix/cynchor-portal-supabase`), `npm run build` passes cleanly, and `npm test` passes 74 of 79 tests. Five tests in `tests/rangeReaper.test.ts` fail on the baseline (`Error: pairing failed at running (tests/rangeReaper.test.ts:30:35)`). Per guardrails, matchmaking/reaper backend logic is not modified.
2. **Database & Zero-PII Model:** User preferences (selected default avatar ID or small PII-free local avatar data URL, plus notification toggles) are stored in a separate `player_preferences` SQLite table keyed by `user_id` so `src/lib/account-schema.ts` and all auth/zero-PII tables remain untouched.
3. **Header/Footer Isolation on Dashboard Routes:** `Header` and `Footer` return `null` on post-login dashboard routes (`/demo/dashboard`, `/demo/ranges`, `/demo/team`, `/demo/fintech`, `/demo/match-history`, `/demo/leaderboard`, `/demo/settings`) so `DashboardShell` provides the persistent post-login navigation without altering any marketing or landing page.
4. **Account Deletion:** In Settings, account deletion is permitted only when the user is not in an `ACTIVE` match session, and removes the user's preferences, team memberships (if any), and user record before clearing the session cookie.

# ASSUMPTIONS

Append assumptions made during the red-blue-range work below.

## Planning phase (this session)

1. **Node, not a Python port, for range-target.** The existing `range-target/` (Express + `node:sqlite`) already
   implements vuln classes 1-4 from the spec (SQLi login, IDOR, transfer flaw, hidden admin) with passing
   exploit-proof tests (`tests/range-target/exploits.test.ts`) and a README with verified MITRE ATT&CK IDs. The whole
   orchestrator/scorer/reaper stack (`src/lib/range-runtime/*`) talks to the target exclusively through
   `execInContainer` (Docker exec API), never a published port, and assumes Node tooling inside the container
   (`node -e <script>` for both the HTTP proxy and the live-patch mechanism in `targetHttp.ts`). Porting the target to
   Flask would require re-deriving all of that exec-based plumbing in Python with no functional gain, and would
   contradict "no new unauthenticated route" risk surface we already proved safe. Decision: keep `range-target/` in
   Node/Express, add the two new spec-required vulnerability classes (JWT/session tampering, login rate-limit/brute-force
   weakness) to the same file, and do the *new* Python work only where the spec calls for genuinely new subsystems
   that are naturally Python: the Blue log-pattern detectors (small stdlib scripts) and the exploit-proof tests that
   must invoke real external tools (sqlmap, hydra) can shell out from Node test files via `node:child_process`, OR be
   native Python test scripts run by `test:range-target`. Decision: proof tests for sqlmap/hydra are standalone Python
   scripts under `tests/range-target/python/`, invoked via a thin Node wrapper test (`node:test`) that `spawn`s them,
   so they still run under `npm run test:range-target` and produce normal TAP-visible pass/fail, while the actual tool
   invocation and assertion logic is genuine Python.

2. **Red shells: exec-based PTY bridge, not ttyd.** `dockerClient.ts` only implements the Docker Engine HTTP API
   (http/https requests), no raw socket hijacking for `exec start` with `Tty: true` + stdin streaming yet. Adding a
   true interactive PTY (`docker exec -it`) requires upgrading the exec flow to negotiate the Engine API's streaming
   HTTP upgrade (`Connection: Upgrade`) and pipe that over a WebSocket to the browser. This is a bounded, previously
   unbuilt piece of plumbing (one new module, `src/lib/range-runtime/shellBridge.ts` + a WS-capable route), not a new
   architecture. Decision: build it as a custom WebSocket-to-exec-stream bridge served from a Next.js route (consistent
   with "served through the platform's authenticated reverse proxy — never a direct exposed port," since Next already
   terminates all inbound traffic); do not add ttyd. ttyd would need its own exposed port per shell and a separate
   auth bridge, which is strictly worse for "never a direct exposed port" than reusing the already-authenticated
   Next.js request path with a WS upgrade handled by a custom server.

3. **Shell container image and tool list.** Base: `python:3.12-alpine` (already pulled locally) rather than a bare
   Alpine, since Python plus pip-installed `sqlmap`/`scapy` are required and apk alone does not carry sqlmap/gobuster
   (verified: `apk policy sqlmap` empty, `apk policy gobuster` empty, in Alpine 3.20 main+community). Verified
   available via `apk add` in Alpine 3.20: `nmap`, `nmap-scripts`, `curl`, `netcat-openbsd`, `hydra`, `ffuf`, `python3`,
   `py3-requests`, `nano`, `bash`, `tini`. Not in apk: `sqlmap`, `gobuster`, `py3-scapy` — installed instead via
   `pip install sqlmap scapy` (verified installable from PyPI in this sandbox). Decision: use `ffuf` to satisfy the
   spec's "gobuster or ffuf" choice (both are equivalent directory/endpoint brute-forcers; ffuf is in Alpine's repo,
   gobuster is not, so ffuf avoids an extra build step for no spec-relevant difference). Text editor: `nano` (small,
   maintained, in Alpine main repo) rather than vim/emacs, since the spec only asks for "a basic text editor."
   PTY/attach helper: `tini` as PID 1 for correct signal handling of the long-lived shell process, matching the
   pattern `range-target`'s own entrypoint uses for process supervision.

4. **Shell network reuses the match's existing `internal: true` network**, attached as an additional container on the
   same Docker network object the orchestrator already creates per match (`createNetwork` in `dockerClient.ts`), not a
   new network. This satisfies "egress ONLY to that match's target container IP/port" automatically: Docker's
   `internal: true` bridge has no gateway to the host or internet, and no cross-match reachability (verified
   today by the existing `tests/range-target/isolation.test.ts`, which proves the *target* container on this kind of
   network cannot reach the host, the internet, or another match's network). The new automated test adds the same
   checks run *from inside a shell container* instead of the target, plus a positive-control check that the shell
   *can* reach its own target's IP:8080, and a check that it cannot reach a second shell in a different match.

5. **Per-player shell count and assignment**: one container per Red team member (up to 3, per spec), keyed by
   `(matchSessionId, userId)`, created lazily on first visit to the shell page/WS connect rather than eagerly for all
   3 slots at match start — mirrors how the target container itself is created once per match, not once per player,
   and avoids spinning up containers for seats nobody fills if a team has fewer than 3 members (existing
   `RANGE_MIN_TEAM_SIZE` default is 2, not hard-coded to 3 — see `lobby.ts`). All of a player's shells (if they
   reconnect) reuse the one already running for them; destroyed only at match end/timeout alongside the target and
   network, extending the existing `teardown()`/`reapOrphans()` machinery rather than duplicating it.

6. **Command logging**: every line a player sends to their shell is appended to `audit_logs` via
   `recordRangeEvent({ scope: 'RED', action: 'RANGE_SHELL_COMMAND', ... })`, following the exact tagging convention
   `rangeTag(matchId, scope)` already used for every other range event, so it shows up in the existing Red feed and
   After-Action Report timeline without new UI plumbing.

7. **Blue log-pattern detectors are real Python scripts**, run as a child process from Node (`node:child_process`)
   tailing the same `getContainerLogs` stream the orchestrator already pumps into `audit_logs` as `RANGE_CONTAINER_LOG`
   rows (see `pumpLogs` in `orchestrator.ts`) — i.e. the detector script reads lines already being persisted, rather
   than opening a second connection to the container, so it cannot diverge from the audited log and does not need any
   new Docker API permissions. Output (an alert) is written back as a normal `recordRangeEvent` row
   (`action: 'RANGE_ALERT_RAISED'`) so it rides the same SSE/feed/report plumbing Blue already has.

8. **Patch console reuses the existing allowlist/restart mechanism** (`PATCHABLE_FILES`, `patchTargetFile` in
   `targetHttp.ts`) unchanged; no new file-write path is introduced. The UI (`PatchConsole.tsx`) is extended only to
   show alerts and exploit status next to the editor, not to change how patches are written or applied.

9. **No new unauthenticated route** is introduced anywhere: shell WS endpoint, Python detector control, and all new
   API routes go through `getCurrentUser()` + `getMatchAccess()` exactly like `proxy/route.ts` and `patch/route.ts` do
   today, with side derived from team membership, never from client input.
