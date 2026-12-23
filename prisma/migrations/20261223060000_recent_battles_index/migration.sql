-- "Recent battles" is read every 30 s by each open battle page and used to read the whole table.
CREATE INDEX "wiki_battles_status_updatedAt_idx" ON "wiki_battles"("status", "updatedAt");
