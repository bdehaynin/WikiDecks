-- Social guilds: vaults, monthly points, wishlist hub and seasons.
--
-- All additive. Existing guilds backfill sensibly: `tag` derives from the
-- name (first 3 alphanumerics, uppercased, uniquified with the row id
-- suffix on collision), `accessType` defaults OPEN, `maxMembers` 20,
-- points and vault zeroed. `GuildMember` gains the daily-gift counters and
-- the contribution tally. `GuildWishlist` (one want per member) and
-- `GuildSeason` (monthly payout ledger) are new tables.

-- AlterTable
ALTER TABLE "guilds" ADD COLUMN "tag" TEXT NOT NULL DEFAULT 'GEN';

-- AlterTable
ALTER TABLE "guilds" ADD COLUMN "emblemConfig" JSONB;

-- AlterTable
ALTER TABLE "guilds" ADD COLUMN "monthlyPoints" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "guilds" ADD COLUMN "coinsVault" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "guilds" ADD COLUMN "accessType" TEXT NOT NULL DEFAULT 'OPEN';

-- AlterTable
ALTER TABLE "guilds" ADD COLUMN "maxMembers" INTEGER NOT NULL DEFAULT 20;

-- Backfill tags from names, uniquified: collisions take a row-id suffix.
UPDATE "guilds" AS g SET "tag" = sub.tag
FROM (
  SELECT
    id,
    UPPER(SUBSTRING(REGEXP_REPLACE("name", '[^A-Za-z0-9]', '', 'g') || 'XXX', 1, 3))
      || CASE WHEN COUNT(*) OVER (
        PARTITION BY UPPER(SUBSTRING(REGEXP_REPLACE("name", '[^A-Za-z0-9]', '', 'g') || 'XXX', 1, 3))
      ) > 1 THEN UPPER(SUBSTRING(id, 1, 1)) ELSE '' END AS tag
  FROM "guilds"
) AS sub
WHERE g.id = sub.id;

-- AlterTable
ALTER TABLE "guilds" ADD CONSTRAINT "guilds_tag_key" UNIQUE ("tag");

-- AlterTable
ALTER TABLE "guild_members" ADD COLUMN "cardsReceivedToday" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "guild_members" ADD COLUMN "lastGiftDay" TEXT;

-- AlterTable
ALTER TABLE "guild_members" ADD COLUMN "monthlyPointsContributed" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "guild_wishlist" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "guild_wishlist_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "guild_wishlist_guildId_userId_key" ON "guild_wishlist"("guildId", "userId");

-- CreateIndex
CREATE INDEX "guild_wishlist_guildId_idx" ON "guild_wishlist"("guildId");

-- AddForeignKey
ALTER TABLE "guild_wishlist" ADD CONSTRAINT "guild_wishlist_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guild_wishlist" ADD CONSTRAINT "guild_wishlist_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guild_wishlist" ADD CONSTRAINT "guild_wishlist_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "guild_seasons" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "payouts" JSONB,

    CONSTRAINT "guild_seasons_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "guild_seasons_month_key" ON "guild_seasons"("month");
