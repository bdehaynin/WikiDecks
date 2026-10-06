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

/** `1.5 MB`, `812 KB`, `430 B` — used for article-size readouts. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(Math.floor(Math.log10(bytes) / 3), units.length - 1);
  const scaled = bytes / 1000 ** exponent;
  return `${trimZero(scaled.toFixed(exponent === 0 ? 0 : 1))} ${units[exponent]}`;
}

/** `2026-03-14` -> `14 Mar 2026`. */
export function formatDate(value: string | Date): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/** Drop a trailing `.0` so `25.0M` renders as `25M`. */
function trimZero(value: string): string {
  return value.replace(/\.0$/, '');
}
