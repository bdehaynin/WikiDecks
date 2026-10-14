CREATE TABLE "guild_activities" (
  "id" TEXT PRIMARY KEY, "guildId" TEXT NOT NULL REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" TEXT NOT NULL, "sourceKey" TEXT NOT NULL UNIQUE, "kind" TEXT NOT NULL,
  "points" INTEGER NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "guild_activities_createdAt_guildId_idx" ON "guild_activities"("createdAt", "guildId");
CREATE INDEX "guild_activities_guildId_userId_createdAt_idx" ON "guild_activities"("guildId", "userId", "createdAt");
CREATE TABLE "guild_invitations" (
  "id" TEXT PRIMARY KEY, "guildId" TEXT NOT NULL REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "inviterId" TEXT NOT NULL, "inviteeId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "guild_invitations_guildId_inviteeId_key" ON "guild_invitations"("guildId", "inviteeId");
CREATE INDEX "guild_invitations_inviteeId_idx" ON "guild_invitations"("inviteeId");
UPDATE "guild_members" SET role = 'MEMBER' WHERE role = 'OFFICER';
ALTER TABLE "users" ADD COLUMN "guildScoringDisabled" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "guild_gift_receipts" ("id" TEXT PRIMARY KEY, "userId" TEXT NOT NULL, "day" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE UNIQUE INDEX "guild_gift_receipts_userId_day_key" ON "guild_gift_receipts"("userId", "day");
INSERT INTO "guild_gift_receipts" (id, "userId", day)
SELECT 'legacy:' || "userId" || ':' || "lastGiftDay", "userId", "lastGiftDay"
FROM "guild_members" WHERE "lastGiftDay" IS NOT NULL AND "cardsReceivedToday" > 0
ON CONFLICT ("userId", day) DO NOTHING;
