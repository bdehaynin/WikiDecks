-- The importer's daily ceiling (CATALOGUE_DAILY_LIMIT, default 100000, at most 1000000) outgrew
-- the 10000 cap that the external worker migration put on catalogue_enrichment_state.daily_attempted.
-- Once a run attempted past 10000 articles, the batch save failed this check, the run entered a
-- one-hour backoff and ended after about 29 of its 60 minutes. The cap protects nothing; it now
-- matches the largest value the importer accepts.
ALTER TABLE catalogue_enrichment_state DROP CONSTRAINT catalogue_enrichment_state_daily_attempted_check;
ALTER TABLE catalogue_enrichment_state ADD CONSTRAINT catalogue_enrichment_state_daily_attempted_check CHECK (daily_attempted BETWEEN 0 AND 1000000);
