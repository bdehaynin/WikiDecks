/**
 * lib/server/showcase.ts
 * ---------------------------------------------------------------------------
 * Customizable profile showcase: resolution plus the two coin writes.
 *
 * Reads frame whatever the stored `showcaseCards` name - each id must still
 * resolve to a copy the profile owner holds, so a traded or dusted copy
 * leaves its slot empty instead of rendering a stranger's card. Only explicit
 * user picks are displayed; empty slots are never filled automatically.
 *
 * Writes own their transactions. Slot unlocks and theme purchases spend
 * coins with the guarded `updateMany({ coins: { gte } })` pattern, so a
 * double-click can never overdraw - the second write sees the smaller
 * balance and fails closed.
 */

import 'server-only';

import { resolveCardImage } from '@/lib/artwork-overrides';
import { computePower, RARITY_LABELS, type RarityTier } from '@/lib/scoring';
import { prisma } from '@/lib/prisma';
import {
  SHOWCASE_DEFAULT_THEME,
  SHOWCASE_MAX_SLOTS,
  SHOWCASE_SLOT_COST,
  showcaseDisplayIds,
  showcaseThemeById,
} from '../showcase';

export interface ShowcaseCardView {
  id: string;
  wikiTitle: string;
  snippet: string;
  pageviews: number;
  pageUrl: string;
  variant: { isFullArt: boolean; isShiny: boolean };
  userCardId: string;
  slotIndex?: number;
  displayTitle: string;
  imageUrl: string | null;
  rarity: string;
  rarityLabel: string;
  atk: number;
  def: number;
  power: number;
  isSensitive: boolean;
}

export interface ShowcaseView {
  slots: number;
  maxSlots: number;
  /** Active theme key (always a known catalogue id). */
  theme: string;
  /** Unlocked theme keys. */
  ownedThemes: string[];
  cards: ShowcaseCardView[];
  /** Whether the frame contains any user-selected cards. */
  customized: boolean;
}

interface ShowcaseCopy {
  id: string;
  isFullArt: boolean;
  isShiny: boolean;
  card: {
    id: string;
    snippet: string;
    pageviews: number;
    pageUrl: string | null;
    displayTitle: string;
    imageUrl: string | null;
    customImageUrl: string | null;
    wikiTitle: string;
    rarity: RarityTier;
    atk: number;
    def: number;
    isSensitive: boolean;
  };
}

