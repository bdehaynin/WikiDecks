ALTER TABLE "users"
  ADD COLUMN "profileTitle" TEXT,
  ADD COLUMN "unlockedProfileTitles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE profile_wishlist
  ADD COLUMN "wikiTitle" VARCHAR(512);

UPDATE profile_wishlist AS wishlist
SET "wikiTitle" = card."wikiTitle"
FROM cards AS card
WHERE card.id = wishlist."cardId";

ALTER TABLE profile_wishlist
  ALTER COLUMN "cardId" DROP NOT NULL,
  ALTER COLUMN "wikiTitle" SET NOT NULL;

ALTER TABLE profile_wishlist
  DROP CONSTRAINT IF EXISTS profile_wishlist_cardId_fkey,
  ADD CONSTRAINT profile_wishlist_cardId_fkey
    FOREIGN KEY ("cardId") REFERENCES cards(id) ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX profile_wishlist_userId_wikiTitle_key
  ON profile_wishlist("userId", "wikiTitle");