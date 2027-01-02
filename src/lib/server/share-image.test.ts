import { expect, it } from 'vitest';

import { clip, previewText, shareFonts } from './share-image';

it('uses the heading font for text it can draw, and leaves other scripts to the default', async () => {
  expect((await shareFonts('Beyoncé: “Déjà Vu” – 2006…'))?.map((font) => font.weight)).toEqual([
    500, 800,
  ]);
  expect(await shareFonts('Łódź, Šibenik, Kōbe, Iași, Beyoğlu')).toHaveLength(2);
  expect(await shareFonts('Ἀθῆναι')).toBeUndefined();
});

it('draws marks the font lacks with the one that looks the same', async () => {
  const title = previewText('Alexander Ariʻipaea  Salmon');
  expect(title).toBe('Alexander Ari‘ipaea Salmon');
  expect(await shareFonts(title)).toHaveLength(2);
});

it('cuts a long title between two words', () => {
  expect(clip('Lviv', 10)).toBe('Lviv');
  expect(clip('Northern Rugby Football League Wartime', 32)).toBe(
    'Northern Rugby Football League…',
  );
  expect(clip('Season (2020, second half)', 15)).toBe('Season (2020…');
  expect(clip('Llanfairpwllgwyngyllgogerychwyrndrobwll', 12)).toBe('Llanfairpwl…');
});
