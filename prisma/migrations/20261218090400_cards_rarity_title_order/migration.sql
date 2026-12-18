-- One statement per migration: CONCURRENTLY cannot run inside a transaction, and it
-- keeps card reads and the importer's inserts going while the index builds.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "cards_rarity_displayTitle_id_idx" ON "cards" ("rarity" DESC, "displayTitle", "id");
