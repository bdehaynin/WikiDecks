/**
 * lib/packs/pack-art.ts
 * ---------------------------------------------------------------------------
 * Front and back art the 3D pack (`PackOpener3D`) wraps on its mesh, per
 * pack. The Standard Booster has its own iridescent art; every weekly theme
 * and the PRO pack share one premium template (gold seals and frame, theme
 * illustration in a medallion), rendered by `scripts/pack-art/render-covers.mjs`.
 * Featured themes get a front with the gold "SUPER RARE+ GUARANTEED" badge.
 * The monthly editions share the template too, with one front per month of
 * the year (the year itself is in the caption, not on the art).
 */

import { STANDARD_BOOSTER_DEFINITION, type PackDefinition } from './index';
import { getRotatingThemeDefinition } from './rotation';

export interface PackArt {
  front: string;
  back: string;
}

export const STANDARD_PACK_ART: PackArt = {
  front: '/img/packs/standard-iridescent-front.webp',
  back: '/img/packs/standard-iridescent-back.webp',
};

export const PRO_PACK_ART: PackArt = {
  front: '/img/packs/themed/pro-front.webp',
  back: '/img/packs/themed/pro-back.webp',
};

/**
 * A picture of the sealed 3D pack wearing this front (written by `scripts/pack-art/stills.mjs`),
 * or null for art that has none. It is the pose the 3D pack starts in, so one can replace the other.
 */
export function packStill(front: string): { src: string; srcSet: string } | null {
  const name = /^\/img\/packs\/(?:themed\/)?([a-z0-9-]+-front(?:-featured)?)\.webp$/.exec(
    front,
  )?.[1];
  if (!name) return null;
  const still = `/img/packs/stills/${name}`;
  return { src: `${still}-600.webp`, srcSet: `${still}-360.webp 360w, ${still}-600.webp 600w` };
}

/**
 * `sizes` of a still in the carousel. An opening uses the same, although its pack is a little
 * larger: the picture is then already there, and the 3D pack replaces it within a moment.
 */
export const PACK_STILL_SIZES = '(min-width: 640px) and (min-height: 950px) 225px, 165px';

/** Art of a weekly theme's pack, or null for a theme with no art yet. */
export function themedPackArt(slug: string, featured = false): PackArt | null {
  if (!getRotatingThemeDefinition(slug)) return null;
  return {
    front: `/img/packs/themed/${slug}-front${featured ? '-featured' : ''}.webp`,
    back: `/img/packs/themed/${slug}-back.webp`,
  };
}

/** Art of a monthly edition's pack (`month` is `YYYY-MM`), or null for a malformed month. */
export function monthlyPackArt(month: string): PackArt | null {
  const mm = /^\d{4}-(0[1-9]|1[0-2])$/.exec(month)?.[1];
  if (!mm) return null;
  return {
    front: `/img/packs/themed/monthly-${mm}-front.webp`,
    back: '/img/packs/themed/monthly-back.webp',
  };
}

/** Art of the sealed pack in an opening, or null when it has none (it then opens flat). */
export function packArtFor(pack: Pick<PackDefinition, 'id' | 'art'>): PackArt | null {
  if (pack.art) return pack.art;
  if (pack.id === STANDARD_BOOSTER_DEFINITION.id) return STANDARD_PACK_ART;
  // A prize pack of the retired weekly contest was a PRO pack: one can still be resumed.
  if (pack.id === 'pro-daily' || pack.id === 'contest-pro') return PRO_PACK_ART;
  if (pack.id.startsWith('themed:')) return themedPackArt(pack.id.slice('themed:'.length));
  if (pack.id.startsWith('monthly:')) return monthlyPackArt(pack.id.slice('monthly:'.length));
  return null;
}
