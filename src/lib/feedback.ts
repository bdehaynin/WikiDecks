/**
 * lib/feedback.ts
 * ---------------------------------------------------------------------------
 * What a player writes to the site's owner, without the database: how long it
 * may be, and the page and device that say where to look. The address keeps no
 * query, which can hold a one-time link, and the device is a few plain words
 * instead of the browser's whole signature.
 */

import { visibleText } from './visible-text';

export const FEEDBACK_MAX = 1000;
const PAGE_MAX = 200;

export interface FeedbackInput {
  message: string;
  page: string | null;
  /** Width and height of the window. */
  screen: [number, number] | null;
}

function parsePage(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/')) return null;
  return visibleText(value.split(/[?#]/)[0] ?? '').slice(0, PAGE_MAX) || null;
}

function parseScreen(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [width, height] = value as unknown[];
  const side = (n: unknown): n is number => Number.isInteger(n) && Number(n) > 0 && Number(n) < 1e5;
  return side(width) && side(height) ? [width, height] : null;
}

export function parseFeedback(
  body: unknown,
): { ok: true; input: FeedbackInput } | { ok: false; error: string } {
  const fields = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const message = typeof fields.message === 'string' ? visibleText(fields.message) : '';
  if (!message) return { ok: false, error: 'Write a few words first.' };
  if (message.length > FEEDBACK_MAX) {
    return { ok: false, error: `Use ${FEEDBACK_MAX} characters or fewer.` };
  }
  return {
    ok: true,
    input: { message, page: parsePage(fields.page), screen: parseScreen(fields.screen) },
  };
}

/** First match wins: every browser also names the ones it descends from. */
const BROWSERS: ReadonlyArray<[RegExp, string]> = [
  [/Edg(e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser/, 'Samsung Internet'],
  [/Firefox|FxiOS/, 'Firefox'],
  [/Chrome|CriOS/, 'Chrome'],
  [/Safari/, 'Safari'],
];
const SYSTEMS: ReadonlyArray<[RegExp, string]> = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/CrOS/, 'Chromebook'],
  [/Windows/, 'Windows'],
  [/Macintosh/, 'Mac'],
  [/Linux/, 'Linux'],
];

/** "Safari on iPhone, 390 x 844", with only what is known, or null. */
export function deviceLabel(
  userAgent: string | null,
  screen: FeedbackInput['screen'],
): string | null {
  const named = (list: typeof BROWSERS) =>
    list.find(([pattern]) => pattern.test(userAgent ?? ''))?.[1];
  const where = [named(BROWSERS), named(SYSTEMS)].filter(Boolean).join(' on ');
  return [where, screen?.join(' x ')].filter(Boolean).join(', ') || null;
}
