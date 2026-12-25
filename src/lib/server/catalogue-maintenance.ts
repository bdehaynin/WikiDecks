/**
 * lib/server/catalogue-maintenance.ts
 * ---------------------------------------------------------------------------
 * Self-heal for catalogue-derived database objects.
 *
 * `prisma db push` creates tables, columns and indexes but skips everything
 * that lives only in migration SQL: plpgsql functions, triggers and data
 * backfills. A pushed database therefore serves cards while reporting an
 * empty catalogue to packs (`pack_draw_slots`/`pack_draw_counters` stay
 * empty), blank collection set counters (`category_set_stats` stays empty) and
 * empty themed pools (`categoryKeys` stays `[]`) - and future card writes
 * silently stop maintaining those rows without the triggers.
 *
 * `ensureCatalogueDerivedData` repairs exactly that, idempotently: cheap
 * existence probes first (a healthy database costs a few indexed lookups),
 * then one advisory-locked transaction creating the routines and backfilling
 * a bounded batch from `cards`. It never throws into callers - on any failure the read paths
 * keep their existing empty-database behaviour. Call it from catalogue
 * reads once the caller knows the database is up.
 */

import { prisma } from '@/lib/prisma';

const MAINTENANCE_LOCK = 'wikidecks-catalogue-maintenance';

const EXPECTED_CARD_TRIGGERS = [
  'cards_pack_draw_slots_insert',
  'cards_pack_draw_slots_update',
  'cards_pack_draw_slots_delete',
  'cards_assign_themed_pack_memberships',
  'cards_collection_topic_stats_insert_delete',
  'cards_collection_topic_stats_update',
] as const;

const PACK_SLOTS_FUNCTION = `
CREATE OR REPLACE FUNCTION maintain_pack_draw_slots() RETURNS TRIGGER AS $$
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
`;

const NORMALIZE_KEYS_FUNCTION = `
CREATE OR REPLACE FUNCTION normalize_card_category_keys() RETURNS trigger AS $$
BEGIN
  NEW."categoryKeys" := ARRAY(
    SELECT lower(btrim(category))
    FROM unnest(COALESCE(NEW."categories", ARRAY[]::TEXT[])) AS values_table(category)
    WHERE btrim(category) <> ''
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
`;

const ASSIGN_THEMED_PACKS_FUNCTION = `
CREATE OR REPLACE FUNCTION assign_card_themed_pack_memberships() RETURNS trigger AS $$
DECLARE
  active_version TEXT;
  nearest_distance INTEGER;
BEGIN
  NEW."categoryKeys" := ARRAY(
    SELECT lower(btrim(replace(category, '_', ' ')))
    FROM unnest(COALESCE(NEW."categories", ARRAY[]::TEXT[])) AS values_table(category)
    WHERE btrim(category) <> ''
  );
  NEW."themedPackKeys" := ARRAY[]::TEXT[];
  NEW."primaryThemedPackKey" := NULL;
  NEW."themeAssignmentVersion" := NULL;

  SELECT "activeVersion" INTO active_version
  FROM "themed_pack_taxonomy_state" WHERE "id" = 1;
  IF active_version IS NULL OR cardinality(NEW."categoryKeys") = 0 THEN
    RETURN NEW;
  END IF;

  SELECT MIN(lookup."distance") INTO nearest_distance
  FROM unnest(NEW."categoryKeys") AS card_category(category_key)
  JOIN "themed_pack_category_lookup" AS lookup
    ON lookup."version" = active_version
   AND lookup."categoryKey" = card_category.category_key;

  IF nearest_distance IS NULL THEN
    NEW."themeAssignmentVersion" := active_version;
    RETURN NEW;
  END IF;

  SELECT COALESCE(array_agg(assigned.pack_slug ORDER BY assigned.pack_slug), ARRAY[]::TEXT[])
    INTO NEW."themedPackKeys"
  FROM (
    SELECT DISTINCT unnest(lookup."packSlugs") AS pack_slug
    FROM unnest(NEW."categoryKeys") AS card_category(category_key)
    JOIN "themed_pack_category_lookup" AS lookup
      ON lookup."version" = active_version
     AND lookup."categoryKey" = card_category.category_key
    WHERE lookup."distance" = nearest_distance
  ) AS assigned;

  NEW."primaryThemedPackKey" := NEW."themedPackKeys"[1];
  NEW."themeAssignmentVersion" := active_version;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
`;

const ADJUST_SET_STAT_FUNCTION = `
CREATE OR REPLACE FUNCTION adjust_category_set_stat(p_category TEXT, p_rarity TEXT, p_delta INTEGER)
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
`;

const MAINTAIN_SET_STATS_FUNCTION = `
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
      OR lower(p_category) ~ '(^|[^a-z])(christians?|muslims?|hindus?|buddhists?|sikhs?|atheists?|agnostics?)([^a-z]|$)'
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
`;

