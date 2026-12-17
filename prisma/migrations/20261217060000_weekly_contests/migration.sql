-- Weekly themed contests: the week's row (trends gathered, payout marker)
-- and each player's settled result.
CREATE TABLE "weekly_contests" (
  "weekKey"        TEXT NOT NULL,
  "theme"          TEXT NOT NULL,
  "trendingTitles" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "trendingDays"   TEXT[] DEFAULT ARRAY[]::TEXT[],
  "settledAt"      TIMESTAMP(3),
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "weekly_contests_pkey" PRIMARY KEY ("weekKey")
);

CREATE TABLE "contest_results" (
  "id"           TEXT NOT NULL,
  "userId"       TEXT NOT NULL,
  "weekKey"      TEXT NOT NULL,
  "theme"        TEXT NOT NULL,
  "rank"         INTEGER NOT NULL,
  "score"        INTEGER NOT NULL,
  "coins"        INTEGER NOT NULL,
  "prizeCardIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "contest_results_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "contest_results_userId_weekKey_key" ON "contest_results"("userId", "weekKey");
CREATE INDEX "contest_results_weekKey_rank_idx" ON "contest_results"("weekKey", "rank");

ALTER TABLE "contest_results"
  ADD CONSTRAINT "contest_results_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
