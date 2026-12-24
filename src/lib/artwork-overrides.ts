/**
 * lib/artwork-overrides.ts
 * ---------------------------------------------------------------------------
 * Curated image overrides for card artwork.
 *
 * Some Wikipedia lead images are incorrect for the card subject; others for
 * fictional characters, films and pop culture are non-free fair-use files.
 * This map pins those cards to verified, freely reusable artwork from Commons.
 *
 * ## Precedence (see `resolveCardImage`)
 *
 *   1. `Card.customImageUrl` - a human-curated DB value. Always wins.
 *   2. This map - keyed by canonical article title.
 *   3. The Wikipedia thumbnail - the default for everything else.
 *
 * ## Adding an entry
 *
 * 1. Find a freely-licensed file on Wikimedia Commons (Commons hosts free
 *    content by policy, but still check `LicenseShortName` in `imageinfo`).
 * 2. Use the `thumburl` at a reasonable width (640px is plenty for a card).
 * 3. Verify the thumbnail URL answers HTTP 200 *before* committing it here.
 * 4. Credit the license, not a photographer name you haven't confirmed.
 */

import { isInterfaceGraphic } from './article-images';

export interface ArtworkOverride {
  /** Verified thumbnail URL (HTTP 200, image/jpeg at time of writing). */
  url: string;
  /** Commons file page, for attribution / "view source" links. */
  sourceUrl: string;
  /** Short license identifier or public-domain status from the file page. */
  license: string;
  /** Direct license or public-domain mark link verified from the source page. */
  licenseUrl: string;
  /** One-line credit safe to render under the artwork. */
  credit: string;
}

/**
 * Canonical article title -> override. Titles must match `wikiTitle` exactly
 * (post-redirect canonical form); `getArtworkOverride` does not fuzzy-match,
 * because a near-miss would silently put the wrong character on a card.
 */
export const ARTWORK_OVERRIDES: Readonly<Record<string, ArtworkOverride>> = {
  'Mona Lisa': {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6a/Mona_Lisa.jpg/960px-Mona_Lisa.jpg',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Mona_Lisa.jpg',
    license: 'Public domain',
    licenseUrl: 'https://creativecommons.org/publicdomain/mark/1.0/',
    credit: 'Mona Lisa by Leonardo da Vinci (public domain, via Wikimedia Commons)',
  },
  Pokémon: {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/bf/Cosplay_of_Pikachu_from_Pokemon_at_GalaxyCon_Richmond_2020_%2849666784027%29.jpg/960px-Cosplay_of_Pikachu_from_Pokemon_at_GalaxyCon_Richmond_2020_%2849666784027%29.jpg',
    sourceUrl:
      'https://commons.wikimedia.org/wiki/File:Cosplay_of_Pikachu_from_Pokemon_at_GalaxyCon_Richmond_2020_(49666784027).jpg',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    credit: 'Pikachu cosplay photograph by Super Festivals (CC BY 2.0, via Wikimedia Commons)',
  },
  'Harry Potter': {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/Harry_Potter_cosplay.jpg/960px-Harry_Potter_cosplay.jpg',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Harry_Potter_cosplay.jpg',
    license: 'CC BY-SA 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/',
    credit: 'Harry Potter cosplay photograph by GabboT (CC BY-SA 2.0, via Wikimedia Commons)',
  },
  'Star Wars': {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/78/NYCC_2023_Cosplay_of_Darth_Vader.jpg/960px-NYCC_2023_Cosplay_of_Darth_Vader.jpg',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:NYCC_2023_Cosplay_of_Darth_Vader.jpg',
    license: 'Public domain mark',
    licenseUrl: 'https://creativecommons.org/publicdomain/mark/1.0/',
    credit:
      'Darth Vader cosplay photograph by Bob B. Brown (public domain mark, via Wikimedia Commons)',
  },
  'Dune (novel)': {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/7a/Dune_cosplay_at_Fan_Expo_Denver_2026.jpg/960px-Dune_cosplay_at_Fan_Expo_Denver_2026.jpg',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Dune_cosplay_at_Fan_Expo_Denver_2026.jpg',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    credit: 'Sandworm cosplay photograph by SpiritedMichelle (CC BY-SA 4.0, via Wikimedia Commons)',
  },
  'Jurassic Park (film)': {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/9b/WonderCon_2012_-_Jurassic_Park_cosplay_%287019608889%29.jpg/960px-WonderCon_2012_-_Jurassic_Park_cosplay_%287019608889%29.jpg',
    sourceUrl:
      'https://commons.wikimedia.org/wiki/File:WonderCon_2012_-_Jurassic_Park_cosplay_(7019608889).jpg',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    credit: 'Jurassic Park cosplay photograph by Doug Kline (CC BY 2.0, via Wikimedia Commons)',
  },
  'The Lord of the Rings': {
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d4/Gandalf_Cosplay_at_the_2014_New_York_Comic_Con.jpg/960px-Gandalf_Cosplay_at_the_2014_New_York_Comic_Con.jpg',
    sourceUrl:
      'https://commons.wikimedia.org/wiki/File:Gandalf_Cosplay_at_the_2014_New_York_Comic_Con.jpg',
    license: 'CC BY 2.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/2.0/',
    credit: 'Gandalf cosplay photograph by Eden, Janine and Jim (CC BY 2.0, via Wikimedia Commons)',
  },
};

/** Number of overridden titles. */
export const OVERRIDE_COUNT = Object.keys(ARTWORK_OVERRIDES).length;

/**
 * Look up the override for a canonical article title.
 * Returns `null` when there is none - callers fall through to Wikipedia art.
 */
export function getArtworkOverride(wikiTitle: string): ArtworkOverride | null {
  return ARTWORK_OVERRIDES[wikiTitle] ?? null;
}

export interface CardImageInput {
  wikiTitle: string;
  /** Curated DB value. Wins over everything when set. */
  customImageUrl?: string | null;
  /** Raw Wikipedia thumbnail. The default. */
  imageUrl?: string | null;
}

export interface ResolvedCardImage {
  url: string | null;
  /** True when the art came from an override or a DB custom value. */
  isCustom: boolean;
  /** Attribution line for custom art; null for Wikipedia art. */
  credit: string | null;
}

/**
 * Single precedence rule for card artwork, shared by the seed, the API
 * routes and the components so they can never disagree about which image a
 * card shows: DB custom value -> curated override map -> Wikipedia thumbnail.
 */
export function resolveCardImage(input: CardImageInput): ResolvedCardImage {
  if (input.customImageUrl) {
    return { url: input.customImageUrl, isCustom: true, credit: null };
  }
  const override = getArtworkOverride(input.wikiTitle);
  if (override) {
    return { url: override.url, isCustom: true, credit: override.credit };
  }
  // Older imports kept table icons and invisible spacers: such a card shows as one without a picture.
  const url = input.imageUrl && !isInterfaceGraphic(input.imageUrl) ? input.imageUrl : null;
  return { url, isCustom: false, credit: null };
}
