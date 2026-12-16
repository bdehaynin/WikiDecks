/**
 * lib/campaigns.ts
 * ---------------------------------------------------------------------------
 * Seasonal campaigns: a popup offer that runs in a yearly date window.
 *
 * Pure module. A campaign repeats every year between `start` and `end`
 * (month/day, inclusive, in the player's local calendar). A window may wrap
 * the new year (Dec 1 -> Jan 6). Each yearly run has its own `instanceKey`,
 * so a player who dismissed last Christmas's popup sees this Christmas's once.
 *
 * To add a season, add an entry to `SEASONAL_CAMPAIGNS`. The first active
 * campaign in list order wins.
 */

export interface MonthDay {
  /** 1-12. */
  month: number;
  /** 1-31. */
  day: number;
}

export interface SeasonalCampaign {
  id: string;
  /** What the popup sells. Only gifted PRO exists today. */
  offer: 'pro_gift';
  start: MonthDay;
  end: MonthDay;
  /** Small pill above the title. */
  badge: string;
  title: string;
  body: string;
  cta: string;
  /** Illustration theme for the popup art. */
  theme: 'holiday';
}

export const SEASONAL_CAMPAIGNS: readonly SeasonalCampaign[] = [
  {
    id: 'holiday-pro-gift',
    offer: 'pro_gift',
    start: { month: 12, day: 1 },
    end: { month: 1, day: 6 },
    badge: 'New for the holidays',
    title: 'Give PRO as a gift',
    body: 'Gift 1, 3, 6 or 12 months of PRO to a friend from your friends list. Their PRO starts right away, with a surprise waiting at their next visit.',
    cta: 'Gift PRO to a friend',
    theme: 'holiday',
  },
];

function ordinal(date: MonthDay): number {
  return date.month * 100 + date.day;
}

export interface DateWindow {
  start: MonthDay;
  end: MonthDay;
}

/** True when `date` (local calendar) falls in the yearly window, inclusive; may wrap New Year. */
export function isWithinDateWindow(date: Date, window: DateWindow): boolean {
  const today = ordinal({ month: date.getMonth() + 1, day: date.getDate() });
  const start = ordinal(window.start);
  const end = ordinal(window.end);
  return end < start ? today >= start || today <= end : today >= start && today <= end;
}

/**
 * The campaign running on `now` (local calendar) and the key of this year's
 * run, or null. For a window that wraps the new year, January belongs to the
 * run that started the previous December.
 */
export function activeCampaign(
  now: Date = new Date(),
  campaigns: readonly SeasonalCampaign[] = SEASONAL_CAMPAIGNS,
): { campaign: SeasonalCampaign; instanceKey: string } | null {
  const today = ordinal({ month: now.getMonth() + 1, day: now.getDate() });
  for (const campaign of campaigns) {
    if (!isWithinDateWindow(now, campaign)) continue;
    const wraps = ordinal(campaign.end) < ordinal(campaign.start);
    const end = ordinal(campaign.end);
    const runYear = wraps && today <= end ? now.getFullYear() - 1 : now.getFullYear();
    return { campaign, instanceKey: `${campaign.id}:${runYear}` };
  }
  return null;
}

export function campaignById(id: string): SeasonalCampaign | null {
  return SEASONAL_CAMPAIGNS.find((campaign) => campaign.id === id) ?? null;
}

/** localStorage key that remembers a dismissed (or acted-on) run. */
export function campaignSeenKey(instanceKey: string): string {
  return `wikidecks:campaign-seen:${instanceKey}`;
}

/**
 * Routes where an unprompted popup would interrupt play or a form. The
 * popup waits until the player lands somewhere calmer.
 */
export function campaignPopupAllowedOn(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const blocked = [
    '/pack',
    '/battle',
    '/duels',
    '/login',
    '/register',
    '/forgot-password',
    '/reset-password',
    '/verify-email',
    '/legal',
    '/pro',
  ];
  return !blocked.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}
