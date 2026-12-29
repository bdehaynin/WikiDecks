/** One stored part of the full index of articles: up to 1,024 titles, compressed. */
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { z } from 'zod';
import { normalizedTitle } from '@/lib/catalogue-browse';
import { computeAtk, type RarityTier } from '@/lib/scoring';

const storedRowSchema = z.tuple([
  z.number().int().positive(),
  z.string().min(1).max(512),
  z.number().int().nonnegative(),
  z.number().int().min(500),
]);
export type BrowseRow = [key: string, pageId: number, title: string, views: number, bytes: number];
export interface BrowseChunk {
  snapshot_id: string;
  sort: string;
  rarity: RarityTier;
  chunk_index: number;
  card_count: number;
  first_key: string;
  last_key: string;
  raw_bytes: number;
  sha256: string;
  payload: Uint8Array;
}
const decodedCache = new Map<string, BrowseRow[]>();
export function decodeBrowseChunk(chunk: BrowseChunk): BrowseRow[] {
  const key = `${chunk.snapshot_id}:${chunk.sort}:${chunk.rarity}:${chunk.chunk_index}:${chunk.sha256}`;
  const cached = decodedCache.get(key);
  if (cached) return cached;
  if (createHash('sha256').update(chunk.payload).digest('hex') !== chunk.sha256)
    throw new Error('Browse checksum mismatch');
  const raw = inflateSync(chunk.payload, { maxOutputLength: 2 * 1024 * 1024 });
  if (raw.length !== chunk.raw_bytes) throw new Error('Browse length mismatch');
  const stored = z
    .array(storedRowSchema)
    .min(1)
    .max(1024)
    .parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)));
  const rows: BrowseRow[] = stored.map((row) => {
    const name =
      Buffer.from(normalizedTitle(row[1]), 'utf8').toString('hex') +
      '!' +
      String(row[0]).padStart(12, '0');
    const key =
      chunk.sort === 'atk'
        ? String(computeAtk(row[3], chunk.rarity)).padStart(6, '0') + ':' + name
        : name;
    return [key, ...row];
  });
  if (
    rows.length !== chunk.card_count ||
    rows[0]![0] !== chunk.first_key ||
    rows.at(-1)![0] !== chunk.last_key ||
    rows.some((row, n) => n > 0 && row[0] <= rows[n - 1]![0])
  )
    throw new Error('Invalid browse ordering');
  if (decodedCache.size >= 24) decodedCache.delete(decodedCache.keys().next().value!);
  decodedCache.set(key, rows);
  return rows;
}
