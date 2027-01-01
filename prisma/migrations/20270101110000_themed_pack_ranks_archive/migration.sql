-- The eight broad themed packs left the shop in December 2026 and nothing reads their ranks any
-- more: 3.1 GB for 16.5 million rows of two useful numbers each. Keep those numbers as arrays in
-- one small table, check the copy against the originals, then drop the originals. Any difference
-- raises an error, which undoes the whole migration and leaves the tables as they were.
--
-- `themed_pack_category_lookup` and `themed_pack_taxonomy_state` stay: the cards trigger reads them.
BEGIN;

SET LOCAL lock_timeout = '10s';

LOCK TABLE
  "themed_pack_source_articles",
  "themed_pack_source_counts",
  "themed_pack_primary_source_articles",
  "themed_pack_primary_source_counts"
IN ACCESS EXCLUSIVE MODE;

-- Element n of "sourceRanks" is the source rank of rank "firstRank" + n. Ranks are dense, so
-- 10,000 of them make one row.
CREATE TABLE "themed_pack_rank_archive" (
  "version" TEXT NOT NULL,
  "snapshotId" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "packSlug" TEXT NOT NULL,
  "rarity" "Rarity" NOT NULL,
  "firstRank" INTEGER NOT NULL,
  "sourceRanks" INTEGER[],
  CONSTRAINT "themed_pack_rank_archive_pkey"
    PRIMARY KEY ("version", "snapshotId", "scope", "packSlug", "rarity", "firstRank")
);

INSERT INTO "themed_pack_rank_archive"
SELECT "version", "snapshotId", 'all', "packSlug", "rarity",
  "themeRank" / 10000 * 10000, array_agg("sourceRank" ORDER BY "themeRank")
FROM "themed_pack_source_articles"
GROUP BY "version", "snapshotId", "packSlug", "rarity", "themeRank" / 10000;

INSERT INTO "themed_pack_rank_archive"
SELECT "version", "snapshotId", 'primary', "packSlug", "rarity",
  "primaryRank" / 10000 * 10000, array_agg("sourceRank" ORDER BY "primaryRank")
FROM "themed_pack_primary_source_articles"
GROUP BY "version", "snapshotId", "packSlug", "rarity", "primaryRank" / 10000;

-- Read the copy back row by row and compare it with the originals: same number of rows, and the
-- same sum of a 64-bit hash of every (rank, source rank) pair, for each pack and rarity.
DO $$
DECLARE
  differences BIGINT;
BEGIN
  WITH original AS (
    SELECT "version", "snapshotId", 'all' AS "scope", "packSlug", "rarity", count(*) AS ranks,
      sum(hashint8extended("themeRank"::bigint << 32 | "sourceRank", 0)) AS fingerprint
    FROM "themed_pack_source_articles" GROUP BY 1, 2, 4, 5
    UNION ALL
    SELECT "version", "snapshotId", 'primary', "packSlug", "rarity", count(*),
      sum(hashint8extended("primaryRank"::bigint << 32 | "sourceRank", 0))
    FROM "themed_pack_primary_source_articles" GROUP BY 1, 2, 4, 5
  ), copied AS (
    SELECT archive."version", archive."snapshotId", archive."scope", archive."packSlug",
      archive."rarity", count(*) AS ranks,
      sum(hashint8extended(
        (archive."firstRank" + item.position - 1) << 32 | item."sourceRank", 0
      )) AS fingerprint
    FROM "themed_pack_rank_archive" AS archive,
      unnest(archive."sourceRanks") WITH ORDINALITY AS item("sourceRank", position)
    GROUP BY 1, 2, 3, 4, 5
  )
  SELECT count(*) INTO differences
  FROM original FULL JOIN copied
    USING ("version", "snapshotId", "scope", "packSlug", "rarity")
  WHERE original.ranks IS DISTINCT FROM copied.ranks
    OR original.fingerprint IS DISTINCT FROM copied.fingerprint;

  IF differences > 0 THEN
    RAISE EXCEPTION 'The themed rank copy differs for % pack and rarity groups', differences;
  END IF;
END;
$$;

DROP FUNCTION rebuild_themed_pack_primary_ranks(TEXT, TEXT);
DROP TABLE "themed_pack_source_articles";
DROP TABLE "themed_pack_source_counts";
DROP TABLE "themed_pack_primary_source_articles";
DROP TABLE "themed_pack_primary_source_counts";

COMMIT;
