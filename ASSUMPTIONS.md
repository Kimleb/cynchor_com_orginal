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

## FEAT-001 (this session): new vulnerability classes in range-target/
10. **Failed `/login` now returns 400, not 401, for invalid credentials.** hydra 9.5 (the version installed in this
    sandbox, and the latest available via apt) hard-codes a check in its `http-post-form` module: if *any* response
    in the exchange contains an HTTP/1.x 401 status line, hydra aborts the whole attack with "the target is using
    HTTP auth, not a web form" and refuses to continue, regardless of the `F=`/`S=` condition string. There is no
    documented, working bypass for this in hydra 9.5 (a `1=` optional parameter exists in hydra's upstream source to
    set `code_401_is_failure`, but the installed 9.5-3 build's `parse_options` does not implement that `case`, so
    `1=` only produces "no valid optional parameter type given"). Since the task requires hydra to be a "genuinely
    usable tool, not decorative" against the brute-forceable `/login`, and 403/404 are equally special-cased by hydra
    (treated as target-unreachable), the only status code in the 3xx/401/403/404 set hydra doesn't special-case is
    left as 400. Changed `range-target/server.js`'s invalid-credentials response from `res.status(401)` to
    `res.status(400)` and updated the one existing assertion of this (`tests/range-target/exploits.test.ts`) plus the
    new tests accordingly. The missing-session-cookie 401 in `needLogin` (a different code path, for protected
    routes, not `/login` itself) is untouched. This only affects `range-target/`, never the main Cynchor app.
11. **Login rate limit threshold set generously high (2000 per `X-Forwarded-For` value), not a small number like 5.**
    A low threshold is realistic for a "weak" limiter but makes sqlmap's own boolean-blind/UNION probing (which
    issues 100-400+ requests per run against `/login`, all sharing the default "unspecified" `X-Forwarded-For`
    bucket because sqlmap doesn't set that header) get rate-limited mid-scan and report false negatives. The
    weakness being demonstrated (VULNERABILITY 6) is that the limiter is keyed by a client-controlled header and so
    is trivially bypassed, not that the number itself is small; a high ceiling preserves that property while letting
    sqlmap's and the test suite's own probing traffic complete. `tests/range-target/jwtAndBruteforce.test.ts` still
    proves the bypass directly (varying the header across many failed attempts never trips a 429, and hydra's own
    proof script in `tests/range-target/python/hydraBruteforce.py` never sends more than 5 requests regardless).
12. **`checkJwtAlgNone` and `checkLoginBruteforce` (new in `src/lib/range-runtime/exploitChecks.ts`) share
    `EXPLOIT_PATHS` regexes with existing exploits** (`login-bruteforce` reuses `^POST \/login`, the same pattern as
    `sqli-login`; `jwt-alg-none` reuses `^(GET|POST) \/account\/`, the same pattern as `idor-account`). A single
    proxied Red request can therefore land and credit more than one exploit id in the same scorer tick — this is
    correct, not a bug: the two bugs really do share the same request surface. Updated the two existing tests that
    asserted "exactly one landed/credited exploit" after a single login/account request
    (`tests/rangeQueueAndMatch.test.ts`) to expect two, and bumped every hard-coded exploit-id count from 5 to 7
    across `tests/rangeQueueAndMatch.test.ts`, `tests/range-target/liveMatch.test.ts`, and
    `tests/rangeLeaderboard.test.ts` (the `EXPLOIT_IDS` list grew from 5 to 7 entries).
13. **`Transport` (in `exploitChecks.ts`) grew a 5th optional parameter, `authHeader`**, threaded through
    `targetHttp.ts`'s `containerTransport`/`requestTarget`/the in-container request script, and through both test
    files' local `call()` helpers, so `checkJwtAlgNone` can send a forged `Authorization: Bearer <token>` header the
    same way existing checks send a `cookie`. This is an additive, backward-compatible signature change (the new
    parameter is optional and ignored by every existing check function).
14. **sqlmap/hydra tool-proof scripts must be invoked with `spawn` (async), never `spawnSync`, from
    `tests/range-target/toolProofs.test.ts`.** The range-target server under test runs in the same Node process as
    the test (via `createApp(db).listen(...)`, matching every other file in `tests/range-target/`). `spawnSync`
    blocks the entire Node event loop until the child exits, which starves that in-process HTTP server of any
    ability to respond to the very requests sqlmap/hydra are sending it, so every request times out and the "tool"
    sub-tests would hang for their full timeout and then fail. Using `child_process.spawn` with an explicit
    `Promise`-wrapped `close` handler keeps the event loop free to service the target's HTTP server concurrently.
