-- Themed boosters draw each card only from its primary pack.
--
-- An article tied between several equally near packs used to appear in every
-- one of them, so for example politicians (tied to History & Society and,
-- through people categories, to Nature & Environment) filled Nature packs.
-- These tables give each pack a dense rank space over only the articles whose
-- primary pack it is. The primary pack is the lexicographically first tied
-- slug, the same rule the cards trigger uses for "primaryThemedPackKey".
-- The full-membership tables stay as they are; openings fall back to them
-- when no primary ranks exist for the active version and snapshot.
BEGIN;

CREATE TABLE "themed_pack_primary_source_articles" (
  "version" TEXT NOT NULL,
  "snapshotId" TEXT NOT NULL,
  "packSlug" TEXT NOT NULL,
  "rarity" "Rarity" NOT NULL,
  "primaryRank" INTEGER NOT NULL,
  "sourceRank" INTEGER NOT NULL,
  CONSTRAINT "themed_pack_primary_source_articles_pkey"
    PRIMARY KEY ("version", "snapshotId", "packSlug", "rarity", "primaryRank")
);

CREATE TABLE "themed_pack_primary_source_counts" (
  "version" TEXT NOT NULL,
  "snapshotId" TEXT NOT NULL,
  "packSlug" TEXT NOT NULL,
  "rarity" "Rarity" NOT NULL,
  "articleCount" INTEGER NOT NULL,
  CONSTRAINT "themed_pack_primary_source_counts_pkey"
    PRIMARY KEY ("version", "snapshotId", "packSlug", "rarity")
);

-- Rebuilds the primary ranks of one taxonomy version and source snapshot from
-- the full-membership ranks. Returns the number of primary rows written.
CREATE FUNCTION rebuild_themed_pack_primary_ranks(p_version TEXT, p_snapshot_id TEXT)
RETURNS BIGINT AS $$
DECLARE
  written BIGINT;
BEGIN
  DELETE FROM "themed_pack_primary_source_articles"
    WHERE "version" = p_version AND "snapshotId" = p_snapshot_id;
  DELETE FROM "themed_pack_primary_source_counts"
    WHERE "version" = p_version AND "snapshotId" = p_snapshot_id;

  INSERT INTO "themed_pack_primary_source_articles"
    ("version", "snapshotId", "packSlug", "rarity", "primaryRank", "sourceRank")
  SELECT p_version, p_snapshot_id, article.primary_slug, article."rarity",
    (row_number() OVER (
      PARTITION BY article.primary_slug, article."rarity" ORDER BY article."sourceRank"
    ) - 1)::INTEGER,
    article."sourceRank"
  FROM (
    SELECT "rarity", "sourceRank", min("packSlug") AS primary_slug
    FROM "themed_pack_source_articles"
    WHERE "version" = p_version AND "snapshotId" = p_snapshot_id
    GROUP BY "rarity", "sourceRank"
  ) AS article;
  GET DIAGNOSTICS written = ROW_COUNT;

  INSERT INTO "themed_pack_primary_source_counts"
    ("version", "snapshotId", "packSlug", "rarity", "articleCount")
  SELECT p_version, p_snapshot_id, "packSlug", "rarity", count(*)::INTEGER
  FROM "themed_pack_primary_source_articles"
  WHERE "version" = p_version AND "snapshotId" = p_snapshot_id
  GROUP BY "packSlug", "rarity";

  RETURN written;
END;
$$ LANGUAGE plpgsql;

-- Build primary ranks for every loaded version and snapshot.
SELECT rebuild_themed_pack_primary_ranks(loaded."version", loaded."snapshotId")
FROM (
  SELECT DISTINCT "version", "snapshotId" FROM "themed_pack_source_counts"
) AS loaded;

COMMIT;
