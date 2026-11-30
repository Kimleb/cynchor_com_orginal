# Cynchor Player Dashboard — Design Notes

## 1. Visual & Aesthetic Direction
The post-login Player Dashboard extends Cynchor's landing-page "operation" aesthetic rather than introducing a second visual language. All colors, surfaces, gradients, glows, radii, and typography are sourced from a single shared token layer:
- CSS variables in `src/styles/tokens.css` (imported by `src/app/globals.css`)
- Typed constants and progression thresholds in `src/lib/design-tokens.ts` (consumed by `tailwind.config.ts` and dashboard components)

### Semantic Color Usage
- **Canvas & Surfaces:** `#09090B` (`bg`) with `#111114` (`surface`) cards and `#17171B` (`surface-2`) nested panels, framed by `1px solid #26262C` (`border`).
- **Teal (`#17ABA9`):** Live/active states, Blue Team / defensive readiness, verified completions, and primary actions.
- **Coral/Orange (`#EA694B`):** Attention, in-progress states, streaks, and brand gradient highlights.
- **Danger Red (`#EF4444`):** Reserved strictly for Red Team offensive indicators and destructive actions (e.g. account deletion).

## 2. Persistent Shell & Navigation Architecture
Every post-login hub page (`/demo/dashboard`, `/demo/ranges`, `/demo/team`, `/demo/fintech`, `/demo/match-history`, `/demo/leaderboard`, `/demo/settings`) renders inside `DashboardShell`:
- **Top Header:** Consistent with the marketing header rhythm (`bg-surface/90 backdrop-blur-md border-b border-border`), featuring the Cynchor mark, range status indicator, and a player identity menu (avatar thumbnail, `@username`, rank badge, and dropdown for **Settings** and **Log out**).
- **Sidebar / Mobile Nav:** Persistent desktop sidebar (`Home`, `Ranges / Levels`, `Team`, `Match History`, `Leaderboard`, `Settings`) that collapses into a mobile bottom navigation bar and drawer on narrow viewports.

## 3. Rank Tiers & XP Thresholds
Total XP is computed strictly from real database records (`range_scores` points + `audit_logs` range actions: `+50 XP` per `RANGE_EXPLOIT_LANDED`, `+40 XP` per `RANGE_PATCH_APPLIED`, `+100 XP` per match win). New players with zero activity start at `0 XP`.

| Rank Tier | XP Threshold | Accent |
| :--- | :--- | :--- |
| **Recruit** | 0 – 249 XP | Muted |
| **Operative** | 250 – 999 XP | Teal |
| **Specialist** | 1,000 – 2,499 XP | Teal |
| **Veteran** | 2,500+ XP | Coral |

## 4. Skill Matrix Calculation (6 Real Categories)
The 6-axis Skill Matrix maps directly to the vulnerability and defense classes taught by the range. Each axis scales from `0` to `100` (with `0` shown honestly when no real events exist):

| Category | Real Data Source | Formula (capped at 100) |
| :--- | :--- | :--- |
| **Recon** | `match_sessions` participated + `RANGE_CONTAINER_LOG` / match starts | `min(100, matchesPlayed * 20)` |
| **SQL Injection** | `audit_logs` (`RANGE_EXPLOIT_LANDED` with `exploit=sqli-login`) + Level 1 completion in `level_progress` | `min(100, sqliCount * 25 + (level1Done ? 25 : 0))` |
| **Access Control / IDOR** | `audit_logs` (`idor-account`, `open-admin`) + Level 2 completion | `min(100, idorCount * 25 + (level2Done ? 25 : 0))` |
| **Business Logic** | `audit_logs` (`negative-transfer`) + Level 3 completion | `min(100, logicCount * 25 + (level3Done ? 25 : 0))` |
| **Auth / Session** | `audit_logs` (`RANGE_PATCH_APPLIED`, `RANGE_EXPLOIT_BLOCKED`) | `min(100, patchCount * 20 + blockedCount * 10)` |
| **Post-Exploit / Chaining** | `audit_logs` (`vault-sweep`) + Level 4 completion | `min(100, chainCount * 30 + (level4Done ? 40 : 0))` |

## 5. Data Backing Per Section
- **Identity Card & Quick Stats:** `users` (username, role, experience_level), `player_preferences` (avatar_id), `teams` + `team_members` (current squad), `match_sessions` + `range_scores` + `audit_logs` (XP, matches played, win rate, win streak).
- **Continue Panel:** Live `teams` + `team_members` + active `match_sessions` state (`Create team` / `Join team` / `Waiting for squad` / `Enter live lobby`).
- **Named Achievements:** Derived from real `audit_logs` counts (e.g., *First Breach*, *Lateral Access*, *Ledger Anomaly*, *Admin Escalation*, *Vault Drainer*, *Zero-Day Patcher*).
- **Ranges / Levels:** `RANGE_LEVELS` config + `level_progress` + `range_scores` leaderboards.
- **Team:** Existing `/api/teams` + `SquadChat` + `TeamRoster` logic.
- **Match History:** `match_sessions` joined with `teams`, `range_target_matches`, and `RANGE_MATCH_ENDED` audit rows, linking to `/range/match/[matchId]/report` when available.
- **Leaderboard:** `buildLeaderboard()` from `src/lib/range-runtime/reports.ts` (real finished range matches and scored actions).
- **Settings:** `player_preferences` table (PII-free avatar selection/upload and notification toggles) + `users` (username/password updates and account deletion).