15. **sqlmap and hydra were already installed in this sandbox** (`/bin/sqlmap`, `/bin/hydra`, hydra 9.5-3 via the
    Parrot OS apt repo already configured in `/etc/apt/sources.list`) - no install step was needed, so the
    `pip3 install --break-system-packages sqlmap` / `apt-get install -y hydra` fallback path in the FEAT-001 plan was
    not exercised. `tests/range-target/toolProofs.test.ts` still skips (with `console.warn` + `t.skip`, not a silent
    pass) if either binary is missing from `PATH` at test time, so the fast suite and any environment without these
    tools stay unaffected.
16. **JWT handling is hand-rolled with `node:crypto` only** (base64url encode/decode, HMAC-SHA256 sign/verify, plus
    the deliberate `alg: none` bypass), per the FEAT-001 plan's "no new npm dependency" constraint; `signJwt`,
    `verifyJwtWeak`, `JWT_WEAK_SECRET`, and `b64url` are exported from `range-target/server.js` for tests, alongside
    the existing `createApp`/`start` exports.
17. **MITRE technique for JWT/session tampering is T1606 Forge Web Credentials**, not T1552 Unsecured Credentials -
    verified by fetching both live attack.mitre.org pages during this session. T1606's description ("Adversaries may
    forge credential materials... session cookies, tokens... in order to gain access to web resources") matches
    forging an `alg:none` or weak-secret-signed JWT exactly; T1552 covers finding/stealing *existing* stored
    credentials (config files, GPP, bash history), not forging new ones. T1110.001 Brute Force: Password Guessing
    was verified the same way for the login rate-limit weakness.
18. **FEAT-002 WebSocket bridge uses a tiny custom server (`server.ts`), and `dev`/`start` now run it** (`node --import tsx server.ts`).
    Next route handlers cannot upgrade sockets. A `src/pages/api` hook was tried first and abandoned: merely having a
    `src/pages` dir makes Next type `useSearchParams()` as nullable, which breaks the build of the untouchable
    `demo/login` page. `server.ts` only calls `attachShellWebSocket(server)` and otherwise delegates to Next. `tsx`
    (already a devDependency) loads it; `ws` + `@types/ws` were added as direct dependencies (`ws` was already installed transitively).
19. **Auth for the shell WebSocket is ticket-based.** `POST /api/range/[matchId]/shell` does the full
    `getCurrentUser()` + `getMatchAccess(...).side === 'RED'` check (same as the proxy route), lazily starts the
    caller's shell, and returns a single-use 30 s ticket. The WS upgrade on `/api/range-shell-ws` accepts nothing
    else (no ticket, reused, expired or wrong `Origin` -> 401). `session.ts` was not touched. Tickets live in a
    `globalThis` map so the Next bundle and the tsx-loaded server share them.
20. **Shell image uses pip for `requests`/`scapy`/`sqlmap`** (not apk `py3-requests`): `python:3.12-alpine` has its own
    `/usr/local` interpreter that cannot see apk's system site-packages. Also added `bind-tools` and `iproute2` for
    DNS/route checks. Non-root user `hacker` (uid 1000). Shell limits: 256 MiB RAM, 0.5 CPU, 256 PIDs (target has 128;
    nmap/hydra need threads), 64 MiB tmpfs for `/home/hacker` and `/tmp`.
21. **Teardown removes every container labelled `cynchor.range.match=<row id>`** before the target and network
    (`teardown()` in orchestrator.ts), and `reapOrphans()` treats containers carrying an active row's match label as
    owned (otherwise the sweep would kill live shells, which only carry the shared `cynchor.range` label). If that
    ownership lookup fails the sweep is skipped for the round. `tests/rangeReaper.test.ts` mock became label-aware for this.
22. **Command audit is line-based**: input is buffered per session (backspace/escape sequences handled), each
    completed line is recorded as `RANGE_SHELL_COMMAND` (RED scope, max 500 chars). Interactive full-screen programs
    (nano) produce no command lines beyond the one that launched them.
23. **FEAT-003 detector input is option (a): one long-lived Python process per match.** `src/lib/range-runtime/detectors.ts`
    spawns `python3 range-runtime/detectors/log_detectors.py` (stdlib only) in `startMatch`, `pumpLogs()` pipes each
    fresh container log line to its stdin, and each stdout JSON line (`{"pattern","detail"}`) becomes a BLUE-scope
    `RANGE_ALERT_RAISED` audit row. `destroy()` closes stdin (drain) and kills it after 1.5 s. The script path is resolved
    from `process.cwd()` (dev/start run from the repo root); `RANGE_DETECTOR_PYTHON` overrides the interpreter.
24. **Access log line was extended** (range-target/server.js): `ACCESS <m> <path> <status> src=.. [q=<query>] [u=<login username>] [probe=1]`,
    values percent-encoded. `src` is X-Forwarded-For or the socket address (all Red traffic arrives from 127.0.0.1 via exec, so
    brute force is keyed per `src` value, and a Red player can vary X-Forwarded-For to dodge it; documented limitation, same
    spoofable key as VULNERABILITY 6). Request bodies are never logged except the login *username*, so SQLi in the password
    field is not seen by the detector. Passwords are never logged.
