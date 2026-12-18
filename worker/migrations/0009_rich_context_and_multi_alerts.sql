-- Add device and network columns to open_events and clicks, and allow
-- per-link click alerts, new-viewer alerts, and re-open alerts in notification_jobs.
ALTER TABLE open_events ADD COLUMN device TEXT;
ALTER TABLE open_events ADD COLUMN network TEXT;
ALTER TABLE clicks ADD COLUMN device TEXT;
ALTER TABLE clicks ADD COLUMN network TEXT;

CREATE TABLE IF NOT EXISTS notification_jobs_v2 (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('open', 'open_new_viewer', 'reopen', 'click', 'reminder24', 'reminder48', 'reminder72')),
  due_at TEXT NOT NULL,
  next_attempt_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'cancelled', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  provider_id TEXT,
  sent_at TEXT,
  last_error TEXT,
  uncertain_since TEXT
);
INSERT OR IGNORE INTO notification_jobs_v2
  (id, message_id, kind, due_at, next_attempt_at, status, attempts, locked_until, provider_id, sent_at, last_error, uncertain_since)
SELECT id, message_id, kind, due_at, next_attempt_at, status, attempts, locked_until, provider_id, sent_at, last_error, uncertain_since
FROM notification_jobs;
DROP TABLE notification_jobs;
ALTER TABLE notification_jobs_v2 RENAME TO notification_jobs;
CREATE INDEX IF NOT EXISTS jobs_due ON notification_jobs(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS jobs_message_kind ON notification_jobs(message_id, kind);