async function createRoutines(execute: (sql: string) => Promise<unknown>): Promise<void> {
  await execute(PACK_SLOTS_FUNCTION);
  await execute(NORMALIZE_KEYS_FUNCTION);
  await execute(ASSIGN_THEMED_PACKS_FUNCTION);
  await execute(ADJUST_SET_STAT_FUNCTION);
  await execute(MAINTAIN_SET_STATS_FUNCTION);
  await execute('DROP TRIGGER IF EXISTS "cards_pack_draw_slots_insert" ON "cards"');
  await execute(
    'CREATE TRIGGER "cards_pack_draw_slots_insert" AFTER INSERT ON "cards" FOR EACH ROW EXECUTE FUNCTION maintain_pack_draw_slots()',
  );
  await execute('DROP TRIGGER IF EXISTS "cards_pack_draw_slots_update" ON "cards"');
  await execute(
    'CREATE TRIGGER "cards_pack_draw_slots_update" BEFORE UPDATE OF "rarity" ON "cards" FOR EACH ROW EXECUTE FUNCTION maintain_pack_draw_slots()',
  );
  await execute('DROP TRIGGER IF EXISTS "cards_pack_draw_slots_delete" ON "cards"');
  await execute(
    'CREATE TRIGGER "cards_pack_draw_slots_delete" BEFORE DELETE ON "cards" FOR EACH ROW EXECUTE FUNCTION maintain_pack_draw_slots()',
  );
  await execute('DROP TRIGGER IF EXISTS "cards_normalize_category_keys" ON "cards"');
  await execute('DROP TRIGGER IF EXISTS "cards_assign_themed_pack_memberships" ON "cards"');
  await execute(
    'CREATE TRIGGER "cards_assign_themed_pack_memberships" BEFORE INSERT OR UPDATE OF "categories" ON "cards" FOR EACH ROW EXECUTE FUNCTION assign_card_themed_pack_memberships()',
  );
  await execute('DROP TRIGGER IF EXISTS cards_category_set_stats_insert_delete ON cards');
  await execute('DROP TRIGGER IF EXISTS cards_category_set_stats_update ON cards');
  await execute('DROP TRIGGER IF EXISTS cards_collection_topic_stats_insert_delete ON cards');
  await execute(
    'CREATE TRIGGER cards_collection_topic_stats_insert_delete AFTER INSERT OR DELETE ON cards FOR EACH ROW EXECUTE FUNCTION maintain_collection_topic_stats()',
  );
  await execute('DROP TRIGGER IF EXISTS cards_collection_topic_stats_update ON cards');
  await execute(
    'CREATE TRIGGER cards_collection_topic_stats_update AFTER UPDATE OF categories, rarity ON cards FOR EACH ROW EXECUTE FUNCTION maintain_collection_topic_stats()',
  );
}

/**
 * Repair catalogue-derived rows and routines when a pushed (never migrated)
 * database is missing them. Idempotent: a healthy database only pays a few
 * indexed counts. Never throws - callers keep their existing behaviour on
 * failure. Only call once the caller knows the database is reachable.
 */
/**
 * Rows a request-time repair rewrites at most. A rewrite leaves one dead
 * row version per card, so rewriting the whole catalogue (millions of rows)
 * inside a pack opening would hold row locks for minutes and double the
 * table on disk. Larger backfills go through `backfillThemedMemberships`
 * from a script.
 */
export const REQUEST_REPAIR_BATCH = 5_000;

/** How long a warm server trusts a healthy probe before probing again. */
const HEALTHY_PROBE_TTL_MS = 10 * 60_000;
let healthyUntil = 0;
let checking: Promise<void> | null = null;

/** Test hook: forget the cached healthy probe. */
export function forgetCatalogueHealth(): void {
  healthyUntil = 0;
}

/**
 * Repair catalogue-derived rows and routines when a pushed (never migrated)
 * database is missing them. Idempotent: a healthy database only pays a few
 * indexed existence probes, at most once per warm server every ten minutes.
 * Never throws - callers keep their existing behaviour on failure. Only call
 * once the caller knows the database is reachable.
 */
export async function ensureCatalogueDerivedData(): Promise<void> {
  if (Date.now() < healthyUntil) return;
  // Packs opened together share one check.
  checking ??= checkCatalogue().finally(() => {
    checking = null;
  });
  return checking;
}

