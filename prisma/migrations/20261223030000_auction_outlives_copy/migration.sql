-- A sale stays in the seller's history when the buyer recycles the card: the auction keeps
-- its article (`cardId`) and only loses its link to the copy. It used to be deleted with it.
ALTER TABLE "auctions" ADD COLUMN "cardId" TEXT;
UPDATE "auctions" a SET "cardId" = uc."cardId" FROM "user_cards" uc WHERE uc."id" = a."userCardId";

-- The version being replaced keeps listing cards until the new one is live and does not know the
-- column, so the database fills it.
CREATE FUNCTION auctions_fill_card() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."cardId" IS NULL THEN
    SELECT "cardId" INTO NEW."cardId" FROM "user_cards" WHERE "id" = NEW."userCardId";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER auctions_fill_card BEFORE INSERT ON "auctions"
  FOR EACH ROW EXECUTE FUNCTION auctions_fill_card();
ALTER TABLE "auctions" ALTER COLUMN "cardId" SET NOT NULL;

ALTER TABLE "auctions" ALTER COLUMN "userCardId" DROP NOT NULL;
ALTER TABLE "auctions" DROP CONSTRAINT "auctions_userCardId_fkey";
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_userCardId_fkey"
  FOREIGN KEY ("userCardId") REFERENCES "user_cards"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_cardId_fkey"
  FOREIGN KEY ("cardId") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "auctions_cardId_idx" ON "auctions"("cardId");
