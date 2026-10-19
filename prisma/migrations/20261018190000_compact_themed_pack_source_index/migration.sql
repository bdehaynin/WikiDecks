-- Store source ranks in compact fixed-size arrays rather than one indexed row
-- per themed article. This keeps the complete multi-million-article index small.
CREATE TABLE IF NOT EXISTS "themed_pack_source_chunks" (
  "version" TEXT NOT NULL,
  "snapshotId" TEXT NOT NULL,
  "packSlug" TEXT NOT NULL,
  "rarity" "Rarity" NOT NULL,
  "chunkIndex" INTEGER NOT NULL,
  "sourceRanks" INTEGER[] NOT NULL,
  CONSTRAINT "themed_pack_source_chunks_pkey"
    PRIMARY KEY ("version", "snapshotId", "packSlug", "rarity", "chunkIndex")
);
