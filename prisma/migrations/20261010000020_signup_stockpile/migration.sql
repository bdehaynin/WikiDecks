-- Fully stocked signup: new accounts start at the booster cap.
--
-- `users.freeBoosters` defaults to 10 (`BOOSTER_CAP`) so a fresh account
-- opens packs immediately instead of waiting out the first refill period.
-- Existing rows keep their stored counts: `SET DEFAULT` only affects rows
-- created afterwards (creation code also passes the cap explicitly, so the
-- grant reads in the write, not just the default).
--
-- Re-running is safe.

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "freeBoosters" SET DEFAULT 10;
