-- Keep each card's rarity in a weekly theme's list. The shop counts a theme per
-- rarity and an opening draws within one, and both looked up every card of the
-- theme to know its rarity: 6 s for Video Games (22,187 cards) when they are not
-- in memory, and the theme goes on sale in January.
-- The list holds about 35,000 rows, so filling the column takes seconds.
ALTER TABLE "rotating_theme_cards" ADD COLUMN IF NOT EXISTS "rarity" "Rarity";

UPDATE "rotating_theme_cards" AS member
SET "rarity" = card."rarity"
FROM "cards" AS card
WHERE card."id" = member."card_id" AND member."rarity" IS NULL;

ALTER TABLE "rotating_theme_cards" ALTER COLUMN "rarity" SET NOT NULL;

CREATE INDEX IF NOT EXISTS "rotating_theme_cards_theme_slug_rarity_card_id_idx"
  ON "rotating_theme_cards" ("theme_slug", "rarity", "card_id");

-- Same function as the previous migration, now also writing the rarity.
CREATE OR REPLACE FUNCTION rebuild_rotating_theme_cards(
  p_slug TEXT,
  p_include TEXT,
  p_exclude TEXT,
  p_rule_hash TEXT
) RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  written INTEGER;
  theme_keys TEXT[];
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('rotating_theme:' || p_slug));

  -- Same folding as cards."categoryKeys".
  SELECT array_agg(DISTINCT lower(btrim(replace(known.name, '_', ' '))))
  INTO theme_keys
  FROM (
    SELECT category AS name FROM "category_set_stats"
    WHERE category ~* p_include
      AND (coalesce(p_exclude, '') = '' OR category !~* p_exclude)
    UNION ALL
    SELECT "categoryKey" FROM "themed_pack_category_lookup"
    WHERE "categoryKey" ~* p_include
      AND (coalesce(p_exclude, '') = '' OR "categoryKey" !~* p_exclude)
  ) AS known;

  DELETE FROM "rotating_theme_cards" WHERE "theme_slug" = p_slug;

  INSERT INTO "rotating_theme_cards" ("theme_slug", "card_id", "rarity")
  SELECT p_slug, card."id", card."rarity"
  FROM "cards" AS card
  WHERE card."categoryKeys" && coalesce(theme_keys, ARRAY[]::TEXT[])
    AND NOT card."isSensitive"
  UNION
  SELECT p_slug, card."id", card."rarity"
  FROM "rotating_theme_import_queue" AS queued
  JOIN "cards" AS card ON card."wikiTitle" = queued."wiki_title"
  WHERE queued."theme_slug" = p_slug
    AND NOT card."isSensitive";
  GET DIAGNOSTICS written = ROW_COUNT;

  INSERT INTO "rotating_theme_builds" ("theme_slug", "rule_hash", "card_count", "built_at")
  VALUES (p_slug, p_rule_hash, written, CURRENT_TIMESTAMP)
  ON CONFLICT ("theme_slug") DO UPDATE
    SET "rule_hash" = EXCLUDED."rule_hash",
        "card_count" = EXCLUDED."card_count",
        "built_at" = EXCLUDED."built_at";

  RETURN written;
END;
$$;
