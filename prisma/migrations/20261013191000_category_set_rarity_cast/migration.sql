-- Card.rarity is a PostgreSQL enum; category_set_stats stores its key as text.
-- Cast explicitly inside the trigger so card writes can maintain these rows.
CREATE OR REPLACE FUNCTION maintain_category_set_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM adjust_category_set_stat(NEW."primaryCategory", NEW.rarity::TEXT, 1);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM adjust_category_set_stat(OLD."primaryCategory", OLD.rarity::TEXT, -1);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD."primaryCategory" IS DISTINCT FROM NEW."primaryCategory"
       OR OLD.rarity IS DISTINCT FROM NEW.rarity THEN
      PERFORM adjust_category_set_stat(OLD."primaryCategory", OLD.rarity::TEXT, -1);
      PERFORM adjust_category_set_stat(NEW."primaryCategory", NEW.rarity::TEXT, 1);
    END IF;
    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;
