/**
 * lib/format.ts
 * Number and date presentation helpers shared across server and client.
 */

/**
 * Compact large numbers: `1.2M`, `48.3K`, `842`.
 *
 * Wikipedia pageview totals span five orders of magnitude, so a raw number is
 * unreadable at the top end and a single fixed precision is wrong at both ends
 * (you want `25M` but `48.3K`).
 */
export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return '0';

  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${trimZero((value / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1))}M`;
  }
  if (abs >= 1_000) {
    return `${trimZero((value / 1_000).toFixed(abs >= 10_000 ? 0 : 1))}K`;
  }
  return String(value);
}

/** `1234567` -> `1,234,567`. */
export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-US').format(value);
}

/**
 * Set progress as shown to players: a started set never reads `0%`.
 * `(1, 0)` -> `<1%`, `(0, 0)` -> `0%`, `(13, 50)` -> `50%`.
 */
export function formatProgressPercent(owned: number, percent: number): string {
  return owned > 0 && percent < 1 ? '<1%' : `${percent}%`;
}

/** `1` -> `wikicoin`, anything else -> `wikicoins`. */
export function wikicoinLabel(value: number): 'WikiCoin' | 'WikiCoins' {
  return value === 1 ? 'WikiCoin' : 'WikiCoins';
}

/** `1234` -> `1,234 wikicoins` (singular only for exactly 1). */
export function formatWikicoins(value: number): string {
  return `${formatNumber(value)} ${wikicoinLabel(value)}`;
}

/** `(1, 'card')` -> `1 card`, `(1200, 'card')` -> `1,200 cards`. */
export function formatCount(value: number, singular: string, plural = `${singular}s`): string {
  return `${formatNumber(value)} ${value === 1 ? singular : plural}`;
}

/** `1` -> `1st`, `12` -> `12th`, `23` -> `23rd`. */
export function formatPlace(place: number): string {
  const teen = place % 100 >= 11 && place % 100 <= 13;
  return `${formatNumber(place)}${teen ? 'th' : (['th', 'st', 'nd', 'rd'][place % 10] ?? 'th')}`;
}

/** `1.5 MB`, `812 KB`, `430 B` - used for article-size readouts. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log10(bytes) / 3), units.length - 1);
  const scaled = bytes / 1000 ** exponent;
  return `${trimZero(scaled.toFixed(exponent === 0 ? 0 : 1))} ${units[exponent]}`;
}

/** `2026-03-14` -> `Mar 14, 2026`. */
export function formatDate(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/** "Dec 23", with the year only when it is not this one. */
export function formatDayShort(value: string | Date, now = new Date()): string {
  const day = new Date(value);
  return day.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(day.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** `5:03 AM`, in the reader's time zone: for text drawn in the browser only. */
export function formatClock(value: string | Date): string {
  return new Date(value).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** The next midnight UTC, when check-ins, quests and daily limits start over. */
export function nextUtcDay(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/**
 * The day to print above a chat message, or null when the message before it was
 * sent the same day. In the reader's time zone, like `formatClock`.
 */
export function chatDay(value: string | Date, previous?: string | Date): string | null {
  const date = new Date(value);
  if (previous && new Date(previous).toDateString() === date.toDateString()) return null;
  return date.toLocaleDateString('en-US', { dateStyle: 'medium' });
}

/** English short months for bid timestamps. */
const EN_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * Bid-history timestamp in the reader's own time: `Oct 9, 9:31 PM`, like every other date on the site.
 *
 * Hand-rolled against a fixed month table rather than `Intl` so every
 * environment renders the identical English string the spec pins.
 */
export function formatBidTime(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '-';
  const month = EN_MONTHS[date.getMonth()] ?? '';
  const hours = date.getHours() % 12 || 12;
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${month} ${date.getDate()}, ${hours}:${minutes} ${date.getHours() < 12 ? 'AM' : 'PM'}`;
}

/** `90_000` -> `1:30` (compact badge form of the refill countdown). */
export function formatCountdownShort(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

/** Drop a trailing `.0` so `25.0M` renders as `25M`. */
function trimZero(value: string): string {
  return value.replace(/\.0$/, '');
}
