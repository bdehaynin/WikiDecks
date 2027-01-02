/**
 * lib/server/share-image.ts
 * ---------------------------------------------------------------------------
 * What the generated link previews (`opengraph-image.tsx`) share: the card
 * colours and the loading of card art.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { APP_NAME } from '@/lib/brand';
import type { RarityTier } from '@/lib/scoring';

/** Mirrors the card skins in `components/wiki-card.tsx` (body, frame, pill). */
export const SHARE_SKIN: Record<RarityTier, { body: string; frame: string; pill: string }> = {
  COMMON: { body: '#c8ecd6', frame: '#4fae7c', pill: '#0b6b43' },
  PC: { body: '#cfe4fa', frame: '#5ea2e8', pill: '#175aae' },
  RARE: { body: '#ddd5fa', frame: '#9a7ff0', pill: '#4f33d8' },
  SUPER_RARE: { body: '#f9cde8', frame: '#ec7fbf', pill: '#b31e73' },
  ULTRA_RARE: { body: '#ffe3ae', frame: '#eda72e', pill: '#8a5600' },
  LEGENDARY: { body: '#ffdd94', frame: '#e29a12', pill: '#7c5200' },
};

const ART_TIMEOUT_MS = 4_000;
const ART_TYPES = ['image/png', 'image/jpeg', 'image/gif'];

/**
 * Card art as a data URL, or null. Fetched here (with a timeout and a type
 * check) rather than by the renderer, so a slow or unsupported image gives
 * a card without art instead of a failed preview.
 */
export async function artDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    if (url.startsWith('/')) {
      const file = path.join(process.cwd(), 'public', path.normalize(url.split('?')[0]!));
      if (!file.startsWith(path.join(process.cwd(), 'public'))) return null;
      const ext = path.extname(file).toLowerCase();
      const type =
        ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : null;
      if (!type) return null;
      return `data:${type};base64,${(await readFile(file)).toString('base64')}`;
    }
    if (!url.startsWith('https://')) return null;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(ART_TIMEOUT_MS),
      headers: { 'User-Agent': `${APP_NAME}/1.0 (share preview)` },
    });
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!response.ok || !ART_TYPES.includes(type)) return null;
    return `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * What the bundled Outfit files can draw (their own list of characters, without the rarest);
 * other scripts need the renderer's own font.
 */
const OUTFIT_TEXT =
  /^[\u0020-\u007e\u00a0-\u00ac\u00ae-\u0107\u010a-\u0113\u0116-\u011b\u011e-\u0123\u0126-\u0127\u012a-\u012b\u012e-\u0133\u0136-\u0137\u0139-\u013e\u0141-\u0148\u014a-\u014d\u0150-\u015b\u015e-\u0161\u0164-\u0165\u016a-\u017e\u0218-\u021b\u1e80-\u1e85\u1ef2-\u1ef3\u2013-\u2014\u2018-\u201a\u201c-\u201e\u2022\u2026]*$/;

/** Marks Outfit lacks that look the same as one it has, so one of them does not cost the font. */
const LOOKALIKES: Record<string, string> = {
  '\u02bb': '\u2018',
  '\u02bf': '\u2018',
  '\u02bc': '\u2019',
  '\u02be': '\u2019',
  '\u2212': '\u2013',
};

/** Text as a preview draws it: on one line, accents joined to their letters. */
export function previewText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u02bb\u02bf\u02bc\u02be\u2212]/g, (mark) => LOOKALIKES[mark]!)
    .replace(/\s+/g, ' ')
    .trim();
}

/** At most `max` characters, cut between two words where there is a space to cut at. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  // One very long word is cut inside, rather than leaving almost nothing.
  const kept = space > max / 2 ? cut.slice(0, space) : cut.slice(0, max - 1);
  return `${kept.replace(/[\s,;:(–-]+$/, '')}…`;
}

const FONT_DIR = path.join(process.cwd(), 'src/assets/fonts');

/**
 * The site's heading font for a preview, or undefined (the renderer's plain
 * default) when `text` holds a letter it lacks or the files cannot be read.
 */
export async function shareFonts(text: string) {
  if (!OUTFIT_TEXT.test(text)) return undefined;
  try {
    const [medium, bold] = await Promise.all([
      readFile(path.join(FONT_DIR, 'Outfit-Medium.ttf')),
      readFile(path.join(FONT_DIR, 'Outfit-ExtraBold.ttf')),
    ]);
    return [
      { name: 'Outfit', data: medium, weight: 500 as const, style: 'normal' as const },
      { name: 'Outfit', data: bold, weight: 800 as const, style: 'normal' as const },
    ];
  } catch {
    return undefined;
  }
}
