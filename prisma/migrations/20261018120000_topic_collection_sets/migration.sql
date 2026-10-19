-- Collection sets are direct, independent Wikipedia topic memberships.
-- We intentionally do not walk parent categories: a battle belongs to a
-- battle topic, while only articles that directly name a war enter "Wars".
CREATE OR REPLACE FUNCTION is_collection_set_category(p_category TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT p_category IS NOT NULL
    AND btrim(p_category) <> ''
    AND NOT (
      lower(p_category) LIKE ANY (ARRAY[
        '%articles %', '%all %', '%pages %', '%use %', '%cs1:%',
        '%articles with%', '%cs1%', '%births%', '%deaths%', '%established in%',
        '%disestablished in%', '%use dmy dates%', '%use british english%',
        '%use american english%', '%commons category%', '%commons link%',
        '%coordinates on wikidata%', '%biography with signature%',
        '%official website%', '%short description%', '%year of birth missing%',
        '%place of birth missing%', '%source attribution%', '%nrisref%',
        '%potentially dated statements%', '%living people%', '%template %', '%deprecated %',
        '%webarchive%', '%all articles%', '%pages with%', '%pages using%',
        '%good articles%', '%featured articles%', '%spoken articles%',
        '%articles needing%', '%articles lacking%', '%wikipedia %'
      ])
    )
    AND NOT (
      lower(p_category) ~ '(^|[^a-z])jews?([^a-z]|$)'
      OR lower(p_category) ~ '(^|[^a-z])jewish people([^a-z]|$)'
      OR lower(p_category) ~ '(^|[^a-z])(christians?|muslims?|hindus?|buddhists?|sikhs?|catholics?|protestants?|mormons?|jains?|taoists?|atheists?|agnostics?)([^a-z]|$)'
      OR lower(p_category) ~ '(^|[^a-z])people of .+ descent([^a-z]|$)'
      OR lower(p_category) ~ '(^|[^a-z])ethnic groups?([^a-z]|$)'
      OR lower(p_category) ~ '(^|[^a-z])ethnic minorities([^a-z]|$)'
    )
$$;

CREATE OR REPLACE FUNCTION adjust_card_collection_topic_stats(p_categories TEXT[], p_rarity TEXT, p_delta INTEGER)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE p_category TEXT;
BEGIN
  FOR p_category IN
    SELECT DISTINCT btrim(raw_category)
    FROM unnest(COALESCE(p_categories, ARRAY[]::TEXT[])) AS category_rows(raw_category)
    WHERE is_collection_set_category(raw_category)
  LOOP
    PERFORM adjust_category_set_stat(p_category, p_rarity, p_delta);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION maintain_collection_topic_stats()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM adjust_card_collection_topic_stats(NEW.categories, NEW.rarity::TEXT, 1);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM adjust_card_collection_topic_stats(OLD.categories, OLD.rarity::TEXT, -1);
    RETURN OLD;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.categories IS DISTINCT FROM NEW.categories
       OR OLD.rarity IS DISTINCT FROM NEW.rarity THEN
      PERFORM adjust_card_collection_topic_stats(OLD.categories, OLD.rarity::TEXT, -1);
      PERFORM adjust_card_collection_topic_stats(NEW.categories, NEW.rarity::TEXT, 1);
    END IF;
    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS cards_category_set_stats_insert_delete ON cards;
DROP TRIGGER IF EXISTS cards_category_set_stats_update ON cards;

TRUNCATE TABLE category_set_stats;
INSERT INTO category_set_stats (category, rarity, total)
SELECT topic.category, c.rarity::TEXT, COUNT(*)::INTEGER
FROM cards c
CROSS JOIN LATERAL (
  SELECT DISTINCT btrim(raw_category) AS category
  FROM unnest(COALESCE(c.categories, ARRAY[]::TEXT[])) AS category_rows(raw_category)
  WHERE is_collection_set_category(raw_category)
) topic
GROUP BY topic.category, c.rarity;

CREATE TRIGGER cards_collection_topic_stats_insert_delete
AFTER INSERT OR DELETE ON cards
FOR EACH ROW EXECUTE FUNCTION maintain_collection_topic_stats();

CREATE TRIGGER cards_collection_topic_stats_update
AFTER UPDATE OF categories, rarity ON cards
FOR EACH ROW EXECUTE FUNCTION maintain_collection_topic_stats();

-- Collection-set totals and membership are sourced from the complete
-- eligible Wikipedia snapshot, independently of the currently playable cards.
CREATE TABLE IF NOT EXISTS collection_set_snapshots (
  id VARCHAR(32) PRIMARY KEY,
  wiki_date VARCHAR(8) NOT NULL,
  eligible_articles INTEGER NOT NULL CHECK (eligible_articles > 0),
  set_count INTEGER NOT NULL CHECK (set_count >= 0),
  membership_count INTEGER NOT NULL CHECK (membership_count >= 0),
  content_sha256 CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collection_set_state (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  active_snapshot_id VARCHAR(32) REFERENCES collection_set_snapshots(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS collection_set_definitions (
  snapshot_id VARCHAR(32) NOT NULL REFERENCES collection_set_snapshots(id) ON DELETE CASCADE,
  title VARCHAR(255) NOT NULL,
  family VARCHAR(80) NOT NULL,
  member_count INTEGER NOT NULL CHECK (member_count >= 20 AND member_count <= 500),
  PRIMARY KEY (snapshot_id, title)
);
CREATE INDEX IF NOT EXISTS collection_set_definitions_family_idx
  ON collection_set_definitions(snapshot_id, family);

CREATE TABLE IF NOT EXISTS collection_set_members (
  snapshot_id VARCHAR(32) NOT NULL,
  set_title VARCHAR(255) NOT NULL,
  page_id INTEGER NOT NULL,
  wiki_title VARCHAR(512) NOT NULL,
  PRIMARY KEY (snapshot_id, set_title, page_id),
  FOREIGN KEY (snapshot_id, set_title)
    REFERENCES collection_set_definitions(snapshot_id, title) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS collection_set_members_title_idx
  ON collection_set_members(snapshot_id, wiki_title);
CREATE INDEX IF NOT EXISTS collection_set_members_set_title_idx
  ON collection_set_members(snapshot_id, set_title, wiki_title);
