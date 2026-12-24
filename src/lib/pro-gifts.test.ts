import { describe, expect, it } from 'vitest';

import {
  addMonths,
  applyGift,
  cleanGiftNote,
  getProGiftOption,
  giftDiscountPercent,
  hasPaidPro,
  mergeSubscriptionWithGift,
  PRO_GIFT_MAX_DISCOUNT,
  PRO_GIFT_MIN_PRICE_CENTS,
  PRO_GIFT_OPTIONS,
  revokeGift,
} from './pro-gifts';

const NOW = new Date('2026-12-20T12:00:00Z');
const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe('gift price table', () => {
  it('sells 1, 3, 6 and 12 months with growing discounts', () => {
    expect(PRO_GIFT_OPTIONS.map((option) => option.months)).toEqual([1, 3, 6, 12]);
    expect(PRO_GIFT_OPTIONS.map(giftDiscountPercent)).toEqual([0, 8, 14, 24]);
    expect(PRO_GIFT_MIN_PRICE_CENTS).toBe(799);
    expect(PRO_GIFT_MAX_DISCOUNT).toBe(24);
  });

  it('only finds lengths that are on sale', () => {
    expect(getProGiftOption(3)?.priceCents).toBe(2199);
    expect(getProGiftOption(2)).toBeNull();
    expect(getProGiftOption('3')).toBeNull();
  });
});

describe('addMonths', () => {
  it('clamps to the end of shorter months', () => {
    expect(addMonths(day('2027-01-31'), 1).toISOString()).toBe('2027-02-28T12:00:00.000Z');
    expect(addMonths(day('2026-12-20'), 12).toISOString()).toBe('2027-12-20T12:00:00.000Z');
  });
});

describe('cleanGiftNote', () => {
  it('trims, collapses whitespace and caps at 140 characters', () => {
    expect(cleanGiftNote('  Happy\n\tholidays!  ')).toBe('Happy holidays!');
    expect(cleanGiftNote('   ')).toBeNull();
    expect(cleanGiftNote(42)).toBeNull();
    expect(cleanGiftNote('x'.repeat(200))).toHaveLength(140);
  });
});

describe('applyGift', () => {
  it('starts now for a free player', () => {
    const grant = applyGift(
      { subscriptionTier: 'FREE', subscriptionExpiresAt: null, giftedProUntil: null },
      3,
      NOW,
    );
    expect(grant.startsAt).toEqual(NOW);
    expect(grant.endsAt.toISOString()).toBe('2027-03-20T12:00:00.000Z');
    expect(grant.data).toEqual({
      giftedProUntil: grant.endsAt,
      subscriptionTier: 'PRO',
      subscriptionExpiresAt: grant.endsAt,
    });
  });

  it('stacks after a gift that is still running', () => {
    const grant = applyGift(
      {
        subscriptionTier: 'PRO',
        subscriptionExpiresAt: day('2027-01-20'),
        giftedProUntil: day('2027-01-20'),
      },
      1,
      NOW,
    );
    expect(grant.startsAt).toEqual(day('2027-01-20'));
    expect(grant.data.subscriptionExpiresAt).toEqual(day('2027-02-20'));
  });

  it('keeps an unlimited comp unlimited', () => {
    const grant = applyGift(
      { subscriptionTier: 'PRO', subscriptionExpiresAt: null, giftedProUntil: null },
      1,
      NOW,
    );
    expect(grant.data.subscriptionExpiresAt).toBeNull();
  });
});

describe('hasPaidPro', () => {
  it('is true for a subscription that outlasts any gift', () => {
    expect(
      hasPaidPro(
        { subscriptionTier: 'PRO', subscriptionExpiresAt: day('2027-01-05'), giftedProUntil: null },
        NOW,
      ),
    ).toBe(true);
  });

  it('is false for gift-only PRO, lapsed PRO and free players', () => {
    const gift = day('2027-02-01');
    expect(
      hasPaidPro(
        { subscriptionTier: 'PRO', subscriptionExpiresAt: gift, giftedProUntil: gift },
        NOW,
      ),
    ).toBe(false);
    expect(
      hasPaidPro(
        { subscriptionTier: 'PRO', subscriptionExpiresAt: day('2026-12-01'), giftedProUntil: null },
        NOW,
      ),
    ).toBe(false);
    expect(
      hasPaidPro(
        { subscriptionTier: 'FREE', subscriptionExpiresAt: null, giftedProUntil: null },
        NOW,
      ),
    ).toBe(false);
  });
});

describe('mergeSubscriptionWithGift', () => {
  it('keeps a gift running after its subscription is cancelled', () => {
    expect(
      mergeSubscriptionWithGift({
        live: false,
        periodEnd: day('2026-12-25'),
        giftedProUntil: day('2027-03-01'),
        now: NOW,
      }),
    ).toEqual({ subscriptionTier: 'PRO', subscriptionExpiresAt: day('2027-03-01') });
  });

  it('never shortens a paid period with an earlier gift', () => {
    expect(
      mergeSubscriptionWithGift({
        live: true,
        periodEnd: day('2027-04-01'),
        giftedProUntil: day('2027-01-01'),
        now: NOW,
      }),
    ).toEqual({ subscriptionTier: 'PRO', subscriptionExpiresAt: day('2027-04-01') });
  });

  it('downgrades when both the subscription and the gift have ended', () => {
    expect(
      mergeSubscriptionWithGift({
        live: false,
        periodEnd: day('2026-12-10'),
        giftedProUntil: day('2026-12-01'),
        now: NOW,
      }),
    ).toEqual({ subscriptionTier: 'FREE', subscriptionExpiresAt: day('2026-12-10') });
  });
});

describe('revokeGift', () => {
  it('takes the gift length back off a gift-driven expiry', () => {
    const gift = { startsAt: NOW, endsAt: day('2027-03-20') };
    expect(
      revokeGift(
        {
          subscriptionTier: 'PRO',
          subscriptionExpiresAt: day('2027-03-20'),
          giftedProUntil: day('2027-03-20'),
        },
        gift,
        NOW,
      ),
    ).toEqual({ giftedProUntil: NOW, subscriptionExpiresAt: NOW });
  });

  it('leaves a longer paid period alone', () => {
    const gift = { startsAt: NOW, endsAt: day('2027-01-20') };
    expect(
      revokeGift(
        {
          subscriptionTier: 'PRO',
          subscriptionExpiresAt: day('2027-06-01'),
          giftedProUntil: day('2027-01-20'),
        },
        gift,
        NOW,
      ),
    ).toEqual({ giftedProUntil: NOW });
  });

  it('leaves the time another friend paid for once the gift itself is used up', () => {
    const state = {
      subscriptionTier: 'PRO' as const,
      subscriptionExpiresAt: day('2027-03-01'),
      giftedProUntil: day('2027-03-01'),
    };
    const first = { startsAt: day('2027-01-01'), endsAt: day('2027-02-01') };
    expect(revokeGift(state, first, day('2027-02-10')).giftedProUntil).toEqual(day('2027-03-01'));
    expect(revokeGift(state, first, day('2027-01-22')).giftedProUntil).toEqual(day('2027-02-19'));
  });
});
