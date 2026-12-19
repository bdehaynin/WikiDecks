-- Privacy setting: whether players who are not friends can send new trade
-- offers. Open by default, like messages and challenges.
ALTER TABLE "users" ADD COLUMN "allowStrangerTrades" BOOLEAN NOT NULL DEFAULT true;
