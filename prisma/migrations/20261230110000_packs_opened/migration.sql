-- How many packs each account has opened. New players see only the Standard Booster until their
-- third one (see src/lib/pack-unlock.ts). Additive only.
-- Every account that already exists starts at 3, so nothing disappears for anyone; accounts
-- created from now on start at 0. Constant defaults do not rewrite the users table.
SET lock_timeout = '5s';
ALTER TABLE "users" ADD COLUMN "packsOpened" INTEGER NOT NULL DEFAULT 3;
ALTER TABLE "users" ALTER COLUMN "packsOpened" SET DEFAULT 0;
RESET lock_timeout;
