-- One statement per migration: CONCURRENTLY cannot run inside a transaction, and it
-- keeps card reads and the importer's inserts going while the index builds.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "cards_displayTitle_trgm_idx" ON "cards" USING GIN ("displayTitle" gin_trgm_ops);
