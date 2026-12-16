-- Additive headers/timezone support for threaded sender-only notifications.
ALTER TABLE messages ADD COLUMN rfc_message_id TEXT;

-- Recreate notification_jobs so first-click email alerts can use kind 'click'.
-- UNIQUE(message_id, kind) keeps one click alert per message (later clicks
-- still update counts, the timeline, and desktop notifications).
CREATE TABLE IF NOT EXISTS notification_jobs_new (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('open', 'click', 'reminder24', 'reminder48', 'reminder72')),
  due_at TEXT NOT NULL,
  next_attempt_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'cancelled', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  provider_id TEXT,
  sent_at TEXT,
  last_error TEXT,
  uncertain_since TEXT,
  UNIQUE(message_id, kind)
);
INSERT OR IGNORE INTO notification_jobs_new
  (id, message_id, kind, due_at, next_attempt_at, status, attempts, locked_until, provider_id, sent_at, last_error, uncertain_since)
SELECT id, message_id, kind, due_at, next_attempt_at, status, attempts, locked_until, provider_id, sent_at, last_error, uncertain_since
FROM notification_jobs;
DROP TABLE notification_jobs;
ALTER TABLE notification_jobs_new RENAME TO notification_jobs;
CREATE INDEX IF NOT EXISTS jobs_due ON notification_jobs(status, next_attempt_at);

-- Detected browser locale/timezone are stored as plain settings rows.
-- Empty values mean the Worker falls back to UTC/en-US formatting.
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('notify_timezone', '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('notify_locale', '', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
