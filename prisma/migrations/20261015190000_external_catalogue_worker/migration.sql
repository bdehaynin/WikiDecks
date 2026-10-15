-- Higher daily quota; request pacing and the storage ceiling remain unchanged.
BEGIN;
ALTER TABLE catalogue_enrichment_state DROP CONSTRAINT catalogue_enrichment_state_daily_attempted_check;
ALTER TABLE catalogue_enrichment_state ADD CONSTRAINT catalogue_enrichment_state_daily_attempted_check CHECK(daily_attempted BETWEEN 0 AND 10000);

-- SQL-created roles do not inherit Neon's administrator role. Provision the
-- password separately; the migration creates no usable login credential.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='wikidecks_catalogue_worker') THEN
    CREATE ROLE wikidecks_catalogue_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS CONNECTION LIMIT 2;
  END IF;
END $$;
GRANT CONNECT ON DATABASE neondb TO wikidecks_catalogue_worker;
GRANT USAGE ON SCHEMA public TO wikidecks_catalogue_worker;
GRANT SELECT ON catalogue_index_state,catalogue_index_snapshots,catalogue_browse_snapshots,catalogue_browse_chunks TO wikidecks_catalogue_worker;
GRANT SELECT,INSERT,UPDATE ON catalogue_article_previews,catalogue_enrichment_state TO wikidecks_catalogue_worker;
ALTER ROLE wikidecks_catalogue_worker SET statement_timeout='15000';
ALTER ROLE wikidecks_catalogue_worker SET idle_session_timeout='300000';
COMMIT;
