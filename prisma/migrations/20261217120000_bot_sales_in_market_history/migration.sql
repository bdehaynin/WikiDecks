-- Players' purchases of bots' lots now count in the market price history
-- (they used to be left out). Sales between two bots stay out, since the game
-- set both prices. Backfill the lots players already bought from bots, dated
-- when they settled. Ids are derived from the auction id, so re-running adds
-- nothing twice.
INSERT INTO "market_sales" ("id", "cardId", "price", "soldAt")
SELECT 'botsale_' || a."id", uc."cardId", a."currentBid", a."updatedAt"
FROM "auctions" a
JOIN "users" s ON s."id" = a."sellerId" AND s."isBot"
JOIN "users" b ON b."id" = a."highestBidderId" AND NOT b."isBot"
JOIN "user_cards" uc ON uc."id" = a."userCardId"
WHERE a."status" = 'COMPLETED'
  AND a."currentBid" > 0
ON CONFLICT ("id") DO NOTHING;
