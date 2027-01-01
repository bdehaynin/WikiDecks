import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { STANDARD_BOOSTER_DEFINITION } from './index';
import {
  monthlyPackArt,
  packArtFor,
  packStill,
  PRO_PACK_ART,
  STANDARD_PACK_ART,
  themedPackArt,
} from './pack-art';
// eslint-disable-next-line no-restricted-imports -- `@/` does not reach the scripts
import { stillsFingerprint } from '../../../scripts/pack-art/stills-fingerprint.mjs';
import { ROTATING_THEMES, SEASONAL_HORROR_THEME } from './rotation';

const onDisk = (src: string) => existsSync(path.join(process.cwd(), 'public', src));

function expectStill(front: string) {
  const { src, srcSet } = packStill(front)!;
  for (const file of [src, ...srcSet.split(', ').map((entry) => entry.split(' ')[0]!)])
    expect(onDisk(file), file).toBe(true);
}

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

  it('has a front for every month of the year and one shared back', () => {
    for (let month = 1; month <= 12; month += 1) {
      const art = monthlyPackArt(`2026-${String(month).padStart(2, '0')}`)!;
      expect(onDisk(art.front), art.front).toBe(true);
      expect(onDisk(art.back), art.back).toBe(true);
    }
    expect(monthlyPackArt('2026-11')!.front).toBe(monthlyPackArt('2025-11')!.front);
    expect(monthlyPackArt('2026-13')).toBeNull();
    expect(monthlyPackArt('november')).toBeNull();
  });

  it('has a picture of the 3D pack for every front, drawn from the current art and shaders', async () => {
    const fronts = readdirSync(path.join(process.cwd(), 'public/img/packs/themed')).filter((file) =>
      /-front(-featured)?\.webp$/.test(file),
    );
    expect(fronts.length).toBeGreaterThan(0);
    for (const file of fronts) {
      expectStill(`/img/packs/themed/${file}`);
    }
    expectStill(STANDARD_PACK_ART.front);
    expect(packStill('/img/pack-demo-front.svg')).toBeNull();
    // Out of date? Run `node scripts/pack-art/stills.mjs` and commit the pictures.
    const lock = readFileSync(path.join(process.cwd(), 'scripts/pack-art/stills.lock'), 'utf8');
    expect(lock.trim()).toBe(await stillsFingerprint());
  });

  it('finds the art of an opening from its pack', () => {
    expect(packArtFor(STANDARD_BOOSTER_DEFINITION)).toEqual(STANDARD_PACK_ART);
    expect(packArtFor({ id: 'pro-daily' })).toEqual(PRO_PACK_ART);
    expect(packArtFor({ id: 'contest-pro' })).toEqual(PRO_PACK_ART);
    expect(packArtFor({ id: 'themed:volcanoes' })).toEqual(themedPackArt('volcanoes'));
    expect(packArtFor({ id: 'monthly:2026-11' })).toEqual(monthlyPackArt('2026-11'));
    // A pack that names its own art (a featured theme) keeps it.
    const featured = themedPackArt('volcanoes', true)!;
    expect(packArtFor({ id: 'themed:volcanoes', art: featured })).toBe(featured);
    // Retired themes and other packs open flat.
    expect(packArtFor({ id: 'themed:pirates' })).toBeNull();
    expect(packArtFor({ id: 'starter-folio' })).toBeNull();
  });
});
