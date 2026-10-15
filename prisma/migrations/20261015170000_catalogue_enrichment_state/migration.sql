-- One durable cursor/quota/backoff record per immutable source snapshot.
CREATE TABLE catalogue_enrichment_state (
  snapshot_id VARCHAR(32) PRIMARY KEY REFERENCES catalogue_index_snapshots(id),
  tier_position INTEGER NOT NULL DEFAULT 0 CHECK(tier_position BETWEEN 0 AND 6),
  cursor_key TEXT,
  status TEXT NOT NULL DEFAULT 'idle' CHECK(status IN ('idle','running','budget','daily-limit','backoff','storage-paused','complete','error')),
  processed BIGINT NOT NULL DEFAULT 0 CHECK(processed >= 0),
  inserted BIGINT NOT NULL DEFAULT 0 CHECK(inserted >= 0),
  unavailable BIGINT NOT NULL DEFAULT 0 CHECK(unavailable >= 0),
  daily_date DATE NOT NULL DEFAULT (NOW() AT TIME ZONE 'UTC')::date,
  daily_attempted INTEGER NOT NULL DEFAULT 0 CHECK(daily_attempted BETWEEN 0 AND 1000),
  retry_at TIMESTAMPTZ,
  last_error VARCHAR(300),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
