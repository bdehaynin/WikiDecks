/** Small public types shared with the catalog client. No database or Node imports. */
import type { PurchasedCard } from './api-client';
import type { RarityTier } from './scoring';

export type IndexedCatalogueSort = 'rarity' | 'name-asc' | 'name-desc' | 'atk-asc' | 'atk-desc';
export interface IndexedCatalogueArticle {
  pageId: number;
  wikiTitle: string;
  rarity: RarityTier;
  atk: number;
  pageviews: number;
  card: PurchasedCard | null;
  preview?: { snippet: string; imageUrl: string | null; isSensitive: boolean } | null;
}
export interface IndexedCataloguePage {
  articles: IndexedCatalogueArticle[];
  totalCount: number;
  countByRarity: Record<RarityTier, number>;
  nextCursor: string | null;
  snapshotId: string;
}

/** Hex UTF-8 avoids differences between PostgreSQL C and JavaScript UTF-16 sorting. */
export function normalizedTitle(title: string): string {
  return title.replace(/_/g, ' ').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}
