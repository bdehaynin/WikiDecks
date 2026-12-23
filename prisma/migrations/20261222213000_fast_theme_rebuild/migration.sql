-- Rebuild a weekly theme's card list from category names instead of cards.
--
-- The old body ran both regular expressions over every category of every card:
-- 40 to 90 s per theme at 1.7M cards (December 2026), four themes a day, in a
-- job Vercel stops at 300 s. The catalogue grows by up to 500k cards a day, so
-- the job was about to be cut short, and next week's theme is built last: it
-- would have gone on sale empty.
--
-- Category names repeat across cards, so match the names once, then read the
-- cards that carry them off cards_categoryKeys_gin_idx: 2 to 10 s per theme.
-- category_set_stats leaves out a few names on purpose ("Christian
-- superheroes"); the pack taxonomy has those, so the two together find the
-- same cards as before (checked against that day's lists of Superheroes and
-- Video Games, 7,335 and 22,187 cards: none lost, none added).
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

  INSERT INTO "rotating_theme_cards" ("theme_slug", "card_id")
  SELECT p_slug, card."id"
  FROM "cards" AS card
  WHERE card."categoryKeys" && coalesce(theme_keys, ARRAY[]::TEXT[])
    AND NOT card."isSensitive"
  UNION
  SELECT p_slug, card."id"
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
