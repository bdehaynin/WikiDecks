/** Include row/index/TOAST overhead and reserve a whole batch before requesting it. */
export const CATALOGUE_RESERVED_BYTES_PER_ARTICLE = 32 * 1024;

/**
 * Size of what the importers actually write. The whole-database size is deliberately not
 * used: the static source-index tables (themed-pack articles, category lookup, browse and
 * index chunks) are loaded by separate publishers and are several times larger than the card
 * tables. `to_regclass` makes a missing table count as zero instead of failing, and the size
 * functions need no table privileges.
 */
export const CATALOGUE_GROWTH_BYTES_SQL = `SELECT (
  COALESCE(pg_total_relation_size(to_regclass('public.cards')), 0) +
  COALESCE(pg_total_relation_size(to_regclass('public.catalogue_article_previews')), 0)
)::float8 AS bytes`;

/**
 * Optional ceiling for the card tables. The Neon plan has no storage limit, so there is no
 * ceiling unless `CATALOGUE_MAX_MIB` is set (for example as a repository variable). A
 * non-empty value that is not a positive number throws instead of silently removing a cap
 * the operator meant to set.
 */
export function catalogueMaxBytes(env: Record<string, string | undefined> = process.env): number {
  const raw = env.CATALOGUE_MAX_MIB?.trim();
  if (!raw) return Infinity;
  const mib = Number(raw);
  if (!Number.isFinite(mib) || mib <= 0)
    throw new Error('CATALOGUE_MAX_MIB must be a positive number of MiB.');
  return mib * 1024 ** 2;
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