function toCardView(row: ShowcaseCopy, power: number): ShowcaseCardView {
  const art = resolveCardImage({
    wikiTitle: row.card.wikiTitle,
    customImageUrl: row.card.customImageUrl,
    imageUrl: row.card.imageUrl,
  });
  return {
    id: row.card.id,
    wikiTitle: row.card.wikiTitle,
    snippet: row.card.snippet,
    pageviews: row.card.pageviews,
    pageUrl:
      row.card.pageUrl ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(row.card.wikiTitle)}`,
    variant: { isFullArt: row.isFullArt, isShiny: row.isShiny },
    userCardId: row.id,
    displayTitle: row.card.displayTitle,
    imageUrl: art.url,
    rarity: row.card.rarity,
    rarityLabel: RARITY_LABELS[row.card.rarity],
    atk: row.card.atk,
    def: row.card.def,
    power,
    isSensitive: row.card.isSensitive,
  };
}

/** Frame explicit stored picks from owned copies, preserving their slot positions. */
export function resolveShowcase(input: {
  storedIds: readonly string[];
  slots: number;
  themeId: string;
  themeIds: readonly string[];
  copies: ShowcaseCopy[];
}): ShowcaseView {
  const slots = Math.min(
    Math.max(Number.isInteger(input.slots) ? input.slots : 5, 0),
    SHOWCASE_MAX_SLOTS,
  );
  const scored = input.copies.map((row) => ({
    row,
    power: computePower(row.card.atk, row.card.def, row.card.rarity),
  }));
  const display = showcaseDisplayIds({ storedIds: input.storedIds, slots, strongestIds: [] });

  const byId = new Map(scored.map(({ row, power }) => [row.id, toCardView(row, power)]));
  const cards = display.ids
    .map((id, slotIndex) => {
      const card = byId.get(id);
      return card ? { ...card, slotIndex } : undefined;
    })
    .filter((card) => card !== undefined);

  const theme = showcaseThemeById(input.themeId)?.id ?? SHOWCASE_DEFAULT_THEME;
  const owned = new Set(input.themeIds.filter((id) => showcaseThemeById(id) !== null));
  owned.add(SHOWCASE_DEFAULT_THEME);

  return {
    slots,
    maxSlots: SHOWCASE_MAX_SLOTS,
    theme,
    ownedThemes: [...owned],
    cards,
    customized: display.customized,
  };
}

export type UpdateShowcaseResult =
  | { kind: 'ok'; showcase: ShowcaseView; coins: number; purchasedTheme: string | null }
  | { kind: 'not_found' }
  | { kind: 'too_many'; max: number }
  | { kind: 'not_owned' }
  | { kind: 'insufficient_funds'; required: number; balance: number };

/**
 * Store featured copies and/or the active theme.
 *
 * Picks must all be copies the caller holds, at most their unlocked slots.
 * Selecting a locked theme buys it first (guarded coin spend) - one route,
 * one transaction chain, so the frame and the wallet can never disagree.
 */
export async function updateShowcase(
  userId: string,
  cardIds: string[] | undefined,
  themeId: string | undefined,
): Promise<UpdateShowcaseResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      coins: true,
      showcaseSlots: true,
      showcaseCards: true,
      showcaseTheme: true,
      showcaseThemes: true,
    },
  });
  if (!user) return { kind: 'not_found' };

  const slots = Math.min(Math.max(user.showcaseSlots, 0), SHOWCASE_MAX_SLOTS);
  const nextCards = cardIds ?? user.showcaseCards;
  if (nextCards.length > slots) return { kind: 'too_many', max: slots };
  const chosenIds = nextCards.filter(Boolean);
  if (chosenIds.length > 0) {
    const owned = await prisma.userCard.count({
      where: { userId, id: { in: chosenIds } },
    });
    if (owned !== chosenIds.length) return { kind: 'not_owned' };
  }

  const theme =
    showcaseThemeById(themeId ?? user.showcaseTheme) ?? showcaseThemeById(SHOWCASE_DEFAULT_THEME)!;
  const ownedThemes = new Set(user.showcaseThemes.filter((id) => showcaseThemeById(id) !== null));
  ownedThemes.add(SHOWCASE_DEFAULT_THEME);

  let purchasedTheme: string | null = null;
  let coins = user.coins;
  if (!ownedThemes.has(theme.id)) {
    if (theme.priceCoins > 0) {
      const spent = await prisma.user.updateMany({
        where: { id: userId, coins: { gte: theme.priceCoins } },
        data: { coins: { decrement: theme.priceCoins } },
      });
      if (spent.count === 0) {
        return { kind: 'insufficient_funds', required: theme.priceCoins, balance: user.coins };
      }
      coins -= theme.priceCoins;
    }
    ownedThemes.add(theme.id);
    purchasedTheme = theme.id;
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      showcaseCards: nextCards,
      showcaseTheme: theme.id,
      showcaseThemes: [...ownedThemes],
    },
  });

  const copies = await prisma.userCard.findMany({
    where: { userId, id: { in: nextCards.filter(Boolean) } },
    select: {
      id: true,
      isFullArt: true,
      isShiny: true,
      card: {
        select: {
          id: true,
          snippet: true,
          pageviews: true,
          pageUrl: true,
          isSensitive: true,
          displayTitle: true,
          imageUrl: true,
          customImageUrl: true,
          wikiTitle: true,
          rarity: true,
          atk: true,
          def: true,
        },
      },
    },
  });
  return {
    kind: 'ok',
    showcase: resolveShowcase({
      storedIds: nextCards,
      slots,
      themeId: theme.id,
      themeIds: [...ownedThemes],
      copies: copies as ShowcaseCopy[],
    }),
    coins,
    purchasedTheme,
  };
}

export type UnlockSlotResult =
  | { kind: 'ok'; showcase: ShowcaseView; slots: number; coins: number }
  | { kind: 'not_found' }
  | { kind: 'maxed'; max: number }
  | { kind: 'insufficient_funds'; required: number; balance: number };

/** Unlock one extra display slot for a flat 1,000 coins (max 10). */
export async function unlockShowcaseSlot(userId: string): Promise<UnlockSlotResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      coins: true,
      showcaseSlots: true,
      showcaseCards: true,
      showcaseTheme: true,
      showcaseThemes: true,
    },
  });
  if (!user) return { kind: 'not_found' };
  if (user.showcaseSlots >= SHOWCASE_MAX_SLOTS) {
    return { kind: 'maxed', max: SHOWCASE_MAX_SLOTS };
  }

  const spent = await prisma.user.updateMany({
    where: { id: userId, coins: { gte: SHOWCASE_SLOT_COST } },
    data: { coins: { decrement: SHOWCASE_SLOT_COST } },
  });
  if (spent.count === 0) {
    return { kind: 'insufficient_funds', required: SHOWCASE_SLOT_COST, balance: user.coins };
  }
  const slots = user.showcaseSlots + 1;
  await prisma.user.update({
    where: { id: userId },
    data: { showcaseSlots: slots },
  });

  const copies = await prisma.userCard.findMany({
    where: { userId },
    select: {
      id: true,
      isFullArt: true,
      isShiny: true,
      card: {
        select: {
          id: true,
          snippet: true,
          pageviews: true,
          pageUrl: true,
          isSensitive: true,
          displayTitle: true,
          imageUrl: true,
          customImageUrl: true,
          wikiTitle: true,
          rarity: true,
          atk: true,
          def: true,
        },
      },
    },
  });
  return {
    kind: 'ok',
    showcase: resolveShowcase({
      storedIds: user.showcaseCards,
      slots,
      themeId: user.showcaseTheme,
      themeIds: user.showcaseThemes,
      copies: copies as ShowcaseCopy[],
    }),
    slots,
    coins: user.coins - SHOWCASE_SLOT_COST,
  };
}
