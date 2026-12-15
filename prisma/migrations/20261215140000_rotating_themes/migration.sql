-- Weekly rotating themed boosters.
--
-- A rotating theme is a narrow subject (Dinosaurs, Ancient Rome...) defined in
-- code by category-name patterns (src/lib/packs/rotation.ts). Its card list is
-- materialised here from the cards that already exist, so an opening draws
-- from a small indexed table instead of scanning every card's categories.

CREATE TABLE "rotating_theme_cards" (
  "theme_slug" TEXT NOT NULL,
  "card_id"    TEXT NOT NULL,
  CONSTRAINT "rotating_theme_cards_pkey" PRIMARY KEY ("theme_slug", "card_id"),
  CONSTRAINT "rotating_theme_cards_card_id_fkey" FOREIGN KEY ("card_id")
    REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "rotating_theme_cards_card_id_idx" ON "rotating_theme_cards"("card_id");

CREATE TABLE "rotating_theme_builds" (
  "theme_slug" TEXT NOT NULL,
  "rule_hash"  TEXT NOT NULL,
  "card_count" INTEGER NOT NULL,
  "built_at"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rotating_theme_builds_pkey" PRIMARY KEY ("theme_slug")
);

-- Rebuild one theme's card list from category-name patterns (case-insensitive
-- regular expressions). A card belongs when one of its categories matches
-- p_include and that same category does not match p_exclude. Sensitive cards
-- are left out. Runs as one statement, so readers see the old list until the
-- new one is complete.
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
    );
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
