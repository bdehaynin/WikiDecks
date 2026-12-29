-- Where the visitor who opened a first pack came from, for the account that takes
-- its cards. Additive only: packs already waiting simply have none.
ALTER TABLE "guest_packs" ADD COLUMN "source" TEXT;
