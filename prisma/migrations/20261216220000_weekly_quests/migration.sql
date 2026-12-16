-- Weekly quests: progress is counted from existing tables; only claims are stored.
CREATE TABLE "weekly_quest_claims" (
  "id"        TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "weekKey"   TEXT NOT NULL,
  "questId"   TEXT NOT NULL,
  "coins"     INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "weekly_quest_claims_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "weekly_quest_claims_userId_weekKey_questId_key"
  ON "weekly_quest_claims"("userId", "weekKey", "questId");
