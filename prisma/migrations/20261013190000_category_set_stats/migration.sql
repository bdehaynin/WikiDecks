-- Keep set totals cheap to read on every overview request. Lock catalogue writes
-- while backfilling so the initial counters match the cards table exactly.
BEGIN;

CREATE TABLE category_set_stats (
  category TEXT NOT NULL,
  rarity TEXT NOT NULL,
  total INTEGER NOT NULL CHECK (total >= 0),
  PRIMARY KEY (category, rarity)
);

LOCK TABLE cards IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO category_set_stats (category, rarity, total)
SELECT "primaryCategory", rarity, COUNT(*)::INTEGER
FROM cards
WHERE "primaryCategory" IS NOT NULL
GROUP BY "primaryCategory", rarity;

CREATE FUNCTION adjust_category_set_stat(p_category TEXT, p_rarity TEXT, p_delta INTEGER)
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_category IS NULL OR p_delta = 0 THEN
    RETURN;
  END IF;

  IF p_delta > 0 THEN
    INSERT INTO category_set_stats (category, rarity, total)
    VALUES (p_category, p_rarity, p_delta)
    ON CONFLICT (category, rarity)
    DO UPDATE SET total = category_set_stats.total + EXCLUDED.total;
  ELSE
    UPDATE category_set_stats
    SET total = total + p_delta
    WHERE category = p_category AND rarity = p_rarity AND total + p_delta >= 0;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'category set stat underflow for category %, rarity %', p_category, p_rarity;
    END IF;

    DELETE FROM category_set_stats
    WHERE category = p_category AND rarity = p_rarity AND total = 0;
  END IF;
END;
$$;

CREATE FUNCTION maintain_category_set_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM adjust_category_set_stat(NEW."primaryCategory", NEW.rarity, 1);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM adjust_category_set_stat(OLD."primaryCategory", OLD.rarity, -1);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD."primaryCategory" IS DISTINCT FROM NEW."primaryCategory"
       OR OLD.rarity IS DISTINCT FROM NEW.rarity THEN
      PERFORM adjust_category_set_stat(OLD."primaryCategory", OLD.rarity, -1);
      PERFORM adjust_category_set_stat(NEW."primaryCategory", NEW.rarity, 1);
    END IF;
    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;

CREATE TRIGGER cards_category_set_stats_insert_delete
AFTER INSERT OR DELETE ON cards
FOR EACH ROW EXECUTE FUNCTION maintain_category_set_stats();

CREATE TRIGGER cards_category_set_stats_update
AFTER UPDATE OF "primaryCategory", rarity ON cards
FOR EACH ROW EXECUTE FUNCTION maintain_category_set_stats();

COMMIT;
