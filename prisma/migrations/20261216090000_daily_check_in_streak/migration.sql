-- Daily check-in streak: length, best, last check-in day and grace day.
ALTER TABLE "users" ADD COLUMN "dailyStreak" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "dailyStreakBest" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "lastDailyClaimDate" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "dailyStreakGraceUsed" BOOLEAN NOT NULL DEFAULT false;