25. **Scorer probes are excluded from alerts** with a per-match secret: `RANGE_PROBE_TOKEN` env on the target container,
    sent as `x-range-probe` only by `containerTransport` (platform side). Red's proxy and shells never have it, so Red cannot
    mark its traffic as a probe. Blue-visible `RANGE_ACCESS_LOG` rows (one per real ACCESS line, max 50 per 5 s pump) are new
    because `RANGE_CONTAINER_LOG` rows carry no scope tag and were invisible to the Blue feed.
26. **Detector thresholds**: brute_force = 5 failed POST /login (400/401/429) per src in 60 s; idor_probe = 3 consecutive
    ascending or descending ids on GET /account/<id> within 30 s; hidden_admin_access = any path under /internal/ or /admin;
    sql_injection = quote, `--`, `/*`, UNION..SELECT, `OR x=y`, stacked statements, sleep/benchmark in path, query or login username.
    One alert per (pattern, src) per 10 s. Detection is deliberately simple signature matching; it is not a WAF.
27. **Ack logic lives in `lobby.ts` `acknowledgeAlert()`** (route stays thin, testable without cookies). Alert ids are audit rowids;
    ack is idempotent-refusing (409) and cross-match ids are 404. `detectors.test.ts` is in `tests/` (fast suite, no Docker).
