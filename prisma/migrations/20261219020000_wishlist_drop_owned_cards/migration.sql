-- A wishlist lists cards a player wants, so a card leaves the wishlist once
-- the player owns a copy. Copies arrive through many paths (packs, trades,
-- auctions, crafting, guild gifts, bots), so the database enforces it once
-- instead of every grant path remembering to.

-- Inserts: one statement-level pass per grant, however many copies it adds.
CREATE OR REPLACE FUNCTION wishlist_drop_inserted_cards() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM profile_wishlist w
  USING new_copies n
  JOIN cards c ON c.id = n."cardId"
  WHERE w."userId" = n."userId" AND w."wikiTitle" = c."wikiTitle";
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS user_cards_wishlist_drop_insert ON user_cards;
CREATE TRIGGER user_cards_wishlist_drop_insert
AFTER INSERT ON user_cards
REFERENCING NEW TABLE AS new_copies
FOR EACH STATEMENT EXECUTE FUNCTION wishlist_drop_inserted_cards();

-- Ownership moves (trades, auctions, guild gifts) only: favorite and tag
-- updates never reach this function.
CREATE OR REPLACE FUNCTION wishlist_drop_moved_card() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM profile_wishlist w
  USING cards c
  WHERE c.id = NEW."cardId" AND w."userId" = NEW."userId" AND w."wikiTitle" = c."wikiTitle";
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS user_cards_wishlist_drop_move ON user_cards;
CREATE TRIGGER user_cards_wishlist_drop_move
AFTER UPDATE OF "userId" ON user_cards
FOR EACH ROW WHEN (OLD."userId" IS DISTINCT FROM NEW."userId")
EXECUTE FUNCTION wishlist_drop_moved_card();

-- Existing rows for cards already owned. profile_wishlist is small (tens of
-- rows on 2026-12-19), so one statement is fine.
DELETE FROM profile_wishlist w
USING user_cards uc
JOIN cards c ON c.id = uc."cardId"
WHERE uc."userId" = w."userId" AND c."wikiTitle" = w."wikiTitle";
