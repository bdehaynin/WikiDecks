-- Instance-based ownership: allow real duplicate copies.
--
-- Drops the unique `(userId, cardId)` pair so one player may hold many
-- copies of one card. Each `UserCard` row keeps its own `id` (cuid) plus
-- per-instance flags (variants, favourite, tags, escrow), which is what
-- auctions, trades and crafting already pin — no other table changes.
-- A plain composite index keeps per-player lookups fast. Existing rows are
-- untouched: one row per card simply becomes the first of possibly many.

-- DropIndex
ALTER TABLE "user_cards" DROP CONSTRAINT "user_cards_userId_cardId_key";

-- CreateIndex
CREATE INDEX "user_cards_userId_cardId_idx" ON "user_cards"("userId", "cardId");
