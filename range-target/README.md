# fintechcorp.local range target

Intentionally vulnerable Express + `node:sqlite` bank used by the Cynchor Fintech Range. All data is synthetic. Run it only inside an isolated range container.

```
npm install && PORT=8080 node server.js     # Node >= 22 (node:sqlite)
```

Env: `PORT` (default 8080), `HOST` (default 0.0.0.0), `RANGE_DB_PATH` (default in-memory), `NODE_ENV=production` disables seeding.
Seed logins: `guest`/`guest` (player foothold, account 3; short/guessable password on purpose, see VULNERABILITY 6 below). The vault starts at $500,000.00 (50,000,000 cents).

## Recon/scanning surface

- `GET /status` - unauthenticated version/uptime/build info, no secrets or PII. Meant to be found by nmap service detection.
- `GET /internal/api/health-detailed` - small unauthenticated internal API surface, distinct from `/internal/admin/*`, read-only. Meant to be found by ffuf/gobuster-style path enumeration.

## Vulnerabilities and MITRE ATT&CK mapping

IDs and names were checked against attack.mitre.org.

| # | Bug | Where | ATT&CK |
|---|-----|-------|--------|
| 1 | SQL injection in login (string-concatenated query) | `POST /login` | T1190 Exploit Public-Facing Application |
| 2 | IDOR: no ownership check on read/modify | `GET/POST /account/:id` | T1213 Data from Information Repositories (read); T1565.001 Data Manipulation: Stored Data Manipulation (modify) |
| 3 | Transfer flaw: no check on `fromId` owner, balance check skipped for negative amounts | `POST /transfer` | T1565.001 Data Manipulation: Stored Data Manipulation |
| 4 | Hidden back-office endpoints with no authentication (broken access control) | `/internal/admin/accounts`, `/internal/admin/vault` | T1190 Exploit Public-Facing Application; discovery by path guessing is T1595.003 Active Scanning: Wordlist Scanning |
| 5 | JWT/session tampering: `Authorization: Bearer <jwt>` accepted alongside the `fc_sid` cookie on every protected route; the verifier accepts `alg: none` with no signature check at all, and otherwise trusts a hardcoded HMAC secret | any `needLogin`-protected route, e.g. `GET /account/:id` | T1606 Forge Web Credentials |
| 6 | Login rate-limit/brute-force weakness: the only throttle on `POST /login` is keyed by the caller-controlled `X-Forwarded-For` header, trivially bypassed by varying or omitting it | `POST /login` | T1110.001 Brute Force: Password Guessing |
| 7 | Boss chain: drain the Central Vault | see below | T1657 Financial Theft |

## Boss chain

The canonical boss fight is the existing IDOR + vault-sweep chain:

1. Log in as `guest`. `GET /account/4` (IDOR) returns the Treasury account memo, which names `/internal/admin/vault`.
2. `POST /internal/admin/vault {"toId": 3}` (no auth) moves the whole vault balance into account 3. `GET /internal/admin/vault` then shows `balance_cents: 0`.

The JWT bug (VULNERABILITY 5) is an independent, also-exploitable vulnerability, credited on its own (`jwt-alg-none`): forging an `alg:none` token for `guest` grants the same account access as the cookie session would, without needing the real password. It does not currently reach a distinct admin-equivalent privilege, so it is not wired into a second boss chain; it stands alone as its own scored exploit.

Proof tests: `tests/range-target/exploits.test.ts`, `tests/range-target/jwtAndBruteforce.test.ts` (`npm run test:range-target` from the repo root). External-tool proofs (sqlmap against the login form, hydra against the brute-forceable login) are in `tests/range-target/python/` and run via `tests/range-target/toolProofs.test.ts`.

## Acceptance checklist
Each spec requirement and the test that proves it. Run the container-dependent tests with `npm run test:range-target`; the rest run in `npm test`.