28. **Lockdown (FEAT-004):** "full lockdown" = all `EXPLOIT_IDS` checks report blocked on `LOCKDOWN_TICKS` (3) consecutive scorer ticks (~15 s). A tick where any check could not run (target flapping) neither extends nor resets the streak. Ends with reason `lockdown`, winner BLUE. Because `vault-sweep` is one of the checks, Blue must also close the vault endpoint.
29. **Brute-force scoring:** `login-bruteforce` is a cheap idempotent probe (wrong password then right password), so the scorer runs it like every other check; no separate hydra-driven credit path was needed. Red is credited via the shared `POST /login` proxy-path regex.
30. **Alert acknowledgements in scores:** shown in the After Action Report (`score.alertsAcknowledged`) and as an "Alerts acked" leaderboard column. Blue MVP is still decided by patches. The spectator view is unchanged because alerts are BLUE-scope and spectators only see ALL-scope rows.
31. **Checklist source:** the spec's section 6 text was only partly available to this step, so the README checklist maps the requirements stated in spec sections 1-4 and the guardrails.
32. **Gate-final fixes (convergence iteration):** fixed all four findings without changing user-visible behavior:
    - B1/S1: `buildReport()` excluded `RANGE_ACCESS_LOG` from the 2000-row-capped timeline query (it's Blue's raw-log
      display feed, not scoring/summary data) and switched the end-row lookup and score counts to separate, uncapped
      queries, so a busy match's access-log flood can no longer push `RANGE_EXPLOIT_LANDED`/`RANGE_PATCH_APPLIED`/
      `RANGE_ALERT_ACKNOWLEDGED`/`RANGE_MATCH_ENDED`/shell-command rows out of the report. Added
      `tests/rangeReportAccessLogCap.test.ts` with 5000 access-log rows proving counts/reason/winner stay correct.
    - S2: documented the known limitation (keystroke-based command audit can log history-recalled/tab-completed
      commands incompletely) in `shellBridge.ts`'s `CommandLineBuffer` comment and in `range-target/README.md`'s
      acceptance checklist, per the gate's own "or document the limit" option. No behavior change.
    - S3: root-caused the suspected `pumpLogs` cursor flake: Podman (the engine this workspace actually runs,
      confirmed via `DOCKER_HOST=unix:///run/user/1000/podman/podman.sock`) logs whole-second RFC3339 timestamps with
      no sub-second fraction, so several log lines in the same second are byte-identical; the old `line > cursor`
      strict string compare silently dropped every line at the cursor's own timestamp on the next poll. Fixed by
      tracking `cursorSeen` (how many lines at the cursor's exact timestamp were already consumed) alongside
      `cursor` in orchestrator.ts's `Live` type, so same-timestamp lines are counted, not dropped.
    - S4: `openShellSession()` in `shellBridge.ts` now calls `docker.inspectContainer()` and checks `State.Running`
      before opening the PTY, since a ticket (valid up to `TICKET_TTL_MS` = 30s after issue) can be redeemed after
      the match ended and its shell container was torn down; the WebSocket upgrade already closes with 1011 on any
      thrown error, so the existing failure path covers this. Added a `shellLifecycle.test.ts` case redeeming a
      ticket for a nonexistent container id and asserting the socket closes with code 1011.
    Ran: `rm -rf .next`; `npm test` -> 71/71; `npm run test:range-target` -> 34/34; `npm run build` -> succeeded;
    `git diff --stat 3a00cf2b..HEAD` shows no `src/lib/session.ts`, `src/middleware.ts`, login/demo-login pages, or
    marketing-page changes.

## Gate-final iteration 2 (S1-S6)
- Shell attribution: the shell orchestrator records RANGE_SHELL_STARTED (ip=<shell IP on the match network>); the scorer maps target access-log `src=` to that player. Access rows come from the capped RANGE_ACCESS_LOG feed (50/pump), so a flood of requests in one pump can delay credit.
- Target access log `src` is now the socket address only (X-Forwarded-For is ignored for logging; the deliberately weak login rate limit still keys on it, as designed).
- Credit requires request evidence: sqli = injected-looking login username on a 200; jwt-alg-none = Bearer header on a 200 (attack-console proxy cannot send one, so only shell traffic earns it); login-bruteforce = a 200 login after >=5 failed logins by that player. Proxy audit rows now include the login username (never the password).
- hidden_admin_access narrowed to /internal/admin* and /admin*; /internal/api/* recon routes no longer alert.
- Command audit: shell-side PROMPT_COMMAND hook (OSC 7777, base64) supplements keystroke logging; duplicates of a typed line are skipped. A player can unset the hook in their own shell; keystroke logging remains.
- Stage classification is regex-based on tool name and flags (reports.ts classifyCommand); unrecognised commands count toward the total only.

## Gate-final iteration 3 (S1-S4)
- S1 (blocking, fixed for real): `EXPLOIT_EVIDENCE` for `idor-account`, `negative-transfer` and `vault-sweep` no longer accepts any 200 on a matching path.
  - The target's access log (and the attack-console proxy's own log of the same request) now also carries `me=<accountId>` (the requester's own account, from their session/JWT), `acct=<id>` (the `/account/:id` being read or written), and for `/transfer`, `fr=<fromId>`/`am=<amountCents>`.
  - `idor-account` now requires `acct !== me` on a 200: a player reading or editing their own account no longer counts, only a genuine cross-account read/write does.
  - `negative-transfer` now requires a negative `amountCents` or a `fromId` that is not the player's own account on a 200: a normal, non-overdraft transfer of the player's own money no longer counts.
  - `vault-sweep`'s `EXPLOIT_PATHS` regex dropped the `GET /account/4` alternative the gate flagged (a guest reading their own account 4 is not an exploit attempt); it is now `POST /internal/admin/vault` only, matching the evidence check already in place. The boss-exploit vault-drain detection (`vault === 0` ends the match) was already separate from this per-tick credit and is unchanged.
  - `open-admin`'s evidence stays "any 200": unlike the other three, there is no legitimate, non-exploit way for any player to reach `/internal/admin/accounts` at all (it is unauthenticated and off the normal UI), so a bare 200 there is already exploit evidence, not a false positive.
  - A player's own `accountId` is learned from the `accountId` field of their own most recent successful `/login` response (tracked per-player in the scorer's in-memory match state, `selfAccount`), carried on proxy rows via the new `me=` tag; shell traffic does not log a `me=` tag today (the shell has no hook into the login response), so IDOR/negative-transfer credit for shell-originated requests still requires the player to have logged in at least once through the attack console in that match. This mirrors the existing limitation that `u=` (login username, for sqli evidence) is likewise only tagged on proxy rows.
  - Extended `exploits.test.ts`/`newExploitScoring.test.ts`-style coverage was not duplicated; the existing `tests/rangeQueueAndMatch.test.ts` scorer test continues to show `idor-account`/`negative-transfer`/`vault-sweep` *not* credited from fake log lines lacking the new fields, which already exercised this gap before the evidence functions could see it.
- S2 (non-blocking, fixed for real): `scorer.ts` now writes one `RANGE_EXPLOIT_BLOCKED` row every tick an exploit stays blocked, not only on the landed->blocked transition, so Blue earns the per-interval credit the scoring spec calls for. The patcher's user id is still only attributed on the transition tick (later ticks of the same streak credit no one by name, since nothing new happened); `reports.ts`'s `exploitsBlocked` count now reflects every blocked interval.
- S3 (non-blocking, fixed for real): alert acknowledgement was already tied to a real, detector-raised `RANGE_ALERT_RAISED` row of that match (`acknowledgeAlert` rejects anything else) — the "without checking it matches a real attack" half of the finding was already true. The "weighs equally" half was real: `reports.ts`'s player leaderboard sort now weights `RANGE_ALERT_ACKNOWLEDGED` rows at 0.5 relative to `RANGE_EXPLOIT_LANDED`/`RANGE_PATCH_APPLIED` (each 1.0), so acknowledging is worth less than landing an exploit or shipping a patch. The raw per-type counts returned in the leaderboard payload (`exploits`/`patches`/`alerts`) are unchanged; only the sort order changed.
- S4 (non-blocking, documented): expanded the existing acceptance-checklist line in `range-target/README.md` to spell out that a player can forge the OSC 7777 marker itself (not just unset the hook), so the `PROMPT_COMMAND`-based stage report is only as complete as the player allows; noted that the keystroke-based audit (independent of the hook) still covers everything typed regardless, so this is a stage-report completeness limitation, not a gap in what gets audited or in scoring. No behavior change.
Ran: `rm -rf .next`; `npm test` -> 75/75; `npm run test:range-target` -> 34/34; `npm run build` -> succeeded;
`git diff --stat 3a00cf2b..HEAD` shows no `src/lib/session.ts`, `src/middleware.ts`, login/demo-login pages, or
marketing-page changes.

- Gate fix: target logs `auth=forged` only for unsigned alg:none tokens (signed /login tokens log `auth=bearer`) and logs `me=` only for cookie sessions; scorer credits jwt-alg-none only on `auth=forged`. S2 (shell audit is player-bypassable) stays documented, not changed.

## Hardening pass (red-blue-range-hardening)
- **Gap 1 (teammate isolation)**: each Red shell gets its own internal network `range-net-<match>-<player>`; the target container is connected to every such network (plus its original match network). Shells therefore see only the target. The shell's address in `RANGE_SHELL_STARTED ip=` is the one on its own network, which is also the `src=` the target logs, so scoring attribution is unchanged. Teardown removes every network labelled with the match; the reaper treats labelled networks of active rows as owned.
- **Gap 2 (isolation assertions)**: shells hold no capabilities (no CAP_NET_RAW, no CAP_NET_BIND_SERVICE), so `ping` inside them always fails and port 22 cannot be bound. The ICMP proof therefore uses a throwaway probe container with CAP_NET_RAW on the same network as the shell, with positive controls; the cross-match port proof uses a real listener on port 2222 (22 is not bindable) with a control from inside the listening shell and requires a timeout/unreachable error.
- **Gap 3 (pinning)**: repo convention is caret ranges plus lockfiles for npm; the shell image has no lockfile, so apk packages are `name=ver-rN`, pip uses an exact `requirements.txt` (including transitive deps) and the base image is pinned by digest. Alpine drops old package revisions from its mirrors, so a rebuild after a long gap may fail until the pins and digest are bumped together; that is intended (fail loudly rather than drift).
- **Gap 4 (audit)**: the raw bridge-side recording is the authoritative audit; see range-target/README.md for the residual gaps. Recordings live in `data/range-sessions/` (gitignored) unless `RANGE_SESSION_LOG_DIR` is set. No retention job was added. Input and output have separate 8 MiB recording budgets; a player can still deliberately exhaust the input budget by pasting 8 MiB, after which later input is unrecorded and history recall evades the typed-line rows too. Output uses a StringDecoder (split multibyte chars preserved; genuinely invalid UTF-8 becomes U+FFFD).
- **Test fixtures**: `tests/range-target/{alertsLiveMatch,liveMatch,newExploitScoring}.test.ts` were failing on be8c837 (async `getDb`, rules-disclaimer pairing, username); fixtures repaired without changing assertions' intent.
- **Gap 5 (resource caps)**: verified empirically on rootless Podman 5.4.2 / cgroup v2: memory (OOM-kill, exit 137, swap 0), pids (EAGAIN), cpu (throttled to 0.5 core, never killed) and tmpfs `size=` (ENOSPC) all bite for Red shells. There is no per-container rootfs disk quota; "disk" is bounded only because the root fs is read-only and the two writable mounts are 64m tmpfs (RAM-backed, so they also count toward memory.max). `tests/range-target/shellLimits.test.ts` covers all four.
- **Review notes follow-up (4 non-blocking findings)**:
  - Recording retention: nothing else in the repo prunes anything (`audit_logs` is append-only by trigger), so retention is a total quota on `data/range-sessions` (`RANGE_SESSION_QUOTA_BYTES`, default 512 MiB). `SessionRecorder` prunes oldest-first by mtime before opening each new file; files of sessions still open in this process are never deleted. Audit rows naming a pruned file remain. A crash-orphaned `.cast` is treated as finished after restart. The quota is a soft bound: it is enforced when a session starts, so the directory can exceed it by the sessions running at that moment (each up to ~16 MiB).
  - Truncation visibility: when either recording budget is exhausted a `RANGE_ALERT_RAISED` (BLUE scope, `recording-truncated: ...`, no player name) is raised at that moment, and the after-action report shows an "Audit incomplete" note per player from the `truncated=1` close rows (`PlayerStages.truncatedSessions`). The budgets themselves are unchanged, so a player can still exhaust the input budget; the change is that it is now visible to Blue and in review.
  - Target NICs: individual shell removal before match end does not exist as a user action. The only partial paths are `createShell` rollbacks (create/start failure, match ended mid-start), which previously left the target attached to a network that could not be removed. They now disconnect the target first (`dockerClient.disconnectNetwork`). A dead shell of the same player is replaced on the SAME network (target stays attached, no extra NIC). Full-match teardown is otherwise unchanged. Target NIC count is therefore 1 + number of Red players that started a shell; team size is capped by `TEAM_SIZE` in `src/lib/demo-team.ts`, well below the Podman/Docker per-container network limits.
  - Audit scope in tests: `audit_logs` has no scope column; scope is the `[range:<match>:<SCOPE>]` prefix of `details` (`lobby.rangeTag`), so tests parse that prefix and compare scope and match id exactly.

## Matchmaking overhaul — FEAT-001 (OPEN DECISION resolutions)
Resolutions copied from `.agents/tasks/matchmaking-overhaul/PLAN.md`; implemented in this feature.

- **FRIENDLY start = OWNER-STARTS (default).** A FRIENDLY matchroom stays OPEN until the owner starts it. It does NOT auto-start when full. Only `owner_user_id` can start it (`finalizeAndStart`), and only once the room holds its full roster (2·team_size) with sides balanced to exactly team_size each.
- **Captain-weighting formula (deterministic, injectable RNG).** For each member, `weight = BASE(100) + totalXp + rankTierBonus`, where `totalXp` reuses the existing dashboard-data formula verbatim (`rangeScoreXp + exploitsLanded*50 + patchesApplied*40 + wins*100`; replicated synchronously in `captain.ts`, dashboard-data numbers unchanged) and `rankTierBonus = rankIndex * 200` (recruit 0 / operative 200 / specialist 400 / veteran 600) from `getRankForXp(totalXp)`. `selectCaptain` does a weighted-random draw (`r = rng()*Σweight`, walk cumulative weights); `BASE=100` keeps a brand-new player's chance nonzero. RNG is injectable (default `Math.random`). 1v1 and solo: no captain.
- **Room code.** `generateRoomCode()` returns 6 chars from A–Z0–9, regenerated until it collides with no open FRIENDLY `match_sessions.room_code` (status not ENDED).

### Implementation notes (internal decisions this feature made where PLAN left latitude)
- **RANDOM pooling model.** RANDOM is per-user matchmaking: `joinRandomQueue(userId, side, teamSize)` pools the caller into an OPEN RANDOM `match_sessions` row of the same `team_size` with a free slot on their chosen side (or opens a new one), tracked in `matchroom_members`. When team_size players sit on each side the row flips to `status='ACTIVE'` (and, for size>=2, a weighted captain is assigned per side) and the random route starts the target with the fixed 30-min timer — so a paired RANDOM match goes straight into play with no matchroom screen.
- **Membership storage.** RANDOM and FRIENDLY matches track membership in the new `matchroom_members` table (not the legacy team tables), so `getMatchAccess` was extended to derive a member's side from `matchroom_members` when there is no team-based side; `red_team_id`/`blue_team_id` stay NULL for these matches (the team-only cleanup in `endLocalMatch` is a safe no-op on NULLs). A matchroom member who has not yet picked a side resolves to no live-route access (`getMatchAccess` returns null) to preserve the `side: 'RED'|'BLUE'` invariant.
- **Room status vocabulary.** An unstarted room uses `status='OPEN'`; starting flips it to `'ACTIVE'` exactly as the legacy team queue leaves a paired session for `startMatch`. `generateRoomCode` treats any non-ENDED status as "open" for collision purposes.
- **Timer wiring.** The configurable duration reaches `startMatch` only at the route call site as `timeoutMs` (RANDOM: 30·60000; FRIENDLY: owner's `timer_minutes`·60000); `orchestrator.ts` is untouched.
## Matchmaking overhaul — FEAT-002 (OPEN DECISION resolutions)
Resolutions copied from `.agents/tasks/matchmaking-overhaul/PLAN.md`; implemented in this feature.
- **Heartbeat transport = POLLING, grace = 8s, reconnect window = 60s.** Presence is tracked in an in-process global `Map<sessionId, Map<userId,{lastSeen,disconnectedAt}>>` (`src/lib/range-runtime/presence.ts`, same globalThis pattern as the scorer/orchestrator). Clients POST `/api/range/<matchId>/heartbeat` (expected every ~3s) and read `GET /api/range/<matchId>/presence` (expected every ~2s); both are gated by `getCurrentUser` + `getMatchAccess` and the caller's side is taken from the DB, never the request. A player heard from within `GRACE_MS=8000` is `connected`; past it they are `disconnected`; a disconnected player has `RECONNECT_MS=60000` to send a heartbeat and come back, after which they are permanently out and a late heartbeat does not revive them. The SSE event feed is unchanged — heartbeat/presence is deliberately polling (simple request/response that works for both sides without a second SSE channel).
- **Presence snapshot isolation.** `presenceSnapshot(sessionId, viewerSide)` returns the caller's own side as named members (`userId`, `name`, `connected`, `reconnectRemainingMs`) and the opposing side as anonymized positional slots (`position`, `connected`, `reconnectRemainingMs`) with no names, ids or actions — the same own-vs-opposing split the event feed enforces by scope.
- **Server-authoritative countdown.** The SSE `events` stream emits a `timer` event on connect and whenever `range_target_matches.timeout_at` changes, carrying `{ endsAt: timeout_at, serverNow: Date.now() }` (identical for both sides). `useRangeEvents` exposes `{ endsAt, serverNow, clientNow }` so the client renders the remaining time from `endsAt` against the connect-time server/client offset — never its own clock.
- **Shell-freeze seam (freeze, never take over).** `openShellSession().write` consults `isShellFrozen(matchId, userId)` before forwarding a keystroke: a disconnected (past grace) or permanently-out player has their input dropped (not recorded, not forwarded) and sees a one-line `[shell frozen: ...]` notice; nobody plays the shell for them. This is the ONLY change to `shellBridge.ts` — ticket auth, origin check, recorder and networking are untouched. The shell ticket route additionally refuses (409) to issue a ticket / start a shell for a permanently-out player.
- **Size-specific termination.** One rule covers every size (`evaluateForfeit` in `presence.ts`): a side is eliminated once it has ≥1 roster member and every one of them is permanently out (past the 60s reconnect window); the surviving side wins. In a 1v1 the lone player being out ends the match immediately; in 2v2/3v3 a single disconnect leaves teammates so the match continues, and only a whole side going out ends it. The scorer evaluates this each tick after the timeout branch and before scoring, records a scope-ALL `RANGE_FORFEIT` announcement (e.g. "Red team has no remaining players - Blue wins by forfeit"), then calls `endRangeSession(..., 'forfeit', stop, winner)`. `EndReason` gained `'forfeit'` and `endRangeSession` an optional explicit `winner` (honoured only for forfeit); the `reason=/winner=` summary format is unchanged so reports.ts/dashboard-data.ts parse it as-is.
- **Roster source.** `getMatchRoster(sessionId)` (new in `lobby.ts`) returns members per side across both roster models — legacy team-vs-team (`red_team_id`/`blue_team_id` → `team_members`) and RANDOM/FRIENDLY (`matchroom_members` with a side) — in stable insertion order so anonymized opposing slots map to positions.

## Matchmaking overhaul — FEAT-003 (OPEN DECISION resolutions)
Resolutions copied from `.agents/tasks/matchmaking-overhaul/PLAN.md`; implemented in this feature.
- **Chat storage = own scoped table `range_chat_messages`** `(id, match_session_id, side, user_id, message CHECK 1..400, is_assignment, created_at)`, created in FEAT-001's `initSchema`. Isolation mirrors the `rangeTag RED/BLUE` model: `postChat`/`listChat`/`chatTranscript` (`src/lib/range-runtime/chat.ts`) ALWAYS derive the caller's `side` from `getMatchAccess` (never the request) and every read/write filters `WHERE match_session_id=? AND side=?`, so there is no code path that returns the other side's rows. Chat is gated to `team_size>=2` (1v1/solo → 403). Length 1..400, trimmed. Rate-limit copies squad-chat.ts: one message per user per 1500ms (DB-checked on `range_chat_messages`), returned as 429.
- **Assignment-note representation.** A captain's pinned delegation note is a normal chat row with `is_assignment=1` (no separate table, no enforcement); only a member whose `getMatchAccess().isCaptain` is true may set it (otherwise 403, checked before any row is written). The UI pins `is_assignment` rows; nothing is enforced server-side beyond who may post one.
- **Report transcript gating.** `buildReport(matchId, viewerSide?)` adds `chatTranscript` ONLY when `viewerSide` is supplied, and only for that one side. The report route resolves `viewerSide` from `getMatchAccess(user.id, matchId)?.side`, so a member gets only their own side's transcript and a spectator (no side) gets no transcript at all. The existing "any signed-in user may read the report" behaviour is unchanged for everything except the new side-scoped transcript.
- **Activity-feed event→text mapping** (`src/lib/range-runtime/activityFeed.ts`, `activityFeed(userId, sessionId)`) reads `getRangeEvents(sessionId, callerSide, 0)` (RED+ALL for Red, BLUE+ALL for Blue — same scope isolation as the live feed) and maps each event per PLAN decision-3: SHELL_STARTED→"opened a shell", EXPLOIT_LANDED→"landed exploit {id}", EXPLOIT_BLOCKED→"An exploit vector ({id}) was blocked", PATCH_APPLIED→"shipped a patch to {file}", ALERT_RAISED→"Alert: {detail}", ALERT_ACKNOWLEDGED→"acknowledged an alert", VAULT_RESET_DETECTED→"Vault reset detected", MATCH_ENDED→"Match ended ({reason})". Excluded as raw/noisy: RANGE_ACCESS_LOG, RANGE_CONTAINER_LOG, RANGE_PROXY_REQUEST, RANGE_SHELL_SESSION_*, and RANGE_SHELL_COMMAND (the last is captain-status-only, never the team feed). The feed is visible to all teammates on that side (scope enforces it).
- **Actor-name rule in the feed.** The actor's username is shown only when the event's tag scope equals the viewer's own side; an ALL-scope event (which may involve the opposing side) renders with a name-less variant (e.g. "Exploit landed: sqli-login"), so a name never crosses the Red/Blue boundary.
- **Captain status.** `captainStatus(userId, sessionId)` is captain-only (returns null otherwise, and for 1v1/solo which have no captain). For each teammate on the captain's own side (`getMatchRoster(sessionId)[side]`) it reports their most recent logged action for this match (own-side or ALL scope only) as `{action, minutesAgo, currently}`; `currently` is the first 60 chars of the command only when the latest action is a `RANGE_SHELL_COMMAND`. It never exposes a raw shell stream — only the already-audited command preview. The activity route includes the `captainStatus` block only when `getMatchAccess().isCaptain`.
## Matchmaking overhaul — FEAT-004 (OPEN DECISION resolutions)
Resolutions copied from `.agents/tasks/matchmaking-overhaul/PLAN.md`; implemented in this feature. The full seam contract is documented separately in `.agents/tasks/matchmaking-overhaul/CONTRACT.md`.
- **External-AI integration seam = IN-PROCESS INJECTABLE `AiOpponentDriver`, no new route.** `src/lib/range-runtime/aiOpponent.ts` defines the typed seam: `AiMatchState { matchId, aiSide, difficulty, vaultCents, exploitsOpen, patchableFiles }`, `AiAction` (`{kind:'patch', file, content}` for a Blue AI | `{kind:'exploit', method, path, body?}` for a Red AI), `AiOpponentDriver { act(state) }`, the safe default `noopDriver` (`act: () => []`), and a process-global registry `registerAiDriver(matchId, driver)` / `resolveAiDriver(matchId)` (absent ⇒ `noopDriver`). The AI is built/scripted OUTSIDE this codebase; the repo ships only the seam.
- **Solo match = a standard 1v1.** `createSoloMatch(userId, side, difficulty)` (lobby.ts) creates a `match_sessions` row with `queue_mode='SOLO'`, `team_size=1`, `ai_side` = opposite of `side`, `ai_difficulty`, `timer_minutes=30`; the human's singleton team sits on `side` and a synthetic PII-free AI user (`AI-OPPONENT-<id>`, unique per match) on its own singleton team sits on `ai_side`. Plain users/teams/team_members inserts only — `account-schema.ts` is untouched — so `getMatchAccess`, `computeMvps`, `getMatchRoster`, the report and dashboard history all treat the AI side like a real opponent. `POST /api/matchmaking/solo` starts the target via `startMatch(sessionId, {userId, timeoutMs: 30*60000})`, exactly like a 1v1.
- **No disconnect/reconnect for the AI side.** The AI has no login and never heartbeats; `evaluateForfeit` treats a missing presence entry as "not out", so the AI side is never force-eliminated. (A human who disconnects in solo still forfeits, as in a 1v1.)
- **Driver invocation = scorer tick, solo only.** `scoreTick` calls `getSoloMatchInfo(sessionId)`; for a non-solo match it returns null and nothing AI-related runs. For a solo match the scorer builds `AiMatchState` from the current tick, awaits `resolveAiDriver(sessionId).act(state)`, and applies each action through the SAME mechanism attributed to the AI user: a patch via `patchTargetFile` + a BLUE `RANGE_PATCH_APPLIED` row (the Blue patch route's mechanism), an exploit via the container transport + a RED `RANGE_PROXY_REQUEST` row carrying the same `u`/`acct`/`fr`/`am`/`me` credit tags the proxy route logs. The patch call is injectable via a new `TickDeps.patch` (defaults to `patchTargetFile`) so DB-level tests exercise it without Docker.
- **Validation is identical; no privileged bypass.** Each action is validated exactly as the matching route validates it — patch: Blue-side only, file in `PATCHABLE_FILES`, non-empty content `<= MAX_PATCH_BYTES`; exploit: Red-side only, GET/POST, origin-form path regex. A failing action is dropped with no event and no target effect, the same outcome the route produces.
- **Difficulty persisted, not acted on.** `ai_difficulty` and `ai_side` are stored on the match and included in `AiMatchState`; this scaffold does not itself branch on difficulty (the external AI may).
