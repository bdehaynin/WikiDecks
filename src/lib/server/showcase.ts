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
  GALLERY_MAX_CARDS,
  SHOWCASE_STORED_PLACES,
  galleryPlaces,
  showcaseLayout,
  showcasePlace,
  type ShowcaseLayoutId,
} from '../showcase-layouts';
import {
  SHOWCASE_DEFAULT_THEME,
  SHOWCASE_GALLERY_NAME_MAX_LENGTH,
  SHOWCASE_MAX_SLOTS,
  galleryCountForCards,
  readShowcaseSnapshots,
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
  /** Place in the stored list (see `showcasePlace`). */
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
  galleries?: Array<{ index: number; name: string; layout: ShowcaseLayoutId }>;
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
  layouts?: readonly string[];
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
  const galleries = Array.from({ length: Math.ceil(slots / 4) }, (_, index) => ({
    index,
    name: input.galleryNames?.[index] || `Gallery ${index + 1}`,
    layout: showcaseLayout(input.layouts?.[index]).id,
  }));
  const seen = new Set<string>();
  const display = galleries.flatMap((gallery) =>
    Array.from({ length: showcaseLayout(gallery.layout).max }, (_, place) => {
      const slotIndex = showcasePlace(gallery.index, place);
      const id = input.storedIds[slotIndex] ?? '';
      if (!id || seen.has(id)) return { id: '', slotIndex };
      seen.add(id);
      return { id, slotIndex };
    }),
  );

  const byId = new Map(scored.map(({ row, power }) => [row.id, toCardView(row, power)]));
  const cards = display
    .map(({ id, slotIndex }) => {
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
    galleries,
  };
}

const COPY_FIELDS = {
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
} satisfies Prisma.UserCardInclude;

/** Freeze the stats of newly placed copies; a copy that only moved keeps its first snapshot. */
function nextSnapshotsFor(
  storedIds: readonly string[],
  copies: readonly ShowcaseCopy[],
  stored: unknown,
): ReturnType<typeof readShowcaseSnapshots> {
  const previous = new Map(
    Object.values(readShowcaseSnapshots(stored)).map((snapshot) => [snapshot.copyId, snapshot]),
  );
  const byId = new Map(copies.map((copy) => [copy.id, copy]));
  const next: ReturnType<typeof readShowcaseSnapshots> = {};
  storedIds.forEach((id, position) => {
    const copy = byId.get(id);
    if (!copy) return;
    next[String(position)] = previous.get(id) ?? {
      copyId: id,
      atk: copy.card.atk,
      def: copy.card.def,
      rarity: copy.card.rarity,
      isShiny: copy.isShiny,
      isFullArt: false,
      pinnedAt: new Date().toISOString(),
    };
  });
  return next;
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
        showcaseLayouts: true,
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
      include: COPY_FIELDS,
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
    const nextSnapshots = nextSnapshotsFor(nextCards, copies, user.showcaseSnapshots);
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
        layouts: user.showcaseLayouts,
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

export interface GalleryUpdate {
  name?: string;
  layout?: ShowcaseLayoutId;
  /** Copy ids by place, '' for an empty one. */
  cardIds?: string[];
}

export type UpdateGalleryResult = 'ok' | 'not_found' | 'locked' | 'bad_name' | 'not_owned';

/** Save one gallery's name, layout and cards together. What is left out stays as it was. */
export async function updateShowcaseGallery(
  userId: string,
  index: number,
  update: GalleryUpdate,
): Promise<UpdateGalleryResult> {
  // Visitors read these names on the profile.
  const name = update.name === undefined ? undefined : visibleText(update.name).trim();
  if (
    name !== undefined &&
    (!name || name.length > SHOWCASE_GALLERY_NAME_MAX_LENGTH || hasOffensiveWord(name))
  )
    return 'bad_name';
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        showcaseCards: true,
        showcaseSnapshots: true,
        showcaseGalleryNames: true,
        showcaseLayouts: true,
      },
    });
    if (!user) return 'not_found';
    const total = await tx.userCard.count({ where: { userId } });
    if (index < 0 || index >= galleryCountForCards(total)) return 'locked';

    const layout = showcaseLayout(update.layout ?? user.showcaseLayouts[index]);
    const data: Prisma.UserUpdateInput = {};
    if (name !== undefined) {
      const names = Array.from(
        { length: Math.max(index + 1, user.showcaseGalleryNames.length) },
        (_, i) => user.showcaseGalleryNames[i] || `Gallery ${i + 1}`,
      );
      names[index] = name;
      data.showcaseGalleryNames = names;
    }
    if (update.layout !== undefined) {
      const layouts = Array.from(
        { length: Math.max(index + 1, user.showcaseLayouts.length) },
        (_, i) => showcaseLayout(user.showcaseLayouts[i]).id,
      );
      layouts[index] = layout.id;
      data.showcaseLayouts = layouts;
    }
    if (update.layout !== undefined || update.cardIds !== undefined) {
      const stored = Array.from(
        { length: SHOWCASE_STORED_PLACES },
        (_, i) => user.showcaseCards[i] ?? '',
      );
      const places = Array.from({ length: GALLERY_MAX_CARDS }, (_, i) => showcasePlace(index, i));
      const wanted = (update.cardIds ?? places.map((place) => stored[place]!)).map((id) =>
        id ? id : null,
      );
      // Only what the layout shows is kept: a card pinned out of sight could not be
      // traded up or thrown away, with no way to see why.
      const kept = galleryPlaces(layout, wanted, false);
      const chosen = new Set(kept.filter((id) => id !== null));
      // A card stands in one gallery only: choosing it here takes it out of the other.
      const nextCards = stored.map((id) => (chosen.has(id) ? '' : id));
      places.forEach((place, i) => {
        nextCards[place] = kept[i] ?? '';
      });
      const copies = await tx.userCard.findMany({
        where: { userId, id: { in: nextCards.filter(Boolean) } },
        include: COPY_FIELDS,
      });
      const owned = new Set(copies.map((copy) => copy.id));
      if (update.cardIds && [...chosen].some((id) => !owned.has(id))) return 'not_owned';
      data.showcaseCards = nextCards;
      data.showcaseSnapshots = nextSnapshotsFor(
        nextCards,
        copies,
        user.showcaseSnapshots,
      ) as unknown as Prisma.InputJsonValue;
    }
    await tx.user.update({ where: { id: userId }, data });
    return 'ok';
  });
}
