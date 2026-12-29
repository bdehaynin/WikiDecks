/** Owned-copy showcases with frozen stats, collection-based galleries and atomic theme purchases. */

import 'server-only';

import { coinReason } from '@/lib/coin-ledger';
import { wikipediaArticleUrl } from '@/lib/card-details';
import { resolveCardImage } from '@/lib/artwork-overrides';
import { computePower, RARITY_LABELS, type RarityTier } from '@/lib/scoring';
import { hasOffensiveWord } from '@/lib/offensive-words';
import { prisma } from '@/lib/prisma';
import { visibleText } from '@/lib/visible-text';
import type { Prisma } from '@/generated/prisma/client';
import {
  SHOWCASE_DEFAULT_THEME,
  SHOWCASE_MAX_SLOTS,
  galleryCountForCards,
  readShowcaseSnapshots,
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
  galleries?: Array<{ index: number; name: string }>;
  totalCards?: number;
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
    pageUrl: row.card.pageUrl ?? wikipediaArticleUrl(row.card.wikiTitle),
    variant: { isFullArt: false, isShiny: row.isShiny },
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
  totalCards?: number;
  galleryNames?: string[];
  snapshots?: unknown;
}): ShowcaseView {
  const slots =
    input.totalCards === undefined
      ? Math.min(Math.max(input.slots, 0), SHOWCASE_MAX_SLOTS)
      : galleryCountForCards(input.totalCards) * 4;
  const snapshots = readShowcaseSnapshots(input.snapshots);
  const scored = input.copies.map((row) => ({
    row,
    power: computePower(row.card.atk, row.card.def, row.card.rarity),
  }));
  const display = showcaseDisplayIds({ storedIds: input.storedIds, slots, strongestIds: [] });

  const byId = new Map(scored.map(({ row, power }) => [row.id, toCardView(row, power)]));
  const cards = display.ids
    .map((id, slotIndex) => {
      const card = byId.get(id);
      if (!card) return undefined;
      const snapshot = snapshots[String(slotIndex)];
      if (!snapshot || snapshot.copyId !== id) return { ...card, slotIndex };
      const rarity = snapshot.rarity as RarityTier;
      return {
        ...card,
        slotIndex,
        atk: snapshot.atk,
        def: snapshot.def,
        rarity,
        rarityLabel: RARITY_LABELS[rarity],
        power: computePower(snapshot.atk, snapshot.def, rarity),
        variant: { isShiny: snapshot.isShiny, isFullArt: false },
      };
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
    customized: cards.length > 0,
    totalCards: input.totalCards ?? input.copies.length,
    galleries: Array.from({ length: Math.ceil(slots / 4) }, (_, index) => ({
      index,
      name: input.galleryNames?.[index] || `Gallery ${index + 1}`,
    })),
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
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        coins: true,
        showcaseCards: true,
        showcaseSnapshots: true,
        showcaseTheme: true,
        showcaseThemes: true,
        showcaseGalleryNames: true,
      },
    });
    if (!user) return { kind: 'not_found' } as const;
    const totalCards = await tx.userCard.count({ where: { userId } });
    const slots = galleryCountForCards(totalCards) * 4;
    if (cardIds && cardIds.length > slots) return { kind: 'too_many', max: slots } as const;
    const requestedCards =
      cardIds === undefined
        ? user.showcaseCards
        : [
            ...Array.from({ length: slots }, (_, i) => cardIds[i] ?? ''),
            ...user.showcaseCards.slice(slots),
          ];
    const seen = new Set<string>();
    const nextCards = requestedCards.map((id) => {
      if (!id || seen.has(id)) return '';
      seen.add(id);
      return id;
    });
    const copies = await tx.userCard.findMany({
      where: { userId, id: { in: nextCards.filter(Boolean) } },
      include: {
        card: {
          select: {
            id: true,
            wikiTitle: true,
            displayTitle: true,
            snippet: true,
            pageviews: true,
            pageUrl: true,
            imageUrl: true,
            customImageUrl: true,
            rarity: true,
            atk: true,
            def: true,
            isSensitive: true,
          },
        },
      },
    });
    if (cardIds && cardIds.filter(Boolean).some((id) => !copies.some((c) => c.id === id)))
      return { kind: 'not_owned' } as const;
    const theme =
      showcaseThemeById(themeId ?? user.showcaseTheme) ??
      showcaseThemeById(SHOWCASE_DEFAULT_THEME)!;
    const ownedThemes = new Set(user.showcaseThemes);
    ownedThemes.add(SHOWCASE_DEFAULT_THEME);
    let purchasedTheme: string | null = null;
    let coins = user.coins;
    if (!ownedThemes.has(theme.id)) {
      if (coins < theme.priceCoins)
        return { kind: 'insufficient_funds', required: theme.priceCoins, balance: coins } as const;
      coins -= theme.priceCoins;
      purchasedTheme = theme.id;
      ownedThemes.add(theme.id);
    }
    const snapshots = readShowcaseSnapshots(user.showcaseSnapshots);
    const nextSnapshots: ReturnType<typeof readShowcaseSnapshots> = {};
    nextCards.forEach((id, position) => {
      const copy = copies.find((c) => c.id === id);
      if (!copy) return;
      const previous = Object.values(snapshots).find((v) => v.copyId === id);
      nextSnapshots[String(position)] = previous ?? {
        copyId: id,
        atk: copy.card.atk,
        def: copy.card.def,
        rarity: copy.card.rarity,
        isShiny: copy.isShiny,
        isFullArt: false,
        pinnedAt: new Date().toISOString(),
      };
    });
    await tx.user.update({
      where: { id: userId },
      data: {
        showcaseCards: nextCards,
        showcaseSlots: slots,
        showcaseSnapshots: nextSnapshots as unknown as Prisma.InputJsonValue,
        showcaseTheme: theme.id,
        showcaseThemes: [...ownedThemes],
        ...(purchasedTheme
          ? {
              coins: { decrement: theme.priceCoins },
              coinReason: coinReason('showcase_theme', theme.id),
            }
          : {}),
      },
    });
    return {
      kind: 'ok',
      coins,
      purchasedTheme,
      showcase: resolveShowcase({
        storedIds: nextCards,
        slots,
        totalCards,
        galleryNames: user.showcaseGalleryNames,
        snapshots: nextSnapshots,
        themeId: theme.id,
        themeIds: [...ownedThemes],
        copies,
      }),
    } as const;
  });
}

