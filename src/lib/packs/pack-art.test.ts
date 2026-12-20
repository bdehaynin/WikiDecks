import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { STANDARD_BOOSTER_DEFINITION } from './index';
import {
  isFrostSeason,
  monthlyPackArt,
  packArtFor,
  PRO_PACK_ART,
  STANDARD_PACK_ART,
  themedPackArt,
} from './pack-art';
import { ROTATING_THEMES, SEASONAL_HORROR_THEME } from './rotation';

const onDisk = (src: string) => existsSync(path.join(process.cwd(), 'public', src));

describe('3D pack art', () => {
  it('has a front, a featured front and a back for every weekly theme', () => {
    for (const theme of [...ROTATING_THEMES, SEASONAL_HORROR_THEME]) {
      const art = themedPackArt(theme.slug)!;
      const featured = themedPackArt(theme.slug, true)!;
      expect(onDisk(art.front), art.front).toBe(true);
      expect(onDisk(art.back), art.back).toBe(true);
      expect(onDisk(featured.front), featured.front).toBe(true);
      expect(featured.front).not.toBe(art.front);
    }
    expect(onDisk(PRO_PACK_ART.front) && onDisk(PRO_PACK_ART.back)).toBe(true);
  });

  it('finds the art of an opening from its pack', () => {
    expect(packArtFor(STANDARD_BOOSTER_DEFINITION)).toEqual(STANDARD_PACK_ART);
    expect(packArtFor({ id: 'pro-daily' })).toEqual(PRO_PACK_ART);
    expect(packArtFor({ id: 'themed:volcanoes' })).toEqual(themedPackArt('volcanoes'));
    // A pack that names its own art (a featured theme) keeps it.
    const featured = themedPackArt('volcanoes', true)!;
    expect(packArtFor({ id: 'themed:volcanoes', art: featured })).toBe(featured);
    // Retired themes and other packs open flat.
    expect(packArtFor({ id: 'themed:pirates' })).toBeNull();
    expect(packArtFor({ id: 'starter-folio' })).toBeNull();
  });

  it('has a front for every month and one shared back for the monthly editions', () => {
    for (let month = 1; month <= 12; month += 1) {
      const art = monthlyPackArt(`2026-${String(month).padStart(2, '0')}`)!;
      expect(onDisk(art.front), art.front).toBe(true);
      expect(onDisk(art.back), art.back).toBe(true);
    }
    expect(monthlyPackArt('2026-11')!.front).toBe('/img/packs/themed/monthly-11-front.webp');
    expect(packArtFor({ id: 'monthly:2026-11' })).toEqual(monthlyPackArt('2026-11'));
    expect(monthlyPackArt('2026-13')).toBeNull();
    expect(packArtFor({ id: 'monthly:soon' })).toBeNull();
  });

  it('frosts the packs in December only', () => {
    expect(isFrostSeason(new Date(2026, 11, 20))).toBe(true);
    expect(isFrostSeason(new Date(2027, 0, 2))).toBe(false);
  });
});
