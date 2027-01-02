/**
 * lib/card-types.ts
 * ---------------------------------------------------------------------------
 * The card shape the UI renders.
 *
 * Kept in a pure module (no `server-only`, no Prisma import) because it crosses
 * the client/server boundary:
 *
 *   server component -> client component   (props)
 *   server action / route handler -> client (JSON)
 *
 * Defining it next to the Prisma queries would force every client component
 * that types its props to reach into a server-only module.
 */

import type { RarityTier } from './scoring';
import type { CardVariant } from './cards/variants';

export interface DisplayCard {
  /** Source entry has verified ATK/rarity but no measured DEF or full profile yet. */
  indexedOnly?: boolean;
  /** Database id when available, otherwise the wiki title. */
  id: string;
  /** Exact owned-copy id when the viewer owns this card (including fresh pulls). */
  userCardId?: string;
  /** Canonical Wikipedia title; the natural unique key for a card. */
  wikiTitle: string;
  displayTitle: string;
  /** Short flavour line from the Page Summary API. */
  snippet: string;
  /**
   * Opening paragraphs of the article (plain-text lead). Rendered as the
   * card body with `snippet` as fallback; `undefined` (older payloads and
   * quiz-only shapes) reads as "no lead text", so nothing ever blanks.
   */
  extract?: string;
  imageUrl: string | null;
  rarity: RarityTier;
  rarityLabel: string;
  raritySlug: string;
  qScore?: number | null;
  atk: number;
  def: number;
  /** `atk + def + rarity bonus`; the headline number in the UI. */
  power: number;
  /** 30-day pageview total when the card was generated. */
  pageviews: number;
  categories: string[];
  pageUrl: string;
  isFavorite: boolean;
  /** ISO timestamp, or `null` when the card came from the live catalogue. */
  acquiredAt: string | null;
  /** Non-empty when stats could not be fully refreshed from the APIs. */
  degraded: string[];
  /**
   * Moderation flag: the article's topic/imagery is sensitive. The blur
   * switch only blurs flagged cards - `undefined` (older payloads) reads
   * as unflagged, so nothing ever blurs by accident.
   */
  isSensitive?: boolean;
  /**
   * Pull treatment (shiny; the legacy full-art flag is ignored). Present on freshly opened cards and
   * owned copies; absent on catalogue rows that never rolled one. Renderers
   * treat a missing variant as the standard printing.
   */
  variant?: CardVariant;
  /** Public mint attribution for the card's first pack pull, when known. */
  /** Null with a `firstPulledAt`: that player has since deleted their account. */
  firstPulledByUserId?: string | null;
  firstPulledByUsername?: string | null;
  firstPulledAt?: string | null;
  /** Calendar edition for a copy awarded by a monthly booster. */
  editionMonth?: string | null;
  /** Fresh pulls only: the player owned no copy of this article before the pack. */
  newToCollection?: boolean;
  /** Fresh pulls only: nobody had pulled this article from a pack before. */
  worldFirst?: boolean;
  /** Fresh pulls only: a friend who wishes for this card, and how many more do. */
  wantedBy?: { name: string; others: number };
}

/** Where a set of cards came from, so the UI can label a fallback honestly. */
export type CardSource = 'database' | 'catalogue';

export interface CardCollection {
  cards: DisplayCard[];
  source: CardSource;
  totalCount: number;
  /** Present when the database was expected but unusable. */
  notice: string | null;
  /** Pack draws only: cards in the whole catalogue per tier, not just the sample dealt from. */
  stockByTier?: Partial<Record<RarityTier, number>>;
}
