CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  recipients TEXT NOT NULL,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  first_open_at TEXT,
  last_open_at TEXT,
  open_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS notification_jobs (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('open', 'reminder24', 'reminder48', 'reminder72')),
  due_at TEXT NOT NULL,
  next_attempt_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'cancelled', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  provider_id TEXT,
  sent_at TEXT,
  last_error TEXT,
  UNIQUE(message_id, kind)
);

CREATE INDEX IF NOT EXISTS jobs_due ON notification_jobs(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS messages_created ON messages(created_at DESC);
