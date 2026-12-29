-- The nickname of a first puller who deleted their account. Nullable, no default:
-- adding it does not rewrite the cards table. A busy table must not queue behind it for long.
SET lock_timeout = '5s';
ALTER TABLE "cards" ADD COLUMN IF NOT EXISTS "firstPulledByDeletedName" TEXT;
RESET lock_timeout;
