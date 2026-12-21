import { describe, expect, it } from 'vitest';

import {
  CONTEST_EPOCH_MS,
  CONTEST_MIN_POINTS,
  CONTEST_ROTATION,
  contestPrize,
  contestThemeForWeek,
  TRENDING_CONTEST_SLUG,
} from './contests';
import { CORE_THEMED_PACKS } from './packs/themed';

const WEEK = 7 * 86_400_000;

describe('contestThemeForWeek', () => {
  it('starts the rotation with Science & Technology in the week of 2026-12-14', () => {
    expect(new Date(CONTEST_EPOCH_MS).getUTCDay()).toBe(1);
    expect(contestThemeForWeek(CONTEST_EPOCH_MS).slug).toBe('science-technology');
    expect(contestThemeForWeek(CONTEST_EPOCH_MS + WEEK).slug).toBe(TRENDING_CONTEST_SLUG);
  });

  it('cycles forever, before and after the epoch', () => {
    const size = CONTEST_ROTATION.length;
    expect(contestThemeForWeek(CONTEST_EPOCH_MS + size * WEEK)).toBe(CONTEST_ROTATION[0]);
    expect(contestThemeForWeek(CONTEST_EPOCH_MS - WEEK)).toBe(CONTEST_ROTATION[size - 1]);
  });

  it('never runs the same theme two weeks in a row', () => {
    for (let week = 0; week < CONTEST_ROTATION.length * 2; week++) {
      const a = contestThemeForWeek(CONTEST_EPOCH_MS + week * WEEK);
      const b = contestThemeForWeek(CONTEST_EPOCH_MS + (week + 1) * WEEK);
      expect(a.slug).not.toBe(b.slug);
    }
  });

  it('uses every broad collection theme, by its pack slug', () => {
    const packSlugs = CONTEST_ROTATION.filter((t) => t.kind === 'pack').map((t) => t.slug);
    expect(new Set(packSlugs)).toEqual(new Set(CORE_THEMED_PACKS.map((pack) => pack.slug)));
  });
});

describe('contestPrize', () => {
  it('gives the winner coins and a free PRO pack, and the rest of the podium coins only', () => {
    expect(contestPrize(1, 50)).toEqual({ coins: 500, proPack: true });
    expect(contestPrize(2, 50)).toEqual({ coins: 300, proPack: false });
    expect(contestPrize(3, 50)).toEqual({ coins: 200, proPack: false });
  });

  it('gives ranks 4 to 10 and everyone else coins only', () => {
    expect(contestPrize(10, 50)).toEqual({ coins: 100, proPack: false });
    expect(contestPrize(11, 50)).toEqual({ coins: 25, proPack: false });
  });

  it('pays nothing under the minimum, even in first place', () => {
    expect(contestPrize(1, CONTEST_MIN_POINTS - 1)).toEqual({ coins: 0, proPack: false });
  });
});
