/**
 * Default ceiling for the tables the automated importers grow (`cards` and
 * `catalogue_article_previews`, indexes and TOAST included). Operators can raise or
 * lower it without a deploy through `CATALOGUE_MAX_MIB`.
 */
export const AUTOMATED_CATALOGUE_MAX_BYTES = 700 * 1024 ** 2;
/** Include row/index/TOAST overhead and reserve a whole batch before requesting it. */
export const CATALOGUE_RESERVED_BYTES_PER_ARTICLE = 32 * 1024;

/**
 * Size of what the importers actually write. The whole-database size is deliberately not
 * used: the static source-index tables (themed-pack articles, category lookup, browse and
 * index chunks) are loaded by separate publishers, are several times larger than the card
 * tables, and previously kept this guard permanently tripped. `to_regclass` makes a missing
 * table count as zero instead of failing, and the size functions need no table privileges.
 */
export const CATALOGUE_GROWTH_BYTES_SQL = `SELECT (
  COALESCE(pg_total_relation_size(to_regclass('public.cards')), 0) +
  COALESCE(pg_total_relation_size(to_regclass('public.catalogue_article_previews')), 0)
)::float8 AS bytes`;

/** `CATALOGUE_MAX_MIB` when it is a positive number, otherwise the default. */
export function catalogueMaxBytes(env: Record<string, string | undefined> = process.env): number {
  const raw = env.CATALOGUE_MAX_MIB?.trim();
  const mib = raw ? Number(raw) : NaN;
  return Number.isFinite(mib) && mib > 0 ? mib * 1024 ** 2 : AUTOMATED_CATALOGUE_MAX_BYTES;
}

export function hasCatalogueStorageHeadroom(
  bytes: number,
  articles = 20,
  maxBytes = catalogueMaxBytes(),
): boolean {
  return (
    Number.isFinite(bytes) &&
    bytes >= 0 &&
    bytes + articles * CATALOGUE_RESERVED_BYTES_PER_ARTICLE < maxBytes
  );
}
