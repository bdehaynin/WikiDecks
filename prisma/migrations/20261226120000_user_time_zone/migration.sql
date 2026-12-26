-- The player's time zone, so reminders reach them in their own evening. One new nullable column,
-- so the previous release keeps working on this schema.
ALTER TABLE "users" ADD COLUMN "timeZone" TEXT;
