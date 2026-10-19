-- Use a versioned routine so older Previews cannot replace these rules.
CREATE OR REPLACE FUNCTION assign_card_themed_pack_memberships_v4() RETURNS trigger AS $$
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
  NEW."themeAssignmentVersion" := active_version;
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

  WITH category_support AS (
    SELECT lookup."categoryKey", unnest(lookup."packSlugs") AS pack_slug
    FROM unnest(NEW."categoryKeys") AS card_category(category_key)
    JOIN "themed_pack_category_lookup" AS lookup
      ON lookup."version" = active_version
     AND lookup."categoryKey" = card_category.category_key
    WHERE lookup."distance" = nearest_distance
  ), theme_support AS (
    SELECT pack_slug, count(DISTINCT "categoryKey") AS votes
    FROM category_support GROUP BY pack_slug
  )
  SELECT COALESCE(array_agg(pack_slug ORDER BY pack_slug), ARRAY[]::TEXT[])
    INTO NEW."themedPackKeys"
  FROM theme_support
  WHERE votes * 2 >= (SELECT MAX(votes) FROM theme_support);

  NEW."primaryThemedPackKey" := NEW."themedPackKeys"[1];
  NEW."themeAssignmentVersion" := active_version;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS "cards_assign_themed_pack_memberships" ON "cards";
DROP TRIGGER IF EXISTS "cards_assign_themed_pack_memberships_v4" ON "cards";
CREATE TRIGGER "cards_assign_themed_pack_memberships_v4"
BEFORE INSERT OR UPDATE OF "categories" ON "cards"
FOR EACH ROW EXECUTE FUNCTION assign_card_themed_pack_memberships_v4();
