-- Persist a resumable set-first cursor independently of the ordinary catalogue cursor.
ALTER TABLE catalogue_enrichment_state
  ADD COLUMN set_backfill_snapshot_id VARCHAR(32),
  ADD COLUMN set_backfill_cursor_title VARCHAR(512),
  ADD COLUMN set_backfill_complete BOOLEAN NOT NULL DEFAULT FALSE;

-- The restricted hosted worker reads curated memberships, but it never edits them.
GRANT SELECT ON collection_set_state, collection_set_members TO wikidecks_catalogue_worker;
