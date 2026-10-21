ALTER TABLE "user_cards" ADD COLUMN "editionMonth" TEXT;
CREATE INDEX "user_cards_userId_editionMonth_idx" ON "user_cards"("userId", "editionMonth");
