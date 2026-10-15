/** Conservative ceiling below the independently verified 1 GiB Neon branch quota. */
export const AUTOMATED_CATALOGUE_MAX_BYTES = 700 * 1024 ** 2;
/** Include row/index/TOAST overhead and reserve a whole batch before requesting it. */
export const CATALOGUE_RESERVED_BYTES_PER_ARTICLE = 32 * 1024;
export function hasCatalogueStorageHeadroom(bytes: number, articles = 20): boolean {
  return (
    Number.isFinite(bytes) &&
    bytes >= 0 &&
    bytes + articles * CATALOGUE_RESERVED_BYTES_PER_ARTICLE < AUTOMATED_CATALOGUE_MAX_BYTES
  );
}
