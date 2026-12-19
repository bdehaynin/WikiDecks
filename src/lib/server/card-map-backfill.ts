import type { PoolClient } from 'pg';
import { z } from 'zod';
import { cardMapUrl, isValidGeoPoint, type GeoPoint } from '@/lib/card-map';
import { fetchMediaWikiJson } from '@/lib/wikipedia';

/** Titles per coordinates request: the Action API's cap for anonymous clients. */
export const CARD_MAP_BATCH_SIZE = 50;

const coordinatesSchema = z.object({
  query: z
    .object({
      normalized: z.array(z.object({ from: z.string(), to: z.string() })).optional(),
      pages: z.array(
        z.object({
          title: z.string(),
          coordinates: z
            .array(
              z.object({
                lat: z.coerce.number(),
                lon: z.coerce.number(),
                globe: z.string().optional(),
              }),
            )
            .optional(),
        }),
      ),
    })
    .optional(),
});

/** Primary Earth coordinates for up to 50 titles, in one paced Wikipedia request. */
export async function fetchPrimaryCoordinates(
  titles: readonly string[],
): Promise<Map<string, GeoPoint>> {
  const found = new Map<string, GeoPoint>();
  if (titles.length === 0) return found;
  const data = await fetchMediaWikiJson(
    {
      titles: titles.join('|'),
      prop: 'coordinates',
      coprimary: 'primary',
      colimit: 'max',
    },
    coordinatesSchema,
    { cache: false },
  );
  const requested = new Map(
    (data.query?.normalized ?? []).map((alias) => [alias.to, alias.from] as const),
  );
  for (const page of data.query?.pages ?? []) {
    const point = page.coordinates?.[0];
    if (!point || (point.globe && point.globe.toLowerCase() !== 'earth')) continue;
    const located = { lat: point.lat, lon: point.lon };
    if (isValidGeoPoint(located)) found.set(requested.get(page.title) ?? page.title, located);
  }
  return found;
}

export interface CardMapBackfillOptions {
  /** Count what would change without writing. */
  dryRun?: boolean;
  /** Stop after this many cards have been looked at. */
  limit?: number;
  /** Resume after this card id (the last id a previous run printed). */
  afterId?: string;
  lookup?: (titles: readonly string[]) => Promise<Map<string, GeoPoint>>;
  onBatch?: (progress: { checked: number; mapped: number; lastId: string }) => void;
}

/**
 * Gives pictureless cards a locator map, 50 cards at a time: one Wikipedia request and at
 * most one small UPDATE per batch, never a table-wide rewrite. A card that gained a picture
 * meanwhile is left alone (`"imageUrl" IS NULL` is checked again in the UPDATE), so it is
 * safe while the importer runs, and safe to stop and rerun.
 */
export async function backfillCardMaps(
  client: Pick<PoolClient, 'query'>,
  options: CardMapBackfillOptions = {},
): Promise<{ checked: number; mapped: number; lastId: string | null }> {
  const lookup = options.lookup ?? fetchPrimaryCoordinates;
  let lastId = options.afterId ?? '';
  let checked = 0;
  let mapped = 0;
  for (;;) {
    const size = Math.min(
      CARD_MAP_BATCH_SIZE,
      options.limit === undefined ? CARD_MAP_BATCH_SIZE : options.limit - checked,
    );
    if (size <= 0) break;
    const { rows } = await client.query<{ id: string; wikiTitle: string }>(
      `SELECT id, "wikiTitle" FROM cards
        WHERE id > $1 AND "imageUrl" IS NULL AND "customImageUrl" IS NULL
        ORDER BY id LIMIT $2`,
      [lastId, size],
    );
    if (rows.length === 0) break;
    const points = await lookup(rows.map((row) => row.wikiTitle));
    const updates = rows.flatMap((row) => {
      const url = cardMapUrl(points.get(row.wikiTitle));
      return url ? [{ id: row.id, url }] : [];
    });
    if (updates.length > 0 && !options.dryRun) {
      const result = await client.query(
        `UPDATE cards SET "imageUrl" = batch.url
           FROM unnest($1::text[], $2::text[]) AS batch(id, url)
          WHERE cards.id = batch.id AND cards."imageUrl" IS NULL AND cards."customImageUrl" IS NULL`,
        [updates.map((update) => update.id), updates.map((update) => update.url)],
      );
      mapped += result.rowCount ?? 0;
    } else mapped += updates.length;
    checked += rows.length;
    lastId = rows.at(-1)!.id;
    options.onBatch?.({ checked, mapped, lastId });
  }
  return { checked, mapped, lastId: lastId || null };
}
