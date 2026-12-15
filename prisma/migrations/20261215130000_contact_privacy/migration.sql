-- Privacy settings: whether players who are not friends can send direct
-- messages or battle challenges. Both open by default.
ALTER TABLE "users" ADD COLUMN "allowStrangerMessages" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "users" ADD COLUMN "allowStrangerChallenges" BOOLEAN NOT NULL DEFAULT true;
