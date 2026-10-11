-- Proxy (max-bid) state on auctions: the standing holder may register a
-- hidden ceiling that auto-defends against rival bids below it.
--
-- Denormalized escrow state, deliberately relation-free: both columns stay
-- null for plain highest-bid-wins auctions, and a dangling bidder id simply
-- never defends (the guarded debit fails and the normal path continues).

ALTER TABLE "auctions" ADD COLUMN "proxyBidderId" TEXT;
ALTER TABLE "auctions" ADD COLUMN "proxyCeiling" INTEGER;
