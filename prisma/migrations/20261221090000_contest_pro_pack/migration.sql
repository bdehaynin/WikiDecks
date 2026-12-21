-- Weekly contest: the winner now gets a free PRO pack to open instead of
-- cards added straight to the collection. Additive only: old rows keep
-- proPack = false and their prizeCardIds.
ALTER TABLE "contest_results" ADD COLUMN "proPack" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "contest_results" ADD COLUMN "proPackOpenedAt" TIMESTAMP(3);
