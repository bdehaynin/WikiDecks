-- One row for every change of a player's WikiCoins. The database writes it, so a new way to earn or
-- spend cannot be forgotten: at worst its row says 'unlabelled'. Players run by the game are left
-- out: what they pay a player shows on the player's side.
CREATE TABLE "coin_movements" (
  "id" BIGSERIAL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "delta" INTEGER NOT NULL,
  "balance" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "ref" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "coin_movements_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "coin_movements_userId_id_idx" ON "coin_movements"("userId", "id");
CREATE INDEX "coin_movements_createdAt_idx" ON "coin_movements"("createdAt");

-- Why the coins move: "reason:ref", written in the same update as the coins. The trigger reads it
-- and empties it again, so it is always null in the table.
ALTER TABLE "users" ADD COLUMN "coinReason" TEXT;

CREATE FUNCTION record_coin_movement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  moved INTEGER;
  why TEXT := NEW."coinReason";
BEGIN
  IF TG_OP = 'UPDATE' THEN
    moved := NEW."coins" - OLD."coins";
    NEW."coinReason" := NULL;
  ELSE
    moved := NEW."coins";
    why := 'opening';
  END IF;
  IF moved <> 0 AND NOT NEW."isBot" AND NOT NEW."isHouse" THEN
    INSERT INTO "coin_movements" ("userId", "delta", "balance", "reason", "ref")
    VALUES (
      NEW."id", moved, NEW."coins",
      COALESCE(NULLIF(split_part(why, ':', 1), ''), 'unlabelled'),
      NULLIF(substr(why, strpos(why || ':', ':') + 1), '')
    );
  END IF;
  RETURN NEW;
END $$;

-- Together, so that no coin moves between the first rows and the trigger.
BEGIN;
CREATE TRIGGER record_coin_movement BEFORE UPDATE OF "coins", "coinReason" ON "users"
  FOR EACH ROW EXECUTE FUNCTION record_coin_movement();
CREATE TRIGGER record_first_coins AFTER INSERT ON "users"
  FOR EACH ROW EXECUTE FUNCTION record_coin_movement();
INSERT INTO "coin_movements" ("userId", "delta", "balance", "reason")
  SELECT "id", "coins", "coins", 'opening' FROM "users"
  WHERE "coins" <> 0 AND NOT "isBot" AND NOT "isHouse";
COMMIT;
