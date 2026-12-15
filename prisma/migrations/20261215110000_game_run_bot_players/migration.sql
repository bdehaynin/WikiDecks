-- Game-run players ("bots"): see src/lib/bots.ts.
-- Adds the flag and the daily-routine marker only. No bot account is created
-- here: bots are created by the daily routine, and only while the
-- BOTS_ENABLED environment variable is set to 1.
ALTER TABLE "users" ADD COLUMN "isBot" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "users_isBot_idx" ON "users"("isBot");

CREATE TABLE "bot_ticks" (
    "day" VARCHAR(10) NOT NULL,
    "ranAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bot_ticks_pkey" PRIMARY KEY ("day")
);
