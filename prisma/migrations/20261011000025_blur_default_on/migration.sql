-- Blur sensitive artwork by default.
--
-- The `blurArtwork` switch in `/settings` (`GET`/`POST
-- `/api/user/settings`) now defaults to on: flagged card photos stay blurred
-- until the player explicitly unchecks the box. The device-local
-- `localStorage` mirror follows the same rule (only an explicit `'off'`
-- disables), and the server value still wins whenever it loads.
--
-- Existing rows predate the opt-out model — their `false` was the old
-- default, not an informed choice — so they are moved to `true` here.
-- Anyone who wants unblurred artwork re-opts out once via the checkbox.

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "blurArtwork" SET DEFAULT true;

UPDATE "users" SET "blurArtwork" = true WHERE "blurArtwork" = false;
