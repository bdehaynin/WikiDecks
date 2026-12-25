/**
 * lib/pro-gifts.ts
 * ---------------------------------------------------------------------------
 * Gifted PRO: a player pays once for 1, 3, 6 or 12 months of PRO for a friend.
 *
 * Pure module (no I/O) so the price table, the date maths and the entitlement
 * merge are unit-testable and shared by the checkout route, the webhook, the
 * refund path and the gift picker in the browser.
 *
 * ## How a gift becomes PRO
 *
 * Every entitlement check in the app reads `subscriptionTier` and
 * `subscriptionExpiresAt` (`isProTier` in `lib/pro.ts`). A gift does not add
 * a second check: it records its own end date in `User.giftedProUntil`, and
 * both writers (the gift grant and the subscription webhook) store the later
 * of "subscription period end" and "gift end" as `subscriptionExpiresAt`.
 * So a cancelled subscription never cuts a gift short, and a gift never
 * shortens a paid period.
 *
 * ## Who can receive one
 *
 * Accepted friends only. A friend who already pays for PRO is refused: the
 * gift would run alongside the subscription they are billed for. Gifts stack
 * on top of earlier gifts.
 */

export interface ProGiftOption {
  /** Months of PRO, also the option's id in checkout requests. */
  months: number;
  /** Amount charged, in US cents. */
  priceCents: number;
}

/**
 * The gift price table, in USD. One-time payments: a gift never renews.
 * 1 month matches the monthly subscription; longer gifts are discounted.
 */
export const PRO_GIFT_OPTIONS: readonly ProGiftOption[] = [
  { months: 1, priceCents: 799 },
  { months: 3, priceCents: 2_199 },
  { months: 6, priceCents: 4_099 },
  { months: 12, priceCents: 7_299 },
];

/** Monthly subscription price in cents, the baseline for discounts. */
export const PRO_MONTHLY_CENTS = 799;

export function getProGiftOption(months: unknown): ProGiftOption | null {
  return PRO_GIFT_OPTIONS.find((option) => option.months === months) ?? null;
}

/** Whole-percent saving against paying monthly, e.g. 12 months -> 24. */
export function giftDiscountPercent(option: ProGiftOption): number {
  const full = PRO_MONTHLY_CENTS * option.months;
  return Math.max(0, Math.round((1 - option.priceCents / full) * 100));
}

export const PRO_GIFT_MIN_PRICE_CENTS = Math.min(...PRO_GIFT_OPTIONS.map((o) => o.priceCents));

export const PRO_GIFT_MAX_DISCOUNT = Math.max(...PRO_GIFT_OPTIONS.map(giftDiscountPercent));

/** Longest optional message a sender can attach to a gift. */
export const PRO_GIFT_NOTE_MAX = 140;

/**
 * Clean an optional gift message: control characters removed, whitespace
 * collapsed, trimmed, cut at `PRO_GIFT_NOTE_MAX`. Empty means no message.
 */
export function cleanGiftNote(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return Array.from(cleaned).slice(0, PRO_GIFT_NOTE_MAX).join('');
}

export function giftDurationLabel(months: number): string {
  return months === 12 ? '1 year' : `${months} month${months === 1 ? '' : 's'}`;
}

/**
 * Calendar months after `from`, clamped to the last day of the target month
 * (Jan 31 + 1 month = Feb 28/29), in UTC.
 */
export function addMonths(from: Date, months: number): Date {
  const result = new Date(from.getTime());
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function later(a: Date | null | undefined, b: Date | null | undefined): Date | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

/**
 * Tier and expiry to store once a subscription event is reconciled.
 *
 * `periodEnd` is the subscription's current period end (null when Stripe sent
 * none); `live` is whether that subscription is active or trialing.
 */
export function mergeSubscriptionWithGift(input: {
  live: boolean;
  periodEnd: Date | null;
  giftedProUntil: Date | null;
  now?: Date;
}): { subscriptionTier: 'PRO' | 'FREE'; subscriptionExpiresAt: Date | null } {
  const now = input.now ?? new Date();
  const giftLive = Boolean(input.giftedProUntil && input.giftedProUntil.getTime() > now.getTime());
  const expiresAt = input.live
    ? later(input.periodEnd, input.giftedProUntil)
    : giftLive
      ? input.giftedProUntil
      : input.periodEnd;
  return {
    subscriptionTier: input.live || giftLive ? 'PRO' : 'FREE',
    subscriptionExpiresAt: expiresAt,
  };
}

/** The part of a user row a gift grant reads. */
export interface GiftRecipientState {
  subscriptionTier: string | null;
  subscriptionExpiresAt: Date | null;
  giftedProUntil: Date | null;
}

/**
 * True when the recipient's PRO comes from a paid subscription (or a manual
 * comp with no end date), so a gift would be wasted. PRO whose expiry is the
 * gift's own end date is gift-only and can be extended.
 */
export function hasPaidPro(state: GiftRecipientState, now: Date = new Date()): boolean {
  if (state.subscriptionTier !== 'PRO') return false;
  if (!state.subscriptionExpiresAt) return true;
  if (state.subscriptionExpiresAt.getTime() <= now.getTime()) return false;
  const giftEnd = state.giftedProUntil?.getTime() ?? 0;
  return state.subscriptionExpiresAt.getTime() > giftEnd;
}

/** New gift window and the user columns to write when a gift is granted. */
export function applyGift(
  state: GiftRecipientState,
  months: number,
  now: Date = new Date(),
): {
  startsAt: Date;
  endsAt: Date;
  data: { giftedProUntil: Date; subscriptionTier: 'PRO'; subscriptionExpiresAt: Date | null };
} {
  // Stack after an earlier gift that is still running.
  const startsAt = later(now, state.giftedProUntil) ?? now;
  const endsAt = addMonths(startsAt, months);
  // A comp with no end date stays unlimited.
  const unlimited = state.subscriptionTier === 'PRO' && state.subscriptionExpiresAt === null;
  const current =
    state.subscriptionTier === 'PRO' && state.subscriptionExpiresAt
      ? state.subscriptionExpiresAt
      : null;
  return {
    startsAt,
    endsAt,
    data: {
      giftedProUntil: endsAt,
      subscriptionTier: 'PRO',
      subscriptionExpiresAt: unlimited ? null : later(current, endsAt),
    },
  };
}

/**
 * Columns to write when a refunded or disputed gift is taken back: the part of the gift
 * still ahead (another friend's gift may follow it) comes off the recipient's gift end, and their expiry follows when it
 * was set by gifts. A live subscription is re-applied by its next webhook.
 */
export function revokeGift(
  state: GiftRecipientState,
  gift: { startsAt: Date; endsAt: Date },
  now: Date = new Date(),
): { giftedProUntil: Date | null; subscriptionExpiresAt?: Date | null } {
  if (!state.giftedProUntil) return { giftedProUntil: null };
  const ahead = gift.endsAt.getTime() - Math.max(gift.startsAt.getTime(), now.getTime());
  const giftUntil = new Date(state.giftedProUntil.getTime() - Math.max(0, ahead));
  const giftDrivenExpiry =
    state.subscriptionExpiresAt?.getTime() === state.giftedProUntil.getTime();
  return giftDrivenExpiry
    ? { giftedProUntil: giftUntil, subscriptionExpiresAt: giftUntil }
    : { giftedProUntil: giftUntil };
}
