-- Promote the scheduled source-index importer from lightweight previews to
-- complete playable Card rows while retaining a separate resumable cursor.
BEGIN;

ALTER TABLE catalogue_enrichment_state
  ADD COLUMN IF NOT EXISTS card_tier_position INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS card_cursor_key TEXT,
  ADD COLUMN IF NOT EXISTS incomplete_cursor_title TEXT,
  ADD COLUMN IF NOT EXISTS incomplete_backfill_complete BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS cards_inserted BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cards_updated BIGINT NOT NULL DEFAULT 0;

-- The dedicated worker may write game-card data and the derived rows maintained
-- by cards triggers. It still cannot read or mutate player accounts/ownership.
GRANT SELECT, INSERT, UPDATE ON cards TO wikidecks_catalogue_worker;
GRANT SELECT, UPDATE ON pack_draw_counters TO wikidecks_catalogue_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON pack_draw_slots TO wikidecks_catalogue_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON category_set_stats TO wikidecks_catalogue_worker;

COMMIT;
