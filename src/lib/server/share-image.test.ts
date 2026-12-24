import { expect, it } from 'vitest';

import { shareFonts } from './share-image';

it('uses the heading font for text it can draw, and leaves other scripts to the default', async () => {
  expect((await shareFonts('Beyoncé: “Déjà Vu” – 2006…'))?.map((font) => font.weight)).toEqual([
    500, 800,
  ]);
  expect(await shareFonts('Łódź')).toBeUndefined();
  expect(await shareFonts('Ἀθῆναι')).toBeUndefined();
});
