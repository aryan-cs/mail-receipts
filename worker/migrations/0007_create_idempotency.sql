-- Idempotent message creation. The compose client sends a stable
-- client_request_id per (draft, content fingerprint) so a timed-out create
-- that committed server-side replays the same record instead of creating a
-- duplicate pending record on retry. NULL for messages created without a
-- key; SQLite treats NULLs as distinct in the unique index.
ALTER TABLE messages ADD COLUMN client_request_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS messages_client_request ON messages(client_request_id);
