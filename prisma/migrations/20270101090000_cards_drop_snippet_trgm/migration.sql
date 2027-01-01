-- Searching the whole catalogue by description: 806 MB, read 24 times since it was built. The
-- searches inside a collection, a wishlist or the auctions read their own few cards without it.
DROP INDEX CONCURRENTLY IF EXISTS "cards_snippet_trgm_idx";
