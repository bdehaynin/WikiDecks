-- Bots' auction sales now count in the market price history (they used to be
-- left out). Backfill the lots bots already sold, dated when they settled.
-- Ids are derived from the auction id, so re-running adds nothing twice.
INSERT INTO "market_sales" ("id", "cardId", "price", "soldAt")
SELECT 'botsale_' || a."id", uc."cardId", a."currentBid", a."updatedAt"
FROM "auctions" a
JOIN "users" s ON s."id" = a."sellerId" AND s."isBot"
JOIN "user_cards" uc ON uc."id" = a."userCardId"
WHERE a."status" = 'COMPLETED'
  AND a."highestBidderId" IS NOT NULL
  AND a."currentBid" > 0
ON CONFLICT ("id") DO NOTHING;
