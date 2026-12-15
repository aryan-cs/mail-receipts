-- Link destination tokens created with a message. The public redirect
-- endpoint resolves a token, records the click, then redirects.
CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS links_message ON links(message_id, created_at);

-- One row per recorded link click.
CREATE TABLE IF NOT EXISTS clicks (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  link_id TEXT REFERENCES links(id) ON DELETE SET NULL,
  url TEXT NOT NULL,
  clicked_at TEXT NOT NULL,
  user_agent TEXT,
  ip_hash TEXT
);
CREATE INDEX IF NOT EXISTS clicks_message ON clicks(message_id, clicked_at DESC);
CREATE INDEX IF NOT EXISTS clicks_link ON clicks(link_id, clicked_at DESC);

-- One row per recorded pixel open, so detail views can show a real timeline.
CREATE TABLE IF NOT EXISTS open_events (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  opened_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS open_events_message ON open_events(message_id, opened_at);

-- Email templates saved through the side panel and applied in compose.
CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  subject TEXT,
  body_html TEXT,
  body_text TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- User preferences: global tracking, link tracking and reminder toggles.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('global_tracking_enabled', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('link_tracking_enabled', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('reminder_24_enabled', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('reminder_48_enabled', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('reminder_72_enabled', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
