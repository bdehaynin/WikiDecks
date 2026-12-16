-- Weekly guild chest: a shared goal each week with three chests. One row per
-- chest a player opens; the unique key pays each chest once per player and week.
CREATE TABLE "guild_chest_claims" (
  "id"        TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "guildId"   TEXT NOT NULL,
  "weekKey"   TEXT NOT NULL,
  "tier"      INTEGER NOT NULL,
  "coins"     INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "guild_chest_claims_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "guild_chest_claims_userId_weekKey_tier_key"
  ON "guild_chest_claims"("userId", "weekKey", "tier");

CREATE INDEX "guild_chest_claims_guildId_weekKey_idx"
  ON "guild_chest_claims"("guildId", "weekKey");
