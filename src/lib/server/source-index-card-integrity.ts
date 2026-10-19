/** Shared post-calibration check for the existing denormalized rarity caches. */
export const SOURCE_INDEX_CARD_INTEGRITY_SQL = `
WITH slot_totals AS (
  SELECT rarity,COUNT(*) AS n,MIN(slot) AS first,MAX(slot) AS last FROM pack_draw_slots GROUP BY rarity
), expected_sets AS (
  SELECT topic.category, c.rarity::text AS rarity,COUNT(*) AS n
  FROM cards c
  CROSS JOIN LATERAL (
    SELECT DISTINCT btrim(raw_category) AS category
    FROM unnest(COALESCE(c.categories, ARRAY[]::TEXT[])) AS category_rows(raw_category)
    WHERE is_collection_set_category(raw_category)
  ) topic
  GROUP BY topic.category,c.rarity
), problems AS (
  SELECT 'slot counter' AS kind FROM pack_draw_counters c LEFT JOIN slot_totals s USING(rarity)
  WHERE c."nextSlot"<>COALESCE(s.n,0) OR (s.n>0 AND (s.first<>0 OR s.last<>s.n-1))
  UNION ALL
  SELECT 'missing slot' FROM cards c LEFT JOIN pack_draw_slots s ON s."cardId"=c.id WHERE s."cardId" IS NULL
  UNION ALL
  SELECT 'wrong slot rarity' FROM cards c JOIN pack_draw_slots s ON s."cardId"=c.id WHERE s.rarity<>c.rarity
  UNION ALL
  SELECT 'category counts' FROM expected_sets e FULL JOIN category_set_stats s USING(category,rarity)
  WHERE COALESCE(e.n,0)<>COALESCE(s.total,0)
)
SELECT COUNT(*) AS problems FROM problems
`;
