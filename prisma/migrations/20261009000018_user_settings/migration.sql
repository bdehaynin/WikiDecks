-- Account-backed content preference.
--
-- One additive column on `users`: `blurArtwork` backs the "blur sensitive
-- card artwork" switch in `/settings` (`GET`/`POST /api/user/settings`),
-- so the choice follows the account across devices. The device-local
-- `localStorage` mirror stays as the signed-out fallback and instant
-- first paint — the server value wins whenever it loads.
--
-- Re-running is safe (`IF NOT EXISTS`).

-- AlterTable
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "blurArtwork" BOOLEAN NOT NULL DEFAULT false;