async function checkCatalogue(): Promise<void> {
  try {
    // Existence probes, not counts: counting millions of cards on every pack
    // opening cost over a second at 300k cards and grows with the catalogue.
    const [anySlot, anyCard, unkeyedCards, anyStat, triggers, taxonomyState] = await Promise.all([
      prisma.packDrawSlot.findFirst({ select: { cardId: true } }),
      prisma.card.findFirst({ select: { id: true } }),
      // Only cards that have categories can gain keys: an article with no
      // categories keeps `[]` after a rewrite, so probing it would rerun the
      // repair on every pack opening. Kept apart from the LIMIT: for one row
      // PostgreSQL would sooner read the whole table, 45 s at 7 million cards.
      prisma.$queryRaw<Array<{ id: string }>>`
        WITH unkeyed AS MATERIALIZED (
          SELECT id, categories FROM cards WHERE "categoryKeys" = '{}'
        )
        SELECT id FROM unkeyed WHERE cardinality(categories) > 0 LIMIT 1
      `,
      prisma.categorySetStat.findFirst({ select: { category: true } }),
      prisma.$queryRaw<Array<{ tgname: string }>>`
        SELECT tgname FROM pg_trigger
        WHERE NOT tgisinternal AND tgrelid = 'cards'::regclass
      `,
      prisma.themedPackTaxonomyState.findUnique({ where: { id: 1 } }),
    ]);
    const legacyStatsPresent = triggers.some((trigger) =>
      ['cards_category_set_stats_insert_delete', 'cards_category_set_stats_update'].includes(
        trigger.tgname,
      ),
    );
    const routinesOk =
      !legacyStatsPresent &&
      EXPECTED_CARD_TRIGGERS.every((name) => triggers.some((trigger) => trigger.tgname === name));
    const needsSlots = anyCard !== null && anySlot === null;
    const needsKeys = unkeyedCards.length > 0;
    const needsMemberships =
      Boolean(taxonomyState?.activeVersion) &&
      !triggers.some((trigger) => trigger.tgname === 'cards_assign_themed_pack_memberships');
    const topicStatsReady =
      triggers.some((trigger) => trigger.tgname === 'cards_collection_topic_stats_insert_delete') &&
      triggers.some((trigger) => trigger.tgname === 'cards_collection_topic_stats_update');
    // Overlapping deployments can reinstall legacy triggers alongside the new
    // ones, double-counting writes. Remove them and rebuild the derived totals.
    // Missing topic triggers mean this database still has legacy primary
    // category counters, so rebuild once. A zero counter table with existing
    // pack slots also signals a pushed catalogue whose routines never ran.
    const needsStats =
      legacyStatsPresent || !topicStatsReady || (anyStat === null && anySlot !== null);
    if (routinesOk && !needsSlots && !needsKeys && !needsStats && !needsMemberships) {
      healthyUntil = Date.now() + HEALTHY_PROBE_TTL_MS;
      return;
    }

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${MAINTENANCE_LOCK}))`;
      await createRoutines((sql) => tx.$executeRawUnsafe(sql));
      if (needsSlots) {
        await tx.$executeRaw`
          INSERT INTO "pack_draw_counters" ("rarity", "nextSlot")
          SELECT rarity::"Rarity", 0
          FROM unnest(enum_range(NULL::"Rarity")) AS rarity
          ON CONFLICT DO NOTHING
        `;
        await tx.$executeRaw`
          WITH ranked AS (
            SELECT "id", "rarity", row_number() OVER (
              PARTITION BY "rarity" ORDER BY "id"
            ) - 1 AS slot
            FROM "cards"
          )
          INSERT INTO "pack_draw_slots" ("rarity", "slot", "cardId")
          SELECT "rarity", slot::INTEGER, "id" FROM ranked
          ON CONFLICT DO NOTHING
        `;
        await tx.$executeRaw`
          UPDATE "pack_draw_counters" counter
          SET "nextSlot" = counts.total
          FROM (
            SELECT "rarity", count(*)::INTEGER AS total
            FROM "cards"
            GROUP BY "rarity"
          ) counts
          WHERE counter."rarity" = counts."rarity"
        `;
      }
      // Rewriting `categories` re-runs the membership trigger. Only rows that
      // need it, and at most one bounded batch per request: see
      // REQUEST_REPAIR_BATCH. A bigger backlog is logged for the script.
      let repaired = 0;
      if (needsMemberships) {
        repaired = await tx.$executeRaw`
          UPDATE "cards" SET "categories" = "categories"
          WHERE "id" IN (
            SELECT "id" FROM "cards"
            WHERE cardinality("categories") > 0
              AND "themeAssignmentVersion" IS DISTINCT FROM ${taxonomyState?.activeVersion ?? null}
            LIMIT ${REQUEST_REPAIR_BATCH}
          )
        `;
      } else if (needsKeys) {
        repaired = await tx.$executeRaw`
          UPDATE "cards" SET "categories" = "categories"
          WHERE "id" IN (
            SELECT "id" FROM "cards"
            WHERE "categoryKeys" = '{}' AND cardinality("categories") > 0
            LIMIT ${REQUEST_REPAIR_BATCH}
          )
        `;
      }
      if (repaired >= REQUEST_REPAIR_BATCH) {
        console.warn(
          '[catalogue-maintenance] more cards need themed memberships; run scripts/backfill-themed-memberships.ts',
        );
      }
      if (needsStats) {
        await tx.$executeRaw`TRUNCATE TABLE category_set_stats`;
        await tx.$executeRaw`
          INSERT INTO category_set_stats (category, rarity, total)
          SELECT topic.category, c.rarity::TEXT, COUNT(*)::INTEGER
          FROM cards c
          CROSS JOIN LATERAL (
            SELECT DISTINCT btrim(raw_category) AS category
            FROM unnest(COALESCE(c.categories, ARRAY[]::TEXT[])) AS category_rows(raw_category)
            WHERE is_collection_set_category(raw_category)
          ) topic
          GROUP BY topic.category, c.rarity
          ON CONFLICT DO NOTHING
        `;
      }
    });
  } catch (error) {
    console.warn('[catalogue-maintenance] repair skipped:', error);
  }
}
