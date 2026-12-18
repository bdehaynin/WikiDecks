-- One statement per migration: CONCURRENTLY cannot run inside a transaction, and it
-- keeps card reads and the importer's inserts going while the index builds.
-- Also lets deleting a user (ON DELETE SET NULL) find their first pulls without a scan.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "cards_firstPulledByUserId_idx" ON "cards" ("firstPulledByUserId");
