-- Weekly players board: a per-player scoring ledger (any player, guild or not)
-- and the settled result of each finished week. Additive only.
BEGIN;

CREATE TABLE "player_activities" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "sourceKey" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "points" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "player_activities_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "player_activities_sourceKey_key" ON "player_activities"("sourceKey");
CREATE INDEX "player_activities_createdAt_userId_idx" ON "player_activities"("createdAt", "userId");
ALTER TABLE "player_activities"
  ADD CONSTRAINT "player_activities_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "player_weekly_results" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "weekKey" TEXT NOT NULL,
  "rank" INTEGER NOT NULL,
  "score" INTEGER NOT NULL,
  "coins" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "player_weekly_results_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "player_weekly_results_userId_weekKey_key" ON "player_weekly_results"("userId", "weekKey");
CREATE INDEX "player_weekly_results_weekKey_rank_idx" ON "player_weekly_results"("weekKey", "rank");
ALTER TABLE "player_weekly_results"
  ADD CONSTRAINT "player_weekly_results_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
