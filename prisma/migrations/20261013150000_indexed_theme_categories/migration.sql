-- Store a case-folded category key for indexed exact membership checks. The
-- themed pack route can then use the GIN index instead of loading the whole
-- cards table into a Vercel Function before filtering it in JavaScript.
BEGIN;

ALTER TABLE "cards"
ADD COLUMN "categoryKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "cards" AS card
SET "categoryKeys" = ARRAY(
  SELECT lower(btrim(category))
  FROM unnest(COALESCE(card."categories", ARRAY[]::TEXT[])) AS values_table(category)
  WHERE btrim(category) <> ''
);

CREATE INDEX "cards_categoryKeys_gin_idx"
ON "cards" USING GIN ("categoryKeys");

CREATE FUNCTION normalize_card_category_keys() RETURNS trigger AS $$
BEGIN
  NEW."categoryKeys" := ARRAY(
    SELECT lower(btrim(category))
    FROM unnest(COALESCE(NEW."categories", ARRAY[]::TEXT[])) AS values_table(category)
    WHERE btrim(category) <> ''
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "cards_normalize_category_keys"
BEFORE INSERT OR UPDATE OF "categories" ON "cards"
FOR EACH ROW
EXECUTE FUNCTION normalize_card_category_keys();

COMMIT;
