-- The catalogue worker holds one direct connection for its session lock, which left the
-- pooler a single server connection under the old limit of 2. When the pooler replaced that
-- connection after an hour, the new login was refused ("too many connections for role") and
-- every import run stopped at 60 minutes. Five leaves room for the lock, the pool and a
-- replacement connection opening while the old one closes.
ALTER ROLE wikidecks_catalogue_worker CONNECTION LIMIT 5;
