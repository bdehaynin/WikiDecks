ALTER TABLE "cards"
  ADD COLUMN "firstPulledByUserId" TEXT,
  ADD COLUMN "firstPulledAt" TIMESTAMP(3);

ALTER TABLE "cards"
  ADD CONSTRAINT "cards_firstPulledByUserId_fkey"
  FOREIGN KEY ("firstPulledByUserId") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
