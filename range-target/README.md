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
