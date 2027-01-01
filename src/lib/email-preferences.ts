/**
 * lib/email-preferences.ts
 * ---------------------------------------------------------------------------
 * The notification emails a player can turn on or off, shared by Settings,
 * the post-pack prompt, the unsubscribe page and the server senders.
 *
 * Auction emails (outbid, sold) are about the player's own trades, and the
 * "a friend is waiting" email about other players: these start on; the reminder emails (streak, free packs) are opt-in. Every email links
 * to `/unsubscribe`, which clears its switch without signing in.
 */

export const EMAIL_NOTICE_KINDS = ['OUTBID', 'SOLD', 'STREAK', 'FREE_PACK', 'FRIENDS'] as const;
export type EmailNoticeKind = (typeof EMAIL_NOTICE_KINDS)[number];

/** The `users` column that holds each switch. */
export const EMAIL_PREFERENCE_KEYS = {
  OUTBID: 'emailOutbid',
  SOLD: 'emailSold',
  STREAK: 'emailStreak',
  FREE_PACK: 'emailFreePack',
  FRIENDS: 'emailFriends',
} as const satisfies Record<EmailNoticeKind, string>;

export type EmailPreferenceKey = (typeof EMAIL_PREFERENCE_KEYS)[EmailNoticeKind];
export type EmailPreferences = Record<EmailPreferenceKey, boolean>;

export const EMAIL_PREFERENCE_LIST = Object.values(EMAIL_PREFERENCE_KEYS) as EmailPreferenceKey[];

export const EMAIL_PREFERENCE_DEFAULTS: EmailPreferences = {
  emailOutbid: true,
  emailSold: true,
  emailStreak: false,
  emailFreePack: false,
  emailFriends: true,
};

export const EMAIL_PREFERENCE_LABELS: Record<
  EmailPreferenceKey,
  { label: string; detail?: string }
> = {
  emailOutbid: {
    label: 'You were outbid',
    detail: 'One email per auction when another player outbids you while you are away.',
  },
  emailSold: {
    label: 'Your card sold',
  },
  emailStreak: {
    label: 'Streak reminder',
    detail: 'On the evening your daily streak would otherwise break.',
  },
  emailFreePack: {
    label: 'Free packs waiting',
    detail: 'Once when you have been away for a day and free packs are ready.',
  },
  emailFriends: {
    label: 'A friend is waiting for you',
    detail:
      'At most one email an evening while you are away, for battle turns, challenges, trade offers and friend requests.',
  },
};

export function isEmailNoticeKind(value: unknown): value is EmailNoticeKind {
  return typeof value === 'string' && (EMAIL_NOTICE_KINDS as readonly string[]).includes(value);
}
