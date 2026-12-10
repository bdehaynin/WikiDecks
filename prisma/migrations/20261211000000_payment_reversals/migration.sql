-- Refunds and disputes take back what a payment bought (see
-- src/lib/server/payment-reversals.ts). Counters are cumulative so repeated
-- and partial refunds stay idempotent.
ALTER TABLE "users" ADD COLUMN "paymentHoldAt" TIMESTAMP(3);

ALTER TABLE "coin_purchases"
  ADD COLUMN "coinsReversed" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "reversedAt" TIMESTAMP(3);

ALTER TABLE "pack_recharges"
  ADD COLUMN "packsReversed" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "reversedAt" TIMESTAMP(3);
