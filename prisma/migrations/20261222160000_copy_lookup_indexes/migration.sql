-- Every bid, listing, trade and recycle asks "is this copy on sale or in a trade?".
-- Without these indexes each ask read the whole table, which gets slower as the
-- market grows and makes simultaneous bids and trades collide. Additive only; the
-- tables hold a few thousand rows, so each index builds in well under a second.
CREATE INDEX IF NOT EXISTS "auctions_userCardId_idx" ON "auctions" ("userCardId");
CREATE INDEX IF NOT EXISTS "auctions_highestBidderId_idx" ON "auctions" ("highestBidderId");
CREATE INDEX IF NOT EXISTS "trade_cards_userCardId_idx" ON "trade_cards" ("userCardId");
CREATE INDEX IF NOT EXISTS "user_cards_cardId_idx" ON "user_cards" ("cardId");