export type UnlockSlotResult =
  | { kind: 'ok'; showcase: ShowcaseView; slots: number; coins: number }
  | { kind: 'not_found' }
  | { kind: 'maxed'; max: number }
  | { kind: 'insufficient_funds'; required: number; balance: number };

/** Compatibility endpoint: refresh automatically earned capacity without spending coins. */
export async function unlockShowcaseSlot(userId: string): Promise<UnlockSlotResult> {
  const result = await updateShowcase(userId, undefined, undefined);
  if (result.kind !== 'ok') return { kind: 'not_found' };
  return {
    kind: 'ok',
    showcase: result.showcase,
    slots: result.showcase.slots,
    coins: result.coins,
  };
}

export async function renameShowcaseGallery(userId: string, index: number, name: string) {
  // Visitors read these names on the profile.
  const clean = visibleText(name).trim();
  if (!clean || clean.length > 40 || hasOffensiveWord(clean)) return { ok: false };
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { showcaseGalleryNames: true },
    });
    const count = await tx.userCard.count({ where: { userId } });
    if (!Number.isInteger(index) || index < 0 || index >= galleryCountForCards(count))
      return { ok: false };
    const names = Array.from(
      { length: Math.max(index + 1, user.showcaseGalleryNames.length) },
      (_, i) => user.showcaseGalleryNames[i] || `Gallery ${i + 1}`,
    );
    names[index] = clean;
    await tx.user.update({ where: { id: userId }, data: { showcaseGalleryNames: names } });
    return { ok: true };
  });
}
