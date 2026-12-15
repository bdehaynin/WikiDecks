-- Fill the commons of the weekly rotating themes.
--
-- The daily catalogue import walks Wikipedia from the rarest articles down, so
-- few Common and Uncommon cards exist yet and a narrow theme can hold only a
-- handful of them. Before it walks the index, the import now lists the members
-- of each upcoming theme's own categories on Wikipedia, queues the articles that
-- have no card yet, and imports those first. Most of them are little-read
-- articles, so they become Commons and Uncommons of that theme.

CREATE TABLE "rotating_theme_import_queue" (
  "theme_slug"      TEXT NOT NULL,
  "wiki_title"      TEXT NOT NULL,
  -- The theme category the article was listed under.
  "source_category" TEXT NOT NULL,
  "queued_at"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Set when the import picks the article, whether or not it became a card.
  "attempted_at"    TIMESTAMP(3),
  CONSTRAINT "rotating_theme_import_queue_pkey" PRIMARY KEY ("theme_slug", "wiki_title")
);

CREATE INDEX "rotating_theme_import_queue_attempted_at_queued_at_idx"
  ON "rotating_theme_import_queue"("attempted_at", "queued_at");

CREATE INDEX "rotating_theme_import_queue_wiki_title_idx"
  ON "rotating_theme_import_queue"("wiki_title");

-- A card imported for a theme belongs to it even when none of the (at most 20)
-- categories kept on its card names the theme: it was found in that theme's
-- category on Wikipedia.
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
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('rotating_theme:' || p_slug));

  DELETE FROM "rotating_theme_cards" WHERE "theme_slug" = p_slug;

  INSERT INTO "rotating_theme_cards" ("theme_slug", "card_id")
  SELECT p_slug, card."id"
  FROM "cards" AS card
  WHERE NOT card."isSensitive"
    AND EXISTS (
      SELECT 1
      FROM unnest(card."categories") AS category
      WHERE category ~* p_include
        AND (coalesce(p_exclude, '') = '' OR category !~* p_exclude)
    )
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

-- The import worker reads which themes are built and which categories their
-- cards carry, queues articles, and marks the ones it picked. It still cannot
-- change a theme's card list.
GRANT SELECT ON rotating_theme_cards, rotating_theme_builds TO wikidecks_catalogue_worker;
GRANT SELECT, INSERT, UPDATE ON rotating_theme_import_queue TO wikidecks_catalogue_worker;
