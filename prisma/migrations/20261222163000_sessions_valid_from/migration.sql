-- Sign-ins older than this moment are ended. Empty for everyone until a password reset.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "sessionsValidFrom" TIMESTAMP(3);
