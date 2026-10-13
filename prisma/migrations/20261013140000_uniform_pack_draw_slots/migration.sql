-- Replace successor-window sampling with exact uniform rank sampling.
-- The slot rows are dense within each rarity and are updated transactionally
-- by triggers when cards are inserted, deleted, or change rarity.
CREATE TABLE "pack_draw_counters" (
  "rarity" "Rarity" NOT NULL,
  "nextSlot" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "pack_draw_counters_pkey" PRIMARY KEY ("rarity")
);

CREATE TABLE "pack_draw_slots" (
  "rarity" "Rarity" NOT NULL,
  "slot" INTEGER NOT NULL,
  "cardId" TEXT NOT NULL,
  CONSTRAINT "pack_draw_slots_pkey" PRIMARY KEY ("rarity", "slot"),
  CONSTRAINT "pack_draw_slots_cardId_key" UNIQUE ("cardId"),
  CONSTRAINT "pack_draw_slots_cardId_fkey"
    FOREIGN KEY ("cardId") REFERENCES "cards"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

INSERT INTO "pack_draw_counters" ("rarity", "nextSlot")
SELECT rarity::"Rarity", 0
FROM unnest(enum_range(NULL::"Rarity")) AS rarity;

WITH ranked AS (
  SELECT "id", "rarity", row_number() OVER (
    PARTITION BY "rarity" ORDER BY "drawKey", "id"
  ) - 1 AS slot
  FROM "cards"
)
INSERT INTO "pack_draw_slots" ("rarity", "slot", "cardId")
SELECT "rarity", slot::INTEGER, "id" FROM ranked;

UPDATE "pack_draw_counters" counter
SET "nextSlot" = counts.total
FROM (
  SELECT "rarity", count(*)::INTEGER AS total
  FROM "cards"
  GROUP BY "rarity"
) counts
WHERE counter."rarity" = counts."rarity";

CREATE FUNCTION maintain_pack_draw_slots() RETURNS TRIGGER AS $$
DECLARE
  old_slot INTEGER;
  old_last_slot INTEGER;
  new_slot INTEGER;
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE "pack_draw_counters"
    SET "nextSlot" = "nextSlot" + 1
    WHERE "rarity" = NEW."rarity"
    RETURNING "nextSlot" - 1 INTO new_slot;

    IF new_slot IS NULL THEN
      RAISE EXCEPTION 'Missing pack draw counter for rarity %', NEW."rarity";
    END IF;

    INSERT INTO "pack_draw_slots" ("rarity", "slot", "cardId")
    VALUES (NEW."rarity", new_slot, NEW."id");
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW."rarity" IS NOT DISTINCT FROM OLD."rarity" THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Rarity transfers acquire both counters in enum order to avoid deadlocks
    -- when concurrent imports move cards in opposite directions.
    PERFORM 1
    FROM "pack_draw_counters"
    WHERE "rarity" IN (OLD."rarity", NEW."rarity")
    ORDER BY "rarity"
    FOR UPDATE;
  END IF;

  IF TG_OP = 'DELETE' OR NEW."rarity" IS DISTINCT FROM OLD."rarity" THEN
    SELECT "slot" INTO old_slot
    FROM "pack_draw_slots"
    WHERE "cardId" = OLD."id";

    IF old_slot IS NULL THEN
      RAISE EXCEPTION 'Missing pack draw slot for card %', OLD."id";
    END IF;

    DELETE FROM "pack_draw_slots" WHERE "cardId" = OLD."id";

    UPDATE "pack_draw_counters"
    SET "nextSlot" = "nextSlot" - 1
    WHERE "rarity" = OLD."rarity" AND "nextSlot" > 0
    RETURNING "nextSlot" INTO old_last_slot;

    IF old_last_slot IS NULL THEN
      RAISE EXCEPTION 'Missing pack draw counter for rarity %', OLD."rarity";
    END IF;

    IF old_slot < old_last_slot THEN
      UPDATE "pack_draw_slots"
      SET "slot" = old_slot
      WHERE "rarity" = OLD."rarity" AND "slot" = old_last_slot;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Missing final pack draw slot % for rarity %', old_last_slot, OLD."rarity";
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    UPDATE "pack_draw_counters"
    SET "nextSlot" = "nextSlot" + 1
    WHERE "rarity" = NEW."rarity"
    RETURNING "nextSlot" - 1 INTO new_slot;

    IF new_slot IS NULL THEN
      RAISE EXCEPTION 'Missing pack draw counter for rarity %', NEW."rarity";
    END IF;

    INSERT INTO "pack_draw_slots" ("rarity", "slot", "cardId")
    VALUES (NEW."rarity", new_slot, NEW."id");
    RETURN NEW;
  END IF;

  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "cards_pack_draw_slots_insert"
AFTER INSERT ON "cards"
FOR EACH ROW EXECUTE FUNCTION maintain_pack_draw_slots();

CREATE TRIGGER "cards_pack_draw_slots_update"
BEFORE UPDATE OF "rarity" ON "cards"
FOR EACH ROW EXECUTE FUNCTION maintain_pack_draw_slots();

CREATE TRIGGER "cards_pack_draw_slots_delete"
BEFORE DELETE ON "cards"
FOR EACH ROW EXECUTE FUNCTION maintain_pack_draw_slots();

DROP INDEX "cards_rarity_drawKey_id_idx";
ALTER TABLE "cards" DROP COLUMN "drawKey";
