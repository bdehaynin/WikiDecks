-- A trade keeps its articles, so that it still shows what was swapped, and still counts for the
-- daily gift limit, once one of the copies has been recycled. Nothing points at the copy itself:
-- `trade_cards` does, and goes with it.
CREATE TABLE "trade_articles" (
  "tradeId" TEXT NOT NULL,
  "userCardId" TEXT NOT NULL,
  "side" TEXT NOT NULL,
  "cardId" TEXT NOT NULL,
  "isShiny" BOOLEAN NOT NULL DEFAULT false,

  CONSTRAINT "trade_articles_pkey" PRIMARY KEY ("tradeId", "userCardId"),
  CONSTRAINT "trade_articles_tradeId_fkey" FOREIGN KEY ("tradeId")
    REFERENCES "trades"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "trade_articles_cardId_fkey" FOREIGN KEY ("cardId")
    REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "trade_articles_cardId_idx" ON "trade_articles"("cardId");

-- The database writes the rows, so the version being replaced fills them too. This comes before
-- the older trades are copied: an offer sent in between would be missed.
CREATE FUNCTION trade_cards_keep_article() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "trade_articles" ("tradeId", "userCardId", "side", "cardId", "isShiny")
  SELECT NEW."tradeId", NEW."userCardId", NEW."side", uc."cardId", uc."isShiny"
  FROM "user_cards" uc WHERE uc."id" = NEW."userCardId"
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER trade_cards_keep_article AFTER INSERT ON "trade_cards"
  FOR EACH ROW EXECUTE FUNCTION trade_cards_keep_article();
INSERT INTO "trade_articles" ("tradeId", "userCardId", "side", "cardId", "isShiny")
  SELECT tc."tradeId", tc."userCardId", tc."side", uc."cardId", uc."isShiny"
  FROM "trade_cards" tc JOIN "user_cards" uc ON uc."id" = tc."userCardId"
  ON CONFLICT DO NOTHING;

-- The step announced in 20261223030000_auction_outlives_copy: a sale stays in both players'
-- history once the buyer has recycled the card. Every version since reads a lot without its copy.
ALTER TABLE "auctions" DROP CONSTRAINT "auctions_userCardId_fkey";
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_userCardId_fkey"
  FOREIGN KEY ("userCardId") REFERENCES "user_cards"("id") ON DELETE SET NULL ON UPDATE CASCADE;
