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
