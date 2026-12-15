-- Marks a day's bot routine as finished, so a run that was stopped midway
-- (serverless time limit) can be retried instead of blocking the day.
ALTER TABLE "bot_ticks" ADD COLUMN "finishedAt" TIMESTAMP(3);
