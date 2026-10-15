-- Public profile wishlists: one wanted article per player per row.
--
-- The shareable source behind the profile Wishlist tab (the localStorage
-- wishlist stays a per-device cache with notify prefs). Re-wanting the
-- same article is a no-op via the unique pair.

CREATE TABLE "profile_wishlist" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "profile_wishlist_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "profile_wishlist_userId_cardId_key" ON "profile_wishlist"("userId", "cardId");
CREATE INDEX "profile_wishlist_userId_idx" ON "profile_wishlist"("userId");

ALTER TABLE "profile_wishlist" ADD CONSTRAINT "profile_wishlist_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "profile_wishlist" ADD CONSTRAINT "profile_wishlist_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
