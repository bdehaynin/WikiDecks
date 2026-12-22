-- Every deck lock asks how many cards had questions written in the last day. Without
-- this index that read the whole cards table: 43 s in Production at 1.8M cards.
-- One statement per migration: CONCURRENTLY cannot run inside a transaction, and it
-- keeps card reads and the importer's inserts going while the index builds.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "cards_trivia_requested_at_idx" ON "cards" ("trivia_requested_at");
