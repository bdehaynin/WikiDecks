-- Auction buyout + explicit escrow lock.
--
--   * `auctions.buyoutPrice`: optional instant-buy price. Existing rows keep
--     NULL (auction-only), so no data migration is needed.
--   * `user_cards.inAuction`: explicit escrow flag, set on listing and
--     cleared on cancel/settle/buyout. Backfills to false, matching the
--     previous invariant (at most one ACTIVE auction per copy, enforced in
--     application code — which this flag now makes queryable).

-- AlterTable
ALTER TABLE "auctions" ADD COLUMN "buyoutPrice" INTEGER;

-- AlterTable
ALTER TABLE "user_cards" ADD COLUMN "inAuction" BOOLEAN NOT NULL DEFAULT false;
