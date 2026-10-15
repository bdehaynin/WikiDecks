-- Immutable, sorted browse pages; activation follows complete coverage verification.
CREATE TABLE catalogue_browse_snapshots (
  snapshot_id VARCHAR(32) PRIMARY KEY REFERENCES catalogue_index_snapshots(id),
  status TEXT NOT NULL CHECK (status IN ('building','ready')),
  content_sha256 CHAR(64) NOT NULL,
  article_count INTEGER NOT NULL CHECK (article_count > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE catalogue_browse_chunks (
  snapshot_id VARCHAR(32) NOT NULL REFERENCES catalogue_browse_snapshots(snapshot_id),
  sort TEXT NOT NULL CHECK (sort IN ('name','atk')),
  rarity VARCHAR(20) NOT NULL,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  card_count INTEGER NOT NULL CHECK (card_count BETWEEN 1 AND 1024),
  first_key TEXT COLLATE "C" NOT NULL,
  last_key TEXT COLLATE "C" NOT NULL,
  raw_bytes INTEGER NOT NULL CHECK (raw_bytes BETWEEN 1 AND 2097152),
  sha256 CHAR(64) NOT NULL,
  payload BYTEA NOT NULL,
  PRIMARY KEY(snapshot_id,sort,rarity,chunk_index),
  CHECK (first_key <= last_key)
);
CREATE INDEX catalogue_browse_first ON catalogue_browse_chunks(snapshot_id,sort,rarity,first_key);
CREATE INDEX catalogue_browse_last ON catalogue_browse_chunks(snapshot_id,sort,rarity,last_key);
