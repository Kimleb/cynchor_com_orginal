CREATE TABLE IF NOT EXISTS cynchor.range_target_matches (
  id TEXT PRIMARY KEY,
  match_session_id TEXT NOT NULL,
  container_id TEXT,
  network_id TEXT,
  status TEXT NOT NULL DEFAULT 'STARTING',
  vault_balance_cents INTEGER,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  timeout_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rtm_match_session
  ON cynchor.range_target_matches (match_session_id);
