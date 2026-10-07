-- Direct P2P trading: copy-pinned trade slots and string trade status.
--
--   * `trade_cards` now pins exact owned copies: `cardId` (catalogue) and
--     `offeredBySenderId` are replaced by `userCardId` (FK to `user_cards`)
--     plus `side` ('SENDER' / 'RECEIVER'). Acceptance swaps ownership by
--     rewriting `UserCard.userId`, which is only safe against pinned copies.
--   * `trades.status` becomes plain TEXT (same rationale as `duels.status`:
--     future states must not need a migration). Legacy enum values map to
--     the new vocabulary ('DECLINED' -> 'REJECTED', 'COMPLETED' -> 'ACCEPTED')
--     and the `TradeStatus` enum type is dropped. No route ever wrote to
--     these tables, so in practice this migrates empty tables.

-- AlterTable: status enum -> text with legacy value mapping
ALTER TABLE "trades" ALTER COLUMN "status" TYPE TEXT USING (
  CASE "status"::text
    WHEN 'DECLINED' THEN 'REJECTED'
    WHEN 'COMPLETED' THEN 'ACCEPTED'
    ELSE "status"::text
  END
);
ALTER TABLE "trades" ALTER COLUMN "status" SET DEFAULT 'PENDING';

-- DropEnum
DROP TYPE "TradeStatus";

-- AlterTable: trade_cards pins owned copies instead of catalogue cards
ALTER TABLE "trade_cards" DROP CONSTRAINT "trade_cards_cardId_fkey";
ALTER TABLE "trade_cards" DROP CONSTRAINT IF EXISTS "trade_cards_tradeId_cardId_key";
DROP INDEX IF EXISTS "trade_cards_tradeId_cardId_key";
ALTER TABLE "trade_cards" DROP COLUMN "cardId";
ALTER TABLE "trade_cards" DROP COLUMN "offeredBySenderId";
ALTER TABLE "trade_cards" ADD COLUMN "userCardId" TEXT;
ALTER TABLE "trade_cards" ADD COLUMN "side" TEXT NOT NULL DEFAULT 'SENDER';
ALTER TABLE "trade_cards" ALTER COLUMN "side" DROP DEFAULT;

-- CreateIndex
CREATE UNIQUE INDEX "trade_cards_tradeId_userCardId_key" ON "trade_cards"("tradeId", "userCardId");

-- AddForeignKey
ALTER TABLE "trade_cards" ADD CONSTRAINT "trade_cards_userCardId_fkey" FOREIGN KEY ("userCardId") REFERENCES "user_cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
