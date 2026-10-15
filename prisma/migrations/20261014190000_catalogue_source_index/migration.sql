-- Compact immutable source snapshots. Activation is a separate atomic Preview-only operation.
BEGIN;
ALTER TABLE "cards" ADD COLUMN IF NOT EXISTS "stats_source_index_id" VARCHAR(32);
CREATE TABLE IF NOT EXISTS "catalogue_index_snapshots" (
  "id" VARCHAR(32) PRIMARY KEY,
  "status" TEXT NOT NULL DEFAULT 'loading' CHECK ("status" IN ('loading','ready')),
  "source_month" VARCHAR(7) NOT NULL,
  "article_dump_date" VARCHAR(8) NOT NULL,
  "window_start" DATE NOT NULL,
  "window_end" DATE NOT NULL,
  "eligible_articles" INTEGER NOT NULL CHECK ("eligible_articles" > 0),
  "chunk_size" INTEGER NOT NULL CHECK ("chunk_size" = 4096),
  "count_by_rarity" JSONB NOT NULL,
  "thresholds" JSONB NOT NULL,
  "sources_metadata" JSONB NOT NULL,
  "content_sha256" CHAR(64) NOT NULL,
  "compressed_bytes" BIGINT NOT NULL CHECK ("compressed_bytes" > 0),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "activated_at" TIMESTAMPTZ,
  CHECK ("window_end" - "window_start" = 29)
);

CREATE TABLE IF NOT EXISTS "catalogue_index_chunks" (
  "snapshot_id" VARCHAR(32) NOT NULL REFERENCES "catalogue_index_snapshots"("id") ON DELETE CASCADE,
  "rarity" TEXT NOT NULL CHECK ("rarity" IN ('COMMON','PC','RARE','SUPER_RARE','ULTRA_RARE','LEGENDARY')),
  "chunk_index" INTEGER NOT NULL CHECK ("chunk_index" >= 0),
  "card_count" SMALLINT NOT NULL CHECK ("card_count" BETWEEN 1 AND 4096),
  "raw_bytes" INTEGER NOT NULL CHECK ("raw_bytes" BETWEEN 1 AND 4194304),
  "sha256" CHAR(64) NOT NULL,
  "payload" BYTEA NOT NULL CHECK (OCTET_LENGTH("payload") BETWEEN 1 AND 4194304),
  PRIMARY KEY ("snapshot_id","rarity","chunk_index")
);

CREATE TABLE IF NOT EXISTS "catalogue_index_state" (
  "id" INTEGER PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
  "branch_key" TEXT NOT NULL DEFAULT 'vercel-preview' CHECK ("branch_key" = 'vercel-preview'),
  "active_snapshot_id" VARCHAR(32) REFERENCES "catalogue_index_snapshots"("id"),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO "catalogue_index_state" ("id") VALUES (1) ON CONFLICT DO NOTHING;
COMMIT;
