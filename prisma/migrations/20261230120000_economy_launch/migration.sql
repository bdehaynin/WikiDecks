-- PRO packs bought with a Booster Recharge and not opened yet.
ALTER TABLE "users" ADD COLUMN "proPackCredits" INTEGER NOT NULL DEFAULT 0;

-- PRO packs credited with a recharge, and those taken back by a refund.
ALTER TABLE "pack_recharges"
  ADD COLUMN "proPacks" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "proPacksReversed" INTEGER NOT NULL DEFAULT 0;

-- Coins kept out of the seller's payment. Sales settled before this fee keep 0.
ALTER TABLE "auctions" ADD COLUMN "saleFee" INTEGER NOT NULL DEFAULT 0;
