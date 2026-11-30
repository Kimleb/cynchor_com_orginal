CREATE TABLE IF NOT EXISTS cynchor.player_preferences (
  user_id TEXT PRIMARY KEY,
  avatar_id TEXT NOT NULL DEFAULT 'sentinel-teal',
  avatar_data TEXT,
  notify_match INTEGER NOT NULL DEFAULT 1,
  notify_alerts INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