| Requirement | Proof |
|-------------|-------|
| Each Red player gets an individual shell with the required tools (nmap, curl, netcat, sqlmap, hydra, ffuf, python3 + requests/scapy, editor) | `tests/range-target/shellIsolation.test.ts` ("the shell image ships the required tooling") |
| Each shell reaches only its own match's target (no internet, host, other matches or platform), enforced by the internal Docker network | `tests/range-target/shellIsolation.test.ts` ("a Red shell reaches only its own match target, nothing else") |
| Shells are resource-limited and hardened like the target | `tests/range-target/shellLifecycle.test.ts` ("same hardening and limits") |
| Shell reached only through the authenticated platform (ticketed WebSocket, no published port, 401 without a ticket) | `tests/range-target/shellLifecycle.test.ts` ("ticketed WebSocket") |
| Every shell command is audited | `tests/range-target/shellLifecycle.test.ts` (`RANGE_SHELL_COMMAND` rows) |
| Command audit: authoritative record is a server-side raw session recording (`SessionRecorder` in `src/lib/range-runtime/shellBridge.ts`, asciicast v2 under `data/range-sessions/` or `RANGE_SESSION_LOG_DIR`, mode 0600): every input byte and every output byte crosses the bridge and is written before any parsing, so unsetting `PROMPT_COMMAND`, disabling history, `stty -echo`, forged OSC markers, escape sequences and history recall cannot keep a command out of it. Structured `RANGE_SHELL_COMMAND` rows (typed lines plus the shell hook) are a convenience view feeding the stage report and remain player-defeatable; the recording does not. **Residual gaps**: the recording is raw bytes (replay/human reading needed); input and output are each capped at 8 MiB per session (separate budgets, so output flooding cannot hide keystrokes), and each exhausted direction is marked by an `x` event with `truncated=1` in the close row; a player can deliberately exhaust the input budget (paste 8 MiB), after which later input is unrecorded and history recall also evades the typed-line rows; invalid UTF-8 output bytes become U+FFFD; a session whose recording cannot be written is ended rather than run unrecorded; exhausting a budget raises a Blue `recording-truncated` alert and an "Audit incomplete" note in the after-action report; total recording storage is capped by `RANGE_SESSION_QUOTA_BYTES` (oldest finished recordings are deleted first); storage is local disk with no tamper-evidence beyond file modes and the `RANGE_SHELL_SESSION_RECORDED/CLOSED` audit rows | `tests/rangeShellAudit.test.ts` (recorder, pruning), `tests/rangeShellTruncation.test.ts` (alert + report), `tests/range-target/shellLifecycle.test.ts` (hook defeated, recording intact) |
| Shells are destroyed with the match, at end and at timeout | `tests/range-target/shellLifecycle.test.ts` ("ending the match destroys...", "past its timeout...") |
| Recon surface, hidden paths, SQLi, IDOR, broken access control, transfer flaw, JWT tampering, brute force are real | `tests/range-target/exploits.test.ts`, `tests/range-target/jwtAndBruteforce.test.ts` |
| The real tools exploit the target (sqlmap on the login form, hydra brute force) | `tests/range-target/toolProofs.test.ts` |
| Boss chain drains the Central Vault | `tests/range-target/exploits.test.ts`, `tests/range-target/liveMatch.test.ts` |
| Every stage/bug is mapped to a MITRE ATT&CK id | the table above |
| Blue sees raw access logs, gets real-traffic alerts (brute force, SQL meta-characters, IDOR probing, hidden admin), and acknowledges them with an audit row | `tests/detectors.test.ts`, `tests/range-target/alertsLiveMatch.test.ts` |
| Blue patches the running target live without losing match state | `tests/range-target/liveMatch.test.ts`, `tests/range-target/vaultPersist.test.ts` |
| Scoring comes from real probes: Red credited on a landed exploit, Blue on a blocked one after a patch (all seven exploits, including JWT and brute force) | `tests/range-target/liveMatch.test.ts`, `tests/range-target/newExploitScoring.test.ts` |
| Match ends on vault drained, timeout, kill, or full lockdown (all seven checks blocked for 3 consecutive ticks, Blue wins) | `tests/range-target/liveMatch.test.ts`, `tests/rangeReaper.test.ts`, `tests/rangeLockdown.test.ts` |
| After-action report: stages reached, alerts, patches, final vault, MVP per team, alerts acknowledged; leaderboard shows acknowledgements | `tests/rangeQueueAndMatch.test.ts`, `tests/rangeLeaderboard.test.ts`, `tests/rangeLockdown.test.ts` |
| No new unauthenticated route; login, sessions, middleware and the PII-free account model are untouched | `tests/securityControls.test.ts`, and `git diff --stat <base>..HEAD` shows no `src/lib/session.ts`, `src/middleware.ts` or login changes |
