-- Auction House & Marketplace (trading & bidding system).
--
--   * `AuctionStatus` gains `COMPLETED`: the new settled-with-winner state
--     written by `POST /api/auctions/settle`. `SOLD` stays valid so older
--     rows keep counting as realised sales everywhere.
--   * `auctions.minBid` is renamed to `auctions.startingBid` (same semantics:
--     the seller's reserve). `highestBidderId` mirrors the latest `Bid` row.
--   * `bids` records every escrowed offer (funds deducted at creation time,
--     outbid players refunded in the same transaction).
--   * `market_sales` is per-card price history for the PRO price-history
--     chart (`GET /api/market/history`), written on every settlement.

-- AlterEnum
ALTER TYPE "AuctionStatus" ADD VALUE 'COMPLETED';

-- AlterTable
ALTER TABLE "auctions" RENAME COLUMN "minBid" TO "startingBid";

-- AlterTable
ALTER TABLE "auctions" ADD COLUMN "highestBidderId" TEXT;

-- CreateTable
CREATE TABLE "bids" (
    "id" TEXT NOT NULL,
    "auctionId" TEXT NOT NULL,
    "bidderId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bids_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_sales" (
    "id" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "soldAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_sales_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bids_auctionId_createdAt_idx" ON "bids"("auctionId", "createdAt");

-- CreateIndex
CREATE INDEX "bids_bidderId_createdAt_idx" ON "bids"("bidderId", "createdAt");

-- CreateIndex
CREATE INDEX "market_sales_cardId_soldAt_idx" ON "market_sales"("cardId", "soldAt");

-- CreateIndex
CREATE INDEX "market_sales_soldAt_idx" ON "market_sales"("soldAt");

-- AddForeignKey
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_highestBidderId_fkey" FOREIGN KEY ("highestBidderId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bids" ADD CONSTRAINT "bids_auctionId_fkey" FOREIGN KEY ("auctionId") REFERENCES "auctions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bids" ADD CONSTRAINT "bids_bidderId_fkey" FOREIGN KEY ("bidderId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_sales" ADD CONSTRAINT "market_sales_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
