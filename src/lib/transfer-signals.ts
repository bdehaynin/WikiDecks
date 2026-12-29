/**
 * lib/transfer-signals.ts
 * ---------------------------------------------------------------------------
 * Which exchanges between players look arranged, for the owner to judge on
 * `/admin/transfers`. Nothing here blocks or punishes anyone: two good friends
 * can match a line without cheating.
 */

import { isAbnormalPrice } from '@/lib/fair-play';
import { formatCount, formatNumber } from '@/lib/format';
import type { RarityTier } from '@/lib/scoring';

/** Exchanges older than this are not looked at. */
export const SIGNAL_DAYS = 30;
/** Value given one way between two players, gifts sent back deducted. */
export const SIGNAL_GIFT_VALUE = 1_500;
export const SIGNAL_SALES = 3;
export const SIGNAL_BATTLES = 15;
/** Cards that came back to a player who had already given them away. */
export const SIGNAL_RETURNED_CARDS = 3;
/** Accounts under `SIGNAL_DAYS` old that all gave to one player. */
export const SIGNAL_NEW_GIVERS = 4;

export interface TransferHistory {
  gifts: ReadonlyArray<{ giverId: string; receiverId: string; value: number; newGiver: boolean }>;
  sales: ReadonlyArray<{ sellerId: string; buyerId: string; rarity: RarityTier; price: number }>;
  /** Paid battles between two players, one entry per direction of the challenge. */
  battles: ReadonlyArray<{ a: string; b: string; count: number }>;
  /** Every copy that changed hands, oldest first. */
  moves: ReadonlyArray<{ copyId: string; from: string; to: string }>;
}

export interface TransferSignal {
  /** One player, or the two who exchange. */
  playerIds: readonly string[];
  reasons: readonly string[];
}

/** The signals worth a look, those with the most reasons first. */
export function transferSignals(history: TransferHistory): TransferSignal[] {
  const signals = new Map<string, { playerIds: string[]; reasons: string[] }>();
  const flag = (ids: string[], reason: string) => {
    const playerIds = [...ids].sort();
    const key = playerIds.join(' ');
    const known = signals.get(key) ?? { playerIds, reasons: [] };
    known.reasons.push(reason);
    signals.set(key, known);
  };
  /** Adds up something per pair, whichever way round the two come. */
  const perPair = <T>(entries: Iterable<{ a: string; b: string; value: T }>) => {
    const pairs = new Map<string, { a: string; b: string; values: T[] }>();
    for (const { a, b, value } of entries) {
      const [first, second] = a < b ? [a, b] : [b, a];
      const key = `${first} ${second}`;
      const pair = pairs.get(key) ?? { a: first, b: second, values: [] };
      pair.values.push(value);
      pairs.set(key, pair);
    }
    return [...pairs.values()];
  };
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

  for (const { a, b, values } of perPair(
    history.gifts.map(({ giverId, receiverId, value }) => ({
      a: giverId,
      b: receiverId,
      value: giverId < receiverId ? value : -value,
    })),
  )) {
    const net = Math.abs(sum(values));
    if (net >= SIGNAL_GIFT_VALUE) {
      flag([a, b], `Gifts worth ${formatNumber(net)} WikiCoins, all one way`);
    }
  }

  for (const { a, b, values } of perPair(
    history.sales.map((sale) => ({ a: sale.sellerId, b: sale.buyerId, value: sale })),
  )) {
    if (values.length >= SIGNAL_SALES) {
      flag([a, b], `${values.length} auctions sold to each other`);
    }
    const prices = values.filter((sale) => isAbnormalPrice(sale.rarity, sale.price));
    if (prices.length > 0) {
      const top = Math.max(...prices.map((sale) => sale.price));
      flag([a, b], `A card sold for ${formatNumber(top)} WikiCoins, far above its usual price`);
    }
  }

  for (const { a, b, values } of perPair(
    history.battles.map(({ count, ...pair }) => ({ ...pair, value: count })),
  )) {
    const battles = sum(values);
    if (battles >= SIGNAL_BATTLES) flag([a, b], `${battles} paid battles against each other`);
  }

  const owners = new Map<string, Set<string>>();
  const returned: Array<{ a: string; b: string; value: number }> = [];
  for (const { copyId, from, to } of history.moves) {
    const had = owners.get(copyId) ?? new Set<string>();
    if (had.has(to)) returned.push({ a: from, b: to, value: 1 });
    had.add(from);
    owners.set(copyId, had);
  }
  for (const { a, b, values } of perPair(returned)) {
    if (values.length >= SIGNAL_RETURNED_CARDS) {
      flag([a, b], `${values.length} cards came back to a player who had given them away`);
    }
  }

  const newGivers = new Map<string, Set<string>>();
  for (const { giverId, receiverId, newGiver } of history.gifts) {
    if (!newGiver) continue;
    newGivers.set(receiverId, (newGivers.get(receiverId) ?? new Set()).add(giverId));
  }
  for (const [receiverId, givers] of newGivers) {
    if (givers.size >= SIGNAL_NEW_GIVERS) {
      flag([receiverId], `Gifts from ${formatCount(givers.size, 'new account')}`);
    }
  }

  return [...signals.values()].sort((x, y) => y.reasons.length - x.reasons.length);
}
