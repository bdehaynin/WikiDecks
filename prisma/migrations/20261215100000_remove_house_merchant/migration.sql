-- The game no longer sells cards: trading stays between players.
-- Remove Quill the Merchant, the game-run seller added in
-- 20261215080000_house_merchant_starter_guild. Its daily lots were never
-- listed, so it owns no cards, auctions or bids; the starter guild and its
-- WikiDecks Guides account stay.
DELETE FROM "users" WHERE "id" = 'house_merchant' AND "isHouse" = true;
