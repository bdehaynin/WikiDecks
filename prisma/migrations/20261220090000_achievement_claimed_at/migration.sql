-- Achievements: a row now means "goal reached" and claimedAt means "coins
-- collected", so a reward stays earned even if the number behind it drops.
ALTER TABLE "user_achievements" ADD COLUMN "claimedAt" TIMESTAMP(3);

-- Every existing row was a paid claim, except the guild codes, which were
-- awarded with no coins. Those stay unclaimed so their new 25-coin reward
-- can be collected.
UPDATE "user_achievements" AS ua
SET "claimedAt" = ua."unlockedAt"
FROM "achievements" AS a
WHERE a."id" = ua."achievementId"
  AND a."code" NOT IN ('GUILD_FOUNDER', 'GUILD_MEMBER', 'GUILD_VOICE', 'GUILD_VETERAN');
