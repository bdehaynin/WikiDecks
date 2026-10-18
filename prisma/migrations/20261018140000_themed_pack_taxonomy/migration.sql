-- Add versioned category-graph memberships for the permanent themed boosters.
BEGIN;

ALTER TABLE "cards"
  ADD COLUMN "themedPackKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "themeAssignmentVersion" TEXT,
  ADD COLUMN "primaryThemedPackKey" TEXT;

CREATE INDEX "cards_themedPackKeys_gin_idx"
  ON "cards" USING GIN ("themedPackKeys");
CREATE INDEX "cards_primaryThemedPackKey_idx"
  ON "cards" ("primaryThemedPackKey");

CREATE TABLE "themed_pack_category_lookup" (
  "version" TEXT NOT NULL,
  "categoryKey" TEXT NOT NULL,
  "distance" INTEGER NOT NULL,
  "packSlugs" TEXT[] NOT NULL,
  CONSTRAINT "themed_pack_category_lookup_pkey" PRIMARY KEY ("version", "categoryKey")
);

CREATE TABLE "themed_pack_taxonomy_state" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "activeVersion" TEXT,
  CONSTRAINT "themed_pack_taxonomy_state_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "themed_pack_taxonomy_state_singleton_check" CHECK ("id" = 1)
);
INSERT INTO "themed_pack_taxonomy_state" ("id", "activeVersion") VALUES (1, NULL);

-- A compact lookup from a theme-local rank to a rarity-local source-index
-- rank. This lets packs draw from articles that have no cards row yet.
CREATE TABLE "themed_pack_source_articles" (
  "version" TEXT NOT NULL,
  "snapshotId" TEXT NOT NULL,
  "packSlug" TEXT NOT NULL,
  "rarity" "Rarity" NOT NULL,
  "themeRank" INTEGER NOT NULL,
  "sourceRank" INTEGER NOT NULL,
  CONSTRAINT "themed_pack_source_articles_pkey"
    PRIMARY KEY ("version", "snapshotId", "packSlug", "rarity", "themeRank")
);

CREATE TABLE "themed_pack_source_counts" (
  "version" TEXT NOT NULL,
  "snapshotId" TEXT NOT NULL,
  "packSlug" TEXT NOT NULL,
  "rarity" "Rarity" NOT NULL,
  "articleCount" INTEGER NOT NULL,
  CONSTRAINT "themed_pack_source_counts_pkey"
    PRIMARY KEY ("version", "snapshotId", "packSlug", "rarity")
);

CREATE FUNCTION assign_card_themed_pack_memberships() RETURNS trigger AS $$
DECLARE
  active_version TEXT;
  nearest_distance INTEGER;
BEGIN
  NEW."categoryKeys" := ARRAY(
    SELECT lower(btrim(replace(category, '_', ' ')))
    FROM unnest(COALESCE(NEW."categories", ARRAY[]::TEXT[])) AS values_table(category)
    WHERE btrim(category) <> ''
  );
  NEW."themedPackKeys" := ARRAY[]::TEXT[];
  NEW."primaryThemedPackKey" := NULL;
  NEW."themeAssignmentVersion" := NULL;

  SELECT "activeVersion" INTO active_version
  FROM "themed_pack_taxonomy_state" WHERE "id" = 1;
  IF active_version IS NULL OR cardinality(NEW."categoryKeys") = 0 THEN
    RETURN NEW;
  END IF;

  SELECT MIN(lookup."distance") INTO nearest_distance
  FROM unnest(NEW."categoryKeys") AS card_category(category_key)
  JOIN "themed_pack_category_lookup" AS lookup
    ON lookup."version" = active_version
   AND lookup."categoryKey" = card_category.category_key;

  IF nearest_distance IS NULL THEN
    NEW."themeAssignmentVersion" := active_version;
    RETURN NEW;
  END IF;

  SELECT COALESCE(array_agg(assigned.pack_slug ORDER BY assigned.pack_slug), ARRAY[]::TEXT[])
    INTO NEW."themedPackKeys"
  FROM (
    SELECT DISTINCT unnest(lookup."packSlugs") AS pack_slug
    FROM unnest(NEW."categoryKeys") AS card_category(category_key)
    JOIN "themed_pack_category_lookup" AS lookup
      ON lookup."version" = active_version
     AND lookup."categoryKey" = card_category.category_key
    WHERE lookup."distance" = nearest_distance
  ) AS assigned;

  NEW."primaryThemedPackKey" := NEW."themedPackKeys"[1];
  NEW."themeAssignmentVersion" := active_version;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "cards_normalize_category_keys" ON "cards";
DROP TRIGGER IF EXISTS "cards_assign_themed_pack_memberships" ON "cards";
CREATE TRIGGER "cards_assign_themed_pack_memberships"
  BEFORE INSERT OR UPDATE OF "categories" ON "cards"
  FOR EACH ROW EXECUTE FUNCTION assign_card_themed_pack_memberships();

COMMIT;
