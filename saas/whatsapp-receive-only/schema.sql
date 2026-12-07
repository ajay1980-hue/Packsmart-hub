CREATE TABLE IF NOT EXISTS wa_test_receipts (
  trial_id TEXT PRIMARY KEY CHECK(length(trial_id)=36),
  event_digest TEXT NOT NULL CHECK(length(event_digest)=64),
  received_ms INTEGER NOT NULL CHECK(received_ms > 0)
) STRICT;
