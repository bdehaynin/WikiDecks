/**
 * lib/seasons.ts
 * ---------------------------------------------------------------------------
 * Yearly date windows for seasonal decorations (and anything else that comes
 * back every year on the same dates).
 *
 * Windows are month/day pairs, inclusive at both ends, and may wrap over New
 * Year (Dec 1 - Jan 6). They are checked against the date the caller passes,
 * which on the client is the device's local date: a player sees the season
 * start at their own midnight. Pure, so it runs on the server and in tests.
 */

export interface MonthDay {
  /** 1-12 */
  month: number;
  /** 1-31 */
  day: number;
}

export interface DateWindow {
  start: MonthDay;
  end: MonthDay;
}

export interface Season {
  id: SeasonId;
  /** Setting label, e.g. "Holiday theme". */
  label: string;
  /** Setting description shown under the label. */
  description: string;
  window: DateWindow;
}

export type SeasonId = 'holidays' | 'valentine' | 'blossom';

/**
 * Seasons with their own decorations, first match wins. To add one, add an
 * entry here, a decoration component for its id in
 * `components/seasonal-decorations.tsx`, and nothing else: the settings
 * toggle and the per-device preference come with it.
 */
export const SEASONS: readonly Season[] = [
  {
    id: 'holidays',
    label: 'Holiday theme',
    description: 'Snow and lights until January 6.',
    window: { start: { month: 12, day: 1 }, end: { month: 1, day: 6 } },
  },
  {
    id: 'valentine',
    label: 'Valentine’s theme',
    description: 'Hearts until February 14.',
    window: { start: { month: 2, day: 8 }, end: { month: 2, day: 14 } },
  },
  {
    id: 'blossom',
    label: 'Cherry blossom theme',
    description: 'Petals until April 10.',
    window: { start: { month: 3, day: 20 }, end: { month: 4, day: 10 } },
  },
];

/** Holds 'off' on a device whose player turned the decorations off. */
export const SEASONAL_THEME_KEY = 'wikidecks:seasonal-theme';

function ordinal({ month, day }: MonthDay): number {
  return month * 100 + day;
}

/** Whether `date` (its local month and day) falls inside `window`. */
export function isWithinDateWindow(date: Date, window: DateWindow): boolean {
  const today = ordinal({ month: date.getMonth() + 1, day: date.getDate() });
  const start = ordinal(window.start);
  const end = ordinal(window.end);
  return start <= end ? today >= start && today <= end : today >= start || today <= end;
}

/** The season running on `date`, or null outside every window. */
export function activeSeason(date: Date, seasons: readonly Season[] = SEASONS): Season | null {
  return seasons.find((season) => isWithinDateWindow(date, season.window)) ?? null;
}
