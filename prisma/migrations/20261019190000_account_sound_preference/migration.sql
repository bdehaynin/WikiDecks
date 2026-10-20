-- Store the pack audio preference on the account so it follows players
-- between browsers and devices. Null lets first login adopt the existing
-- device-local preference instead of unexpectedly resetting it.
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "soundEnabled" BOOLEAN;
