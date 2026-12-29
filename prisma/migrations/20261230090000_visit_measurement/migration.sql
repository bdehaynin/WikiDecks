-- How many visits each source brings per day, and three facts on each new account:
-- where it came from, and whether its player came back on day 1 and day 7.
-- Additive only. Constant defaults do not rewrite the users table.
CREATE TABLE "visit_counts" (
    "day" DATE NOT NULL,
    "source" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "visit_counts_pkey" PRIMARY KEY ("day", "source", "kind")
);

SET lock_timeout = '5s';
ALTER TABLE "users" ADD COLUMN "signupSource" TEXT,
ADD COLUMN "cameBackDay1" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "cameBackDay7" BOOLEAN NOT NULL DEFAULT false;
RESET lock_timeout;
